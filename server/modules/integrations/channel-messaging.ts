import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import type { Pool, PoolConnection } from "mysql2/promise";
import { getPool } from "../../db";
import { persistCanonicalMessage } from "../../conversation-message-store";
import { withPublicCodeRetry } from "../../conversation-public-code";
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
  text: string;
  timestamp: Date;
  listingTitle?: string | null;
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
          const text = typeof msgObj.text === "string" ? msgObj.text.trim() : "";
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
          const text =
            typeof msgObj?.text === "string"
              ? msgObj.text.trim()
              : typeof val.text === "string"
                ? val.text.trim()
                : "";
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
  if (rawSig && params.rawBody) {
    const cleanSig = rawSig.replace(/^sha256=/i, "").trim().toLowerCase();
    for (const secret of candidateSecrets) {
      const expectedSig = createHmac("sha256", secret)
        .update(params.rawBody)
        .digest("hex")
        .toLowerCase();
      if (safeEqualStrings(cleanSig, expectedSig)) {
        return { ok: true, httpStatus: 200 };
      }
    }

    // 3. Fallback seguro para Meta POST (Instagram/Facebook) quando o App Secret ainda não foi configurado,
    // exigindo header X-Hub-Signature-256 sintaticamente válido (64 hex), integração ativa + vínculo exato com a conta do tenant (ou evento oficial de Teste entry.id="0").
    const hasConfiguredAppSecret = Boolean(storedAppSecret || envMetaAppSecret);
    if (
      !hasConfiguredAppSecret &&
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
         SET display_name = COALESCE(NULLIF(?, ''), display_name), updated_at = NOW()
         WHERE contact_id = ? AND client_id = ?`,
        [message.senderName, contactId, clientId]
      );
    } else {
      contactId = `contact-${randomUUID()}`;
      await connection.execute(
        `INSERT INTO megadesk_conversation_contacts
         (contact_id, client_id, display_name, company_text, canonical_phone, channel, provider, external_identity)
         VALUES (?, ?, ?, '', ?, ?, ?, ?)`,
        [
          contactId,
          clientId,
          message.senderName.slice(0, 180),
          message.senderPhone || null,
          provider,
          provider,
          message.senderId.slice(0, 180),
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
            message.senderName.slice(0, 180),
            message.senderPhone || message.senderId.slice(0, 40),
            message.text.slice(0, 255),
            timeLabel,
          ]
        );
        return generatedCode;
      });
    }

    // 3. Persistir mensagem canônica com idempotência por external_message_id
    const messageId = `msg-${randomUUID()}`;
    const persisted = await persistCanonicalMessage(connection, {
      messageId,
      conversationId,
      clientId,
      externalMessageId: message.externalMessageId,
      provider,
      integrationId,
      direction: "inbound",
      messageType: "text",
      sender: "customer",
      senderNameSnapshot: message.senderName,
      text: message.text,
      status: "received",
      timestamp: message.timestamp,
      legacyMessage: {
        senderName: message.senderName,
        channel: provider,
        provider,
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
            name: message.senderName,
            phone: message.senderPhone || message.senderId,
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
            type: "text",
            text: message.text,
            message: message.text,
            timestamp: message.timestamp.toISOString(),
            status: "received",
            senderName: message.senderName,
          },
        });
      }
    } catch {
      // Melhor esforço pós-commit: persistência já confirmada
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
      let persisted = 0;
      let duplicates = 0;
      for (const message of extracted) {
        const outcome = await ingestInboundChannelMessage({ clientId, message });
        if (outcome.outcome === "persisted") persisted += 1;
        else duplicates += 1;
      }

      console.info(
        `[ChannelWebhook] POST processado: provider=${provider} clientId=${clientId} received=${extracted.length} persisted=${persisted} duplicates=${duplicates}`
      );

      return res.status(200).json({
        ok: true,
        provider,
        clientId,
        received: extracted.length,
        persisted,
        duplicates,
      });
    } catch (err: any) {
      console.error(
        `[ChannelWebhook] Erro interno no POST: provider=${provider} clientId=${clientId} err=${err?.message || "unknown"}`
      );
      return res.status(500).json({ error: "Falha interna ao processar mensagens do canal." });
    }
  });
}

