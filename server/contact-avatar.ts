import { randomUUID } from "node:crypto";
import type { Pool } from "mysql2/promise";
import { getPool } from "./db";
import { evoFetchProfilePictureUrl } from "./evolution/client";
import { instanceNameFor } from "./evolution/session-store";

const AVATAR_REFRESH_TTL_MS = 24 * 60 * 60 * 1000;
const INFLIGHT_AVATAR_LOOKUPS = new Set<string>();

export function isSafeContactAvatarUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith("/api/");
}

export function sanitizeContactAvatarUrl(
  value: unknown,
  showContactAvatars: boolean
): string | null {
  if (!showContactAvatars) return null;
  return isSafeContactAvatarUrl(value) ? value.trim() : null;
}

/**
 * Lê a chave de privacidade do cliente (`show_contact_avatars`) isolada por `client_id`.
 * Default seguro: `true` (exibe foto quando disponível até que o admin desative para o tenant).
 */
export async function getTenantShowContactAvatars(
  clientId: string,
  poolOverride?: Pick<Pool, "execute">
): Promise<boolean> {
  if (!clientId) return true;
  const pool = poolOverride ?? getPool();
  try {
    const [rows] = (await pool.execute(
      `SELECT show_contact_avatars AS showContactAvatars
       FROM megadesk_company_settings
       WHERE client_id = ?
       LIMIT 1`,
      [clientId]
    )) as [Array<{ showContactAvatars?: number | boolean | null }>, unknown];

    const row = rows?.[0];
    if (!row || row.showContactAvatars === undefined || row.showContactAvatars === null) {
      return true;
    }
    return Boolean(Number(row.showContactAvatars));
  } catch {
    // Retrocompatibilidade em mocks/testes ou antes da migration
    return true;
  }
}

/**
 * Persiste a chave de privacidade (`show_contact_avatars`) para o `client_id`,
 * valendo imediatamente para todos os usuários do tenant.
 */
export async function saveTenantShowContactAvatars(
  clientId: string,
  showContactAvatars: boolean,
  poolOverride?: Pick<Pool, "execute">
): Promise<{ showContactAvatars: boolean }> {
  const pool = poolOverride ?? getPool();
  const flag = showContactAvatars ? 1 : 0;
  const [existing] = (await pool.execute(
    `SELECT setting_id AS settingId
     FROM megadesk_company_settings
     WHERE client_id = ?
     LIMIT 1`,
    [clientId]
  )) as [Array<{ settingId?: string }>, unknown];

  if (existing && existing.length > 0) {
    await pool.execute(
      `UPDATE megadesk_company_settings
       SET show_contact_avatars = ?, updated_at = NOW()
       WHERE client_id = ?`,
      [flag, clientId]
    );
  } else {
    await pool.execute(
      `INSERT INTO megadesk_company_settings
       (setting_id, client_id, show_contact_avatars)
       VALUES (?, ?, ?)`,
      [`set-${randomUUID()}`, clientId, flag]
    );
  }
  return { showContactAvatars: Boolean(flag) };
}

export type ContactAvatarHydrationCandidate = {
  contactId?: string | null;
  phone?: string | null;
  provider?: string | null;
  avatarUrl?: string | null;
  avatarFetchedAt?: string | Date | null;
};

/**
 * Dispara em background (best-effort, máx. 6 contatos por lote) a busca da foto de perfil
 * na Evolution API para contatos do tenant que ainda não foram consultados recentemente.
 */
export function scheduleMissingContactAvatarsHydration(
  clientId: string,
  candidates: readonly ContactAvatarHydrationCandidate[],
  deps?: {
    pool?: Pick<Pool, "execute">;
    fetchPicture?: (instanceName: string, phone: string) => Promise<string | null>;
  }
): void {
  if (!clientId || process.env.NODE_ENV === "test") return;
  const now = Date.now();
  const pending: Array<{ contactId: string; phone: string }> = [];

  for (const item of candidates) {
    if (pending.length >= 6) break;
    if (!item.contactId || !item.phone) continue;
    if (item.provider && item.provider !== "evolution") continue;
    if (item.avatarUrl && isSafeContactAvatarUrl(item.avatarUrl)) continue;

    const fetchedAtMs = item.avatarFetchedAt
      ? new Date(item.avatarFetchedAt).getTime()
      : 0;
    if (fetchedAtMs > 0 && now - fetchedAtMs < AVATAR_REFRESH_TTL_MS) continue;

    const lockKey = `${clientId}:${item.contactId}`;
    if (INFLIGHT_AVATAR_LOOKUPS.has(lockKey)) continue;
    INFLIGHT_AVATAR_LOOKUPS.add(lockKey);
    pending.push({ contactId: item.contactId, phone: item.phone });
  }

  if (pending.length === 0) return;

  const instanceName = instanceNameFor(clientId);
  const fetchPicture = deps?.fetchPicture ?? evoFetchProfilePictureUrl;

  setImmediate(async () => {
    const pool = deps?.pool ?? getPool();
    for (const target of pending) {
      const lockKey = `${clientId}:${target.contactId}`;
      try {
        const fetchedUrl = await fetchPicture(instanceName, target.phone);
        const safeUrl = isSafeContactAvatarUrl(fetchedUrl) ? fetchedUrl.trim() : null;
        await pool.execute(
          `UPDATE megadesk_conversation_contacts
           SET avatar_url = COALESCE(?, avatar_url),
               avatar_fetched_at = NOW()
           WHERE client_id = ? AND contact_id = ?`,
          [safeUrl, clientId, target.contactId]
        );
      } catch {
        // Silencioso: falha na busca de foto nunca afeta o atendimento
      } finally {
        INFLIGHT_AVATAR_LOOKUPS.delete(lockKey);
      }
    }
  });
}

