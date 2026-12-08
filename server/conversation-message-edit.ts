import { TRPCError } from "@trpc/server";
import type { Pool } from "mysql2/promise";
import { normalizeEvolutionRecipient } from "./evolution/client";

export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;
export const MESSAGE_EDIT_EXPIRED_ERROR =
  "O prazo máximo de 15 minutos para editar esta mensagem no WhatsApp já expirou.";

const LEADING_OPERATOR_PREFIX_REGEX = /^\*([^*\r\n]{1,120})\*(\r?\n){1,2}/;

export function extractOperatorPrefix(message: string): {
  prefix: string | null;
  operatorName: string | null;
  cleanText: string;
} {
  const raw = String(message ?? "");
  const match = raw.match(LEADING_OPERATOR_PREFIX_REGEX);
  if (!match) {
    return { prefix: null, operatorName: null, cleanText: raw };
  }
  return {
    prefix: match[0],
    operatorName: match[1]?.trim() || null,
    cleanText: raw.slice(match[0].length),
  };
}

export function buildEditedMessagePayloads(params: {
  originalMessage: string;
  senderNameSnapshot?: string | null;
  newText: string;
}): {
  cleanText: string;
  whatsAppText: string;
  storedMessage: string;
} {
  const trimmedNewText = params.newText.trim();
  if (!trimmedNewText) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "O texto da mensagem não pode ficar vazio.",
    });
  }

  const original = extractOperatorPrefix(params.originalMessage);
  const incoming = extractOperatorPrefix(trimmedNewText);

  // If the caller accidentally kept the same operator prefix in newText, strip it once
  const cleanText =
    incoming.prefix &&
    ((original.operatorName &&
      incoming.operatorName?.toLowerCase() === original.operatorName.toLowerCase()) ||
      (params.senderNameSnapshot?.trim() &&
        incoming.operatorName?.toLowerCase() === params.senderNameSnapshot.trim().toLowerCase()))
      ? incoming.cleanText.trim()
      : trimmedNewText;

  if (!cleanText) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "O texto da mensagem não pode ficar vazio.",
    });
  }

  const storedMessage = original.prefix ? `${original.prefix}${cleanText}` : cleanText;

  let whatsAppText: string;
  if (original.prefix) {
    whatsAppText = `${original.prefix}${cleanText}`;
  } else if (params.senderNameSnapshot?.trim()) {
    whatsAppText = `*${params.senderNameSnapshot.trim()}*\n\n${cleanText}`;
  } else {
    whatsAppText = cleanText;
  }

  return {
    cleanText,
    whatsAppText,
    storedMessage,
  };
}

export function validateEditableMessage(params: {
  direction: string | null | undefined;
  messageType: string | null | undefined;
  externalMessageId: string | null | undefined;
  timestamp: string | Date | null | undefined;
  nowMs?: number;
}): void {
  if (params.direction !== "outbound") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Somente mensagens enviadas pelo atendente podem ser editadas.",
    });
  }

  const normalizedType = (params.messageType || "text").toLowerCase();
  if (normalizedType !== "text") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Somente mensagens de texto podem ser editadas no WhatsApp.",
    });
  }

  if (!params.externalMessageId?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Esta mensagem ainda não foi confirmada no WhatsApp e não pode ser editada.",
    });
  }

  const sentAtMs =
    params.timestamp instanceof Date
      ? params.timestamp.getTime()
      : params.timestamp
        ? new Date(params.timestamp).getTime()
        : Number.NaN;

  const nowMs = params.nowMs ?? Date.now();
  if (Number.isNaN(sentAtMs) || nowMs - sentAtMs > MESSAGE_EDIT_WINDOW_MS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: MESSAGE_EDIT_EXPIRED_ERROR,
    });
  }
}

export function resolveEvolutionEditTarget(params: {
  providerMessageReference?: string | null;
  externalMessageId: string;
  conversationPhone?: string | null;
}): {
  number: string;
  key: {
    remoteJid: string;
    fromMe: boolean;
    id: string;
    participant?: string;
  };
} {
  let refKey: Record<string, unknown> | null = null;
  if (typeof params.providerMessageReference === "string" && params.providerMessageReference.trim()) {
    try {
      const parsed = JSON.parse(params.providerMessageReference);
      if (parsed && typeof parsed === "object" && parsed.key && typeof parsed.key === "object") {
        refKey = parsed.key as Record<string, unknown>;
      }
    } catch {
      refKey = null;
    }
  }
  const rawRemoteJid = typeof refKey?.remoteJid === "string" ? refKey.remoteJid.trim() : "";
  const id = (typeof refKey?.id === "string" && refKey.id.trim()) || params.externalMessageId.trim();
  const participant = typeof refKey?.participant === "string" && refKey.participant.trim()
    ? refKey.participant.trim()
    : undefined;

  let remoteJid = rawRemoteJid;
  let number = "";

  if (remoteJid) {
    number = remoteJid.includes("@") ? remoteJid.split("@")[0] : remoteJid;
  } else if (params.conversationPhone?.trim()) {
    const normalized = normalizeEvolutionRecipient(params.conversationPhone);
    number = normalized;
    remoteJid = normalized.includes("@") ? normalized : `${normalized}@s.whatsapp.net`;
  }

  if (!remoteJid || !number) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Não foi possível identificar o destinatário da mensagem no WhatsApp.",
    });
  }

  return {
    number,
    key: {
      remoteJid,
      fromMe: true,
      id,
      ...(participant ? { participant } : {}),
    },
  };
}

