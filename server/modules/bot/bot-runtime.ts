/**
 * Bot Module — Runtime compartilhado (elegibilidade, entrega e transbordo).
 *
 * Usado tanto pelo fluxo Typebot quanto pelo fallback cognitivo (Gemini).
 *
 * IMPORTANTE (schema real): `megadesk_domain_conversations.status` é
 * ENUM('open','bot','closed'). Não existe `waiting_human` no banco. A fila
 * "Aguardando humano" é representada por `status = 'bot' AND assigned_user_id IS NULL`;
 * a fila "BOT" (robô atendendo) por `status = 'bot' AND assigned_user_id = 'bot_system'`.
 */
import { randomUUID } from "node:crypto";
import { getPool } from "../../db";
import { botDispatcherService, type BotDispatcherProvider } from "./bot-dispatcher.service";
import { evoSendPresence } from "../../evolution/client";
import { instanceNameFor } from "../../evolution/session-store";
import { getBotSettings } from "./bot-settings.service";
import { emitOperationalTenantEvent } from "../whatsapp/socket/whatsapp.socket";
import { clearTypebotSession } from "./typebot-runtime.service";
import { formatBrasiliaTimeLabel } from "../crm/prospecting/brasilia-greeting";

export const BOT_SYSTEM_USER_ID = "bot_system";

export type BotEligibility =
  | { eligible: true }
  | { eligible: false; reason: string };

const cognitiveConversations = new Map<string, number>();
const explicitTypebotHandoffs = new Set<string>();
const COGNITIVE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const sessionKey = (tenantId: string, conversationId: string) => `${tenantId}\u0000${conversationId}`;

export function isConversationInCognitiveMode(tenantId: string, conversationId: string): boolean {
  const key = sessionKey(tenantId, conversationId);
  const expiry = cognitiveConversations.get(key);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    cognitiveConversations.delete(key);
    explicitTypebotHandoffs.delete(key);
    return false;
  }
  return true;
}

export function isConversationInExplicitTypebotHandoff(tenantId: string, conversationId: string): boolean {
  if (!isConversationInCognitiveMode(tenantId, conversationId)) return false;
  return explicitTypebotHandoffs.has(sessionKey(tenantId, conversationId));
}

export function setConversationCognitiveMode(
  tenantId: string,
  conversationId: string,
  active: boolean,
  options?: { explicitTypebotHandoff?: boolean }
): void {
  const key = sessionKey(tenantId, conversationId);
  if (active) {
    cognitiveConversations.set(key, Date.now() + COGNITIVE_SESSION_TTL_MS);
    if (options?.explicitTypebotHandoff) {
      explicitTypebotHandoffs.add(key);
    }
  } else {
    cognitiveConversations.delete(key);
    explicitTypebotHandoffs.delete(key);
  }
}

export function clearConversationCognitiveMode(tenantId: string, conversationId: string): void {
  const key = sessionKey(tenantId, conversationId);
  cognitiveConversations.delete(key);
  explicitTypebotHandoffs.delete(key);
}

/** Usado por testes */
export function __resetCognitiveConversations(): void {
  cognitiveConversations.clear();
  explicitTypebotHandoffs.clear();
}

