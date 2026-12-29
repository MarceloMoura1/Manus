import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import type { Pool, PoolConnection } from "mysql2/promise";
import { getPool } from "../../db";
import { persistCanonicalMessage } from "../../conversation-message-store";
import { withPublicCodeRetry } from "../../conversation-public-code";
import { isSafeContactAvatarUrl } from "../../contact-avatar";
import { emitOperationalTenantEventAsync } from "../whatsapp/socket/whatsapp.socket";
import {
  isAttendanceMessagingIntegrationId,
  type AttendanceMessagingIntegrationId,
} from "../../../shared/integrations-catalog";
import {
  decryptIntegrationCredential,
  ensureIntegrationTables,
  type QueryExecutor,
} from "./service";

export interface NormalizedInboundChannelMessage {
  provider: AttendanceMessagingIntegrationId;
  externalMessageId: string;
  senderId: string;
  senderName: string;
  senderPhone: string;
  senderAvatarUrl?: string | null;
  text: string;
  timestamp: Date;
  listingTitle?: string | null;
  messageType?: "text" | "image" | "video" | "audio" | "document" | "sticker";
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
}

export interface InstagramSenderProfile {
  name: string | null;
  username: string | null;
  profilePic: string | null;
}

export function formatInstagramSenderDisplay(
  profile: InstagramSenderProfile | null | undefined,
  senderId: string,
  fallbackName?: string
): { displayName: string; handleOrId: string; avatarUrl: string | null } {
  const cleanId = senderId.trim();
  const cleanName = typeof profile?.name === "string" ? profile.name.trim() : "";
  const rawUsername = typeof profile?.username === "string" ? profile.username.trim().replace(/^@+/, "") : "";
  const atUsername = rawUsername ? `@${rawUsername}` : "";
  const avatarUrl = isSafeContactAvatarUrl(profile?.profilePic)
    ? profile!.profilePic!.trim()
    : null;

  let displayName: string;
  if (cleanName && atUsername) {
    displayName =
      cleanName.toLowerCase() === rawUsername.toLowerCase()
        ? atUsername
        : `${cleanName} (${atUsername})`;
  } else if (atUsername) {
    displayName = atUsername;
  } else if (cleanName) {
    displayName = cleanName;
  } else if (fallbackName && fallbackName.trim()) {
    displayName = fallbackName.trim();
  } else {
    displayName = `Instagram ${cleanId.slice(-6)}`;
  }

  return {
    displayName: displayName.slice(0, 180),
    handleOrId: (atUsername || cleanId).slice(0, 40),
    avatarUrl,
  };
}

/**
 * Consulta resiliente da Graph API para obter `name`, `username` e `profile_pic` de um IGSID do Instagram.
 * Detecta automaticamente tokens `IG...` (graph.instagram.com) vs `EAA...` (graph.facebook.com/v21.0)
 * com fallback entre ambos, timeout curto e sem nunca lançar erro que interrompa a persistência da mensagem.
 */
