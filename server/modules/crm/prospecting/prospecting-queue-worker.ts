import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolConnection } from "mysql2/promise";
import { getPool } from "../../../db";
import { evoGetStatus, evoSendPresence, evoSendText } from "../../../evolution/client";
import { getSession, instanceNameFor } from "../../../evolution/session-store";
import { executeOutboundAttempt } from "../../../conversation-outbound";
import { withPublicCodeRetry } from "../../../conversation-public-code";
import { emitOperationalTenantEventAsync } from "../../whatsapp/socket/whatsapp.socket";
import {
  contactPhoneStorageDigitsVariants,
  normalizeContactPhone,
} from "../../../../shared/contact-phone";
import {
  formatBrasiliaTimeLabel,
  refreshMessageGreetingForNow,
  resolveBrasiliaGreeting,
} from "./brasilia-greeting";

const BRASILIA_TZ = "America/Sao_Paulo";
const WORKER_INTERVAL_MS = 15_000;
const MAX_DAILY_LIMIT = 100;
/** Cooldown real por tenant entre disparos frios consecutivos (2 a 4 minutos). */
export const MIN_OUTREACH_COOLDOWN_SECONDS = 120;
export const MAX_OUTREACH_COOLDOWN_SECONDS = 240;

export function pickTenantOutreachCooldownSeconds(
  randomFn: () => number = Math.random
): number {
  const span = MAX_OUTREACH_COOLDOWN_SECONDS - MIN_OUTREACH_COOLDOWN_SECONDS;
  return MIN_OUTREACH_COOLDOWN_SECONDS + Math.floor(randomFn() * (span + 1));
}

export function computeHumanTypingDelayMs(
  messageText: string,
  randomFn: () => number = Math.random
): number {
  const chars = String(messageText || "").trim().length;
  // ~2.5s para textos curtos até ~5.5s para mensagens maiores, com leve variação orgânica
  const base = Math.min(5000, Math.max(2500, 1800 + chars * 16));
  const jitter = Math.floor(randomFn() * 700);
  return Math.min(5800, base + jitter);
}

/**
 * Resolve variações simples no formato {opção1|opção2} sem afetar variáveis nomeadas
 * ({saudacao}, {empresa}, {cidade}, {nicho}).
 */
export function resolveSimpleSpintax(
  text: string,
  randomFn: () => number = Math.random
): string {
  return String(text || "").replace(/\{([^{}]+\|[^{}]+)\}/g, (_match, group: string) => {
    const options = group
      .split("|")
      .map((item) => item.trim())
      .filter(Boolean);
    if (options.length === 0) return "";
    const idx = Math.min(options.length - 1, Math.floor(randomFn() * options.length));
    return options[idx];
  });
}

/**
 * Remove duplicação acidental de cidade causada quando o nome da empresa no Google Maps
 * já termina com "em Curitiba" e o template adiciona "em {cidade}".
 */
export function cleanDuplicatedCityPhrase(text: string): string {
  return String(text || "").replace(
    /\b(em\s+[\p{L}][\p{L}\s-]{1,40}?)(?:\s+\1)\b/giu,
    "$1"
  );
}

export interface BrasiliaDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0 = Sun ... 6 = Sat
  hour: number;
  minute: number;
  second: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getBrasiliaParts(date: Date): BrasiliaDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BRASILIA_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(byType.get("hour") ?? 0);
  return {
    year: Number(byType.get("year") ?? 1970),
    month: Number(byType.get("month") ?? 1),
    day: Number(byType.get("day") ?? 1),
    weekday: WEEKDAY_MAP[byType.get("weekday") ?? "Mon"] ?? 1,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(byType.get("minute") ?? 0),
    second: Number(byType.get("second") ?? 0),
  };
}

/**
 * Converte data/hora de Brasília (UTC-3 fixo no Brasil) para Date UTC.
 */
export function makeBrasiliaDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): Date {
  // America/Sao_Paulo é UTC-3 (sem horário de verão desde 2019)
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, second, 0));
}

