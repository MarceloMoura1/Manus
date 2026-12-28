/**
 * Evolution Webhook Handler
 * Recebe eventos da Evolution API e os processa:
 *   - CONNECTION_UPDATE  → atualiza status da sessão
 *   - QRCODE_UPDATED     → notifica frontend via Socket.IO
 *   - MESSAGES_UPSERT    → salva mensagem recebida na conversa
 */

import type { Request, Response } from "express";
import { upsertSession, instanceNameFor } from "./session-store";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { getPool } from "../db";
import { generateConversationPublicCode, withPublicCodeRetry } from "../conversation-public-code";
import { persistCanonicalMessage } from "../conversation-message-store";
import { normalizeProviderMessageReference, type ProviderMessageReference } from "../conversation-provider-reference";
import {
  decodeConversationMediaDataUrl,
  removeConversationMedia,
  type ConversationMediaReferenceV2,
  writeConversationMedia,
} from "../conversation-media-storage";
import { getEvolutionWebhookSecret } from "./config";
import { WriteFreezeError, type PreparedWebhook } from "../write-freeze";
import { evoGetMediaBase64, normalizeEvolutionRecipient } from "./client";
import { contactPhoneStorageDigitsVariants } from "../../shared/contact-phone";
import {
  cleanupExpiredConversationReceipts,
  persistConversationReceipt,
  persistOrApplyConversationReceipt,
  type ConversationReceiptPersistenceResult,
} from "../conversation-receipt-store";

// Socket.IO — importado dinamicamente para evitar dependência circular
export type EvolutionRealtimeDeliveryResult = {
  attempted: boolean;
  succeeded: boolean;
  recipientCount: number;
  candidateCount: number;
  outcome: "delivered" | "partial" | "no_recipients" | "no_eligible_recipients" | "failed";
  failureClass: "SOCKET_DELIVERY_FAILED" | "NO_ELIGIBLE_RECIPIENTS" | null;
};

type OperationalDelivery = { candidates: number; emitted: number; disconnected: number; roleFiltered: number };
type RealtimeAdapterLoader = () => Promise<{
  emitOperationalTenantEventAsync: (clientId: string, event: string, data: unknown) => Promise<OperationalDelivery>;
}>;

export async function emitToClient(
  clientId: string,
  event: string,
  data: unknown,
  loadAdapter: RealtimeAdapterLoader = () => import("../modules/whatsapp/socket/whatsapp.socket"),
): Promise<EvolutionRealtimeDeliveryResult> {
  try {
    const { emitOperationalTenantEventAsync } = await loadAdapter();
    const delivery = await emitOperationalTenantEventAsync(clientId, event, data);
    if (delivery.candidates === 0) {
      return { attempted: false, succeeded: false, recipientCount: 0, candidateCount: 0,
        outcome: "no_recipients", failureClass: null };
    }
    if (delivery.emitted === 0) {
      return { attempted: true, succeeded: false, recipientCount: 0, candidateCount: delivery.candidates,
        outcome: "no_eligible_recipients", failureClass: "NO_ELIGIBLE_RECIPIENTS" };
    }
    const partial = delivery.emitted < delivery.candidates;
    return { attempted: true, succeeded: true, recipientCount: delivery.emitted, candidateCount: delivery.candidates,
      outcome: partial ? "partial" : "delivered", failureClass: null };
  } catch {
    console.error("[Evolution Realtime] Falha ao entregar evento.", { event });
    return { attempted: true, succeeded: false, recipientCount: 0, candidateCount: 0,
      outcome: "failed", failureClass: "SOCKET_DELIVERY_FAILED" };
  }
}

/** Resolve clientId a partir do instanceName (ex: "megadesk-cliente-001" → "cliente-001") */
export async function clientIdFromInstance(instanceName: string): Promise<string | null> {
  const [rows] = await getPool().execute(
    `SELECT s.client_id AS clientId
       FROM megadesk_evolution_sessions s
       JOIN megadesk_domain_clients c ON c.client_id = s.client_id
      WHERE s.instance_name = ? AND c.status = 'active' AND c.access_released = 1
      LIMIT 1`,
    [instanceName],
  ) as any[];
  return rows?.[0]?.clientId ?? null;
}

// ─── Tipos de payload Evolution ──────────────────────────────────────────────

interface EvolutionWebhookPayload {
  event: string;
  instance: string;         // instanceName
  data: Record<string, any>;
}

function secureSecretMatch(received: unknown, expected: string): boolean {
  if (typeof received !== "string") return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function evolutionProviderEventId(data: unknown): string | null {
  const candidates = Array.isArray(data) ? data : [data];
  const ids = candidates.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, any>;
    return [record.id, record.keyId, record.messageId, record.key?.id]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 180)
      .map(value => value.trim());
  });
  return ids.length ? [...new Set(ids)].sort().join(",") : null;
}

export async function prepareEvolutionWebhookSpool(req: Request): Promise<PreparedWebhook> {
  let expected: string;
  try { expected = getEvolutionWebhookSecret(); }
  catch { throw new WriteFreezeError("Evolution webhook indisponível.", "INVALID_WEBHOOK"); }
  if (!secureSecretMatch(req.headers["x-megadesk-webhook-secret"], expected)) {
    throw new WriteFreezeError("Evolution webhook não autenticado.", "INVALID_WEBHOOK");
  }
  const payload = req.body as Partial<EvolutionWebhookPayload>;
  if (typeof payload?.event !== "string" || typeof payload?.instance !== "string"
    || !payload.event.trim() || !payload.instance.trim() || payload.data === null || typeof payload.data !== "object") {
    throw new WriteFreezeError("Payload Evolution inválido.", "INVALID_WEBHOOK");
  }
  const clientId = await clientIdFromInstance(payload.instance);
  if (!clientId) throw new WriteFreezeError("Instância Evolution desconhecida.", "INVALID_WEBHOOK");
  return {
    provider: "evolution",
    event: normalizeEvolutionEvent(payload.event),
    providerEventId: evolutionProviderEventId(payload.data),
    bindings: [{ tenantId: clientId, integrationId: payload.instance }],
  };
}

export function normalizeEvolutionEvent(event: string): string {
  return event.trim().toUpperCase().replace(/[.\-\s]+/g, "_");
}

const EVOLUTION_RECEIPT_STATUS: Record<string, "pending" | "sent" | "delivered" | "read" | "played" | "failed"> = {
  PENDING: "pending",
  SERVER_ACK: "sent",
  SENT: "sent",
  DELIVERY_ACK: "delivered",
  DELIVERED: "delivered",
  RECEIPT: "delivered",
  READ: "read",
  VIEWED: "read",
  PLAYED: "played",
  ERROR: "failed",
  FAILED: "failed",
};

export function canonicalEvolutionReceiptStatus(value: unknown): "pending" | "sent" | "delivered" | "read" | "played" | "failed" | null {
  if (value === 1 || value === "1") return "sent";
  if (value === 2 || value === "2") return "sent";
  if (value === 3 || value === "3") return "delivered";
  if (value === 4 || value === "4") return "read";
  if (value === 5 || value === "5") return "played";
  if (value === 0 || value === "0") return "failed";

  if (typeof value !== "string") return null;
  return EVOLUTION_RECEIPT_STATUS[value.trim().toUpperCase()] ?? null;
}