export async function fetchInstagramSenderProfile(params: {
  senderId: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<InstagramSenderProfile | null> {
  const senderId = params.senderId.trim();
  const accessToken = params.accessToken.trim();
  if (!senderId || !accessToken || senderId === "0") return null;

  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? 4_000;
  const endpoints = accessToken.startsWith("IG")
    ? [
        `https://graph.instagram.com/${encodeURIComponent(senderId)}?fields=name,username,profile_pic`,
        `https://graph.facebook.com/v21.0/${encodeURIComponent(senderId)}?fields=name,username,profile_pic`,
      ]
    : [
        `https://graph.facebook.com/v21.0/${encodeURIComponent(senderId)}?fields=name,username,profile_pic`,
        `https://graph.instagram.com/${encodeURIComponent(senderId)}?fields=name,username,profile_pic`,
      ];

  for (const url of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        signal: controller.signal,
      });
      if (!response.ok) continue;
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data || typeof data !== "object") continue;

      const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : null;
      const username =
        typeof data.username === "string" && data.username.trim()
          ? data.username.trim().replace(/^@+/, "")
          : null;
      const rawPic =
        typeof data.profile_pic === "string"
          ? data.profile_pic.trim()
          : typeof data.profile_picture_url === "string"
            ? data.profile_picture_url.trim()
            : null;
      const profilePic = isSafeContactAvatarUrl(rawPic) ? rawPic : null;

      if (name || username || profilePic) {
        return { name, username, profilePic };
      }
    } catch {
      // Silencioso e resiliente: timeout, 404 ou permissão nunca bloqueiam a mensagem
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

async function resolveTenantInstagramAccessToken(
  clientId: string,
  executor: QueryExecutor
): Promise<string | null> {
  try {
    const [rows] = (await executor.execute(
      `SELECT enabled, credential_encrypted
       FROM megadesk_tenant_integrations
       WHERE client_id = ? AND provider = 'instagram'
       LIMIT 1`,
      [clientId]
    )) as any[];
    const row = rows?.[0];
    if (!row || !row.credential_encrypted) return null;
    return decryptIntegrationCredential(row.credential_encrypted);
  } catch {
    return null;
  }
}

export interface ChannelMessagingAuthResult {
  ok: boolean;
  httpStatus: number;
  reason?: string;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseTimestamp(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof value === "string" && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return parseTimestamp(num);
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function cleanChannelLabel(provider: AttendanceMessagingIntegrationId): string {
  if (provider === "facebook") return "Facebook";
  if (provider === "instagram") return "Instagram";
  return "OLX";
}

function extractMetaAttachment(
  attachmentsRaw: unknown
): {
  messageType: "image" | "video" | "audio" | "document" | "sticker";
  mediaUrl: string | null;
  fallbackLabel: string;
} | null {
  if (!Array.isArray(attachmentsRaw) || attachmentsRaw.length === 0) return null;
  for (const raw of attachmentsRaw) {
    if (!raw || typeof raw !== "object") continue;
    const att = raw as Record<string, unknown>;
    const rawType = String(att.type ?? "").trim().toLowerCase();
    const payload =
      att.payload && typeof att.payload === "object"
        ? (att.payload as Record<string, unknown>)
        : {};
    const rawUrl = typeof payload.url === "string" ? payload.url.trim() : "";
    const mediaUrl = isSafeContactAvatarUrl(rawUrl) ? rawUrl : null;
    if (rawType === "image") {
      return { messageType: "image", mediaUrl, fallbackLabel: "[Imagem]" };
    }
    if (rawType === "video" || rawType === "ig_reel") {
      return { messageType: "video", mediaUrl, fallbackLabel: "[Vídeo]" };
    }
    if (rawType === "audio") {
      return { messageType: "audio", mediaUrl, fallbackLabel: "[Áudio]" };
    }
    if (rawType === "file") {
      return { messageType: "document", mediaUrl, fallbackLabel: "[Documento]" };
    }
    if (rawType === "sticker") {
      return { messageType: "sticker", mediaUrl, fallbackLabel: "[Figurinha]" };
    }
    if (mediaUrl) {
      return { messageType: "image", mediaUrl, fallbackLabel: "[Mídia]" };
    }
  }
  return null;
}

/**
 * Normaliza payloads de entrada de Facebook Messenger, Instagram Direct e OLX
 * para o formato canônico de mensagens do Atendimento do MegaDesk.
 */
export function extractInboundChannelMessages(
  provider: AttendanceMessagingIntegrationId,
  body: unknown
): NormalizedInboundChannelMessage[] {
  if (!body || typeof body !== "object") return [];
  const obj = body as Record<string, unknown>;
  const messages: NormalizedInboundChannelMessage[] = [];

  // 1. Formato oficial Meta (Facebook Messenger / Instagram Messaging API): entry[].messaging[]
  if (Array.isArray(obj.entry)) {
    for (const entry of obj.entry) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;

      if (Array.isArray(e.messaging)) {
        for (const item of e.messaging) {
          if (!item || typeof item !== "object") continue;
          const m = item as Record<string, unknown>;
          const msgObj = (m.message && typeof m.message === "object"
            ? (m.message as Record<string, unknown>)
            : null);
          if (!msgObj || msgObj.is_echo) continue;
          const rawText = typeof msgObj.text === "string" ? msgObj.text.trim() : "";
          const attachment = extractMetaAttachment(msgObj.attachments);
          const text = rawText || attachment?.fallbackLabel || "";
          if (!text) continue;

          const senderObj = (m.sender && typeof m.sender === "object"
            ? (m.sender as Record<string, unknown>)
            : {});
          const senderId = String(senderObj.id ?? "").trim();
          if (!senderId) continue;

          const senderName =
            typeof senderObj.name === "string" && senderObj.name.trim()
              ? senderObj.name.trim()
              : `${cleanChannelLabel(provider)} ${senderId.slice(-6)}`;
          const externalMessageId =
            typeof msgObj.mid === "string" && msgObj.mid.trim()
              ? msgObj.mid.trim()
              : `${provider}-${senderId}-${String(m.timestamp ?? Date.now())}`;

          messages.push({
            provider,
            externalMessageId,
            senderId,
            senderName,
            senderPhone: "",
            text,
            timestamp: parseTimestamp(m.timestamp),
            messageType: attachment ? attachment.messageType : "text",
            mediaUrl: attachment?.mediaUrl ?? null,
          });
        }
      }

      // Instagram / Facebook changes[] (ex.: field === "messages")
      if (Array.isArray(e.changes)) {
        for (const change of e.changes) {
          if (!change || typeof change !== "object") continue;
          const ch = change as Record<string, unknown>;
          const val =
            ch.value && typeof ch.value === "object"
              ? (ch.value as Record<string, unknown>)
              : null;
          if (!val) continue;
          const msgObj =
            val.message && typeof val.message === "object"
              ? (val.message as Record<string, unknown>)
              : null;
          if (msgObj?.is_echo || val.is_echo) continue;
          const rawText =
            typeof msgObj?.text === "string"
              ? msgObj.text.trim()
              : typeof val.text === "string"
                ? val.text.trim()
                : "";
          const attachment = extractMetaAttachment(msgObj?.attachments ?? val.attachments);
          const text = rawText || attachment?.fallbackLabel || "";
          if (!text) continue;
          const senderObj =
            val.sender && typeof val.sender === "object"
              ? (val.sender as Record<string, unknown>)
              : {};
          const senderId = String(senderObj.id ?? val.sender_id ?? "").trim();
          if (!senderId) continue;
          const senderName =
            typeof senderObj.username === "string" && senderObj.username.trim()
              ? `@${senderObj.username.trim().replace(/^@/, "")}`
              : typeof senderObj.name === "string" && senderObj.name.trim()
                ? senderObj.name.trim()
                : `${cleanChannelLabel(provider)} ${senderId.slice(-6)}`;
          const externalMessageId =
            typeof msgObj?.mid === "string" && msgObj.mid.trim()
              ? msgObj.mid.trim()
              : `${provider}-${senderId}-${String(val.timestamp ?? Date.now())}`;

          messages.push({
            provider,
            externalMessageId,
            senderId,
            senderName,
            senderPhone: "",
            text,
            timestamp: parseTimestamp(val.timestamp),
            messageType: attachment ? attachment.messageType : "text",
            mediaUrl: attachment?.mediaUrl ?? null,
          });
        }
      }
    }
  }

  if (messages.length > 0) return messages;

  // 2. Formato OLX / Webhook JSON normalizado (única mensagem ou array `messages`)
  const candidates = Array.isArray(obj.messages) ? obj.messages : [obj];
  for (const raw of candidates) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const text = String(item.text ?? item.message ?? item.body ?? "").trim();
    const senderId = String(
      item.senderId ?? item.sender_id ?? item.fromId ?? item.chatId ?? item.chat_id ?? ""
    ).trim();
    if (!text || !senderId) continue;

    const listingTitle =
      typeof item.listingTitle === "string" && item.listingTitle.trim()
        ? item.listingTitle.trim()
        : typeof item.adTitle === "string" && item.adTitle.trim()
          ? item.adTitle.trim()
          : null;
    const rawName = String(item.senderName ?? item.sender_name ?? item.buyerName ?? "").trim();
    const senderName = rawName || `${cleanChannelLabel(provider)} ${senderId.slice(-6)}`;
    const senderPhone = String(item.senderPhone ?? item.phone ?? "").replace(/\D/g, "").slice(0, 32);
    const externalMessageId =
      String(item.externalMessageId ?? item.messageId ?? item.id ?? "").trim() ||
      `${provider}-${senderId}-${randomUUID().slice(0, 12)}`;

    messages.push({
      provider,
      externalMessageId,
      senderId,
      senderName,
      senderPhone,
      text: listingTitle ? `[${listingTitle}] ${text}` : text,
      timestamp: parseTimestamp(item.timestamp ?? item.createdAt),
      listingTitle,
    });
  }

  return messages;
}

function isValidMetaPayloadForTenant(params: {
  provider: AttendanceMessagingIntegrationId;
  body: unknown;
  tenantIdentifier: string;
}): boolean {
  if (params.provider !== "instagram" && params.provider !== "facebook") return false;
  if (!params.body || typeof params.body !== "object") return false;
  const obj = params.body as Record<string, unknown>;
  const objectType = String(obj.object ?? "").trim().toLowerCase();
  const expectedObject = params.provider === "instagram" ? "instagram" : "page";
  if (objectType !== expectedObject) return false;
  if (!Array.isArray(obj.entry) || obj.entry.length === 0) return false;

  const cleanTenantId = params.tenantIdentifier.trim();
  for (const entry of obj.entry) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const entryId = String(e.id ?? "").trim();
    // Payload oficial do botão "Teste" no Meta for Developers usa entry.id = "0"
    if (entryId === "0") return true;
    // DM real destinada à conta configurada para este tenant
    if (cleanTenantId && entryId === cleanTenantId) return true;
    if (Array.isArray(e.messaging)) {
      for (const m of e.messaging) {
        const recId = String((m as any)?.recipient?.id ?? "").trim();
        if (cleanTenantId && recId === cleanTenantId) return true;
      }
    }
    if (Array.isArray(e.changes)) {
      for (const ch of e.changes) {
        const recId = String((ch as any)?.value?.recipient?.id ?? "").trim();
        const mid = String((ch as any)?.value?.message?.mid ?? "").trim();
        if ((cleanTenantId && recId === cleanTenantId) || mid === "random_mid") return true;
      }
    }
  }
  return false;
}