export function parseWindowMinutes(
  hhmm: string | null | undefined,
  fallbackMinutes: number
): number {
  const raw = String(hhmm || "").trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!match) return fallbackMinutes;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isWithinBusinessWindow(
  date: Date,
  allowSaturdayMorning = false,
  windowStart = "08:30",
  windowEnd = "18:30"
): boolean {
  const p = getBrasiliaParts(date);
  const minutesOfDay = p.hour * 60 + p.minute;
  const openMin = parseWindowMinutes(windowStart, 8 * 60 + 30);
  const closeMin = Math.max(openMin + 15, parseWindowMinutes(windowEnd, 18 * 60 + 30));

  if (p.weekday >= 1 && p.weekday <= 5) {
    return minutesOfDay >= openMin && minutesOfDay <= closeMin;
  }

  if (allowSaturdayMorning && p.weekday === 6) {
    const satOpen = Math.max(openMin, 8 * 60 + 30);
    const satClose = Math.min(closeMin, 12 * 60);
    const effectiveSatOpen = satOpen <= satClose ? satOpen : openMin;
    const effectiveSatClose = satOpen <= satClose ? satClose : Math.min(closeMin, 12 * 60);
    return minutesOfDay >= effectiveSatOpen && minutesOfDay <= effectiveSatClose;
  }

  return false;
}

export function nextBusinessWindowStart(
  date: Date,
  allowSaturdayMorning = false,
  windowStart = "08:30",
  windowEnd = "18:30"
): Date {
  const p = getBrasiliaParts(date);
  const minutesOfDay = p.hour * 60 + p.minute;
  const openMin = parseWindowMinutes(windowStart, 8 * 60 + 30);
  const resumeMin = windowStart === "08:30" ? openMin + 5 : openMin;
  const resumeHour = Math.floor(resumeMin / 60);
  const resumeMinute = resumeMin % 60;
  const closeMin = Math.max(openMin + 15, parseWindowMinutes(windowEnd, 18 * 60 + 30));

  const isWorkday =
    (p.weekday >= 1 && p.weekday <= 5) ||
    (allowSaturdayMorning && p.weekday === 6);

  if (isWorkday && minutesOfDay < openMin && resumeMin <= closeMin) {
    return makeBrasiliaDate(p.year, p.month, p.day, resumeHour, resumeMinute, 0);
  }

  for (let offset = 1; offset <= 7; offset++) {
    const probe = new Date(date.getTime() + offset * 24 * 60 * 60 * 1000);
    const np = getBrasiliaParts(probe);
    const valid =
      (np.weekday >= 1 && np.weekday <= 5) ||
      (allowSaturdayMorning && np.weekday === 6);
    if (valid) {
      return makeBrasiliaDate(np.year, np.month, np.day, resumeHour, resumeMinute, 0);
    }
  }

  return makeBrasiliaDate(p.year, p.month, p.day + 1, resumeHour, resumeMinute, 0);
}

export function resolveGreetingForDate(
  date: Date
): "Bom dia" | "Boa tarde" | "Boa noite" {
  return resolveBrasiliaGreeting(date);
}

export function interpolateOutreachTemplate(
  template: string,
  vars: {
    empresa: string;
    cidade?: string | null;
    nicho?: string | null;
    consultor?: string | null;
    cargo?: string | null;
    scheduledAt: Date;
    randomFn?: () => number;
  }
): string {
  const saudacao = resolveGreetingForDate(vars.scheduledAt);
  const empresa = vars.empresa.trim() || "parceiro";
  const cidade = vars.cidade?.trim() || "sua região";
  const nicho = vars.nicho?.trim() || "seu segmento";
  const consultor = vars.consultor?.trim() || "";
  const cargo = vars.cargo?.trim() || "";

  const interpolated = template
    .replace(/\{saudacao\}/gi, saudacao)
    .replace(/\{empresa\}/gi, empresa)
    .replace(/\{cidade\}/gi, cidade)
    .replace(/\{nicho\}/gi, nicho)
    .replace(/\{consultor\}/gi, consultor)
    .replace(/\{cargo\}/gi, cargo);

  return cleanDuplicatedCityPhrase(
    resolveSimpleSpintax(interpolated, vars.randomFn)
  );
}

export function toMysqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