export interface EditableMessageRow {
  messageId: string;
  conversationId: string;
  clientId: string;
  externalMessageId: string | null;
  provider: string | null;
  integrationId: string | null;
  providerMessageReference: string | null;
  direction: string | null;
  messageType: string | null;
  senderNameSnapshot: string | null;
  message: string;
  timestamp: string | Date | null;
  conversationPhone: string | null;
}

export interface EditMessageDeps {
  evoUpdateMessage: (
    instanceName: string,
    payload: {
      number: string;
      key: {
        remoteJid: string;
        fromMe: boolean;
        id: string;
        participant?: string;
      };
      text: string;
    }
  ) => Promise<unknown>;
  instanceNameFor: (clientId: string) => string;
  emitEvent?: (
    clientId: string,
    event: string,
    payload: Record<string, unknown>
  ) => Promise<void> | void;
  now?: () => Date;
}

export async function executeConversationMessageEdit(
  pool: Pick<Pool, "execute">,
  input: {
    clientId: string;
    conversationId: string;
    messageId: string;
    text: string;
  },
  deps: EditMessageDeps
): Promise<{
  success: true;
  messageId: string;
  conversationId: string;
  externalMessageId: string;
  text: string;
  message: string;
  editedAt: string;
}> {
  const [rows] = (await pool.execute(
    `SELECT
       m.message_id AS messageId,
       m.conversation_id AS conversationId,
       m.client_id AS clientId,
       m.external_message_id AS externalMessageId,
       m.provider AS provider,
       m.integration_id AS integrationId,
       m.provider_message_reference AS providerMessageReference,
       m.direction AS direction,
       m.message_type AS messageType,
       m.sender_name_snapshot AS senderNameSnapshot,
       m.message AS message,
       m.timestamp AS timestamp,
       c.phone AS conversationPhone
     FROM megadesk_domain_conversations_messages m
     JOIN megadesk_domain_conversations c
       ON c.conversation_id = m.conversation_id AND c.client_id = m.client_id
     WHERE m.client_id = ?
       AND m.conversation_id = ?
       AND m.message_id = ?
     LIMIT 1`,
    [input.clientId, input.conversationId, input.messageId]
  )) as [EditableMessageRow[], unknown];

  const row = rows[0];
  if (!row) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Mensagem não encontrada nesta conversa.",
    });
  }

  const now = deps.now ? deps.now() : new Date();
  validateEditableMessage({
    direction: row.direction,
    messageType: row.messageType,
    externalMessageId: row.externalMessageId,
    timestamp: row.timestamp,
    nowMs: now.getTime(),
  });

  const { whatsAppText, storedMessage } = buildEditedMessagePayloads({
    originalMessage: row.message,
    senderNameSnapshot: row.senderNameSnapshot,
    newText: input.text,
  });

  const target = resolveEvolutionEditTarget({
    providerMessageReference: row.providerMessageReference,
    externalMessageId: row.externalMessageId!,
    conversationPhone: row.conversationPhone,
  });

  const instanceName = row.integrationId?.trim() || deps.instanceNameFor(input.clientId);

  try {
    await deps.evoUpdateMessage(instanceName, {
      number: target.number,
      key: target.key,
      text: whatsAppText,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Erro ao atualizar mensagem no WhatsApp.";
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: `Não foi possível editar a mensagem no WhatsApp: ${detail}`,
    });
  }

  const editedAtIso = now.toISOString();
  await pool.execute(
    `UPDATE megadesk_domain_conversations_messages
     SET message = ?, edited_at = ?, updated_at = NOW()
     WHERE client_id = ? AND conversation_id = ? AND message_id = ?`,
    [storedMessage, now, input.clientId, input.conversationId, input.messageId]
  );

  // If this is the latest message in the conversation, refresh last_message preview
  await pool.execute(
    `UPDATE megadesk_domain_conversations c
     SET c.last_message = ?, c.updated_at = NOW()
     WHERE c.client_id = ?
       AND c.conversation_id = ?
       AND (
         SELECT m2.message_id
         FROM megadesk_domain_conversations_messages m2
         WHERE m2.client_id = c.client_id AND m2.conversation_id = c.conversation_id
         ORDER BY m2.timestamp DESC, m2.message_id DESC
         LIMIT 1
       ) = ?`,
    [storedMessage, input.clientId, input.conversationId, input.messageId]
  );

  const eventPayload = {
    clientId: input.clientId,
    conversationId: input.conversationId,
    messageId: input.messageId,
    externalMessageId: row.externalMessageId!,
    text: storedMessage,
    message: storedMessage,
    editedAt: editedAtIso,
  };

  if (deps.emitEvent) {
    await Promise.resolve(deps.emitEvent(input.clientId, "conversation:message_edited", eventPayload)).catch(() => {});
    await Promise.resolve(deps.emitEvent(input.clientId, "conversation:updated", {
      clientId: input.clientId,
      conversationId: input.conversationId,
    })).catch(() => {});
  }

  return {
    success: true,
    messageId: input.messageId,
    conversationId: input.conversationId,
    externalMessageId: row.externalMessageId!,
    text: storedMessage,
    message: storedMessage,
    editedAt: editedAtIso,
  };
}