/** Verifica se a conversa ainda está sob responsabilidade do robô e sem trava de 24h. */
export async function checkBotEligibility(tenantId: string, conversationId: string): Promise<BotEligibility> {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT status, assigned_user_id, bot_suspended_at
     FROM megadesk_domain_conversations
     WHERE conversation_id = ? AND client_id = ?
     LIMIT 1`,
    [conversationId, tenantId]
  ) as any[];
  const conv = rows?.[0];
  if (!conv) return { eligible: false, reason: "conversa não encontrada" };
  if (conv.status !== "bot") return { eligible: false, reason: `status=${conv.status}` };
  if (conv.assigned_user_id !== BOT_SYSTEM_USER_ID) {
    return { eligible: false, reason: `assigned_user_id=${conv.assigned_user_id ?? "NULL"} (fila humana)` };
  }
  if (conv.bot_suspended_at && new Date(conv.bot_suspended_at) > new Date()) {
    // A coluna é gravada com NOW()+24h; o tempo de pausa por tenant ajusta a janela efetiva.
    let pauseHours = 24;
    try {
      pauseHours = (await getBotSettings(tenantId)).botHumanPauseHours;
    } catch {
      pauseHours = 24;
    }
    const suspendedUntilMs = new Date(conv.bot_suspended_at).getTime();
    const effectiveUntilMs = suspendedUntilMs - 24 * 3_600_000 + pauseHours * 3_600_000;
    if (effectiveUntilMs > Date.now()) {
      return { eligible: false, reason: `bot suspenso por intervenção humana (trava ${pauseHours}h)` };
    }
  }
  return { eligible: true };
}

async function resolveConversationDispatchTarget(
  tenantId: string,
  conversationId: string,
  fallbackRecipient: string
): Promise<{
  provider: BotDispatcherProvider;
  integrationId: string;
  recipient: string;
}> {
  try {
    const pool = getPool();
    const [rows] = (await pool.execute(
      `SELECT c.channel, c.provider, c.integration_id, ct.external_identity
       FROM megadesk_domain_conversations c
       LEFT JOIN megadesk_conversation_contacts ct
         ON ct.contact_id = c.contact_id AND ct.client_id = c.client_id
       WHERE c.conversation_id = ? AND c.client_id = ?
       LIMIT 1`,
      [conversationId, tenantId]
    )) as any[];
    const row = rows?.[0];
    const ch = String(row?.channel ?? "").trim().toLowerCase();
    const prov = String(row?.provider ?? "").trim().toLowerCase();
    if (ch === "instagram" || prov === "instagram") {
      const igsid = String(row?.external_identity ?? fallbackRecipient).replace(/\D/g, "").trim();
      return {
        provider: "instagram",
        integrationId:
          typeof row?.integration_id === "string" && row.integration_id.trim()
            ? row.integration_id.trim()
            : `integration:instagram:${tenantId}`,
        recipient: igsid || fallbackRecipient,
      };
    }
  } catch {
    // fallback seguro para Evolution API
  }
  return {
    provider: "evolution",
    integrationId: `megadesk-${tenantId}`,
    recipient: fallbackRecipient,
  };
}

/** Indicador "digitando..." via Evolution — apenas para conversas WhatsApp/Evolution. */
export async function sendBotComposing(input: {
  tenantId: string;
  phone: string;
  conversationId?: string;
}): Promise<void> {
  try {
    if (input.conversationId) {
      const target = await resolveConversationDispatchTarget(
        input.tenantId,
        input.conversationId,
        input.phone
      );
      if (target.provider !== "evolution") return;
    }
    const cleanPhone = input.phone.replace(/\D/g, "");
    if (!cleanPhone) return;
    await evoSendPresence(instanceNameFor(input.tenantId), cleanPhone, "composing", 2500);
  } catch (err: any) {
    console.warn(`[BotComposing] Não foi possível enviar presença composing tenant=${input.tenantId}:`, err?.message || err);
  }
}

export interface DeliverBotMediaInput {
  type: "image" | "video" | "audio" | "document";
  url: string;
  caption?: string;
  fileName?: string;
  mimeType?: string;
  bytesBase64?: string;
  byteSize?: number;
}

export interface DeliverBotMessageInput {
  tenantId: string;
  conversationId: string;
  phone: string;
  text?: string;
  media?: DeliverBotMediaInput;
}

/** Envia uma mensagem do robô (texto ou mídia) pelo canal da conversa (WhatsApp/Evolution ou Instagram), grava no histórico e notifica a tela de atendimento. */
export async function deliverBotMessage(input: DeliverBotMessageInput): Promise<void> {
  const { tenantId, conversationId, phone, media } = input;
  const text = (input.text || "").trim();

  if (!text && !media) return;

  const pool = getPool();
  const target = await resolveConversationDispatchTarget(tenantId, conversationId, phone);
  const botMessageId = `msg-bot-${randomUUID()}`;
  const now = new Date();
  const timeLabel = formatBrasiliaTimeLabel(now);

  if (media) {
    console.log(`[BotDispatcher] Despachando mídia ${media.type} via ${target.provider} para tenant=${tenantId} conv=${conversationId} url=${media.url}`);
    const dispatched = await botDispatcherService.sendMediaMessage({
      tenantId,
      to: target.recipient,
      mediaUrl: media.url,
      bytesBase64: media.bytesBase64,
      kind: media.type,
      caption: media.caption || text,
      fileName: media.fileName,
      mimeType: media.mimeType,
      provider: target.provider,
    });

    const displayMsg = media.caption || text || media.fileName || `[${media.type.toUpperCase()}]`;
    const mediaReference = {
      messageId: botMessageId,
      url: media.url,
      mediaUrl: media.url,
      media_url: media.url,
      mediaData: media.url,
      kind: media.type,
      fileName: media.fileName || undefined,
      mimeType: media.mimeType || (media.type === "document" ? "application/pdf" : undefined),
      byteSize: media.byteSize || undefined,
      caption: media.caption || text || undefined,
    };

    await pool.execute(
      `INSERT INTO megadesk_domain_conversations_messages
       (message_id, conversation_id, client_id, provider, integration_id, external_message_id,
        direction, message_type, sender, sender_name_snapshot, message, media_reference, status, timestamp, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'outbound', ?, 'bot', 'Bot Virtual', ?, ?, 'sent', NOW(), NOW())`,
      [
        botMessageId,
        conversationId,
        tenantId,
        target.provider,
        target.integrationId,
        dispatched?.externalMessageId || null,
        media.type,
        displayMsg,
        JSON.stringify(mediaReference),
      ]
    );

    await pool.execute(
      `UPDATE megadesk_domain_conversations
       SET last_message = ?, last_message_from = 'bot', time_label = ?, updated_at = NOW()
       WHERE conversation_id = ? AND client_id = ?`,
      [displayMsg.substring(0, 255), timeLabel, conversationId, tenantId]
    );

    emitOperationalTenantEvent(tenantId, "conversation:message", {
      conversationId,
      clientId: tenantId,
      message: {
        id: botMessageId,
        from: "bot",
        sender: "bot",
        text: displayMsg,
        time: timeLabel,
        timestamp: now.toISOString(),
        media: {
          url: media.url,
          type: media.type,
          fileName: media.fileName,
          mimeType: media.mimeType,
        },
      },
    });
    return;
  }

  // Envio de Texto
  console.log(`[BotDispatcher] Enviando resposta do bot via ${target.provider} tenant=${tenantId} conv=${conversationId} chars=${text.length}`);
  const dispatched = await botDispatcherService.sendTextMessage({
    tenantId,
    to: target.recipient,
    text,
    provider: target.provider,
  });
  console.log(`[BotDispatcher] Resposta entregue via ${target.provider} tenant=${tenantId} conv=${conversationId}`);

  await pool.execute(
    `INSERT INTO megadesk_domain_conversations_messages
     (message_id, conversation_id, client_id, provider, integration_id, external_message_id,
      direction, message_type, sender, sender_name_snapshot, message, status, timestamp, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'outbound', 'text', 'bot', 'Bot Virtual', ?, 'sent', NOW(), NOW())`,
    [botMessageId, conversationId, tenantId, target.provider, target.integrationId, dispatched?.externalMessageId || null, text]
  );
  await pool.execute(
    `UPDATE megadesk_domain_conversations
     SET last_message = ?, last_message_from = 'bot', time_label = ?, updated_at = NOW()
     WHERE conversation_id = ? AND client_id = ?`,
    [text.substring(0, 255), timeLabel, conversationId, tenantId]
  );

  emitOperationalTenantEvent(tenantId, "conversation:message", {
    conversationId,
    clientId: tenantId,
    message: {
      id: botMessageId,
      from: "bot",
      sender: "bot",
      text,
      time: timeLabel,
      timestamp: now.toISOString(),
    },
  });
}

/**
 * Transfere a conversa para a fila humana ("Aguardando") e silencia o robô por 24h.
 * Usa apenas valores válidos do ENUM de status.
 */
export async function transferConversationToHuman(input: {
  tenantId: string;
  conversationId: string;
  phone: string;
  reason: string;
}): Promise<void> {
  const { tenantId, conversationId, phone, reason } = input;
  const pool = getPool();
  await pool.execute(
    `UPDATE megadesk_domain_conversations
     SET status = 'bot',
         assigned_user_id = NULL,
         assigned_user_name = NULL,
         ia_active = 0,
         bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
         updated_at = NOW()
     WHERE conversation_id = ? AND client_id = ?`,
    [conversationId, tenantId]
  );
  console.log(`[BotWebhook] Conversa transferida para fila humana tenant=${tenantId} conv=${conversationId} motivo="${reason}"`);

  // Limpa sessão ativa do bot e modo cognitivo
  clearTypebotSession(tenantId, conversationId);
  clearConversationCognitiveMode(tenantId, conversationId);

  emitOperationalTenantEvent(tenantId, "wa:transfer_to_human", {
    conversationId,
    phone,
    status: "AGUARDANDO_HUMANO",
    reason,
    timestamp: new Date().toISOString(),
  });
  emitOperationalTenantEvent(tenantId, "wa:conversation_updated", {
    conversation: { id: conversationId, status: "pending", assignedUserId: null, iaActive: 0 },
  });
}

/**
 * Reativa o robô quando o cliente envia um comando explícito (#reiniciar / menu)
 * enquanto a conversa ainda está em fila de transbordo humano (status='bot').
 */
export async function resumeBotFromExplicitRestart(tenantId: string, conversationId: string): Promise<boolean> {
  const pool = getPool();
  const [result] = (await pool.execute(
    `UPDATE megadesk_domain_conversations
     SET assigned_user_id = 'bot_system',
         assigned_user_name = NULL,
         ia_active = 1,
         bot_suspended_at = NULL,
         updated_at = NOW()
     WHERE conversation_id = ? AND client_id = ? AND status = 'bot'`,
    [conversationId, tenantId]
  )) as any[];
  clearTypebotSession(tenantId, conversationId);
  clearConversationCognitiveMode(tenantId, conversationId);
  return Boolean(result?.affectedRows);
}