export function resolveCadenceDelayRange(params: {
  count: number;
  dailyLimit: number;
  windowStart?: string;
  windowEnd?: string;
  cadenceMode?: "distribute_window" | "moderate" | "conservative";
  minDelaySeconds?: number;
  maxDelaySeconds?: number;
}): { minDelaySeconds: number; maxDelaySeconds: number } {
  if (params.cadenceMode === "moderate") {
    return { minDelaySeconds: 60, maxDelaySeconds: 150 };
  }
  if (params.cadenceMode === "conservative") {
    return { minDelaySeconds: 180, maxDelaySeconds: 300 };
  }
  if (params.cadenceMode === "distribute_window") {
    const openMin = parseWindowMinutes(params.windowStart, 8 * 60 + 30);
    const closeMin = Math.max(openMin + 15, parseWindowMinutes(params.windowEnd, 18 * 60 + 30));
    const windowDurationSeconds = (closeMin - openMin) * 60;
    const perDayBatch = Math.max(1, Math.min(params.count, Math.max(1, params.dailyLimit)));
    const baseAvgSeconds =
      perDayBatch <= 1
        ? 90
        : Math.max(60, Math.floor(windowDurationSeconds / perDayBatch));
    const minDelay = Math.max(45, Math.floor(baseAvgSeconds * 0.8));
    const maxDelay = Math.max(minDelay + 10, Math.ceil(baseAvgSeconds * 1.2));
    return { minDelaySeconds: minDelay, maxDelaySeconds: maxDelay };
  }
  const minDelay = Math.max(45, params.minDelaySeconds ?? 60);
  const maxDelay = Math.max(minDelay, params.maxDelaySeconds ?? 150);
  return { minDelaySeconds: minDelay, maxDelaySeconds: maxDelay };
}

export function computeStaggeredScheduleDates(params: {
  count: number;
  startAt: Date;
  sentTodayCount: number;
  dailyLimit: number;
  minDelaySeconds: number;
  maxDelaySeconds: number;
  allowSaturdayMorning?: boolean;
  windowStart?: string;
  windowEnd?: string;
  cadenceMode?: "distribute_window" | "moderate" | "conservative";
  randomFn?: () => number;
}): Date[] {
  const randomFn = params.randomFn ?? Math.random;
  const allowSat = Boolean(params.allowSaturdayMorning);
  const windowStart = params.windowStart || "08:30";
  const windowEnd = params.windowEnd || "18:30";
  const limit = Math.max(1, Math.min(MAX_DAILY_LIMIT, params.dailyLimit));
  const { minDelaySeconds: minDelay, maxDelaySeconds: maxDelay } =
    resolveCadenceDelayRange({
      count: params.count,
      dailyLimit: limit,
      windowStart,
      windowEnd,
      cadenceMode: params.cadenceMode,
      minDelaySeconds: params.minDelaySeconds,
      maxDelaySeconds: params.maxDelaySeconds,
    });

  const schedule: Date[] = [];
  let cursor = isWithinBusinessWindow(params.startAt, allowSat, windowStart, windowEnd)
    ? new Date(params.startAt.getTime())
    : nextBusinessWindowStart(params.startAt, allowSat, windowStart, windowEnd);

  let currentDayKey = (() => {
    const p = getBrasiliaParts(cursor);
    return `${p.year}-${p.month}-${p.day}`;
  })();

  const startParts = getBrasiliaParts(params.startAt);
  const startDayKey = `${startParts.year}-${startParts.month}-${startParts.day}`;
  let daySentCount = currentDayKey === startDayKey ? params.sentTodayCount : 0;

  for (let i = 0; i < params.count; i++) {
    if (i > 0) {
      const jitterSeconds =
        minDelay + Math.floor(randomFn() * (maxDelay - minDelay + 1));
      cursor = new Date(cursor.getTime() + jitterSeconds * 1000);
    }

    if (!isWithinBusinessWindow(cursor, allowSat, windowStart, windowEnd)) {
      cursor = nextBusinessWindowStart(cursor, allowSat, windowStart, windowEnd);
    }

    let cursorParts = getBrasiliaParts(cursor);
    let cursorDayKey = `${cursorParts.year}-${cursorParts.month}-${cursorParts.day}`;
    if (cursorDayKey !== currentDayKey) {
      currentDayKey = cursorDayKey;
      daySentCount = currentDayKey === startDayKey ? params.sentTodayCount : 0;
    }

    if (daySentCount >= limit) {
      // Avança para o próximo dia útil no início da janela configurada
      const endOfDayProbe = makeBrasiliaDate(
        cursorParts.year,
        cursorParts.month,
        cursorParts.day,
        23,
        59,
        0
      );
      cursor = nextBusinessWindowStart(endOfDayProbe, allowSat, windowStart, windowEnd);
      cursorParts = getBrasiliaParts(cursor);
      currentDayKey = `${cursorParts.year}-${cursorParts.month}-${cursorParts.day}`;
      daySentCount = 0;
    }

    schedule.push(new Date(cursor.getTime()));
    daySentCount++;
  }

  return schedule;
}