export function canonicalEvolutionEventTimestamp(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!raw) return null;

  let milliseconds: number;
  if (/^\d{10}$/.test(raw)) {
    milliseconds = Number(raw) * 1_000;
  } else if (/^\d{13}$/.test(raw)) {
    milliseconds = Number(raw);
  } else if (typeof value === "string") {
    milliseconds = Date.parse(raw);
  } else {
    return null;
  }

  const minimum = Date.UTC(2000, 0, 1);
  // MySQL TIMESTAMP tops out in January 2038; reject unpersistable provider values.
  const maximum = Date.UTC(2038, 0, 19);
  if (!Number.isFinite(milliseconds) || milliseconds < minimum || milliseconds >= maximum) return null;
  return new Date(milliseconds).toISOString();
}

/** Supports Evolution's webhook (`keyId` + `status`) and native (`key.id` + `update.status`) update shapes. */
export function parseEvolutionMessageStatusUpdates(data: Record<string, any> | Record<string, any>[]): Array<{ externalMessageId: string; status: "pending" | "sent" | "delivered" | "read" | "played" | "failed"; providerEventAt: string | null }> {
  const candidates = Array.isArray(data)
    ? data
    : Array.isArray(data?.updates)
      ? data.updates
      : Array.isArray(data?.messages)
        ? data.messages
        : [data];
  return candidates.flatMap((item: Record<string, any>) => {
    const externalMessageId = [
      item?.keyId, item?.messageId, item?.key?.id, item?.id,
      item?.update?.key?.id, item?.update?.id, item?.update?.keyId,
    ].find((value): value is string => typeof value === "string"
      && value.trim().length > 0 && value.trim().length <= 180)?.trim();
    const rawStatus = item?.update?.status ?? item?.status ?? item?.update?.ack ?? item?.ack;
    const status = canonicalEvolutionReceiptStatus(rawStatus);
    const providerEventAt = canonicalEvolutionEventTimestamp(
      item?.timestamp ?? item?.messageTimestamp ?? item?.update?.timestamp ?? item?.update?.messageTimestamp,
    );
    return externalMessageId && status ? [{ externalMessageId, status, providerEventAt }] : [];
  });
}

export function evolutionPhoneCandidates(key: Record<string, any> | undefined): string[] {
  const primary = typeof key?.remoteJid === "string" ? key.remoteJid : "";
  const alternative = typeof key?.remoteJidAlt === "string" ? key.remoteJidAlt : "";
  const jid = primary.endsWith("@lid") && alternative ? alternative : primary || alternative;
  if (!jid || jid.includes("@g.us") || jid.endsWith("@lid")) return [];

  const digits = jid.replace(/@(?:s\.whatsapp\.net|lid)$/, "").replace(/\D/g, "");
  if (!digits) return [];
  let canonical: string;
  try { canonical = normalizeEvolutionRecipient(digits); } catch { return []; }
  const candidates = [canonical, digits];
  if (canonical.startsWith("55") && (canonical.length === 12 || canonical.length === 13)) {
    candidates.push(canonical.slice(2));
  }
  return Array.from(new Set(candidates));
}

// ─── Handler principal ───────────────────────────────────────────────────────