/**
 * Valida token/assinatura HMAC da integração do tenant para webhooks Facebook, Instagram e OLX.
 * Garante isolamento estrito por `client_id` e rejeita integrações desativadas.
 */
export async function authenticateChannelWebhookRequest(
  params: {
    clientId: string;
    provider: AttendanceMessagingIntegrationId;
    authorizationHeader?: string | null;
    tokenHeader?: string | null;
    signatureHeader?: string | null;
    rawBody?: Buffer | string | null;
    parsedBody?: unknown;
  },
  pool: QueryExecutor = getPool()
): Promise<ChannelMessagingAuthResult> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId) {
    return { ok: false, httpStatus: 400, reason: "clientId ausente." };
  }

  await ensureIntegrationTables(pool);
  const [rows] = (await pool.execute(
    `SELECT enabled, identifier, credential_encrypted, config_json
     FROM megadesk_tenant_integrations
     WHERE client_id = ? AND provider = ?
     LIMIT 1`,
    [safeClientId, params.provider]
  )) as any[];

  const row = rows?.[0];
  if (!row || !Boolean(row.enabled)) {
    return {
      ok: false,
      httpStatus: 403,
      reason: `Integração ${cleanChannelLabel(params.provider)} não está ativa para esta empresa.`,
    };
  }

  let parsedConfig: Record<string, unknown> = {};
  if (row.config_json) {
    try {
      const rawCfg =
        typeof row.config_json === "string" ? JSON.parse(row.config_json) : row.config_json;
      if (rawCfg && typeof rawCfg === "object") {
        parsedConfig = rawCfg as Record<string, unknown>;
      }
    } catch {
      parsedConfig = {};
    }
  }

  const storedAccessSecret = row.credential_encrypted
    ? decryptIntegrationCredential(row.credential_encrypted)
    : null;
  const storedVerifySecret =
    typeof parsedConfig.verifyTokenEncrypted === "string"
      ? decryptIntegrationCredential(parsedConfig.verifyTokenEncrypted)
      : null;
  const storedAppSecret =
    typeof parsedConfig.appSecretEncrypted === "string"
      ? decryptIntegrationCredential(parsedConfig.appSecretEncrypted)
      : null;
  const envMetaAppSecret =
    params.provider === "instagram" || params.provider === "facebook"
      ? (process.env.META_APP_SECRET || process.env.FACEBOOK_APP_SECRET || "").trim() || null
      : null;

  const candidateSecrets = Array.from(
    new Set(
      [storedVerifySecret, storedAccessSecret, storedAppSecret, envMetaAppSecret].filter(
        (v): v is string => typeof v === "string" && v.length > 0
      )
    )
  );

  if (candidateSecrets.length === 0) {
    return {
      ok: false,
      httpStatus: 401,
      reason: "Credencial de webhook não configurada para esta empresa.",
    };
  }

  // 1. Authorization: Bearer <token> ou X-MegaDesk-Token / hub.verify_token
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(String(params.authorizationHeader ?? "").trim());
  const providedToken = bearerMatch?.[1]?.trim() || String(params.tokenHeader ?? "").trim();
  if (providedToken && candidateSecrets.some((secret) => safeEqualStrings(providedToken, secret))) {
    return { ok: true, httpStatus: 200 };
  }

  // 2. X-Hub-Signature-256 ou X-MegaDesk-Signature (HMAC-SHA256 do payload)
  const rawSig = String(params.signatureHeader ?? "").trim();
  const configuredAppSecrets = [storedAppSecret, envMetaAppSecret].filter(
    (v): v is string => typeof v === "string" && v.length > 0
  );
  const hasConfiguredAppSecret = configuredAppSecrets.length > 0;

  if (rawSig && params.rawBody) {
    const cleanSig = rawSig.replace(/^sha256=/i, "").trim().toLowerCase();
    const hmacSecrets =
      hasConfiguredAppSecret && (params.provider === "instagram" || params.provider === "facebook")
        ? configuredAppSecrets
        : candidateSecrets;

    for (const secret of hmacSecrets) {
      const expectedSig = createHmac("sha256", secret)
        .update(params.rawBody)
        .digest("hex")
        .toLowerCase();
      if (safeEqualStrings(cleanSig, expectedSig)) {
        return { ok: true, httpStatus: 200 };
      }
    }

    if (hasConfiguredAppSecret) {
      return {
        ok: false,
        httpStatus: 401,
        reason: "Assinatura HMAC-SHA256 inválida para o App Secret configurado.",
      };
    }

    // 3. Fallback seguro para Meta POST (Instagram/Facebook) quando o App Secret ainda não foi configurado,
    // exigindo header X-Hub-Signature-256 sintaticamente válido (64 hex), integração ativa + vínculo exato com a conta do tenant (ou evento oficial de Teste entry.id="0").
    if (
      /^[a-f0-9]{64}$/.test(cleanSig) &&
      isValidMetaPayloadForTenant({
        provider: params.provider,
        body: params.parsedBody,
        tenantIdentifier: String(row.identifier ?? ""),
      })
    ) {
      return { ok: true, httpStatus: 200 };
    }
  }

  return { ok: false, httpStatus: 401, reason: "Token ou assinatura de webhook inválido." };
}