export async function resolveConnectedEvolutionInstance(
  clientId: string
): Promise<string> {
  const session = await getSession(clientId);
  const instanceName = session?.instanceName || instanceNameFor(clientId);

  if (session?.status === "connected") {
    return instanceName;
  }

  try {
    const liveStatus = await evoGetStatus(instanceName);
    if (liveStatus === "connected") {
      return instanceName;
    }
  } catch {
    // fallback to error below
  }

  throw new Error(
    "Nenhuma instância WhatsApp conectada. Conecte o WhatsApp em Configurações > Conexões."
  );
}

interface PendingQueueRow {
  id: string;
  clientId: string;
  userId: string;
  leadId: string;
  companyName: string;
  phone: string;
  messageText: string;
  dailyLimit: number;
  windowStart?: string | null;
  windowEnd?: string | null;
  allowSaturdayMorning?: number | boolean | null;
  scheduledFor: string;
}

async function appendTagToLead(
  pool: Pool,
  clientId: string,
  leadId: string,
  newTag: string
): Promise<void> {
  const [rows] = (await pool.execute(
    `SELECT tags FROM megadesk_crm_clients WHERE client_id = ? AND crm_client_id = ? LIMIT 1`,
    [clientId, leadId]
  )) as [Array<{ tags: string }>, unknown];

  if (!rows?.length) return;
  const existing = String(rows[0].tags || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  if (!existing.some((t) => t.toLowerCase() === newTag.toLowerCase())) {
    existing.push(newTag);
  }

  await pool.execute(
    `UPDATE megadesk_crm_clients
     SET status = CASE WHEN status = 'ativo' THEN 'ativo' ELSE 'lead' END,
         tags = ?,
         last_interaction_at = NOW(),
         updated_at = NOW()
     WHERE client_id = ? AND crm_client_id = ?`,
    [existing.join(", "), clientId, leadId]
  );
}

export function resolveCanonicalOutreachPhone(rawPhone: string): {
  canonicalPhone: string;
  variants: string[];
} {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  const normalized = normalizeContactPhone(rawPhone);
  const canonicalPhone =
    normalized.status === "valid" && normalized.value ? normalized.value : digits;
  const variants = Array.from(
    new Set(
      [
        canonicalPhone,
        ...contactPhoneStorageDigitsVariants(rawPhone),
        digits,
      ].filter(Boolean)
    )
  );
  return { canonicalPhone, variants: variants.length ? variants : [canonicalPhone].filter(Boolean) };
}

export async function ensureOutreachConversation(
  pool: Pool,
  params: {
    clientId: string;
    crmClientId: string;
    customerName: string;
    phone: string;
    integrationId: string;
    userId: string;
  }
): Promise<{ conversationId: string; contactId: string; canonicalPhone: string; isNew: boolean }> {
  const { canonicalPhone, variants: phoneVariants } = resolveCanonicalOutreachPhone(params.phone);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // 1. Reaproveitar contato existente do tenant por qualquer variante canônica (8/9 dígitos + DDI 55)
    const variantPlaceholders = phoneVariants.map(() => "?").join(", ");
    const [existingContacts] = (await connection.execute(
      `SELECT contact_id AS contactId, external_identity AS externalIdentity, canonical_phone AS canonicalPhone
       FROM megadesk_conversation_contacts
       WHERE client_id = ? AND channel = 'whatsapp' AND provider = 'evolution'
         AND (external_identity IN (${variantPlaceholders}) OR canonical_phone IN (${variantPlaceholders}))
       ORDER BY
         CASE WHEN external_identity = ? THEN 0 WHEN canonical_phone = ? THEN 1 ELSE 2 END,
         created_at ASC
       FOR UPDATE`,
      [
        params.clientId,
        ...phoneVariants,
        ...phoneVariants,
        canonicalPhone,
        canonicalPhone,
      ]
    )) as [Array<{ contactId: string; externalIdentity: string; canonicalPhone: string }>, unknown];

    let contactId: string;
    const allContactIds: string[] = [];

    if (existingContacts && existingContacts.length > 0) {
      contactId = existingContacts[0].contactId;
      for (const row of existingContacts) {
        if (row.contactId) allContactIds.push(row.contactId);
      }
      await connection.execute(
        `UPDATE megadesk_conversation_contacts
         SET crm_client_id = COALESCE(crm_client_id, ?),
             display_name = CASE
               WHEN (display_name IS NULL OR TRIM(display_name) = '' OR display_name = canonical_phone OR display_name = external_identity OR display_name = CONCAT('+', canonical_phone) OR display_name = 'Contato sem nome') AND ? <> ''
               THEN ?
               ELSE display_name
             END
         WHERE client_id = ? AND contact_id = ?`,
        [params.crmClientId, params.customerName, params.customerName, params.clientId, contactId]
      );
    } else {
      const newContactId = `contact-${randomUUID()}`;
      await connection.execute(
        `INSERT INTO megadesk_conversation_contacts
         (contact_id, client_id, display_name, canonical_phone, channel, provider, external_identity, crm_client_id)
         VALUES (?, ?, ?, ?, 'whatsapp', 'evolution', ?, ?)
         ON DUPLICATE KEY UPDATE
           display_name = CASE
             WHEN (display_name = canonical_phone OR display_name = external_identity) AND VALUES(display_name) <> '' THEN VALUES(display_name)
             ELSE display_name
           END,
           crm_client_id = COALESCE(VALUES(crm_client_id), crm_client_id)`,
        [
          newContactId,
          params.clientId,
          params.customerName,
          canonicalPhone,
          canonicalPhone,
          params.crmClientId,
        ]
      );
      const [contactRows] = (await connection.execute(
        `SELECT contact_id AS contactId
         FROM megadesk_conversation_contacts
         WHERE client_id = ? AND channel = 'whatsapp' AND provider = 'evolution' AND external_identity = ?
         LIMIT 1 FOR UPDATE`,
        [params.clientId, canonicalPhone]
      )) as [Array<{ contactId: string }>, unknown];
      contactId = contactRows[0].contactId;
      allContactIds.push(contactId);
    }

    const activeKey = createHash("sha256")
      .update(`${params.clientId}\0evolution\0${params.integrationId}\0${contactId}`)
      .digest("hex");

    const contactPlaceholders = allContactIds.map(() => "?").join(", ");
    const [activeRows] = (await connection.execute(
      `SELECT conversation_id AS conversationId, status, assigned_user_id AS assignedUserId
       FROM megadesk_domain_conversations
       WHERE client_id = ? AND (status IN ('open','bot','in_progress','waiting_human') OR status = 'pending')
         AND (
           active_key = ?
           OR contact_id IN (${contactPlaceholders})
           OR phone IN (${variantPlaceholders})
         )
       ORDER BY CASE WHEN origin = 'prospeccao_b2b' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 1 FOR UPDATE`,
      [params.clientId, activeKey, ...allContactIds, ...phoneVariants]
    )) as [Array<{ conversationId: string; status: string; assignedUserId: string | null }>, unknown];

    if (activeRows.length > 0) {
      const existingConv = activeRows[0];
      await connection.execute(
        `UPDATE megadesk_domain_conversations
         SET crm_client_id = COALESCE(crm_client_id, ?),
             phone = ?,
             origin = CASE
               WHEN assigned_user_id IS NULL OR assigned_user_id = 'bot_system' THEN 'prospeccao_b2b'
               ELSE origin
             END,
             updated_at = NOW()
         WHERE conversation_id = ? AND client_id = ?`,
        [params.crmClientId, canonicalPhone, existingConv.conversationId, params.clientId]
      );
      await connection.commit();
      return { conversationId: existingConv.conversationId, contactId, canonicalPhone, isNew: false };
    }

    const conversationId = `conv-${randomUUID()}`;
    await withPublicCodeRetry(async (publicCode) => {
      await connection.execute(
        `INSERT INTO megadesk_domain_conversations
         (conversation_id, client_id, crm_client_id, public_code, contact_id, origin, channel, provider,
          integration_id, active_key, customer_name, phone, company, status, last_message, time_label, messages_json,
          assigned_user_id, assigned_user_name, ia_active, bot_suspended_at, opened_at)
         VALUES (?, ?, ?, ?, ?, 'prospeccao_b2b', 'whatsapp', 'evolution', ?, ?, ?, ?, ?, 'bot', '', '', '[]', 'bot_system', 'Prospecção B2B', 1, NULL, NOW())`,
        [
          conversationId,
          params.clientId,
          params.crmClientId,
          publicCode,
          contactId,
          params.integrationId,
          activeKey,
          params.customerName,
          canonicalPhone,
          params.customerName,
        ]
      );
      return publicCode;
    });

    await connection.execute(
      `INSERT INTO megadesk_conversation_events
       (event_id, client_id, conversation_id, event_type, operator_user_id, anchor_message_id, timeline_anchor_kind, metadata_json)
       VALUES (?, ?, ?, 'created_outbound', ?, NULL, 'before_first', ?)`,
      [
        `event-${randomUUID()}`,
        params.clientId,
        conversationId,
        params.userId,
        JSON.stringify({ origin: "prospeccao_b2b" }),
      ]
    );

    await connection.commit();
    return { conversationId, contactId, canonicalPhone, isNew: true };
  } catch (err) {
    await connection.rollback().catch(() => {});
    throw err;
  } finally {
    connection.release();
  }
}