export async function handleEvolutionWebhook(req: Request, res: Response): Promise<void> {
  // Validar segredo exclusivo do webhook.
  let expectedKey: string;
  try {
    expectedKey = getEvolutionWebhookSecret();
  } catch {
    res.status(503).json({ error: "Evolution webhook is not configured" });
    return;
  }
  const receivedKey = req.headers["x-megadesk-webhook-secret"];
  if (!secureSecretMatch(receivedKey, expectedKey)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const payload = req.body as EvolutionWebhookPayload;
    if (!payload?.event || !payload?.instance) {
      res.status(400).json({ error: "Invalid webhook payload" });
      return;
    }

    const clientId = await clientIdFromInstance(payload.instance);
    if (!clientId) {
      res.status(404).json({ error: "Unknown instance" });
      return;
    }
    const event = normalizeEvolutionEvent(payload.event);

    switch (event) {
      case "CONNECTION_UPDATE":
        await handleConnectionUpdate(clientId, payload.instance, payload.data);
        break;

      case "QRCODE_UPDATED":
        await handleQRCodeUpdated(clientId, payload.data);
        break;

      case "MESSAGES_UPSERT":
        {
          const outcome = await handleMessagesUpsert(clientId, payload.instance, payload.data);
          res.status(200).json({ ok: true, outcome });
          return;
        }

      case "MESSAGES_UPDATE":
        await handleMessagesUpdate(clientId, payload.instance, payload.data);
        break;

      default:
        res.status(204).send();
        return;
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    if (err instanceof EvolutionWebhookPayloadError) {
      console.warn("[Evolution Webhook] MESSAGES_UPSERT payload rejected");
      res.status(400).json({ error: "Unprocessable MESSAGES_UPSERT payload" });
      return;
    }
    console.error("[Evolution Webhook] event processing failed");
    res.status(503).json({ error: "Webhook processing failed" });
  }
}

export type EvolutionReceiptTelemetry = {
  event: "evolution_receipt_update";
  status: "pending" | "sent" | "delivered" | "read" | "played" | "failed";
  clientId: string;
  integrationId: string;
  externalMessageIdHash: string;
  receivedAt: string;
  providerEventAt: string | null;
  providerToWebhookMs: number | null;
  persistenceCompletedAt: string;
  webhookToPersistenceMs: number;
  realtimeEmittedAt: string | null;
  persistenceToRealtimeMs: number | null;
  realtimeAttempted: boolean | null;
  realtimeEmitSucceeded: boolean | null;
  realtimeRecipientCount: number | null;
  realtimeOutcome: EvolutionRealtimeDeliveryResult["outcome"] | null;
  realtimeFailureClass: EvolutionRealtimeDeliveryResult["failureClass"];
  affectedRows: number;
  matchedRows: number;
  applied: boolean;
  zeroMatch: boolean;
  deferred: boolean;
  persistenceOutcome: "APPLIED" | "STALE_OR_DUPLICATE" | "RECEIPT_DEFERRED";
  storedStatus: string | null;
};

type ReceiptUpdateDependencies = {
  execute?: (sql: string, values: unknown[]) => Promise<[unknown, unknown?]>;
  emit?: (clientId: string, event: string, data: unknown) => Promise<EvolutionRealtimeDeliveryResult>;
  recordTelemetry?: (telemetry: EvolutionReceiptTelemetry) => void;
  now?: () => Date;
};

export interface EvolutionMessageEditEvent {
  externalMessageId: string;
  newText: string;
}

function extractEditedTextFromMessagePayload(payload: unknown): string {
  if (!isEvolutionMessageRecord(payload)) return "";
  const content = unwrapEvolutionMessageContent(payload);
  const text =
    (typeof content.conversation === "string" && content.conversation) ||
    (typeof content.extendedTextMessage?.text === "string" && content.extendedTextMessage.text) ||
    (typeof content.imageMessage?.caption === "string" && content.imageMessage.caption) ||
    (typeof content.videoMessage?.caption === "string" && content.videoMessage.caption) ||
    (typeof content.documentMessage?.caption === "string" && content.documentMessage.caption) ||
    "";
  return text.trim();
}

function isProtocolEditType(type: unknown): boolean {
  return type === 14 || type === "14" || String(type ?? "").toUpperCase() === "MESSAGE_EDIT";
}

export function extractEvolutionMessageEdit(item: unknown): EvolutionMessageEditEvent | null {
  if (!isEvolutionMessageRecord(item)) return null;

  const fallbackId =
    (typeof item.key?.id === "string" && item.key.id.trim()) ||
    (typeof item.keyId === "string" && item.keyId.trim()) ||
    (typeof item.id === "string" && item.id.trim()) ||
    "";

  // Candidate containers where Evolution / Baileys places edited message payloads
  const messageContainers: Record<string, any>[] = [];
  if (isEvolutionMessageRecord(item.message)) messageContainers.push(unwrapEvolutionMessageContent(item.message));
  if (isEvolutionMessageRecord(item.update?.message)) messageContainers.push(unwrapEvolutionMessageContent(item.update.message));
  if (isEvolutionMessageRecord(item.editedMessage)) messageContainers.push({ editedMessage: item.editedMessage });
  if (isEvolutionMessageRecord(item.protocolMessage)) messageContainers.push({ protocolMessage: item.protocolMessage });

  for (const container of messageContainers) {
    // 1. Direct protocolMessage with type 14 / MESSAGE_EDIT
    if (isEvolutionMessageRecord(container.protocolMessage) && isProtocolEditType(container.protocolMessage.type)) {
      const targetId =
        (typeof container.protocolMessage.key?.id === "string" && container.protocolMessage.key.id.trim()) ||
        fallbackId;
      const newText = extractEditedTextFromMessagePayload(container.protocolMessage.editedMessage);
      if (targetId && newText) {
        return { externalMessageId: targetId, newText };
      }
    }

    // 2. editedMessage wrapper (may contain message.protocolMessage or direct message text)
    if (isEvolutionMessageRecord(container.editedMessage)) {
      const inner = isEvolutionMessageRecord(container.editedMessage.message)
        ? unwrapEvolutionMessageContent(container.editedMessage.message)
        : unwrapEvolutionMessageContent(container.editedMessage);

      if (isEvolutionMessageRecord(inner.protocolMessage)) {
        const targetId =
          (typeof inner.protocolMessage.key?.id === "string" && inner.protocolMessage.key.id.trim()) ||
          fallbackId;
        const newText = extractEditedTextFromMessagePayload(inner.protocolMessage.editedMessage);
        if (targetId && newText) {
          return { externalMessageId: targetId, newText };
        }
      }

      const directText = extractEditedTextFromMessagePayload(inner);
      if (fallbackId && directText) {
        return { externalMessageId: fallbackId, newText: directText };
      }
    }
  }

  return null;
}

export function parseEvolutionMessageEdits(data: unknown): EvolutionMessageEditEvent[] {
  const rawItems = Array.isArray(data)
    ? data
    : isEvolutionMessageRecord(data) && Array.isArray(data.messages)
      ? data.messages
      : data
        ? [data]
        : [];
  const edits: EvolutionMessageEditEvent[] = [];
  for (const item of rawItems) {
    const parsed = extractEvolutionMessageEdit(item);
    if (parsed) edits.push(parsed);
  }
  return edits;
}

export async function applyInboundEvolutionMessageEdit(
  clientId: string,
  integrationId: string,
  edit: EvolutionMessageEditEvent,
  dependencies: ReceiptUpdateDependencies = {},
): Promise<{ applied: boolean; conversationId?: string; messageId?: string }> {
  const execute = dependencies.execute ?? (async (sql: string, values: unknown[]) => (
    getPool().execute(sql, values) as unknown as Promise<[unknown, unknown?]>
  ));
  const emit = dependencies.emit ?? emitToClient;
  const now = dependencies.now ?? (() => new Date());
  const editedDate = now();
  const editedAtIso = editedDate.toISOString();

  const [rows] = (await execute(
    `SELECT message_id AS messageId, conversation_id AS conversationId
     FROM megadesk_domain_conversations_messages
     WHERE client_id = ?
       AND provider = 'evolution'
       AND external_message_id = ?
       AND (integration_id = ? OR integration_id IS NULL OR integration_id = '')
     LIMIT 1`,
    [clientId, edit.externalMessageId, integrationId],
  )) as [Array<{ messageId: string; conversationId: string }>, unknown?];

  const found = Array.isArray(rows) ? rows[0] : undefined;
  if (!found?.messageId || !found?.conversationId) {
    return { applied: false };
  }

  await execute(
    `UPDATE megadesk_domain_conversations_messages
     SET message = ?, edited_at = ?, updated_at = NOW()
     WHERE client_id = ? AND conversation_id = ? AND message_id = ?`,
    [edit.newText, editedDate, clientId, found.conversationId, found.messageId],
  );

  await execute(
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
    [edit.newText, clientId, found.conversationId, found.messageId],
  );

  await emit(clientId, "conversation:message_edited", {
    clientId,
    conversationId: found.conversationId,
    messageId: found.messageId,
    externalMessageId: edit.externalMessageId,
    text: edit.newText,
    message: edit.newText,
    editedAt: editedAtIso,
  }).catch(() => {});

  await emit(clientId, "conversation:updated", {
    clientId,
    conversationId: found.conversationId,
  }).catch(() => {});

  return {
    applied: true,
    conversationId: found.conversationId,
    messageId: found.messageId,
  };
}

export async function handleMessagesUpdate(
  clientId: string,
  integrationId: string,
  data: Record<string, any> | Record<string, any>[],
  dependencies: ReceiptUpdateDependencies = {},
): Promise<void> {
  const execute = dependencies.execute ?? (async (sql: string, values: unknown[]) => (
    getPool().execute(sql, values) as unknown as Promise<[unknown, unknown?]>
  ));
  const emit = dependencies.emit ?? emitToClient;
  const recordTelemetry = dependencies.recordTelemetry ?? ((telemetry: EvolutionReceiptTelemetry) => {
    console.info("[Evolution Receipt]", telemetry);
  });
  const now = dependencies.now ?? (() => new Date());
  const webhookReceivedDate = now();
  const receivedAt = webhookReceivedDate.toISOString();

  // Processar edições de mensagem recebidas via MESSAGES_UPDATE (Evolution API v2)
  for (const edit of parseEvolutionMessageEdits(data)) {
    await applyInboundEvolutionMessageEdit(clientId, integrationId, edit, { execute, emit, now });
  }

  for (const update of parseEvolutionMessageStatusUpdates(data)) {
    const receiptInput = {
      clientId,
      provider: "evolution",
      integrationId,
      externalMessageId: update.externalMessageId,
      status: update.status,
      providerEventAt: update.providerEventAt,
      receivedAt: webhookReceivedDate,
    } as const;
    let persistence: ConversationReceiptPersistenceResult;
    if (dependencies.execute) {
      persistence = await persistOrApplyConversationReceipt({ execute }, receiptInput);
    } else {
      persistence = await persistConversationReceipt(getPool(), receiptInput);
      if (persistence.deferred) {
        await cleanupExpiredConversationReceipts(getPool()).catch(() => {
          console.warn("[Evolution Receipt] bounded expiry cleanup failed");
        });
      }
    }
    const { affectedRows, matchedRows, applied, deferred, zeroMatch, storedStatus } = persistence;
    const persistenceCompletedDate = now();
    let realtimeEmittedAt: string | null = null;
    let realtimeAttempted: boolean | null = null;
    let realtimeEmitSucceeded: boolean | null = null;
    let realtimeRecipientCount: number | null = null;
    let realtimeOutcome: EvolutionRealtimeDeliveryResult["outcome"] | null = null;
    let realtimeFailureClass: EvolutionRealtimeDeliveryResult["failureClass"] = null;

    if (applied) {
      try {
        const receiptPayload = {
          clientId,
          ...(persistence.messageId ? { messageId: persistence.messageId } : {}),
          externalMessageId: update.externalMessageId,
          status: update.status,
          receivedAt,
        };
        const delivery = await emit(clientId, "conversation:receipt", receiptPayload);
        await emit(clientId, "message:status_updated", receiptPayload).catch(() => null);
        realtimeAttempted = delivery.attempted;
        realtimeEmitSucceeded = delivery.succeeded;
        realtimeRecipientCount = delivery.recipientCount;
        realtimeOutcome = delivery.outcome;
        realtimeFailureClass = delivery.failureClass;
      } catch {
        realtimeAttempted = true;
        realtimeEmitSucceeded = false;
        realtimeRecipientCount = 0;
        realtimeOutcome = "failed";
        realtimeFailureClass = "SOCKET_DELIVERY_FAILED";
      }
      realtimeEmittedAt = now().toISOString();
    }

    const providerEventTime = update.providerEventAt === null ? null : Date.parse(update.providerEventAt);
    const realtimeEmittedTime = realtimeEmittedAt === null ? null : Date.parse(realtimeEmittedAt);
    const telemetry: EvolutionReceiptTelemetry = {
      event: "evolution_receipt_update",
      status: update.status,
      clientId,
      integrationId,
      externalMessageIdHash: createHash("sha256").update(update.externalMessageId).digest("hex"),
      receivedAt,
      providerEventAt: update.providerEventAt,
      providerToWebhookMs: providerEventTime === null ? null : webhookReceivedDate.getTime() - providerEventTime,
      persistenceCompletedAt: persistenceCompletedDate.toISOString(),
      webhookToPersistenceMs: persistenceCompletedDate.getTime() - webhookReceivedDate.getTime(),
      realtimeEmittedAt,
      persistenceToRealtimeMs: realtimeEmittedTime === null ? null : realtimeEmittedTime - persistenceCompletedDate.getTime(),
      realtimeAttempted,
      realtimeEmitSucceeded,
      realtimeRecipientCount,
      realtimeOutcome,
      realtimeFailureClass,
      affectedRows,
      matchedRows,
      applied,
      zeroMatch,
      deferred,
      persistenceOutcome: deferred ? "RECEIPT_DEFERRED" : applied ? "APPLIED" : "STALE_OR_DUPLICATE",
      storedStatus,
    };
    recordTelemetry(telemetry);
  }
}

// ─── CONNECTION_UPDATE ───────────────────────────────────────────────────────

async function handleConnectionUpdate(
  clientId: string,
  instanceName: string,
  data: Record<string, any>
): Promise<void> {
  const state: string = data?.state || data?.connection || "";
  const phoneNumber: string | null = data?.wuid?.replace(/@s\.whatsapp\.net$/, "") || null;

  // "open"       → conectado
  // "connecting" → aguardando QR / reconectando
  // "close"      → DESCONECTADO (não "connecting"!)
  // demais       → desconectado
  let status: "disconnected" | "connecting" | "connected";
  if (state === "open")        status = "connected";
  else if (state === "connecting") status = "connecting";
  else                         status = "disconnected"; // close, logout, conflict, etc.

  await upsertSession(clientId, instanceName, status, phoneNumber);

  console.log(`[Evolution] tenant session status updated: clientId=${clientId} status=${status}`);

  // Notifica o frontend em tempo real
  await emitToClient(clientId, "whatsapp:status", {
    clientId,
    status,
    phoneNumber: phoneNumber || null,
  });
}

// ─── QRCODE_UPDATED ──────────────────────────────────────────────────────────

async function handleQRCodeUpdated(
  clientId: string,
  data: Record<string, any>
): Promise<void> {
  const raw: string =
    data?.qrcode?.base64 ||
    data?.base64 ||
    data?.qrcode ||
    "";

  if (!raw) return;

  const base64 = raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`;

  // Atualiza status para "connecting" no banco
  const instanceName = instanceNameFor(clientId);
  await upsertSession(clientId, instanceName, "connecting");

  // Envia o QR atualizado ao frontend via socket (útil se o QR expirou e foi regenerado)
  await emitToClient(clientId, "whatsapp:qrcode", { clientId, base64 });
}

// ─── MESSAGES_UPSERT ─────────────────────────────────────────────────────────

type InboundMessagesUpsertOutcome = "persisted" | "duplicate" | "ignored";

class EvolutionWebhookPayloadError extends Error {}

function isEvolutionMessageRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isEvolutionMessageEnvelope(value: unknown): value is Record<string, any> {
  return isEvolutionMessageRecord(value)
    && isEvolutionMessageRecord(value.key)
    && isEvolutionMessageRecord(value.message);
}

export function normalizeMessagesUpsertPayload(data: unknown): Record<string, any>[] {
  if (!isEvolutionMessageRecord(data)) {
    throw new EvolutionWebhookPayloadError("MESSAGES_UPSERT data must be an object");
  }
  if (Array.isArray(data.messages)) {
    if (!data.messages.length || !data.messages.every(isEvolutionMessageEnvelope)) {
      throw new EvolutionWebhookPayloadError("MESSAGES_UPSERT messages must contain key and message objects");
    }
    return data.messages;
  }
  if (isEvolutionMessageEnvelope(data.messages)) return [data.messages];
  if (isEvolutionMessageEnvelope(data)) return [data];
  throw new EvolutionWebhookPayloadError("MESSAGES_UPSERT message envelope is unsupported");
}

const EVOLUTION_MESSAGE_WRAPPERS = [
  "ephemeralMessage",
  "documentWithCaptionMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
] as const;

/**
 * Baileys wraps some real media (notably iOS audio and view-once messages) in
 * one or more container messages. Keep the original envelope for provider
 * downloads/quotes, but inspect the innermost content for MegaDesk metadata.
 */
export function unwrapEvolutionMessageContent(value: unknown): Record<string, any> {
  let content = isEvolutionMessageRecord(value) ? value : {};
  const visited = new Set<Record<string, any>>();
  for (let depth = 0; depth < 8 && !visited.has(content); depth += 1) {
    visited.add(content);
    const wrapper = EVOLUTION_MESSAGE_WRAPPERS
      .map(key => content[key])
      .find(candidate => isEvolutionMessageRecord(candidate) && isEvolutionMessageRecord(candidate.message));
    if (!wrapper) break;
    content = wrapper.message;
  }
  return content;
}

/** Provider download endpoint needs the real typed message, not a Baileys wrapper. */
export function evolutionMediaDownloadEnvelope(message: Record<string, any>): Record<string, any> {
  const content = unwrapEvolutionMessageContent(message.message);
  return content === message.message ? message : { ...message, message: content };
}

async function handleMessagesUpsert(
  clientId: string,
  instanceName: string,
  data: unknown,
): Promise<InboundMessagesUpsertOutcome> {
  // Evolution pode enviar "messages" como array ou objeto único
  const messages = normalizeMessagesUpsertPayload(data);
  let persisted = 0;
  let duplicate = 0;

  for (const msg of messages) {
    // Interceptar edições de mensagem (protocolMessage type 14 / editedMessage)
    // antes de ignorar fromMe ou inserir como nova mensagem duplicada.
    const inboundEdit = extractEvolutionMessageEdit(msg);
    if (inboundEdit) {
      const editResult = await applyInboundEvolutionMessageEdit(clientId, instanceName, inboundEdit);
      if (editResult.applied) persisted += 1;
      continue;
    }

    // Ignorar mensagens enviadas por nós (fromMe)
    if (msg?.key?.fromMe) continue;

    const phoneCandidates = evolutionPhoneCandidates(msg?.key);
    if (!phoneCandidates.length) continue;

    // Extrai texto, mídia e contatos. Com webhookBase64=true, a Evolution inclui
    // o binário para persistência compartilhada no banco do tenant.
    const parsed = parseEvolutionIncomingMessage(msg);
    if (!parsed) continue;
    const { text, payload } = parsed;
    if (payload.type !== "text" && payload.type !== "contact" && !payload.mediaData) {
      try {
        const downloaded = await evoGetMediaBase64(instanceName, evolutionMediaDownloadEnvelope(msg));
        const mimeType = downloaded.mimetype || String(payload.mimeType || "application/octet-stream");
        payload.mediaData = downloaded.base64.startsWith("data:")
          ? downloaded.base64
          : `data:${mimeType};base64,${downloaded.base64}`;
        payload.mimeType = mimeType;
        payload.fileName = downloaded.fileName || payload.fileName;
      } catch {
        console.error(`[Evolution Webhook] media download failed: instance=${instanceName} messageId=${String(msg?.key?.id || "unknown")}`);
      }
    }

    // Evolution entrega o nome de perfil do remetente no campo oficial
     // `pushName` do item de messages.upsert. Não fazemos nenhuma consulta
     // paralela ao provider para obter esse dado.
     const pushName = extractEvolutionProviderName(msg);
    const now = new Date();

    const externalMessageId = msg?.key?.id;
    if (!externalMessageId || typeof externalMessageId !== "string") continue;
    const saved = await saveIncomingMessage(clientId, instanceName, externalMessageId, phoneCandidates, pushName, text, now, payload, {
      providerMessageReference: normalizeProviderMessageReference({ key: msg.key, message: msg.message }),
      quotedExternalMessageId: extractEvolutionQuotedExternalMessageId(msg),
    });
    if (saved === "persisted") persisted += 1;
    else duplicate += 1;
  }
  return persisted ? "persisted" : duplicate ? "duplicate" : "ignored";
}

function formatInteractiveMenuBlock(mainParts: string[], options: string[]): string | null {
  const cleanMain = mainParts
    .map((p) => String(p || "").trim())
    .filter(Boolean);
  const cleanOptions = options
    .map((o) => String(o || "").trim())
    .filter(Boolean);

  if (cleanMain.length === 0 && cleanOptions.length === 0) return null;
  const headerText = cleanMain.join("\n");
  if (cleanOptions.length === 0) return headerText;

  const numbered = cleanOptions.map((opt, idx) => `${idx + 1}. ${opt}`).join("\n");
  return headerText
    ? `${headerText}\n\n[Opções do Menu Recebido]\n${numbered}`
    : `[Opções do Menu Recebido]\n${numbered}`;
}

function collectButtonParamsOptions(rawParamsJson: unknown, fallbackName: unknown): string[] {
  const collected: string[] = [];
  if (typeof rawParamsJson === "string" && rawParamsJson.trim()) {
    try {
      const parsed = JSON.parse(rawParamsJson);
      if (parsed && typeof parsed === "object") {
        if (Array.isArray(parsed.sections)) {
          for (const sec of parsed.sections) {
            if (!sec || !Array.isArray(sec.rows)) continue;
            for (const row of sec.rows) {
              const label = String(row?.title || row?.header || row?.id || "").trim();
              const desc = String(row?.description || "").trim();
              if (label) {
                collected.push(desc ? `${label} — ${desc}` : label);
              }
            }
          }
        }
        const btnLabel = String(
          parsed.display_text || parsed.displayText || parsed.title || parsed.text || ""
        ).trim();
        if (btnLabel && collected.length === 0) {
          collected.push(btnLabel);
        }
      }
    } catch {
      // ignore invalid buttonParamsJson
    }
  }
  if (collected.length === 0 && typeof fallbackName === "string" && fallbackName.trim()) {
    const cleanName = fallbackName.trim();
    if (!["single_select", "quick_reply", "cta_url", "cta_call", "cta_copy"].includes(cleanName)) {
      collected.push(cleanName);
    }
  }
  return collected;
}

/**
 * Extrai texto legível e todas as opções de menus interativos do WhatsApp/Baileys
 * (`listMessage`, `buttonsMessage`, `interactiveMessage`, `templateMessage` e respostas).
 */
export function extractInboundInteractiveContent(rawMessage: unknown): string | null {
  if (!isEvolutionMessageRecord(rawMessage)) return null;
  const content = unwrapEvolutionMessageContent(rawMessage);

  // 1. listMessage (menus em lista do WhatsApp Business / bots)
  const listMsg = content.listMessage;
  if (isEvolutionMessageRecord(listMsg)) {
    const mainParts = [listMsg.title, listMsg.description, listMsg.footerText];
    const options: string[] = [];
    if (Array.isArray(listMsg.sections)) {
      for (const section of listMsg.sections) {
        if (!Array.isArray(section?.rows)) continue;
        for (const row of section.rows) {
          const label = String(row?.title || row?.rowId || "").trim();
          const desc = String(row?.description || "").trim();
          if (label) {
            options.push(desc ? `${label} — ${desc}` : label);
          }
        }
      }
    }
    if (options.length === 0 && listMsg.buttonText) {
      options.push(String(listMsg.buttonText));
    }
    return formatInteractiveMenuBlock(mainParts, options);
  }

  // 2. buttonsMessage (botões clássicos)
  const buttonsMsg = content.buttonsMessage;
  if (isEvolutionMessageRecord(buttonsMsg)) {
    const mainParts = [buttonsMsg.contentText, buttonsMsg.footerText];
    const options: string[] = [];
    if (Array.isArray(buttonsMsg.buttons)) {
      for (const btn of buttonsMsg.buttons) {
        const label = String(btn?.buttonText?.displayText || btn?.buttonId || "").trim();
        if (label) options.push(label);
      }
    }
    return formatInteractiveMenuBlock(mainParts, options);
  }

  // 3. interactiveMessage (nativeFlow / body / header / footer)
  const interactiveMsg = content.interactiveMessage;
  if (isEvolutionMessageRecord(interactiveMsg)) {
    const mainParts = [
      interactiveMsg.header?.title,
      interactiveMsg.header?.subtitle,
      interactiveMsg.body?.text,
      interactiveMsg.footer?.text,
    ];
    const options: string[] = [];
    const flowButtons = interactiveMsg.nativeFlowMessage?.buttons;
    if (Array.isArray(flowButtons)) {
      for (const btn of flowButtons) {
        options.push(...collectButtonParamsOptions(btn?.buttonParamsJson, btn?.name));
      }
    }
    return formatInteractiveMenuBlock(mainParts, options);
  }

  // 4. templateMessage (hydratedTemplate / hydratedFourRowTemplate)
  const templateMsg = content.templateMessage;
  if (isEvolutionMessageRecord(templateMsg)) {
    const hydrated =
      templateMsg.hydratedTemplate || templateMsg.hydratedFourRowTemplate || templateMsg;
    if (isEvolutionMessageRecord(hydrated)) {
      const mainParts = [
        hydrated.hydratedTitleText,
        hydrated.hydratedContentText,
        hydrated.hydratedFooterText,
      ];
      const options: string[] = [];
      if (Array.isArray(hydrated.hydratedButtons)) {
        for (const btn of hydrated.hydratedButtons) {
          const label = String(
            btn?.quickReplyButton?.displayText ||
              btn?.urlButton?.displayText ||
              btn?.callButton?.displayText ||
              ""
          ).trim();
          if (label) options.push(label);
        }
      }
      return formatInteractiveMenuBlock(mainParts, options);
    }
  }

  // 5. Respostas selecionadas em menus (listResponseMessage / buttonsResponseMessage / templateButtonReplyMessage)
  const listResp = content.listResponseMessage;
  if (isEvolutionMessageRecord(listResp)) {
    const parts = [
      listResp.title,
      listResp.description,
      !listResp.title && listResp.singleSelectReply?.selectedRowId
        ? `Opção: ${listResp.singleSelectReply.selectedRowId}`
        : "",
    ]
      .map((p) => String(p || "").trim())
      .filter(Boolean);
    return parts.length ? parts.join(" — ") : null;
  }

  const btnResp = content.buttonsResponseMessage;
  if (isEvolutionMessageRecord(btnResp)) {
    const selected = String(
      btnResp.selectedDisplayText || btnResp.selectedButtonId || ""
    ).trim();
    return selected || null;
  }

  const tplReply = content.templateButtonReplyMessage;
  if (isEvolutionMessageRecord(tplReply)) {
    const selected = String(tplReply.selectedDisplayText || tplReply.selectedId || "").trim();
    return selected || null;
  }

  const interactiveResp = content.interactiveResponseMessage;
  if (isEvolutionMessageRecord(interactiveResp)) {
    const bodyText = String(interactiveResp.body?.text || "").trim();
    if (bodyText) return bodyText;
    const rawParams = interactiveResp.nativeFlowResponseMessage?.paramsJson;
    if (typeof rawParams === "string" && rawParams.trim()) {
      try {
        const parsed = JSON.parse(rawParams);
        const sel = String(
          parsed?.title || parsed?.display_text || parsed?.id || ""
        ).trim();
        if (sel) return sel;
      } catch {
        // ignore invalid json
      }
    }
  }

  return null;
}

export function parseEvolutionIncomingMessage(msg: Record<string, any>): { text: string; payload: Record<string, unknown> } | null {
  const messageRoot = isEvolutionMessageRecord(msg?.message) ? msg.message : {};
  const content = unwrapEvolutionMessageContent(messageRoot);
  const image = content.imageMessage;
  const video = content.videoMessage || content.ptvMessage;
  const audio = content.audioMessage;
  const document = content.documentMessage;
  const sticker = content.stickerMessage;
  const contact = content.contactMessage;
  const contacts = content.contactsArrayMessage;
  const interactiveText = extractInboundInteractiveContent(messageRoot);
  const textualContent: string = content.conversation || content.extendedTextMessage?.text ||
    image?.caption || video?.caption || document?.caption || interactiveText || "";
  const mediaNode = image || video || audio || document || sticker;
  // Na Evolution 2.3.7 com webhookBase64=true, o binário chega como irmão do
  // imageMessage/audioMessage/etc. dentro de `message.base64`.
  const rawBase64 = mediaNode?.base64 || content.base64 || messageRoot.base64 || msg?.base64 || msg?.data?.base64 || "";
  const mimeType = mediaNode?.mimetype || mediaNode?.mimeType || mediaNode?.mime_type || "";
  const type = image ? "image" : video ? "video" : audio ? "audio" : document ? "document" :
    sticker ? "sticker" : contact || contacts ? "contact" : "text";
  const text: string = textualContent || (audio ? "[Áudio]" : image ? "[Imagem]" : video ? "[Vídeo]" :
    document ? "[Documento]" : sticker ? "[Figurinha]" : contact || contacts ? "[Contato]" : "");
  if (!text) return null;
  const contactPayload = contact ? { name: contact.displayName || "Contato", vcard: contact.vcard || "" } : contacts ? {
    name: contacts.displayName || "Contatos",
    vcard: (contacts.contacts || []).map((item: any) => item.vcard || "").filter(Boolean).join("\n"),
  } : undefined;
  const mediaData = rawBase64 ? (String(rawBase64).startsWith("data:") ? String(rawBase64) :
    `data:${mimeType || "application/octet-stream"};base64,${rawBase64}`) : undefined;
  return { text, payload: {
    type, mediaData, mimeType: mimeType || undefined,
    fileName: mediaNode?.fileName || mediaNode?.filename || undefined,
    contact: contactPayload,
  } };
}

type ConversationMediaWriter = typeof writeConversationMedia;
type ConversationMediaRemover = typeof removeConversationMedia;
type InboundMediaDependencies = { write?: ConversationMediaWriter; remove?: ConversationMediaRemover };

/**
 * Converts the provider's transient media payload into V2 metadata. This is the
 * only inbound boundary allowed to see a Data URL; callers persist `reference`,
 * never `payload.mediaData`.
 */
export async function prepareInboundConversationMedia(
  clientId: string,
  payload: Record<string, unknown>,
  write: ConversationMediaWriter = writeConversationMedia,
): Promise<{ payload: Record<string, unknown>; reference: ConversationMediaReferenceV2 | null }> {
  const { mediaData: _mediaData, base64: _base64, dataUrl: _dataUrl, ...safePayload } = payload;
  if (typeof _mediaData !== "string") return { payload: safePayload, reference: null };
  const inferredMime = /^data:([^;,]+);base64,/.exec(_mediaData)?.[1] ?? "";
  const declaredMime = typeof payload.mimeType === "string" ? payload.mimeType : inferredMime;
  const decoded = decodeConversationMediaDataUrl(_mediaData, declaredMime);
  if (!decoded) throw new Error("INBOUND_CONVERSATION_MEDIA_INVALID");
  const reference = await write({
    clientId,
    bytes: decoded.bytes,
    mimeType: decoded.mimeType,
    fileName: typeof payload.fileName === "string" ? payload.fileName : undefined,
  });
  return { payload: safePayload, reference };
}

/** Nome de perfil já entregue pelo payload inbound oficial da Evolution. */
export function extractEvolutionProviderName(msg: Record<string, any>): string {
  const value = typeof msg?.pushName === "string" ? msg.pushName : "";
  return value.trim().replace(/\s+/g, " ").slice(0, 180);
}

/** Evolution 2.3.7 prepares contextInfo at the message root; raw fixtures may retain it inside the typed message. */
export function extractEvolutionQuotedExternalMessageId(msg: Record<string, any>): string | null {
  const message = msg?.message && typeof msg.message === "object" ? msg.message : {};
  const contexts = [
    msg?.contextInfo,
    msg?.message?.extendedTextMessage?.contextInfo,
    ...Object.values(message as Record<string, any>).map((value: any) => value?.contextInfo),
  ];
  for (const context of contexts) {
    const stanzaId = typeof context?.stanzaId === "string" ? context.stanzaId.trim() : "";
    if (stanzaId) return stanzaId;
  }
  return null;
}

/**
 * Manual/ERP names are authoritative. A provider name can only fill an empty
 * lightweight contact (including the historical phone/placeholder values).
 */
export function selectInboundContactName(existingDisplayName: string | null | undefined, providerName: string, phone: string): string {
  const existing = String(existingDisplayName ?? "").trim();
  const normalizedProvider = providerName.trim().replace(/\s+/g, " ").slice(0, 180);
  if (existing && existing !== `+${phone}` && existing !== "Contato sem nome") return existing;
  return normalizedProvider || existing || "Contato sem nome";
}

// ─── Salvar mensagem recebida no banco ───────────────────────────────────────

export async function saveIncomingMessage(
  clientId: string,
  integrationId: string,
  externalMessageId: string,
  phoneCandidates: string[],
  pushName: string,
  text: string,
  at: Date,
  payload: Record<string, unknown> = {},
  references: { providerMessageReference?: ProviderMessageReference | null; quotedExternalMessageId?: string | null } = {},
  mediaDependencies: InboundMediaDependencies = {},
): Promise<"persisted" | "duplicate"> {
  const phone = phoneCandidates[0];
  const pool = getPool();
  const connection = await pool.getConnection();
  let lockName: string | null = null;
  let transactionStarted = false;
  let storedMediaReference: ConversationMediaReferenceV2 | null = null;
  let committedEvent: { name: "conversation:message" | "conversation:new"; payload: Record<string, unknown> } | null = null;

  try {
    // The canonical phone lock is acquired before any mutable contact/conversation work.
    // This gives retries and concurrent first messages one protected re-query region.
    const phoneLockKey = createHash("sha256").update(`${clientId}\0evolution\0${integrationId}\0${phone}`).digest("hex").slice(0, 54);
    lockName = `mdc-phone:${phoneLockKey}`;
    const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 10) AS acquired", [lockName]) as any[];
    if (Number(lockRows?.[0]?.acquired) !== 1) throw new Error("ATTENDANCE_LOCK_TIMEOUT");
    await connection.beginTransaction();
    transactionStarted = true;
    const [duplicateRows] = await connection.execute(
      `SELECT message_id FROM megadesk_domain_conversations_messages
       WHERE client_id = ? AND provider = 'evolution' AND integration_id = ? AND external_message_id = ? LIMIT 1 FOR UPDATE`,
      [clientId, integrationId, externalMessageId],
    ) as any[];
    if (duplicateRows.length) {
      await connection.rollback();
      transactionStarted = false;
      return "duplicate";
    }
    const preparedMedia = await prepareInboundConversationMedia(clientId, payload, mediaDependencies.write ?? writeConversationMedia);
    payload = preparedMedia.payload;
    storedMediaReference = preparedMedia.reference;
    const contactName = pushName || "Contato sem nome";
    const expandedPhoneVariants = Array.from(
      new Set(
        [
          ...phoneCandidates.map((p) => String(p || "").replace(/\D/g, "")).filter(Boolean),
          ...contactPhoneStorageDigitsVariants(phone),
        ].filter(Boolean)
      )
    );
    const allPhoneVariants = expandedPhoneVariants.length ? expandedPhoneVariants : [phone];
    const phonePlaceholders = allPhoneVariants.map(() => "?").join(", ");

    await connection.execute(
      `INSERT INTO megadesk_conversation_contacts
       (contact_id, client_id, display_name, canonical_phone, channel, provider, external_identity)
       VALUES (?, ?, ?, ?, 'whatsapp', 'evolution', ?)
       ON DUPLICATE KEY UPDATE display_name = CASE
         WHEN crm_client_id IS NULL AND (display_name IS NULL OR TRIM(display_name) = ''
           OR display_name = CONCAT('+', canonical_phone)
           OR display_name = 'Contato sem nome')
         THEN VALUES(display_name)
         ELSE display_name
       END`,
      [`contact-${randomUUID()}`, clientId, contactName, phone, phone],
    );
    // Resolve todos os contact_ids que correspondam às variantes do telefone (ex: 12 vs 13 dígitos BR)
    const [contactRows] = await connection.execute(
      `SELECT contact_id
       FROM megadesk_conversation_contacts
       WHERE client_id = ? AND channel = 'whatsapp' AND provider = 'evolution'
         AND (external_identity IN (${phonePlaceholders}) OR canonical_phone IN (${phonePlaceholders}))
       ORDER BY
         CASE WHEN external_identity = ? THEN 0 WHEN canonical_phone = ? THEN 1 ELSE 2 END,
         created_at ASC`,
      [clientId, ...allPhoneVariants, ...allPhoneVariants, phone, phone],
    ) as any[];
    const matchedContactIds: string[] = Array.isArray(contactRows)
      ? contactRows.map((r: any) => String(r?.contact_id || "")).filter(Boolean)
      : [];
    const contactId = matchedContactIds[0] as string;
    const activeKey = createHash("sha256").update(`${clientId}\0evolution\0${integrationId}\0${contactId}`).digest("hex");
    const contactIdPlaceholders = (matchedContactIds.length ? matchedContactIds : [contactId]).map(() => "?").join(", ");
    const contactIdParams = matchedContactIds.length ? matchedContactIds : [contactId];
    // 1. Busca conversa ativa existente cruzando active_key, contact_id(s) resolvidos e variantes de telefone
    const [convRows] = await connection.execute(
      `SELECT conversation_id, messages_json, customer_name, status, origin, ia_active, assigned_user_id, bot_suspended_at
       FROM megadesk_domain_conversations
       WHERE client_id = ? AND (status IN ('open', 'bot', 'in_progress', 'waiting_human') OR status = 'pending')
         AND (
           active_key = ?
           OR contact_id IN (${contactIdPlaceholders})
           OR phone IN (${phonePlaceholders})
         )
       ORDER BY CASE WHEN origin = 'prospeccao_b2b' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 1 FOR UPDATE`,
      [clientId, activeKey, ...contactIdParams, ...allPhoneVariants]
    ) as any[];

    const newMsg = {
      from: "customer" as const,
      text,
      time: at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
      timestamp: at.toISOString(),
      ...payload,
    };

    const resolveReplyToMessageId = async (conversationId: string): Promise<string | null> => {
      if (!references.quotedExternalMessageId) return null;
      const [rows] = await connection.execute(
        `SELECT message_id FROM megadesk_domain_conversations_messages
         WHERE client_id = ? AND conversation_id = ? AND provider = 'evolution'
           AND integration_id = ? AND external_message_id = ? LIMIT 1`,
        [clientId, conversationId, integrationId, references.quotedExternalMessageId],
      ) as any[];
      return typeof rows[0]?.message_id === "string" ? rows[0].message_id : null;
    };

    let finalConversationId = "";
    let shouldTriggerBot = false;
    let isB2bProspectingConv = false;

    if (convRows && convRows.length > 0) {
      // ─── Conversa existente: adiciona mensagem ───────────────────────────
      const conv      = convRows[0];
      const convId    = conv.conversation_id;
      finalConversationId = convId;

      // Se a conversa já é humana (open, in_progress, waiting_human), não dispara o bot —
      // exceto quando for origem Prospecção B2B ainda sem operador humano nem suspensão ativa.
      const isB2bEligible =
        conv.origin === "prospeccao_b2b" &&
        (!conv.bot_suspended_at || new Date(conv.bot_suspended_at).getTime() <= at.getTime()) &&
        (!conv.assigned_user_id || conv.assigned_user_id === "bot_system");

      if (conv.origin === "prospeccao_b2b") {
        isB2bProspectingConv = true;
      }

      if (conv.status === "bot" || isB2bEligible) {
        shouldTriggerBot = true;
        if (isB2bEligible && conv.status !== "bot") {
          await connection.execute(
            `UPDATE megadesk_domain_conversations
             SET status = 'bot', assigned_user_id = 'bot_system', ia_active = 1, updated_at = NOW()
             WHERE conversation_id = ? AND client_id = ?`,
            [convId, clientId]
          );
        }
      }
      const replyToMessageId = await resolveReplyToMessageId(convId);
      const inserted = await persistCanonicalMessage(connection, {
        messageId: externalMessageId, externalMessageId, conversationId: convId, clientId,
        provider: "evolution", integrationId, direction: "inbound", messageType: String(payload.type ?? "text"),
        sender: "customer", text, status: "received", timestamp: at, legacyMessage: newMsg,
        mediaReference: storedMediaReference ?? (payload.type === "text" ? null : payload),
        replyToMessageId, providerMessageReference: references.providerMessageReference ?? null,
        incrementUnread: true,
      });
      if (!inserted) {
        await connection.rollback();
        transactionStarted = false;
        if (storedMediaReference) await (mediaDependencies.remove ?? removeConversationMedia)({ clientId, reference: storedMediaReference }).catch(() => undefined);
        storedMediaReference = null;
        return "duplicate";
      }

      committedEvent = { name: "conversation:message", payload: {
        conversationId: convId,
        clientId,
        conversation: {
          id: convId,
          name: contactName,
          customerName: contactName,
          phone,
          status: conv.status,
          lastMessage: text.substring(0, 255),
        },
        message: {
          ...newMsg,
          id: externalMessageId,
          messageId: externalMessageId,
          externalMessageId,
          direction: "inbound",
          sender: "customer",
          senderName: contactName,
          status: "received",
          ...(replyToMessageId ? { replyToMessageId } : {}),
        },
      } };
    } else {
      // ─── Nova conversa ───────────────────────────────────────────────────
      const customerName = contactName;
      const conversationId = `conv-${randomUUID()}`;
      finalConversationId = conversationId;
      shouldTriggerBot = true;
      let publicCode = "";

      publicCode = await withPublicCodeRetry(async (candidate) => {
          publicCode = candidate;
          await connection.execute(
          `INSERT INTO megadesk_domain_conversations
          (conversation_id, client_id, public_code, origin, channel, provider, integration_id,
           contact_id, active_key, customer_name, phone, company, status, last_message, last_message_from, time_label,
           messages_json, unread_count, opened_at)
         VALUES (?, ?, ?, 'inbound', 'whatsapp', 'evolution', ?, ?, ?, ?, ?, '', 'bot', ?, 'customer', ?, ?, 1, NOW())`,
         [conversationId, clientId, publicCode, integrationId, contactId, activeKey, customerName, phone,
          text.substring(0, 255), newMsg.time, "[]"],
          );
          return candidate;
      }, { generate: () => generateConversationPublicCode(at) });

      const inserted = await persistCanonicalMessage(connection, {
        messageId: externalMessageId, externalMessageId, conversationId, clientId,
        provider: "evolution", integrationId, direction: "inbound", messageType: String(payload.type ?? "text"),
        sender: "customer", text, status: "received", timestamp: at, legacyMessage: newMsg,
        mediaReference: storedMediaReference ?? (payload.type === "text" ? null : payload),
        providerMessageReference: references.providerMessageReference ?? null,
        incrementUnread: true,
      });
      if (!inserted) {
        await connection.rollback();
        transactionStarted = false;
        if (storedMediaReference) await (mediaDependencies.remove ?? removeConversationMedia)({ clientId, reference: storedMediaReference }).catch(() => undefined);
        storedMediaReference = null;
        return "duplicate";
      }

      // Garante status BOT (primeiro atendimento automático) e campos extras
      await connection.execute(
        `UPDATE megadesk_domain_conversations
         SET last_message_from = 'customer',
             unread_count = 1,
             status = 'bot',
             assigned_user_id = 'bot_system',
             ia_active = 1,
             bot_suspended_at = NULL
         WHERE conversation_id = ? AND client_id = ?`,
        [conversationId, clientId]
      );
      await connection.execute(
        `INSERT INTO megadesk_conversation_events
         (event_id, client_id, conversation_id, event_type, anchor_message_id, timeline_anchor_kind, metadata_json)
         VALUES (?, ?, ?, 'created_inbound', ?, 'message', '{"queue":"bot"}')`,
        [`event-${randomUUID()}`, clientId, conversationId, externalMessageId],
      );

      committedEvent = { name: "conversation:new", payload: {
        clientId,
        conversation: {
          id:           conversationId,
          name:         customerName,
          phone,
          company:      "",
          status:       "bot",
          publicCode,
          lastMessage:  text.substring(0, 255),
          unreadCount:  1,
          lastMessageFrom: "customer",
        },
      } };
    }
    await connection.commit();
    transactionStarted = false;
    if (committedEvent) await emitToClient(clientId, committedEvent.name, committedEvent.payload);

    // ─── Disparo ao Bot com Debounce por Tenant + Conversa ─────────────────
    if (shouldTriggerBot && text && text.trim() && payload.type === "text") {
      setImmediate(async () => {
        try {
          const { enqueueDebouncedBotMessage } = await import("../modules/bot/bot-debounce");
          await enqueueDebouncedBotMessage({
            tenantId: clientId,
            conversationId: finalConversationId,
            phone,
            text,
            customerName: contactName,
            ...(isB2bProspectingConv ? { isB2bProspecting: true } : {}),
          });
        } catch (botErr) {
          console.error("[BotEngine] Falha ao enfileirar mensagem no orquestrador do bot:", botErr);
        }
      });
    }

    return "persisted";
  } catch (err) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    if (storedMediaReference) await (mediaDependencies.remove ?? removeConversationMedia)({ clientId, reference: storedMediaReference }).catch(() => undefined);
    console.error(`[Evolution] incoming message persistence failed: clientId=${clientId}`);
    throw err;
  } finally {
    if (lockName) await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => undefined);
    connection.release();
  }
}