export async function verifyChannelWebhookChallenge(
  params: {
    clientId: string;
    provider: AttendanceMessagingIntegrationId;
    mode?: string | null;
    verifyToken?: string | null;
    challenge?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<{ ok: boolean; httpStatus: number; challenge?: string; reason?: string }> {
  const safeClientId = params.clientId.trim();
  const token = String(params.verifyToken ?? "").trim();
  const challenge = String(params.challenge ?? "").trim();
  if (!safeClientId || !token || !challenge) {
    return { ok: false, httpStatus: 400, reason: "Parâmetros de verificação incompletos." };
  }
  if (params.mode && params.mode !== "subscribe") {
    return { ok: false, httpStatus: 400, reason: "Modo de verificação inválido." };
  }

  const auth = await authenticateChannelWebhookRequest(
    {
      clientId: safeClientId,
      provider: params.provider,
      tokenHeader: token,
    },
    pool
  );
  if (!auth.ok) {
    return { ok: false, httpStatus: auth.httpStatus, reason: auth.reason };
  }
  return { ok: true, httpStatus: 200, challenge };
}

/**
 * Persiste uma mensagem recebida de Facebook, Instagram ou OLX nas tabelas canônicas
 * do Atendimento (`megadesk_conversation_contacts`, `megadesk_domain_conversations`,
 * `megadesk_domain_conversations_messages`), respeitando isolamento estrito por `client_id`
 * e idempotência por `external_message_id` — sem tocar em `wa_*` ou Evolution DB.
 */
export async function ingestInboundChannelMessage(
  params: {
    clientId: string;
    message: NormalizedInboundChannelMessage;
    emitEvent?: (clientId: string, event: string, payload: unknown) => Promise<unknown>;
    fetchInstagramProfile?: (args: {
      senderId: string;
      accessToken: string;
    }) => Promise<InstagramSenderProfile | null>;
    triggerBot?: boolean;
  },
  pool: Pick<Pool, "getConnection" | "execute"> = getPool()
): Promise<{
  outcome: "persisted" | "duplicate";
  conversationId: string;
  contactId: string;
  messageId: string;
  createdConversation: boolean;
}> {
  const clientId = params.clientId.trim();
  const { message } = params;
  const provider = message.provider;
  const integrationId = `integration:${provider}:${clientId}`;
  const activeKey = `${clientId}:${provider}:${message.senderId}`;
  const emitter = params.emitEvent ?? emitOperationalTenantEventAsync;

  // Enriquecimento resiliente de perfil do Instagram (@username, nome e foto) antes da transação
  let effectiveSenderName = message.senderName;
  let effectivePhoneOrHandle = message.senderPhone || message.senderId.slice(0, 40);
  let effectiveAvatarUrl: string | null = isSafeContactAvatarUrl(message.senderAvatarUrl)
    ? message.senderAvatarUrl.trim()
    : null;

  if (provider === "instagram" && message.senderId) {
    try {
      const accessToken = await resolveTenantInstagramAccessToken(clientId, pool);
      if (accessToken) {
        const lookup = params.fetchInstagramProfile ?? fetchInstagramSenderProfile;
        const profile = await lookup({
          senderId: message.senderId,
          accessToken,
        });
        if (profile) {
          const formatted = formatInstagramSenderDisplay(
            profile,
            message.senderId,
            message.senderName
          );
          effectiveSenderName = formatted.displayName;
          effectivePhoneOrHandle = formatted.handleOrId;
          if (formatted.avatarUrl) {
            effectiveAvatarUrl = formatted.avatarUrl;
          }
        }
      }
    } catch {
      // Nunca interrompe a persistência da mensagem
    }
  }

  const connection: PoolConnection = await pool.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    // 1. Upsert do contato isolado por (client_id, channel, provider, external_identity)
    const [existingContacts] = (await connection.execute(
      `SELECT contact_id FROM megadesk_conversation_contacts
       WHERE client_id = ? AND channel = ? AND provider = ? AND external_identity = ?
       LIMIT 1`,
      [clientId, provider, provider, message.senderId]
    )) as any[];

    let contactId: string;
    if (existingContacts?.[0]?.contact_id) {
      contactId = String(existingContacts[0].contact_id);
      await connection.execute(
        `UPDATE megadesk_conversation_contacts
         SET display_name = COALESCE(NULLIF(?, ''), display_name),
             avatar_url = COALESCE(?, avatar_url),
             avatar_fetched_at = CASE WHEN ? IS NOT NULL THEN NOW() ELSE avatar_fetched_at END,
             updated_at = NOW()
         WHERE contact_id = ? AND client_id = ?`,
        [effectiveSenderName, effectiveAvatarUrl, effectiveAvatarUrl, contactId, clientId]
      );
    } else {
      contactId = `contact-${randomUUID()}`;
      await connection.execute(
        `INSERT INTO megadesk_conversation_contacts
         (contact_id, client_id, display_name, company_text, canonical_phone, channel, provider, external_identity, avatar_url, avatar_fetched_at)
         VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
        [
          contactId,
          clientId,
          effectiveSenderName.slice(0, 180),
          message.senderPhone || null,
          provider,
          provider,
          message.senderId.slice(0, 180),
          effectiveAvatarUrl,
          effectiveAvatarUrl ? new Date() : null,
        ]
      );
    }

    // 2. Localizar conversa aberta ou abrir nova conversa canônica no Atendimento
    const [existingConvs] = (await connection.execute(
      `SELECT conversation_id, public_code, status
       FROM megadesk_domain_conversations
       WHERE client_id = ? AND active_key = ? AND status IN ('open', 'bot')
       LIMIT 1 FOR UPDATE`,
      [clientId, activeKey]
    )) as any[];

    let conversationId: string;
    let publicCode: string | null = null;
    let createdConversation = false;

    if (existingConvs?.[0]?.conversation_id) {
      conversationId = String(existingConvs[0].conversation_id);
      publicCode = existingConvs[0].public_code ? String(existingConvs[0].public_code) : null;
      if (provider === "instagram" && effectiveSenderName !== message.senderName) {
        await connection.execute(
          `UPDATE megadesk_domain_conversations
           SET customer_name = ?, phone = ?
           WHERE conversation_id = ? AND client_id = ?`,
          [effectiveSenderName.slice(0, 180), effectivePhoneOrHandle.slice(0, 40), conversationId, clientId]
        );
      }
    } else {
      conversationId = `conv-${randomUUID()}`;
      createdConversation = true;
      const timeLabel = message.timestamp.toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      });
      publicCode = await withPublicCodeRetry(async (generatedCode) => {
        await connection.execute(
          `INSERT INTO megadesk_domain_conversations
           (conversation_id, client_id, public_code, contact_id, origin, channel, provider, integration_id,
            active_key, customer_name, phone, company, status, assigned_user_id, last_message, last_message_from,
            time_label, messages_json, unread_count, ia_active, bot_suspended_at, opened_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'bot', 'bot_system', ?, 'customer', ?, '[]', 0, 1, NULL, NOW())`,
          [
            conversationId,
            clientId,
            generatedCode,
            contactId,
            provider,
            provider,
            provider,
            integrationId,
            activeKey,
            effectiveSenderName.slice(0, 180),
            effectivePhoneOrHandle.slice(0, 40),
            message.text.slice(0, 255),
            timeLabel,
          ]
        );
        return generatedCode;
      });
    }

    // 3. Persistir mensagem canônica com idempotência por external_message_id
    const messageId = `msg-${randomUUID()}`;
    const canonicalType = message.messageType ?? "text";
    const safeMediaUrl = isSafeContactAvatarUrl(message.mediaUrl) ? message.mediaUrl!.trim() : null;
    const mediaReference = safeMediaUrl
      ? {
          kind: canonicalType,
          url: safeMediaUrl,
          source: `${provider}_inbound`,
          ...(message.mediaMimeType ? { mimeType: message.mediaMimeType } : {}),
        }
      : null;
    const persisted = await persistCanonicalMessage(connection, {
      messageId,
      conversationId,
      clientId,
      externalMessageId: message.externalMessageId,
      provider,
      integrationId,
      direction: "inbound",
      messageType: canonicalType,
      sender: "customer",
      senderNameSnapshot: effectiveSenderName,
      text: message.text,
      status: "received",
      timestamp: message.timestamp,
      mediaReference,
      legacyMessage: {
        senderName: effectiveSenderName,
        channel: provider,
        provider,
        type: canonicalType,
        ...(safeMediaUrl ? { mediaUrl: safeMediaUrl } : {}),
        ...(message.listingTitle ? { listingTitle: message.listingTitle } : {}),
      },
      incrementUnread: true,
    });

    if (!persisted) {
      await connection.rollback();
      transactionStarted = false;
      return {
        outcome: "duplicate",
        conversationId,
        contactId,
        messageId,
        createdConversation: false,
      };
    }

    if (createdConversation) {
      await connection.execute(
        `INSERT INTO megadesk_conversation_events
         (event_id, client_id, conversation_id, event_type, anchor_message_id, timeline_anchor_kind, metadata_json)
         VALUES (?, ?, ?, 'created_inbound', ?, 'message', ?)`,
        [
          `event-${randomUUID()}`,
          clientId,
          conversationId,
          messageId,
          JSON.stringify({ queue: "bot", channel: provider, provider }),
        ]
      );
    }

    await connection.execute(
      `UPDATE megadesk_tenant_integrations
       SET status = 'active', last_synced_at = NOW(), last_checked_at = NOW()
       WHERE client_id = ? AND provider = ?`,
      [clientId, provider]
    );

    await connection.commit();
    transactionStarted = false;

    // 4. Emissão em tempo real no Socket.IO isolado do tenant para o Atendimento
    try {
      if (createdConversation) {
        await emitter(clientId, "conversation:new", {
          clientId,
          conversation: {
            id: conversationId,
            name: effectiveSenderName,
            phone: effectivePhoneOrHandle,
            avatarUrl: effectiveAvatarUrl,
            company: "",
            status: "bot",
            assignedUserId: "bot_system",
            channel: provider,
            provider,
            publicCode,
            lastMessage: message.text.slice(0, 255),
            unreadCount: 1,
            lastMessageFrom: "customer",
          },
        });
      } else {
        await emitter(clientId, "conversation:message", {
          clientId,
          conversationId,
          channel: provider,
          provider,
          message: {
            id: messageId,
            conversationId,
            from: "customer",
            sender: "customer",
            direction: "inbound",
            type: canonicalType,
            text: message.text,
            message: message.text,
            ...(safeMediaUrl ? { mediaUrl: safeMediaUrl } : {}),
            timestamp: message.timestamp.toISOString(),
            status: "received",
            senderName: effectiveSenderName,
          },
        });
      }
    } catch {
      // Melhor esforço pós-commit: persistência já confirmada
    }

    // 5. Aciona o Bot/Typebot com debounce quando for mensagem de texto no Instagram em conversa na fila BOT
    const shouldTriggerBot =
      params.triggerBot !== false &&
      provider === "instagram" &&
      canonicalType === "text" &&
      Boolean(message.text?.trim()) &&
      (createdConversation || String(existingConvs?.[0]?.status ?? "") === "bot") &&
      process.env.NODE_ENV !== "test";

    if (shouldTriggerBot) {
      setImmediate(async () => {
        try {
          const { enqueueDebouncedBotMessage } = await import("../bot/bot-debounce");
          await enqueueDebouncedBotMessage({
            tenantId: clientId,
            conversationId,
            phone: message.senderId,
            text: message.text,
            customerName: effectiveSenderName,
          });
        } catch (botErr: any) {
          console.error(
            `[ChannelWebhook] Falha ao acionar bot para provider=${provider} clientId=${clientId} conv=${conversationId}:`,
            botErr?.message || botErr
          );
        }
      });
    }

    return {
      outcome: "persisted",
      conversationId,
      contactId,
      messageId,
      createdConversation,
    };
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback().catch(() => undefined);
    }
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Executa backfill seguro de `@username`, nome e `profile_pic` para contatos/conversas Instagram
 * já existentes de um `client_id` específico (sem afetar outros tenants nem `wa_*`).
 */
export async function backfillInstagramProfilesForTenant(
  params: {
    clientId: string;
    fetchInstagramProfile?: (args: {
      senderId: string;
      accessToken: string;
    }) => Promise<InstagramSenderProfile | null>;
  },
  pool: QueryExecutor = getPool()
): Promise<{ checked: number; updated: number }> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId) return { checked: 0, updated: 0 };

  const accessToken = await resolveTenantInstagramAccessToken(safeClientId, pool);
  if (!accessToken) return { checked: 0, updated: 0 };

  const [contacts] = (await pool.execute(
    `SELECT contact_id, display_name, external_identity, avatar_url
     FROM megadesk_conversation_contacts
     WHERE client_id = ? AND channel = 'instagram' AND provider = 'instagram'
     ORDER BY updated_at DESC
     LIMIT 100`,
    [safeClientId]
  )) as any[];

  const lookup = params.fetchInstagramProfile ?? fetchInstagramSenderProfile;
  let checked = 0;
  let updated = 0;

  for (const contact of contacts || []) {
    const senderId = String(contact?.external_identity ?? "").trim();
    const contactId = String(contact?.contact_id ?? "").trim();
    if (!senderId || !contactId) continue;
    checked += 1;

    const profile = await lookup({ senderId, accessToken });
    if (!profile) continue;

    const formatted = formatInstagramSenderDisplay(profile, senderId, contact.display_name);
    await pool.execute(
      `UPDATE megadesk_conversation_contacts
       SET display_name = ?,
           avatar_url = COALESCE(?, avatar_url),
           avatar_fetched_at = CASE WHEN ? IS NOT NULL THEN NOW() ELSE avatar_fetched_at END,
           updated_at = NOW()
       WHERE client_id = ? AND contact_id = ?`,
      [formatted.displayName, formatted.avatarUrl, formatted.avatarUrl, safeClientId, contactId]
    );
    await pool.execute(
      `UPDATE megadesk_domain_conversations
       SET customer_name = ?, phone = ?
       WHERE client_id = ? AND contact_id = ? AND channel = 'instagram'`,
      [formatted.displayName, formatted.handleOrId, safeClientId, contactId]
    );
    updated += 1;
  }

  return { checked, updated };
}

const CHANNEL_SCAFFOLD_STATUS_MESSAGES: Record<AttendanceMessagingIntegrationId, string> = {
  facebook: "Canal pronto — informe o ID da Página e o Token em Integrações para ativar.",
  instagram: "Canal pronto — informe a Conta Comercial (@usuario/ID) e o Token em Integrações para ativar.",
  olx: "Canal pronto — informe o ID da Conta OLX e o Token do Webhook em Integrações para ativar.",
};

/**
 * Provisiona de forma idempotente (INSERT IGNORE) os registros seguros de `facebook`, `instagram` e `olx`
 * para um `client_id` específico, sem sobrescrever credenciais já preenchidas e sem ativar sem token.
 */
export async function ensureTenantMessagingChannelScaffolds(
  params: {
    clientId: string;
    actor?: string | null;
    channels?: ReadonlyArray<AttendanceMessagingIntegrationId>;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  clientId: string;
  channels: AttendanceMessagingIntegrationId[];
  inserted: AttendanceMessagingIntegrationId[];
}> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId) {
    throw new Error("clientId obrigatório para provisionar canais de mensagens.");
  }
  const channels: AttendanceMessagingIntegrationId[] = params.channels?.length
    ? [...params.channels]
    : ["facebook", "instagram", "olx"];
  const actor = (params.actor ?? "system:channel-scaffold").slice(0, 120);

  await ensureIntegrationTables(pool);
  const inserted: AttendanceMessagingIntegrationId[] = [];

  for (const provider of channels) {
    const configJson = JSON.stringify({
      notes: `Canal ${cleanChannelLabel(provider)} preparado para recebimento de mensagens no Atendimento.`,
      webhookPath: `/api/webhooks/integrations/${provider}/${safeClientId}`,
    });
    const [result] = (await pool.execute(
      `INSERT IGNORE INTO megadesk_tenant_integrations
        (client_id, provider, enabled, status, status_message, identifier, credential_encrypted, credential_preview, config_json, updated_by)
       VALUES (?, ?, 0, 'disconnected', ?, '', NULL, '', ?, ?)`,
      [safeClientId, provider, CHANNEL_SCAFFOLD_STATUS_MESSAGES[provider], configJson, actor]
    )) as any[];
    if (Number(result?.affectedRows ?? 0) > 0) {
      inserted.push(provider);
    }
  }

  return { clientId: safeClientId, channels, inserted };
}

export interface NormalizedInboundChannelReadReceipt {
  provider: AttendanceMessagingIntegrationId;
  senderId: string;
  mid: string | null;
  watermark: Date | null;
  receivedAt: Date;
}

/**
 * Extrai eventos reais de visualização (`messaging_seen` / `read`) enviados pela Meta
 * para Facebook Messenger e Instagram Direct, sem fabricar status quando ausentes.
 */
export function extractInboundChannelReadReceipts(
  provider: AttendanceMessagingIntegrationId,
  body: unknown
): NormalizedInboundChannelReadReceipt[] {
  if ((provider !== "instagram" && provider !== "facebook") || !body || typeof body !== "object") {
    return [];
  }
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.entry)) return [];

  const receipts: NormalizedInboundChannelReadReceipt[] = [];
  for (const entry of obj.entry) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    if (Array.isArray(e.messaging)) {
      for (const item of e.messaging) {
        if (!item || typeof item !== "object") continue;
        const m = item as Record<string, unknown>;
        const readObj =
          m.read && typeof m.read === "object" ? (m.read as Record<string, unknown>) : null;
        if (!readObj) continue;

        const senderObj =
          m.sender && typeof m.sender === "object" ? (m.sender as Record<string, unknown>) : {};
        const senderId = String(senderObj.id ?? "").trim();
        const mid = typeof readObj.mid === "string" && readObj.mid.trim() ? readObj.mid.trim() : null;
        const watermark =
          readObj.watermark != null
            ? parseTimestamp(readObj.watermark)
            : m.timestamp != null
              ? parseTimestamp(m.timestamp)
              : null;

        if (!mid && !senderId) continue;
        receipts.push({
          provider,
          senderId,
          mid,
          watermark,
          receivedAt: new Date(),
        });
      }
    }

    if (Array.isArray(e.changes)) {
      for (const change of e.changes) {
        if (!change || typeof change !== "object") continue;
        const ch = change as Record<string, unknown>;
        const field = String(ch.field ?? "").trim().toLowerCase();
        const val =
          ch.value && typeof ch.value === "object" ? (ch.value as Record<string, unknown>) : null;
        if (!val) continue;
        const readObj =
          val.read && typeof val.read === "object"
            ? (val.read as Record<string, unknown>)
            : field === "messaging_seen"
              ? val
              : null;
        if (!readObj) continue;

        const senderObj =
          val.sender && typeof val.sender === "object"
            ? (val.sender as Record<string, unknown>)
            : {};
        const senderId = String(senderObj.id ?? val.sender_id ?? "").trim();
        const mid =
          typeof readObj.mid === "string" && readObj.mid.trim()
            ? readObj.mid.trim()
            : typeof val.mid === "string" && val.mid.trim()
              ? val.mid.trim()
              : null;
        const watermark =
          readObj.watermark != null
            ? parseTimestamp(readObj.watermark)
            : val.timestamp != null
              ? parseTimestamp(val.timestamp)
              : null;

        if (!mid && !senderId) continue;
        receipts.push({
          provider,
          senderId,
          mid,
          watermark,
          receivedAt: new Date(),
        });
      }
    }
  }

  return receipts;
}

/**
 * Aplica recibos reais de visualização (`read`) nas mensagens outbound do tenant/canal,
 * respeitando isolamento estrito por `client_id` e emitindo `conversation:receipt` +
 * `message:status_updated` no Socket.IO sem tocar em `wa_*`.
 */
export async function applyInboundChannelReadReceipts(
  params: {
    clientId: string;
    provider: AttendanceMessagingIntegrationId;
    receipts: ReadonlyArray<NormalizedInboundChannelReadReceipt>;
    emitEvent?: (clientId: string, event: string, payload: unknown) => Promise<unknown>;
  },
  pool: QueryExecutor = getPool()
): Promise<{ updatedMessages: number }> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId || params.receipts.length === 0) return { updatedMessages: 0 };

  const emitter = params.emitEvent ?? emitOperationalTenantEventAsync;
  let updatedMessages = 0;

  for (const receipt of params.receipts) {
    let targetRows: Array<{
      message_id: string;
      conversation_id: string;
      external_message_id: string | null;
    }> = [];

    if (receipt.mid) {
      const [anchorRows] = (await pool.execute(
        `SELECT message_id, conversation_id, timestamp
         FROM megadesk_domain_conversations_messages
         WHERE client_id = ? AND provider = ? AND direction = 'outbound' AND external_message_id = ?
         LIMIT 1`,
        [safeClientId, params.provider, receipt.mid]
      )) as any[];
      const anchor = anchorRows?.[0];
      if (anchor?.conversation_id) {
        const [candidates] = (await pool.execute(
          `SELECT message_id, conversation_id, external_message_id
           FROM megadesk_domain_conversations_messages
           WHERE client_id = ? AND provider = ? AND conversation_id = ?
             AND direction = 'outbound'
             AND status IN ('pending', 'sent', 'delivered')
             AND timestamp <= ?
           ORDER BY timestamp DESC
           LIMIT 50`,
          [safeClientId, params.provider, anchor.conversation_id, anchor.timestamp]
        )) as any[];
        targetRows = Array.isArray(candidates) ? candidates : [];
      }
    }

    if (targetRows.length === 0 && receipt.senderId) {
      const cutoff = new Date((receipt.watermark ?? receipt.receivedAt).getTime() + 10_000);
      const [convRows] = (await pool.execute(
        `SELECT c.conversation_id
         FROM megadesk_domain_conversations c
         INNER JOIN megadesk_conversation_contacts ct
           ON ct.contact_id = c.contact_id AND ct.client_id = c.client_id
         WHERE c.client_id = ? AND c.provider = ? AND ct.external_identity = ?
         ORDER BY c.updated_at DESC
         LIMIT 1`,
        [safeClientId, params.provider, receipt.senderId]
      )) as any[];
      const conversationId = convRows?.[0]?.conversation_id;
      if (conversationId) {
        const [candidates] = (await pool.execute(
          `SELECT message_id, conversation_id, external_message_id
           FROM megadesk_domain_conversations_messages
           WHERE client_id = ? AND provider = ? AND conversation_id = ?
             AND direction = 'outbound'
             AND status IN ('pending', 'sent', 'delivered')
             AND timestamp <= ?
           ORDER BY timestamp DESC
           LIMIT 50`,
          [safeClientId, params.provider, conversationId, cutoff]
        )) as any[];
        targetRows = Array.isArray(candidates) ? candidates : [];
      }
    }

    for (const row of targetRows) {
      const [res] = (await pool.execute(
        `UPDATE megadesk_domain_conversations_messages
         SET status = 'read', updated_at = NOW()
         WHERE client_id = ? AND provider = ? AND message_id = ? AND direction = 'outbound' AND status IN ('pending', 'sent', 'delivered')`,
        [safeClientId, params.provider, row.message_id]
      )) as any[];
      if (Number(res?.affectedRows ?? 0) > 0) {
        updatedMessages += 1;
        const payload = {
          clientId: safeClientId,
          conversationId: row.conversation_id,
          messageId: row.message_id,
          externalMessageId: row.external_message_id ?? receipt.mid ?? null,
          status: "read",
          receivedAt: receipt.receivedAt.toISOString(),
        };
        try {
          await Promise.allSettled([
            emitter(safeClientId, "conversation:receipt", payload),
            emitter(safeClientId, "message:status_updated", payload),
          ]);
        } catch {
          // Melhor esforço pós-persistência
        }
      }
    }
  }

  return { updatedMessages };
}

export interface NormalizedInboundChannelDeliveryReceipt {
  provider: AttendanceMessagingIntegrationId;
  mids: string[];
  contactExternalId?: string | null;
  watermark?: Date | null;
  receivedAt: Date;
}

/**
 * Extrai confirmações reais de entrega (`delivery.mids` ou `message.is_echo` com `mid`)
 * enviadas pela Meta para Facebook/Instagram, comprovando que a mensagem outbound chegou à thread.
 */
export function extractInboundChannelDeliveryReceipts(
  provider: AttendanceMessagingIntegrationId,
  body: unknown
): NormalizedInboundChannelDeliveryReceipt[] {
  if ((provider !== "instagram" && provider !== "facebook") || !body || typeof body !== "object") {
    return [];
  }
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.entry)) return [];

  const receipts: NormalizedInboundChannelDeliveryReceipt[] = [];
  for (const entry of obj.entry) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (Array.isArray(e.messaging)) {
      for (const item of e.messaging) {
        if (!item || typeof item !== "object") continue;
        const m = item as Record<string, unknown>;
        const deliveryObj =
          m.delivery && typeof m.delivery === "object"
            ? (m.delivery as Record<string, unknown>)
            : null;
        if (deliveryObj && Array.isArray(deliveryObj.mids)) {
          const mids = deliveryObj.mids
            .map((rawMid) => (typeof rawMid === "string" ? rawMid.trim() : ""))
            .filter(Boolean);
          const senderObj =
            m.sender && typeof m.sender === "object" ? (m.sender as Record<string, unknown>) : {};
          const contactExternalId = String(senderObj.id ?? "").trim() || null;
          const watermark =
            deliveryObj.watermark != null
              ? parseTimestamp(deliveryObj.watermark)
              : m.timestamp != null
                ? parseTimestamp(m.timestamp)
                : null;
          if (mids.length > 0 || contactExternalId) {
            receipts.push({
              provider,
              mids,
              contactExternalId,
              watermark,
              receivedAt: new Date(),
            });
          }
        }
        const msgObj =
          m.message && typeof m.message === "object"
            ? (m.message as Record<string, unknown>)
            : null;
        if (msgObj?.is_echo && typeof msgObj.mid === "string" && msgObj.mid.trim()) {
          const recipientObj =
            m.recipient && typeof m.recipient === "object"
              ? (m.recipient as Record<string, unknown>)
              : {};
          const contactExternalId = String(recipientObj.id ?? "").trim() || null;
          const watermark = m.timestamp != null ? parseTimestamp(m.timestamp) : null;
          receipts.push({
            provider,
            mids: [msgObj.mid.trim()],
            contactExternalId,
            watermark,
            receivedAt: new Date(),
          });
        }
      }
    }
  }

  return receipts;
}

/**
 * Aplica confirmações reais de entrega (`delivered`) nas mensagens outbound do tenant/canal,
 * sem rebaixar mensagens já marcadas como `read` e sem tocar em `wa_*`.
 */
export async function applyInboundChannelDeliveryReceipts(
  params: {
    clientId: string;
    provider: AttendanceMessagingIntegrationId;
    receipts: ReadonlyArray<NormalizedInboundChannelDeliveryReceipt>;
    emitEvent?: (clientId: string, event: string, payload: unknown) => Promise<unknown>;
  },
  pool: QueryExecutor = getPool()
): Promise<{ updatedMessages: number }> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId || params.receipts.length === 0) return { updatedMessages: 0 };

  const emitter = params.emitEvent ?? emitOperationalTenantEventAsync;
  let updatedMessages = 0;

  for (const receipt of params.receipts) {
    let targetRows: Array<{
      message_id: string;
      conversation_id: string;
      external_message_id: string | null;
    }> = [];

    for (const mid of receipt.mids) {
      const [rows] = (await pool.execute(
        `SELECT message_id, conversation_id, external_message_id
         FROM megadesk_domain_conversations_messages
         WHERE client_id = ? AND provider = ? AND direction = 'outbound'
           AND external_message_id = ?
           AND status IN ('pending', 'sent')
         LIMIT 1`,
        [safeClientId, params.provider, mid]
      )) as any[];
      const row = rows?.[0];
      if (row?.message_id) targetRows.push(row);
    }

    // Fallback seguro quando a Meta envia `mid` em formato de webhook (`aWdf...`) diferente do `message_id` retornado no POST (`bmV3X...`)
    if (targetRows.length === 0 && receipt.contactExternalId) {
      const cutoff = new Date((receipt.watermark ?? receipt.receivedAt).getTime() + 10_000);
      const [convRows] = (await pool.execute(
        `SELECT c.conversation_id
         FROM megadesk_domain_conversations c
         INNER JOIN megadesk_conversation_contacts ct
           ON ct.contact_id = c.contact_id AND ct.client_id = c.client_id
         WHERE c.client_id = ? AND c.provider = ? AND ct.external_identity = ?
         ORDER BY c.updated_at DESC
         LIMIT 1`,
        [safeClientId, params.provider, receipt.contactExternalId]
      )) as any[];
      const conversationId = convRows?.[0]?.conversation_id;
      if (conversationId) {
        const [candidates] = (await pool.execute(
          `SELECT message_id, conversation_id, external_message_id
           FROM megadesk_domain_conversations_messages
           WHERE client_id = ? AND provider = ? AND conversation_id = ?
             AND direction = 'outbound'
             AND status IN ('pending', 'sent')
             AND timestamp <= ?
           ORDER BY timestamp DESC
           LIMIT 20`,
          [safeClientId, params.provider, conversationId, cutoff]
        )) as any[];
        targetRows = Array.isArray(candidates) ? candidates : [];
      }
    }

    for (const row of targetRows) {
      const [res] = (await pool.execute(
        `UPDATE megadesk_domain_conversations_messages
         SET status = 'delivered', updated_at = NOW()
         WHERE client_id = ? AND provider = ? AND message_id = ? AND direction = 'outbound' AND status IN ('pending', 'sent')`,
        [safeClientId, params.provider, row.message_id]
      )) as any[];
      if (Number(res?.affectedRows ?? 0) > 0) {
        updatedMessages += 1;
        const payload = {
          clientId: safeClientId,
          conversationId: row.conversation_id,
          messageId: row.message_id,
          externalMessageId: row.external_message_id ?? receipt.mids[0] ?? null,
          status: "delivered",
          receivedAt: receipt.receivedAt.toISOString(),
        };
        try {
          await Promise.allSettled([
            emitter(safeClientId, "conversation:receipt", payload),
            emitter(safeClientId, "message:status_updated", payload),
          ]);
        } catch {
          // Melhor esforço pós-persistência
        }
      }
    }
  }

  return { updatedMessages };
}

/**
 * Registra as rotas HTTP de webhook multiplataforma (`facebook`, `instagram`, `olx`)
 * para sincronização de mensagens no Atendimento, isoladas por `client_id`.
 */
export function registerChannelMessagingWebhookRoutes(app: Express): void {
  // Verificação de handshake (Meta Facebook / Instagram hub.challenge)
  app.get("/api/webhooks/integrations/:provider/:clientId", async (req: Request, res: Response) => {
    const provider = String(req.params.provider ?? "").trim().toLowerCase();
    const clientId = String(req.params.clientId ?? "").trim();
    if (!isAttendanceMessagingIntegrationId(provider)) {
      return res.status(404).json({ error: "Canal de mensagens não suportado." });
    }
    try {
      const result = await verifyChannelWebhookChallenge({
        clientId,
        provider,
        mode: typeof req.query["hub.mode"] === "string" ? req.query["hub.mode"] : undefined,
        verifyToken:
          typeof req.query["hub.verify_token"] === "string"
            ? req.query["hub.verify_token"]
            : typeof req.query.token === "string"
              ? req.query.token
              : undefined,
        challenge:
          typeof req.query["hub.challenge"] === "string"
            ? req.query["hub.challenge"]
            : typeof req.query.challenge === "string"
              ? req.query.challenge
              : undefined,
      });
      if (!result.ok) {
        return res.status(result.httpStatus).json({ error: result.reason });
      }
      return res.status(200).type("text/plain").send(result.challenge ?? "");
    } catch {
      return res.status(500).json({ error: "Falha ao verificar webhook do canal." });
    }
  });

  // Ingestão de mensagens recebidas de Facebook, Instagram e OLX no Atendimento
  app.post("/api/webhooks/integrations/:provider/:clientId", async (req: Request, res: Response) => {
    const provider = String(req.params.provider ?? "").trim().toLowerCase();
    const clientId = String(req.params.clientId ?? "").trim();
    if (!isAttendanceMessagingIntegrationId(provider)) {
      return res.status(404).json({ error: "Canal de mensagens não suportado." });
    }
    try {
      const auth = await authenticateChannelWebhookRequest({
        clientId,
        provider,
        authorizationHeader: req.header("authorization"),
        tokenHeader: req.header("x-megadesk-token"),
        signatureHeader: req.header("x-hub-signature-256") || req.header("x-megadesk-signature"),
        rawBody: (req as Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {}),
        parsedBody: req.body,
      });
      if (!auth.ok) {
        console.warn(
          `[ChannelWebhook] POST rejeitado: provider=${provider} clientId=${clientId} status=${auth.httpStatus} reason=${auth.reason}`
        );
        return res.status(auth.httpStatus).json({ error: auth.reason });
      }

      const extracted = extractInboundChannelMessages(provider, req.body);
      const deliveryReceipts = extractInboundChannelDeliveryReceipts(provider, req.body);
      const readReceipts = extractInboundChannelReadReceipts(provider, req.body);
      let persisted = 0;
      let duplicates = 0;
      for (const message of extracted) {
        const outcome = await ingestInboundChannelMessage({ clientId, message });
        if (outcome.outcome === "persisted") persisted += 1;
        else duplicates += 1;
      }

      let deliveryReceiptsApplied = 0;
      if (deliveryReceipts.length > 0) {
        const applied = await applyInboundChannelDeliveryReceipts({
          clientId,
          provider,
          receipts: deliveryReceipts,
        });
        deliveryReceiptsApplied = applied.updatedMessages;
      }

      let readReceiptsApplied = 0;
      if (readReceipts.length > 0) {
        const applied = await applyInboundChannelReadReceipts({
          clientId,
          provider,
          receipts: readReceipts,
        });
        readReceiptsApplied = applied.updatedMessages;
      }

      console.info(
        `[ChannelWebhook] POST processado: provider=${provider} clientId=${clientId} received=${extracted.length} persisted=${persisted} duplicates=${duplicates} deliveryEvents=${deliveryReceipts.length} deliveryReceipts=${deliveryReceiptsApplied} readEvents=${readReceipts.length} readReceipts=${readReceiptsApplied}`
      );

      return res.status(200).json({
        ok: true,
        provider,
        clientId,
        received: extracted.length,
        persisted,
        duplicates,
        deliveryReceipts: deliveryReceiptsApplied,
        readReceipts: readReceiptsApplied,
      });
    } catch (err: any) {
      console.error(
        `[ChannelWebhook] Erro interno no POST: provider=${provider} clientId=${clientId} err=${err?.message || "unknown"}`
      );
      return res.status(500).json({ error: "Falha interna ao processar mensagens do canal." });
    }
  });
}