export async function processPendingProspectingQueueOnce(
  poolOverride?: Pool,
  nowOverride?: Date
): Promise<{ sent: number; skipped: number; deferred: number; failed: number }> {
  const pool = poolOverride ?? getPool();
  const now = nowOverride ?? new Date();
  const stats = { sent: 0, skipped: 0, deferred: 0, failed: 0 };

  const [pendingRows] = (await pool.execute(
    `SELECT
       id,
       client_id AS clientId,
       user_id AS userId,
       lead_id AS leadId,
       company_name AS companyName,
       phone,
       message_text AS messageText,
       daily_limit AS dailyLimit,
       window_start AS windowStart,
       window_end AS windowEnd,
       allow_saturday_morning AS allowSaturdayMorning,
       scheduled_for AS scheduledFor
     FROM megadesk_crm_prospecting_queue
     WHERE status = 'pending'
       AND scheduled_for <= ?
     ORDER BY scheduled_for ASC, created_at ASC
     LIMIT 10`,
    [toMysqlTimestamp(now)]
  )) as [PendingQueueRow[], unknown];

  if (!pendingRows || pendingRows.length === 0) {
    return stats;
  }

  const sentInThisTickByTenant = new Map<string, Date>();

  for (const item of pendingRows) {
    const itemWindowStart = item.windowStart || "08:30";
    const itemWindowEnd = item.windowEnd || "18:30";
    const itemAllowSat = Boolean(item.allowSaturdayMorning);

    // 1. Janela personalizada da campanha (padrão 08:30–18:30 Brasília, seg–sex)
    if (!isWithinBusinessWindow(now, itemAllowSat, itemWindowStart, itemWindowEnd)) {
      const nextSlot = nextBusinessWindowStart(now, itemAllowSat, itemWindowStart, itemWindowEnd);
      await pool.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET scheduled_for = ?
         WHERE id = ? AND client_id = ? AND status = 'pending'`,
        [toMysqlTimestamp(nextSlot), item.id, item.clientId]
      );
      stats.deferred++;
      continue;
    }

    // 2. Limite diário + cooldown mínimo real (2 a 4 minutos) por tenant contra rajadas
    const p = getBrasiliaParts(now);
    const dayStartUtc = makeBrasiliaDate(p.year, p.month, p.day, 0, 0, 0);
    const [countRows] = (await pool.execute(
      `SELECT COUNT(*) AS sentToday, MAX(sent_at) AS lastSentAt
       FROM megadesk_crm_prospecting_queue
       WHERE client_id = ?
         AND status = 'sent'
         AND sent_at >= ?`,
      [item.clientId, toMysqlTimestamp(dayStartUtc)]
    )) as [Array<{ sentToday: number; lastSentAt?: Date | string | null }>, unknown];

    const sentToday = Number(countRows?.[0]?.sentToday ?? 0);
    const effectiveLimit = Math.min(MAX_DAILY_LIMIT, Math.max(1, item.dailyLimit || 40));
    if (sentToday >= effectiveLimit) {
      const nextDay = nextBusinessWindowStart(
        makeBrasiliaDate(p.year, p.month, p.day, 23, 59, 0),
        itemAllowSat,
        itemWindowStart,
        itemWindowEnd
      );
      await pool.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET scheduled_for = ?
         WHERE id = ? AND client_id = ? AND status = 'pending'`,
        [toMysqlTimestamp(nextDay), item.id, item.clientId]
      );
      stats.deferred++;
      continue;
    }

    // Trava real de intervalo (2 a 4 min): impede rajadas de 1s quando vários itens vencem juntos
    const dbLastSentRaw = countRows?.[0]?.lastSentAt;
    const dbLastSentDate =
      dbLastSentRaw instanceof Date
        ? dbLastSentRaw
        : typeof dbLastSentRaw === "string" && dbLastSentRaw.trim()
          ? new Date(dbLastSentRaw.includes("T") ? dbLastSentRaw : `${dbLastSentRaw.replace(" ", "T")}Z`)
          : null;
    const tickLastSentDate = sentInThisTickByTenant.get(item.clientId) ?? null;
    const effectiveLastSent =
      tickLastSentDate && dbLastSentDate
        ? tickLastSentDate.getTime() >= dbLastSentDate.getTime()
          ? tickLastSentDate
          : dbLastSentDate
        : tickLastSentDate || dbLastSentDate;

    if (effectiveLastSent && !Number.isNaN(effectiveLastSent.getTime())) {
      const elapsedSeconds = (now.getTime() - effectiveLastSent.getTime()) / 1000;
      if (tickLastSentDate || elapsedSeconds < MIN_OUTREACH_COOLDOWN_SECONDS) {
        const cooldownSec = pickTenantOutreachCooldownSeconds();
        const candidateNext = new Date(
          Math.max(now.getTime(), effectiveLastSent.getTime()) + cooldownSec * 1000
        );
        const safeNext = isWithinBusinessWindow(
          candidateNext,
          itemAllowSat,
          itemWindowStart,
          itemWindowEnd
        )
          ? candidateNext
          : nextBusinessWindowStart(candidateNext, itemAllowSat, itemWindowStart, itemWindowEnd);
        await pool.execute(
          `UPDATE megadesk_crm_prospecting_queue
           SET scheduled_for = ?
           WHERE id = ? AND client_id = ? AND status = 'pending'`,
          [toMysqlTimestamp(safeNext), item.id, item.clientId]
        );
        // Atualiza cursor em memória para escalonar demais itens pendentes do mesmo tenant
        sentInThisTickByTenant.set(item.clientId, safeNext);
        stats.deferred++;
        continue;
      }
    }

    // 3. Trava anti-duplicidade (30 dias para mesmo telefone no tenant)
    const suffix8 = item.phone.replace(/\D/g, "").slice(-8);
    if (suffix8) {
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const [dupRows] = (await pool.execute(
        `SELECT id FROM megadesk_crm_prospecting_queue
         WHERE client_id = ?
           AND status = 'sent'
           AND sent_at >= ?
           AND RIGHT(phone, 8) = ?
           AND id <> ?
         LIMIT 1`,
        [item.clientId, toMysqlTimestamp(thirtyDaysAgo), suffix8, item.id]
      )) as [Array<{ id: string }>, unknown];

      if (dupRows.length > 0) {
        await pool.execute(
          `UPDATE megadesk_crm_prospecting_queue
           SET status = 'skipped', error_message = ?
           WHERE id = ? AND client_id = ? AND status = 'pending'`,
          ["Contato já abordado nos últimos 30 dias.", item.id, item.clientId]
        );
        stats.skipped++;
        continue;
      }
    }

    // 4. Instância conectada do tenant
    let instanceName: string;
    try {
      instanceName = await resolveConnectedEvolutionInstance(item.clientId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "WhatsApp desconectado.";
      const retryAt = new Date(now.getTime() + 5 * 60 * 1000);
      await pool.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET scheduled_for = ?, error_message = ?
         WHERE id = ? AND client_id = ? AND status = 'pending'`,
        [toMysqlTimestamp(retryAt), msg, item.id, item.clientId]
      );
      stats.deferred++;
      continue;
    }

    // 5. Envio real + persistência na timeline do Atendimento + atualização do Lead
    try {
      const { conversationId, canonicalPhone, isNew } = await ensureOutreachConversation(pool, {
        clientId: item.clientId,
        crmClientId: item.leadId,
        customerName: item.companyName,
        phone: item.phone,
        integrationId: instanceName,
        userId: item.userId,
      });

      let autoGreeting = true;
      try {
        const [profileRows] = (await pool.execute(
          `SELECT auto_greeting AS autoGreeting
           FROM megadesk_crm_prospecting_ai_profiles
           WHERE client_id = ?
           LIMIT 1`,
          [item.clientId]
        )) as [Array<{ autoGreeting?: number | boolean | null }>, unknown];
        if (profileRows?.[0]?.autoGreeting !== undefined && profileRows[0].autoGreeting !== null) {
          autoGreeting = Boolean(profileRows[0].autoGreeting);
        }
      } catch {
        // Retrocompatibilidade caso a coluna ainda não exista em testes mockados
      }

      const finalMessageText = cleanDuplicatedCityPhrase(
        resolveSimpleSpintax(
          refreshMessageGreetingForNow(item.messageText, now, autoGreeting)
        )
      );
      const timeLabel = formatBrasiliaTimeLabel(now);
      const messageId = `msg-${randomUUID()}`;
      const attemptId = `prospect-${item.id}`;

      // Simulação de presença humana ("digitando...") antes do envio real
      const typingDelayMs = computeHumanTypingDelayMs(finalMessageText);
      try {
        await evoSendPresence(instanceName, canonicalPhone, "composing", typingDelayMs);
      } catch {
        // Best-effort: nunca impede o envio caso a instância não suporte presence
      }
      if (process.env.NODE_ENV !== "test") {
        await new Promise((resolve) => setTimeout(resolve, typingDelayMs));
      }

      const sent = await executeOutboundAttempt(
        pool,
        {
          messageId,
          clientAttemptId: attemptId,
          conversationId,
          clientId: item.clientId,
          provider: "evolution",
          integrationId: instanceName,
          recipient: canonicalPhone,
          messageType: "text",
          sender: "agent",
          senderUserId: item.userId,
          senderNameSnapshot: "Prospecção B2B",
          text: finalMessageText,
          timestamp: now,
          legacyMessage: {
            from: "agent",
            text: finalMessageText,
            time: timeLabel,
            timestamp: now.toISOString(),
            agentName: "Prospecção B2B",
          },
          replyToMessageId: null,
        },
        () => evoSendText(instanceName, canonicalPhone, finalMessageText)
      );

      await pool.execute(
        `UPDATE megadesk_domain_conversations
         SET last_message = ?,
             time_label = ?,
             phone = ?,
             updated_at = NOW()
         WHERE conversation_id = ? AND client_id = ?`,
        [
          finalMessageText,
          timeLabel,
          canonicalPhone,
          conversationId,
          item.clientId,
        ]
      );

      await pool.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET status = 'sent', sent_at = NOW(), error_message = NULL
         WHERE id = ? AND client_id = ?`,
        [item.id, item.clientId]
      );

      await appendTagToLead(pool, item.clientId, item.leadId, "etapa:em_qualificacao");

      await emitOperationalTenantEventAsync(
        item.clientId,
        isNew ? "conversation:new" : "conversation:message",
        {
          clientId: item.clientId,
          conversationId,
          messageId: sent.messageId,
          origin: "prospeccao_b2b",
        }
      ).catch(() => {});

      sentInThisTickByTenant.set(item.clientId, now);
      stats.sent++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Erro desconhecido ao enviar mensagem.";
      await pool.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET status = 'failed', error_message = ?
         WHERE id = ? AND client_id = ?`,
        [errMsg.slice(0, 500), item.id, item.clientId]
      );
      stats.failed++;
    }
  }

  return stats;
}

let workerTimer: NodeJS.Timeout | null = null;
let isTickRunning = false;

export function startProspectingQueueWorker(): void {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    if (isTickRunning) return;
    isTickRunning = true;
    void processPendingProspectingQueueOnce()
      .catch((err) => {
        console.error("[ProspectingQueueWorker] Tick error:", err?.message || err);
      })
      .finally(() => {
        isTickRunning = false;
      });
  }, WORKER_INTERVAL_MS);
  if (typeof workerTimer.unref === "function") {
    workerTimer.unref();
  }
  console.log("[ProspectingQueueWorker] Worker de fila B2B iniciado (15s).");
}

export function stopProspectingQueueWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
    console.log("[ProspectingQueueWorker] Worker de fila B2B encerrado.");
  }
}

