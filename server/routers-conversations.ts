import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { contactPhoneStorageDigitsVariants, normalizeContactPhone, sameContactPhone } from "../shared/contact-phone";
import { z } from "zod";
import { router, megadeskProcedure, isDuplicateMarkAsReadInWindow, recordMarkAsReadExecution } from "./_core/trpc";
import { getPool } from "./db";
import { suggestCrmClientsForContact } from "./modules/crm/client-channels";
import { readConversationHistory } from "./conversation-legacy-history";
import { isSafeConversationMediaMime, publicConversationMediaMetadata, safeConversationMediaFileName } from "./conversation-media-storage";
import { normalizeProviderMessageReference } from "./conversation-provider-reference";
import { executeConversationMessageEdit } from "./conversation-message-edit";
import { evoUpdateMessage } from "./evolution/client";
import { instanceNameFor } from "./evolution/session-store";
import { emitOperationalTenantEventAsync } from "./modules/whatsapp/socket/whatsapp.socket";
import {
  sanitizeContactAvatarUrl,
  scheduleMissingContactAvatarsHydration,
} from "./contact-avatar";
import {
  createConversationInternalNote,
  listConversationInternalNotes,
} from "./conversation-internal-notes";

const id = z.string().min(1).max(80);
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inv\u00e1lida.");

const listInput = z.object({
  viewMode: z.enum(["all", "mine", "waiting", "bot"]).default("all"),
  status: z.enum(["active", "closed"]).default("active"),
  search: z.string().trim().max(120).default(""),
  dateFrom: calendarDate.optional(),
  dateTo: calendarDate.optional(),
  limit: z.number().int().min(1).max(100).default(30),
  offset: z.number().int().min(0).default(0),
}).superRefine((input, issue) => {
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo) {
    issue.addIssue({ code: "custom", path: ["dateTo"], message: "A data final deve ser igual ou posterior \u00e0 inicial." });
  }
});

const CONVERSATION_ROLES = new Set(["admin", "manager", "agent"]);

export function requireConversationAccess(ctx: { operationalUserRole?: string; operationalPermissions?: string[] }, permission = "conversations") {
  if (!ctx.operationalUserRole || !CONVERSATION_ROLES.has(ctx.operationalUserRole)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Operador sem acesso a Conversas." });
  }
  if (ctx.operationalPermissions && !ctx.operationalPermissions.includes(permission)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Operador sem acesso a Conversas." });
  }
}

async function attendanceEvent(connection: any, tenantId: string, conversationId: string, eventType: string,
  operatorUserId: string | null, metadata: Record<string, string> = {}) {
  // Capture the anchor within the same lifecycle transaction. The query accepts
  // no caller-provided message ID and is scoped to both tenant and conversation.
  const [messages] = await connection.execute(
    `SELECT message_id FROM megadesk_domain_conversations_messages
     WHERE client_id = ? AND conversation_id = ?
     ORDER BY timestamp DESC, message_id DESC LIMIT 1`,
    [tenantId, conversationId],
  ) as any[];
  const anchorMessageId = typeof messages[0]?.message_id === "string" ? messages[0].message_id : null;
  const timelineAnchorKind = anchorMessageId ? "message" : "before_first";

  return connection.execute(
    `INSERT INTO megadesk_conversation_events
     (event_id, client_id, conversation_id, event_type, operator_user_id, anchor_message_id, timeline_anchor_kind, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [`event-${randomUUID()}`, tenantId, conversationId, eventType, operatorUserId, anchorMessageId, timelineAnchorKind, JSON.stringify(metadata)],
  );
}

function eventMetadataValue(path: string) {
  const safeMetadata = "CASE WHEN JSON_VALID(e.metadata_json) THEN e.metadata_json ELSE '{}' END";
  return `NULLIF(JSON_UNQUOTE(JSON_EXTRACT(${safeMetadata}, '${path}')), '')`;
}

type ConversationEventRow = {
  id: string;
  eventType: string;
  operatorUserId: string | null;
  timestamp: string;
  anchorMessageId: string | null;
  timelineAnchorKind: "message" | "before_first" | null;
  actorName: string | null;
  fromUserName: string | null;
  toUserName: string | null;
};

async function conversationEvents(connection: { execute: (sql: string, values: unknown[]) => Promise<any> }, tenantId: string,
  conversationId: string, limit = 200) {
  const targetUserId = eventMetadataValue("$.toUserId");
  const fromUserId = eventMetadataValue("$.fromUserId");
  const [rows] = await connection.execute(
    `SELECT e.event_id AS id, e.event_type AS eventType, e.operator_user_id AS operatorUserId,
       e.created_at AS timestamp, e.anchor_message_id AS anchorMessageId,
       e.timeline_anchor_kind AS timelineAnchorKind,
      NULLIF(TRIM(actor.name), '') AS actorName,
      NULLIF(TRIM(source.name), '') AS fromUserName,
      NULLIF(TRIM(target.name), '') AS toUserName
     FROM megadesk_conversation_events e
     LEFT JOIN megadesk_domain_client_users actor
       ON actor.client_id = e.client_id AND actor.user_id = e.operator_user_id
     LEFT JOIN megadesk_domain_client_users source
       ON source.client_id = e.client_id AND source.user_id = ${fromUserId}
     LEFT JOIN megadesk_domain_client_users target
       ON target.client_id = e.client_id AND target.user_id = ${targetUserId}
     WHERE e.client_id = ? AND e.conversation_id = ?
     ORDER BY e.created_at ASC, e.event_id ASC LIMIT ${limit}`,
    [tenantId, conversationId],
  ) as any[];
  return rows as ConversationEventRow[];
}

export function normalizedMessage(row: Record<string, any>) {
  let media: Record<string, unknown> = {};
  if (typeof row.mediaReference === "string" && row.mediaReference) {
    try { media = JSON.parse(row.mediaReference); } catch { media = {}; }
  }
  const publicMedia = publicConversationMediaMetadata(media, row.id);
  const providerReference = normalizeProviderMessageReference(row.providerMessageReference);
  const providerBackedMedia = providerReference && ["image", "audio", "video", "document", "sticker"].includes(row.type)
    ? {
      ...(isSafeConversationMediaMime(media.mimeType) ? { mimeType: media.mimeType.toLowerCase() } : {}),
      ...(safeConversationMediaFileName(media.fileName) ? { fileName: safeConversationMediaFileName(media.fileName) } : {}),
      mediaReference: { storage: "private", messageId: row.id },
    }
    : null;
  const replyTo = typeof row.replyToMessageId === "string" && row.replyToMessageId
    ? {
      messageId: row.replyToMessageId,
      senderName: row.replySenderName ?? null,
      sender: row.replySender ?? null,
      direction: row.replyDirection ?? null,
      type: row.replyType ?? null,
      textPreview: String(row.replyText ?? "").trim().slice(0, 180),
      mediaLabel: row.replyMediaLabel ?? null,
      available: Boolean(row.replyMessageId),
    }
    : null;
  const { replyMessageId: _replyMessageId, replySenderName: _replySenderName, replySender: _replySender,
    replyDirection: _replyDirection, replyType: _replyType, replyText: _replyText, replyMediaLabel: _replyMediaLabel,
    mediaReference: _unsafeMediaReference, providerMessageReference: _providerMessageReference,
    ...message } = row;
  if (publicMedia || providerBackedMedia) {
    const { mediaReference, ...metadata } = publicMedia ?? providerBackedMedia!;
    return { ...message, ...metadata, mediaReference, replyTo };
  }
  const contact = media && typeof media.contact === "object" && media.contact !== null ? { contact: media.contact } : {};
  return { ...message, ...contact, mediaReference: null, replyTo };
}

/** HTTP media routes use the same module policy as the tRPC conversation API. */
export function hasConversationAccess(ctx: { operationalUserRole?: string; operationalPermissions?: string[] }, permission = "conversations") {
  try {
    requireConversationAccess(ctx, permission);
    return true;
  } catch {
    return false;
  }
}

async function eligibleUser(tenantId: string, userId: string) {
  const [rows] = await getPool().execute(
    `SELECT user_id, name FROM megadesk_domain_client_users
     WHERE client_id = ? AND user_id = ? AND status = 'active' AND role IN ('admin','manager','agent')
       AND JSON_CONTAINS(permissions_json, JSON_QUOTE('conversations')) LIMIT 1`,
    [tenantId, userId],
  ) as any[];
  if (!rows.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Usuário indisponível para atribuição." });
  return rows[0] as { user_id: string; name: string };
}

export const conversationsRouter = router({
  companyCandidates: megadeskProcedure.input(z.object({
    search: z.string().trim().max(120).default(""),
    limit: z.number().int().min(1).max(25).default(10),
    offset: z.number().int().min(0).default(0),
  })).query(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const trimmed = input.search.trim();
    if (trimmed.length < 2) return { items: [], hasMore: false };
    const search = `%${trimmed}%`;
    const digits = trimmed.replace(/\D/g, "");
    const digitSearch = `%${digits}%`;
    const [rows] = await getPool().execute(
      `SELECT crm_client_id AS id, company_name AS name, responsible_name AS responsibleName,
              cpf_cnpj AS document, customer_type AS customerType, phone, whatsapp
       FROM megadesk_crm_clients
       WHERE client_id = ? AND lifecycle_state = 'active'
         AND (? = '%%' OR company_name LIKE ? OR responsible_name LIKE ? OR cpf_cnpj LIKE ?
           OR (? <> '%%' AND (phone LIKE ? OR whatsapp LIKE ?)))
       ORDER BY company_name, crm_client_id LIMIT ${input.limit} OFFSET ${input.offset}`,
      [ctx.tenantId, search, search, search, search, digitSearch, digitSearch, digitSearch],
    ) as any[];
    return { items: rows, hasMore: rows.length === input.limit };
  }),
  phoneCandidates: megadeskProcedure.input(z.object({ phone: z.string().max(40) }).strict())
    .query(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const normalized = normalizeContactPhone(input.phone);
      if (normalized.status !== "valid") return { items: [] };
      const [rows] = await getPool().execute(
        `SELECT crm_client_id AS id, company_name AS name, responsible_name AS responsibleName,
                cpf_cnpj AS document, customer_type AS customerType, phone, whatsapp
         FROM megadesk_crm_clients
         WHERE client_id = ? AND lifecycle_state = 'active' AND (phone = ? OR whatsapp = ?)
         ORDER BY company_name, crm_client_id LIMIT 25`,
        [ctx.tenantId, normalized.value, normalized.value],
      ) as any[];
      return { items: rows };
    }),
  suggestedClients: megadeskProcedure
    .input(z.object({
      phone: z.string().max(80).optional(),
      contactName: z.string().max(180).optional(),
      channel: z.string().max(40).optional(),
    }).strict())
    .query(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const items = await suggestCrmClientsForContact(
        {
          clientId: ctx.tenantId,
          phone: input.phone,
          contactName: input.contactName,
          channel: input.channel,
        },
        getPool()
      );
      return { items };
    }),
  list: megadeskProcedure.input(listInput).query(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const eligibleOwner = `EXISTS (SELECT 1 FROM megadesk_domain_client_users u
      WHERE u.client_id = c.client_id AND u.user_id = c.assigned_user_id AND u.status = 'active'
        AND u.role IN ('admin','manager','agent')
        AND JSON_CONTAINS(u.permissions_json, JSON_QUOTE('conversations')))`;
    const activeCondition = input.viewMode === "bot"
      ? "c.status = 'bot'"
      : input.viewMode === "waiting"
        ? "((c.status IN ('bot', 'waiting_human') AND (c.assigned_user_id IS NULL OR c.assigned_user_id = 'bot_system')) OR (c.status = 'open' AND c.assigned_user_id IS NULL))"
        : input.viewMode === "mine"
          ? `c.status = 'open' AND c.assigned_user_id IS NOT NULL AND ${eligibleOwner}`
          : `((c.status = 'open' AND c.assigned_user_id IS NOT NULL AND ${eligibleOwner}) OR (c.status = 'open' AND c.assigned_user_id IS NULL))`;
    const conditions = ["c.client_id = ?", input.status === "closed" ? "c.status = 'closed'" : activeCondition];
    const values: unknown[] = [ctx.tenantId];
    if (input.status === "active" && input.viewMode === "mine") { conditions.push("c.assigned_user_id = ?"); values.push(ctx.operationalUserId); }
    if (input.search) {
      const textSearch = `%${input.search}%`;
      const searchConditions = [
        "UPPER(c.public_code) = UPPER(?)",
        "c.customer_name LIKE ?",
        "contact.display_name LIKE ?",
        "c.company LIKE ?",
        "contact.company_text LIKE ?",
        "crm.company_name LIKE ?",
        "crm.responsible_name LIKE ?",
      ];
      const searchValues: unknown[] = [input.search, textSearch, textSearch, textSearch, textSearch, textSearch, textSearch];
      const phoneVariants = contactPhoneStorageDigitsVariants(input.search);
      if (phoneVariants.length) {
        const placeholders = phoneVariants.map(() => "?").join(", ");
        const digitsOnly = (column: string) => `REGEXP_REPLACE(COALESCE(${column}, ''), '[^0-9]', '') IN (${placeholders})`;
        searchConditions.push(digitsOnly("c.phone"), digitsOnly("contact.canonical_phone"), digitsOnly("crm.phone"), digitsOnly("crm.whatsapp"));
        searchValues.push(...phoneVariants, ...phoneVariants, ...phoneVariants, ...phoneVariants);
      }
      conditions.push(`(${searchConditions.join(" OR ")})`);
      values.push(...searchValues);
    }
    // As datas chegam como dias de calend\u00e1rio locais (YYYY-MM-DD). A compara\u00e7\u00e3o \u00e9
    // inclusiva no in\u00edcio e exclusiva no dia seguinte, sem convers\u00e3o UTC no servidor.
    const attendanceStartedAt = "COALESCE(c.opened_at, c.created_at)";
    if (input.dateFrom) {
      conditions.push(`${attendanceStartedAt} >= CAST(? AS DATETIME)`);
      values.push(`${input.dateFrom} 00:00:00`);
    }
    if (input.dateTo) {
      conditions.push(`${attendanceStartedAt} < DATE_ADD(CAST(? AS DATETIME), INTERVAL 1 DAY)`);
      values.push(`${input.dateTo} 00:00:00`);
    }
    const [rows] = await getPool().execute(
      `SELECT c.conversation_id AS id, c.public_code AS publicCode, c.contact_id AS contactId,
        COALESCE(NULLIF(TRIM(contact.display_name), ''), NULLIF(TRIM(c.customer_name), ''),
          NULLIF(TRIM(crm.responsible_name), ''), crm.company_name) AS customerName, c.phone AS customerPhone,
       contact.company_text AS companyText,
       CASE WHEN COALESCE(cs.show_contact_avatars, 1) = 1 THEN contact.avatar_url ELSE NULL END AS avatarUrl,
       contact.avatar_fetched_at AS avatarFetchedAt,
       COALESCE(cs.show_contact_avatars, 1) AS showContactAvatars,
       crm.company_name AS companyName, crm.customer_type AS customerType,
       crm.responsible_name AS crmResponsibleName, crm.phone AS crmPhone, crm.whatsapp AS crmWhatsapp, crm.email AS crmEmail,
       crm.status AS crmClientStatus, crm.tags AS crmClientTags,
       c.last_message AS lastMessage, c.updated_at AS lastMessageAt, c.unread_count AS unreadCount,
       c.provider AS provider, c.channel AS channel,
       CASE WHEN c.status = 'bot' THEN 'pending' ELSE c.status END AS status,
       c.assigned_user_id AS assignedUserId, c.assigned_user_name AS assignedUserName,
       c.last_message_from AS lastMessageFrom, crm.crm_client_id AS crmClientId, c.origin,
        c.created_at AS createdAt, c.opened_at AS openedAt,
        COALESCE(c.opened_at, c.created_at) AS attendanceStartedAt, c.closed_at AS closedAt
       FROM megadesk_domain_conversations c
       LEFT JOIN megadesk_conversation_contacts contact
         ON contact.contact_id = c.contact_id AND contact.client_id = c.client_id
       LEFT JOIN megadesk_company_settings cs
         ON cs.client_id = c.client_id
       LEFT JOIN megadesk_crm_clients crm
         ON crm.crm_client_id = contact.crm_client_id AND crm.client_id = c.client_id AND crm.lifecycle_state <> 'archived'
       WHERE ${conditions.join(" AND ")}
       ORDER BY (c.public_code = ?) DESC, c.updated_at DESC LIMIT ${input.limit} OFFSET ${input.offset}`,
      [...values, input.search || ""],
    ) as any[];
    const listRows = Array.isArray(rows) ? rows : [];
    const allowAvatars =
      listRows.length === 0
        ? true
        : listRows[0].showContactAvatars === undefined
          ? true
          : Boolean(Number(listRows[0].showContactAvatars));
    if (allowAvatars && listRows.length > 0) {
      scheduleMissingContactAvatarsHydration(
        ctx.tenantId,
        listRows.map((r: any) => ({
          contactId: r.contactId,
          phone: r.customerPhone,
          provider: r.provider,
          avatarUrl: r.avatarUrl,
          avatarFetchedAt: r.avatarFetchedAt,
        }))
      );
    }
    return listRows.map((row: any) => {
      const { avatarFetchedAt: _fetchedAt, showContactAvatars: _showAvatars, ...rest } = row;
      if (!("avatarUrl" in row)) return rest;
      return {
        ...rest,
        avatarUrl: sanitizeContactAvatarUrl(row.avatarUrl, allowAvatars),
      };
    });
  }),

  counts: megadeskProcedure.query(async ({ ctx }) => {
    requireConversationAccess(ctx);
    const [rows] = await getPool().execute(
      `SELECT SUM((c.status = 'open' AND c.assigned_user_id IS NOT NULL AND
         EXISTS (SELECT 1 FROM megadesk_domain_client_users u
           WHERE u.client_id = c.client_id AND u.user_id = c.assigned_user_id AND u.status = 'active'
             AND u.role IN ('admin','manager','agent')
             AND JSON_CONTAINS(u.permissions_json, JSON_QUOTE('conversations')))) OR (c.status = 'open' AND c.assigned_user_id IS NULL)) AS active,
       SUM(c.status = 'closed') AS closed,
       SUM((c.status IN ('bot', 'waiting_human') AND (c.assigned_user_id IS NULL OR c.assigned_user_id = 'bot_system')) OR (c.status = 'open' AND c.assigned_user_id IS NULL)) AS waiting,
       SUM(c.status = 'bot') AS bot,
       SUM(c.status = 'open' AND c.assigned_user_id = ?) AS mine
       FROM megadesk_domain_conversations c WHERE c.client_id = ?`,
      [ctx.operationalUserId, ctx.tenantId],
    ) as any[];
    return Object.fromEntries(Object.entries(rows[0] ?? {}).map(([key, value]) => [key, Number(value ?? 0)]));
  }),

  close: megadeskProcedure.input(z.object({ conversationId: id, reason: z.string().trim().max(240).optional() }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const connection = await getPool().getConnection();
      try {
        await connection.beginTransaction();
        const [result] = await connection.execute(
          `UPDATE megadesk_domain_conversations SET status = 'closed', closed_at = NOW(),
           closed_by_user_id = ?, assigned_user_id = NULL, assigned_user_name = NULL,
           bot_suspended_at = NULL, ia_active = 1, active_key = NULL, updated_at = NOW()
           WHERE conversation_id = ? AND client_id = ? AND status IN ('open','bot')`,
          [ctx.operationalUserId, input.conversationId, ctx.tenantId],
        ) as any[];
        if (!result.affectedRows) throw new TRPCError({ code: "CONFLICT", message: "O atendimento já foi atualizado." });
        await attendanceEvent(connection, ctx.tenantId, input.conversationId, "closed", ctx.operationalUserId,
          input.reason ? { reason: input.reason } : {});
        await connection.commit();
        try {
          const { clearTypebotSession } = await import("./modules/bot/typebot-runtime.service");
          const { clearConversationCognitiveMode } = await import("./modules/bot/bot-runtime");
          clearTypebotSession(ctx.tenantId, input.conversationId);
          clearConversationCognitiveMode(ctx.tenantId, input.conversationId);
        } catch {}
        return { ok: true };
      } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
    }),

  markAsRead: megadeskProcedure
    .input(z.object({ conversationId: id }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      if (isDuplicateMarkAsReadInWindow(ctx.tenantId, input.conversationId)) {
        return { ok: true, conversationId: input.conversationId };
      }
      recordMarkAsReadExecution(ctx.tenantId, input.conversationId);
      await getPool().execute(
        `UPDATE megadesk_domain_conversations
         SET unread_count = 0
         WHERE conversation_id = ? AND client_id = ? AND unread_count <> 0`,
        [input.conversationId, ctx.tenantId],
      );
      return { ok: true, conversationId: input.conversationId };
    }),

  reopen: megadeskProcedure.input(z.object({ conversationId: id })).mutation(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const user = await eligibleUser(ctx.tenantId, ctx.operationalUserId);
    const connection = await getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT conversation_id, active_key,
         SHA2(CONCAT(client_id, CHAR(0), provider, CHAR(0), integration_id, CHAR(0), contact_id), 256) AS requested_active_key
         FROM megadesk_domain_conversations
         WHERE conversation_id = ? AND client_id = ? AND status = 'closed' LIMIT 1 FOR UPDATE`,
        [input.conversationId, ctx.tenantId],
      ) as any[];
      if (!rows.length) throw new TRPCError({ code: "CONFLICT", message: "O atendimento não está encerrado." });
      const [otherActive] = await connection.execute(
        `SELECT conversation_id FROM megadesk_domain_conversations
         WHERE client_id = ? AND active_key = ? AND status IN ('open','bot') AND conversation_id <> ? LIMIT 1 FOR UPDATE`,
        [ctx.tenantId, rows[0].requested_active_key, input.conversationId],
      ) as any[];
      if (otherActive.length) throw new TRPCError({ code: "CONFLICT", message: "Já existe outro atendimento ativo para este contato." });
      const [result] = await connection.execute(
        `UPDATE megadesk_domain_conversations SET status = 'open', assigned_user_id = ?, assigned_user_name = ?,
         reopened_at = NOW(), reopened_by_user_id = ?, closed_at = NULL, closed_by_user_id = NULL,
         bot_suspended_at = NOW(),
         active_key = SHA2(CONCAT(client_id, CHAR(0), provider, CHAR(0), integration_id, CHAR(0), contact_id), 256),
         updated_at = NOW()
         WHERE conversation_id = ? AND client_id = ? AND status = 'closed'`,
        [user.user_id, user.name, user.user_id, input.conversationId, ctx.tenantId],
      ) as any[];
      if (!result.affectedRows) throw new TRPCError({ code: "CONFLICT", message: "O atendimento não está encerrado." });
      await attendanceEvent(connection, ctx.tenantId, input.conversationId, "reopened", user.user_id);
      await connection.commit(); return { ok: true };
    } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
  }),

  claim: megadeskProcedure.input(z.object({ conversationId: id })).mutation(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const user = await eligibleUser(ctx.tenantId, ctx.operationalUserId);
    const connection = await getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        `UPDATE megadesk_domain_conversations SET status = 'open', assigned_user_id = ?, assigned_user_name = ?,
         ia_active = 0, bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR), updated_at = NOW()
         WHERE conversation_id = ? AND client_id = ? AND (status IN ('bot', 'waiting_human') OR assigned_user_id IS NULL OR assigned_user_id = 'bot_system')`,
        [user.user_id, user.name, input.conversationId, ctx.tenantId],
      ) as any[];
      if (!result.affectedRows) throw new TRPCError({ code: "CONFLICT", message: "Esta conversa já foi assumida por outra pessoa." });
      await attendanceEvent(connection, ctx.tenantId, input.conversationId, "claimed", user.user_id);
      await connection.commit();

      try {
        const { emitOperationalTenantEventAsync } = await import("./modules/whatsapp/socket/whatsapp.socket");
        const convPayload = {
          conversation: {
            id: input.conversationId,
            status: "open",
            assignedUserId: user.user_id,
            assignedUserName: user.name,
            iaActive: 0,
          },
        };
        await emitOperationalTenantEventAsync(ctx.tenantId, "wa:conversation_updated", convPayload);
        await emitOperationalTenantEventAsync(ctx.tenantId, "conversation:updated", convPayload);
      } catch {}

      return { ok: true, assignedUserId: user.user_id, assignedUserName: user.name };
    } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
  }),

  transfer: megadeskProcedure.input(z.object({ conversationId: id, targetUserId: id,
    expectedAssignedUserId: id.nullable(), note: z.string().trim().max(240).optional() }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const target = await eligibleUser(ctx.tenantId, input.targetUserId);
      const connection = await getPool().getConnection();
      try {
        await connection.beginTransaction();
        const [current] = await connection.execute(
          `SELECT assigned_user_id FROM megadesk_domain_conversations
           WHERE conversation_id = ? AND client_id = ? AND status IN ('open','bot') LIMIT 1 FOR UPDATE`,
          [input.conversationId, ctx.tenantId],
        ) as any[];
        if (!current.length) throw new TRPCError({ code: "CONFLICT", message: "Reabra o atendimento antes de transferir." });
        if ((current[0].assigned_user_id ?? null) !== input.expectedAssignedUserId) {
          throw new TRPCError({ code: "CONFLICT", message: "A atribuição mudou. Atualize a lista antes de transferir." });
        }
        if (current[0].assigned_user_id === target.user_id) {
          await connection.commit();
          return { ok: true, unchanged: true, assignedUserId: target.user_id, assignedUserName: target.name };
        }
        const [updated] = await connection.execute(
          `UPDATE megadesk_domain_conversations SET status = 'open', assigned_user_id = ?, assigned_user_name = ?,
           ia_active = 0, bot_suspended_at = NOW(), updated_at = NOW()
           WHERE conversation_id = ? AND client_id = ? AND status IN ('open','bot')
             AND assigned_user_id <=> ?`,
          [target.user_id, target.name, input.conversationId, ctx.tenantId, input.expectedAssignedUserId],
        ) as any[];
        if (!updated.affectedRows) throw new TRPCError({ code: "CONFLICT", message: "A atribuição mudou. Atualize a lista antes de transferir." });
        await attendanceEvent(connection, ctx.tenantId, input.conversationId, "transferred", ctx.operationalUserId,
          { fromUserId: current[0].assigned_user_id ?? "unassigned", toUserId: target.user_id, ...(input.note ? { note: input.note } : {}) });
        await connection.commit(); return { ok: true, assignedUserId: target.user_id, assignedUserName: target.name };
      } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
    }),

  eligibleUsers: megadeskProcedure.query(async ({ ctx }) => {
    requireConversationAccess(ctx);
    const [rows] = await getPool().execute(
      `SELECT user_id AS id, name, email, role FROM megadesk_domain_client_users
       WHERE client_id = ? AND status = 'active' AND role IN ('admin','manager','agent')
         AND JSON_CONTAINS(permissions_json, JSON_QUOTE('conversations')) ORDER BY name`, [ctx.tenantId],
    );
    return rows as any[];
  }),

  messages: megadeskProcedure.input(z.object({ conversationId: id, limit: z.number().int().min(1).max(200).default(100) }))
    .query(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const [rows] = await getPool().execute(
        `SELECT m.message_id AS id, m.sender, m.message AS text, m.timestamp, m.edited_at AS editedAt, m.status, m.direction,
         m.message_type AS type, m.client_attempt_id AS clientAttemptId, m.external_message_id AS externalMessageId,
         COALESCE(NULLIF(TRIM(u.name), ''), NULLIF(TRIM(m.sender_name_snapshot), '')) AS agentName,
         m.media_reference AS mediaReference, m.provider_message_reference AS providerMessageReference,
         m.reply_to_message_id AS replyToMessageId,
         q.message_id AS replyMessageId, q.sender AS replySender, q.direction AS replyDirection,
         COALESCE(NULLIF(TRIM(replyUser.name), ''), NULLIF(TRIM(q.sender_name_snapshot), '')) AS replySenderName,
         q.message AS replyText, q.message_type AS replyType,
         CASE q.message_type WHEN 'image' THEN 'Foto' WHEN 'video' THEN 'VÃ­deo' WHEN 'audio' THEN 'Ãudio'
           WHEN 'sticker' THEN 'Figurinha' WHEN 'document' THEN COALESCE(
             NULLIF(JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(q.media_reference) THEN q.media_reference ELSE '{}' END, '$.fileName')), ''),
             'Documento') ELSE NULL END AS replyMediaLabel
          FROM megadesk_domain_conversations_messages m
          JOIN megadesk_domain_conversations c ON c.conversation_id = m.conversation_id AND c.client_id = ?
         LEFT JOIN megadesk_domain_client_users u ON u.client_id = m.client_id AND u.user_id = m.sender_user_id
         LEFT JOIN megadesk_domain_conversations_messages q
            ON q.message_id = m.reply_to_message_id AND q.client_id <=> m.client_id AND q.conversation_id = m.conversation_id
         LEFT JOIN megadesk_domain_client_users replyUser ON replyUser.client_id = q.client_id AND replyUser.user_id = q.sender_user_id
          WHERE m.conversation_id = ? AND (m.client_id = c.client_id OR m.client_id IS NULL)
          ORDER BY m.timestamp ASC, m.message_id ASC LIMIT ${input.limit}`,
         [ctx.tenantId, input.conversationId],
       ) as any[];
      const [legacy] = await getPool().execute(
        `SELECT messages_json FROM megadesk_domain_conversations WHERE client_id = ? AND conversation_id = ? LIMIT 1`,
        [ctx.tenantId, input.conversationId],
      ) as any[];
      if (!legacy.length) throw new TRPCError({ code: "NOT_FOUND", message: "Atendimento não encontrado." });
      const history = readConversationHistory(rows.map(normalizedMessage), legacy[0].messages_json, input.limit);
      const events = await conversationEvents(getPool(), ctx.tenantId, input.conversationId, input.limit);
      return {
        source: rows.length ? "normalized" as const : "legacy_json" as const,
        ...history,
        events,
      };
    }),

  history: megadeskProcedure.input(z.object({ contactId: id, currentConversationId: id })).query(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const [rows] = await getPool().execute(
      `SELECT conversation_id AS id, public_code AS publicCode, status, customer_name AS customerName,
        assigned_user_name AS assignedUserName, created_at AS startedAt, closed_at AS closedAt
        FROM megadesk_domain_conversations
        WHERE client_id = ? AND contact_id = ? AND conversation_id <> ?
        ORDER BY created_at DESC, conversation_id DESC LIMIT 4`,
       [ctx.tenantId, input.contactId, input.currentConversationId],
    );
    const items = rows as any[];
    return { items: items.slice(0, 3), hasMore: items.length > 3 };
  }),

  historyPage: megadeskProcedure.input(z.object({ contactId: id, currentConversationId: id, offset: z.number().int().min(0).default(0) }))
    .query(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const [rows] = await getPool().execute(
        `SELECT conversation_id AS id, public_code AS publicCode, status, customer_name AS customerName,
          assigned_user_name AS assignedUserName, created_at AS startedAt, closed_at AS closedAt
          FROM megadesk_domain_conversations
          WHERE client_id = ? AND contact_id = ? AND conversation_id <> ?
          ORDER BY created_at DESC, conversation_id DESC LIMIT 21 OFFSET ${input.offset}`,
        [ctx.tenantId, input.contactId, input.currentConversationId],
      );
      const items = rows as any[];
      return { items: items.slice(0, 20), hasMore: items.length > 20 };
    }),

  historyDetail: megadeskProcedure.input(z.object({ contactId: id, conversationId: id })).query(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const [conversations] = await getPool().execute(
      `SELECT conversation_id AS id, public_code AS publicCode, status,
       customer_name AS customerName, assigned_user_name AS assignedUserName,
       created_at AS startedAt, closed_at AS closedAt, messages_json AS messagesJson
        FROM megadesk_domain_conversations
        WHERE client_id = ? AND contact_id = ? AND conversation_id = ? LIMIT 1`,
       [ctx.tenantId, input.contactId, input.conversationId],
    ) as any[];
    if (!conversations.length) throw new TRPCError({ code: "NOT_FOUND", message: "Atendimento não encontrado." });
    const [rows] = await getPool().execute(
      `SELECT m.message_id AS id, m.sender, m.message AS text, m.timestamp, m.edited_at AS editedAt, m.status, m.direction,
       m.message_type AS type, m.client_attempt_id AS clientAttemptId, m.external_message_id AS externalMessageId,
       COALESCE(NULLIF(TRIM(u.name), ''), NULLIF(TRIM(m.sender_name_snapshot), '')) AS agentName,
       m.media_reference AS mediaReference, m.provider_message_reference AS providerMessageReference,
       m.reply_to_message_id AS replyToMessageId,
       q.message_id AS replyMessageId, q.sender AS replySender, q.direction AS replyDirection,
       COALESCE(NULLIF(TRIM(replyUser.name), ''), NULLIF(TRIM(q.sender_name_snapshot), '')) AS replySenderName,
       q.message AS replyText, q.message_type AS replyType,
       CASE q.message_type WHEN 'image' THEN 'Foto' WHEN 'video' THEN 'VÃ­deo' WHEN 'audio' THEN 'Ãudio'
         WHEN 'sticker' THEN 'Figurinha' WHEN 'document' THEN COALESCE(
           NULLIF(JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(q.media_reference) THEN q.media_reference ELSE '{}' END, '$.fileName')), ''),
           'Documento') ELSE NULL END AS replyMediaLabel
        FROM megadesk_domain_conversations_messages m
        JOIN megadesk_domain_conversations c ON c.conversation_id = m.conversation_id AND c.client_id = ?
       LEFT JOIN megadesk_domain_client_users u ON u.client_id = m.client_id AND u.user_id = m.sender_user_id
       LEFT JOIN megadesk_domain_conversations_messages q
          ON q.message_id = m.reply_to_message_id AND q.client_id <=> m.client_id AND q.conversation_id = m.conversation_id
       LEFT JOIN megadesk_domain_client_users replyUser ON replyUser.client_id = q.client_id AND replyUser.user_id = q.sender_user_id
        WHERE m.conversation_id = ? AND (m.client_id = c.client_id OR m.client_id IS NULL)
        ORDER BY m.timestamp ASC, m.message_id ASC LIMIT 200`,
       [ctx.tenantId, input.conversationId],
     ) as any[];
    const history = readConversationHistory(rows.map(normalizedMessage), conversations[0].messagesJson, 200);
    const events = await conversationEvents(getPool(), ctx.tenantId, input.conversationId);
    const { messagesJson: _private, ...conversation } = conversations[0];
    return { conversation, ...history, events };
  }),

  linkedTickets: megadeskProcedure.input(z.object({ conversationId: id })).query(async ({ input, ctx }) => {
    requireConversationAccess(ctx);
    const [rows] = await getPool().execute(
      `SELECT DISTINCT t.chamadoId AS id, t.chamadoNumber AS number, t.title, t.status, t.createdAt AS createdAt
       FROM megadesk_domain_conversations c
       LEFT JOIN megadesk_conversation_contacts contact
         ON contact.client_id = c.client_id AND contact.contact_id = c.contact_id
       JOIN megadesk_domain_chamados t ON t.clientId = c.client_id
       LEFT JOIN megadesk_conversation_tickets l
         ON l.client_id = c.client_id AND l.chamado_id = t.chamadoId
        AND (l.contact_id = c.contact_id OR l.conversation_id = c.conversation_id)
       WHERE c.client_id = ? AND c.conversation_id = ?
          AND (l.link_id IS NOT NULL OR (contact.crm_client_id IS NOT NULL AND t.customerId = contact.crm_client_id))
       ORDER BY t.createdAt DESC, t.chamadoId DESC LIMIT 50`,
      [ctx.tenantId, input.conversationId],
    );
    return rows as any[];
  }),

  updateContact: megadeskProcedure.input(z.object({
    contactId: id,
    displayName: z.string().trim().min(1).max(180).optional(),
    companyText: z.union([z.string().transform(value => value.trim()).pipe(z.string().max(255).superRefine((value, ctx) => {
      if (/<[^>]*>/.test(value)) ctx.addIssue({ code: "custom", message: "Empresa não aceita HTML." });
      if (/^[\[{]/.test(value)) {
        try {
          const parsed = JSON.parse(value);
          if (parsed && typeof parsed === "object") ctx.addIssue({ code: "custom", message: "Empresa deve ser texto simples." });
        } catch { /* texto livre que apenas começa com colchete/chave */ }
      }
    })), z.null()]).optional(),
  }).refine(input => input.displayName !== undefined || input.companyText !== undefined, {
    message: "Informe ao menos um campo para atualizar.",
  }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const assignments: string[] = [];
      const values: unknown[] = [];
      if (input.displayName !== undefined) {
        assignments.push("display_name = ?");
        values.push(input.displayName);
      }
      if (input.companyText !== undefined) {
        assignments.push("company_text = ?");
        values.push(input.companyText?.trim() || null);
      }
      const [result] = await getPool().execute(
        `UPDATE megadesk_conversation_contacts SET ${assignments.join(", ")}, updated_at = NOW()
         WHERE contact_id = ? AND client_id = ?`, [...values, input.contactId, ctx.tenantId],
      ) as any[];
      if (!result.affectedRows) throw new TRPCError({ code: "NOT_FOUND", message: "Contato não encontrado." });
      const [rows] = await getPool().execute(
        `SELECT contact_id AS contactId, display_name AS displayName, company_text AS companyText,
         canonical_phone AS canonicalPhone, crm_client_id AS crmClientId
         FROM megadesk_conversation_contacts WHERE contact_id = ? AND client_id = ? LIMIT 1`,
        [input.contactId, ctx.tenantId],
      ) as any[];
      return rows[0];
    }),

  linkCrm: megadeskProcedure.input(z.object({ contactId: id, crmClientId: id.nullable() }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const connection = await getPool().getConnection();
      try {
        await connection.beginTransaction();
        const [contacts] = await connection.execute(
           `SELECT contact_id, canonical_phone AS canonicalPhone
            FROM megadesk_conversation_contacts WHERE contact_id = ? AND client_id = ? LIMIT 1 FOR UPDATE`,
          [input.contactId, ctx.tenantId],
        ) as any[];
        if (!contacts.length) throw new TRPCError({ code: "NOT_FOUND", message: "Contato não encontrado." });
        if (input.crmClientId) {
          const [crm] = await connection.execute(
             `SELECT crm_client_id, customer_type AS customerType, contacts_json AS contactsJson
              FROM megadesk_crm_clients
              WHERE crm_client_id = ? AND client_id = ? AND lifecycle_state = 'active' LIMIT 1 FOR UPDATE`,
            [input.crmClientId, ctx.tenantId],
          ) as any[];
           if (!crm.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Cliente indisponível para vínculo." });
           const normalizedPhone = normalizeContactPhone(contacts[0].canonicalPhone);
           if (crm[0].customerType === "company" && normalizedPhone.status === "valid") {
             let additionalContacts: unknown[] = [];
             if (crm[0].contactsJson) {
               try {
                 const parsed = JSON.parse(crm[0].contactsJson);
                 if (!Array.isArray(parsed)) throw new Error("contacts_json is not an array");
                 additionalContacts = parsed;
               } catch {
                 throw new TRPCError({ code: "BAD_REQUEST", message: "Contatos adicionais do Cliente ERP estão inválidos para atualização segura." });
               }
             }
             const hasEquivalentPhone = additionalContacts.some(contact => {
               if (!contact || typeof contact !== "object") return false;
               const item = contact as { phone?: unknown; whatsapp?: unknown };
               return (typeof item.phone === "string" && sameContactPhone(item.phone, normalizedPhone.value))
                 || (typeof item.whatsapp === "string" && sameContactPhone(item.whatsapp, normalizedPhone.value));
             });
             if (!hasEquivalentPhone) {
               additionalContacts.push({ phone: normalizedPhone.value, whatsapp: normalizedPhone.value });
               await connection.execute(
                 `UPDATE megadesk_crm_clients SET contacts_json = ?, updated_at = NOW()
                  WHERE crm_client_id = ? AND client_id = ?`,
                 [JSON.stringify(additionalContacts), input.crmClientId, ctx.tenantId],
               );
             }
           }
        }
        const [updated] = await connection.execute(
          `UPDATE megadesk_conversation_contacts SET crm_client_id = ?, updated_at = NOW() WHERE contact_id = ? AND client_id = ?`,
          [input.crmClientId, input.contactId, ctx.tenantId],
        ) as any[];
        if (!updated.affectedRows) throw new TRPCError({ code: "NOT_FOUND", message: "Contato não encontrado." });
        await connection.commit(); return { ok: true, crmClientId: input.crmClientId };
      } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
    }),

  linkTicket: megadeskProcedure.input(z.object({ conversationId: id, chamadoId: id }))
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const connection = await getPool().getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT c.contact_id FROM megadesk_domain_conversations c
           JOIN megadesk_domain_chamados t ON t.chamado_id = ? AND t.client_id = c.client_id
           WHERE c.conversation_id = ? AND c.client_id = ? LIMIT 1 FOR UPDATE`,
          [input.chamadoId, input.conversationId, ctx.tenantId],
        ) as any[];
        if (!rows.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Chamado ou atendimento divergente." });
        await connection.execute(
          `INSERT INTO megadesk_conversation_tickets
           (link_id, client_id, conversation_id, chamado_id, contact_id, linked_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [`link-${randomUUID()}`, ctx.tenantId, input.conversationId, input.chamadoId, rows[0].contact_id, ctx.operationalUserId],
        );
        await attendanceEvent(connection, ctx.tenantId, input.conversationId, "ticket_linked", ctx.operationalUserId,
          { chamadoId: input.chamadoId });
        await connection.commit(); return { ok: true };
      } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
    }),

  editMessage: megadeskProcedure
    .input(
      z.object({
        conversationId: id,
        messageId: id,
        text: z.string().trim().min(1, "A mensagem não pode ficar vazia.").max(4096),
      })
    )
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      return executeConversationMessageEdit(
        getPool(),
        {
          clientId: ctx.tenantId,
          conversationId: input.conversationId,
          messageId: input.messageId,
          text: input.text,
        },
        {
          evoUpdateMessage,
          instanceNameFor,
          emitEvent: async (clientId, event, payload) => {
            await emitOperationalTenantEventAsync(clientId, event, payload);
          },
        }
      );
    }),

  listInternalNotes: megadeskProcedure
    .input(
      z.object({
        conversationId: id,
        limit: z.number().int().min(1).max(200).default(100),
      })
    )
    .query(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      return listConversationInternalNotes(getPool(), {
        clientId: ctx.tenantId,
        conversationId: input.conversationId,
        limit: input.limit,
      });
    }),

  addInternalNote: megadeskProcedure
    .input(
      z.object({
        conversationId: id,
        content: z
          .string()
          .trim()
          .min(1, "A nota interna não pode ficar vazia.")
          .max(4000, "A nota interna deve ter no máximo 4.000 caracteres."),
      })
    )
    .mutation(async ({ input, ctx }) => {
      requireConversationAccess(ctx);
      const note = await createConversationInternalNote(getPool(), {
        clientId: ctx.tenantId,
        conversationId: input.conversationId,
        authorUserId: ctx.operationalUserId ?? null,
        authorFallbackName: ctx.user?.name ?? ctx.userEmail ?? "Equipe",
        content: input.content,
      });
      await emitOperationalTenantEventAsync(
        ctx.tenantId,
        "conversation:internal_note",
        {
          clientId: ctx.tenantId,
          conversationId: input.conversationId,
          note,
        }
      ).catch(() => undefined);
      return note;
    }),
});
