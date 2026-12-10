import { beforeEach, describe, expect, it, vi } from "vitest";

const webhookMocks = vi.hoisted(() => ({ poolExecute: vi.fn(), getConnection: vi.fn(), upsertSession: vi.fn(), socketEmit: vi.fn(), enqueueDebouncedBotMessage: vi.fn() }));
vi.mock("../db", () => ({ getPool: () => ({ execute: webhookMocks.poolExecute, getConnection: webhookMocks.getConnection }) }));
vi.mock("./config", () => ({ getEvolutionWebhookSecret: () => "webhook-secret" }));
vi.mock("./session-store", () => ({ upsertSession: webhookMocks.upsertSession, instanceNameFor: (clientId: string) => `megadesk-${clientId}` }));
vi.mock("../modules/whatsapp/socket/whatsapp.socket", () => ({ emitOperationalTenantEventAsync: webhookMocks.socketEmit }));
vi.mock("../modules/bot/bot-debounce", () => ({ enqueueDebouncedBotMessage: webhookMocks.enqueueDebouncedBotMessage }));

import { canonicalEvolutionEventTimestamp, canonicalEvolutionReceiptStatus, emitToClient, evolutionMediaDownloadEnvelope, evolutionPhoneCandidates, extractEvolutionProviderName, extractEvolutionQuotedExternalMessageId, extractInboundInteractiveContent, handleEvolutionWebhook, handleMessagesUpdate, normalizeEvolutionEvent, normalizeMessagesUpsertPayload, parseEvolutionIncomingMessage, parseEvolutionMessageStatusUpdates, prepareInboundConversationMedia, saveIncomingMessage, selectInboundContactName, type EvolutionRealtimeDeliveryResult } from "./webhook";

const deliveredRealtime: EvolutionRealtimeDeliveryResult = {
  attempted: true,
  succeeded: true,
  recipientCount: 1,
  candidateCount: 1,
  outcome: "delivered",
  failureClass: null,
};

function responseDouble() {
  const response: any = { statusCode: 200, body: undefined };
  response.status = vi.fn((code: number) => { response.statusCode = code; return response; });
  response.json = vi.fn((body: unknown) => { response.body = body; return response; });
  response.send = vi.fn(() => response);
  return response;
}

describe("Evolution webhook normalization", () => {
  it("normaliza o evento real com ponto", () => {
    expect(normalizeEvolutionEvent("messages.upsert")).toBe("MESSAGES_UPSERT");
  });

  it("accepts the supported messages.upsert envelopes", () => {
    const message = { key: { id: "message-a" }, message: { conversation: "Oi" } };
    expect(normalizeMessagesUpsertPayload({ messages: [message] })).toEqual([message]);
    expect(normalizeMessagesUpsertPayload({ messages: message })).toEqual([message]);
    expect(normalizeMessagesUpsertPayload(message)).toEqual([message]);
  });

  it("rejects a MESSAGES_UPSERT envelope without an interpretable message", () => {
    expect(() => normalizeMessagesUpsertPayload({})).toThrow("MESSAGES_UPSERT");
    expect(() => normalizeMessagesUpsertPayload({ messages: [] })).toThrow("MESSAGES_UPSERT");
    expect(() => normalizeMessagesUpsertPayload({ messages: [{}] })).toThrow("MESSAGES_UPSERT");
  });

  it("mapeia somente receipts reais da Evolution para estados canônicos", () => {
    expect(canonicalEvolutionReceiptStatus("SERVER_ACK")).toBe("sent");
    expect(canonicalEvolutionReceiptStatus("DELIVERY_ACK")).toBe("delivered");
    expect(canonicalEvolutionReceiptStatus("READ")).toBe("read");
    expect(canonicalEvolutionReceiptStatus("PLAYED")).toBe("played");
    expect(canonicalEvolutionReceiptStatus("ERROR")).toBe("failed");
    expect(canonicalEvolutionReceiptStatus("UNKNOWN")).toBeNull();
    expect(parseEvolutionMessageStatusUpdates([
      { keyId: "provider-delivered", status: "DELIVERY_ACK", timestamp: 1_780_231_195 },
      { key: { id: "provider-read" }, update: { status: "READ", timestamp: "2026-05-31T12:39:56.000Z" } },
      { messageId: "provider-played", update: { status: "PLAYED" } },
      { id: "provider-failed", status: "ERROR" },
    ])).toEqual([
      { externalMessageId: "provider-delivered", status: "delivered", providerEventAt: "2026-05-31T12:39:55.000Z" },
      { externalMessageId: "provider-read", status: "read", providerEventAt: "2026-05-31T12:39:56.000Z" },
      { externalMessageId: "provider-played", status: "played", providerEventAt: null },
      { externalMessageId: "provider-failed", status: "failed", providerEventAt: null },
    ]);
    expect(canonicalEvolutionEventTimestamp(1_780_231_195_000)).toBe("2026-05-31T12:39:55.000Z");
    expect(canonicalEvolutionEventTimestamp("not-a-timestamp")).toBeNull();
    expect(canonicalEvolutionEventTimestamp("2099-01-01T00:00:00.000Z")).toBeNull();
    expect(canonicalEvolutionEventTimestamp({ low: 123 })).toBeNull();
    expect(parseEvolutionMessageStatusUpdates({ keyId: "x".repeat(181), status: "READ" })).toEqual([]);
    expect(parseEvolutionMessageStatusUpdates({ keyId: "valid", status: "UNSUPPORTED" })).toEqual([]);
  });

  it("associa número brasileiro canônico e legado sem 55", () => {
    expect(evolutionPhoneCandidates({ remoteJid: "5541995484515@s.whatsapp.net" }))
      .toEqual(["5541995484515", "41995484515"]);
  });

  it("canonicaliza JID brasileiro sem o nono dígito", () => {
    expect(evolutionPhoneCandidates({ remoteJid: "554195484515@s.whatsapp.net" }))
      .toEqual(["5541995484515", "554195484515", "41995484515"]);
  });

  it("prefere remoteJidAlt telefônico quando o principal é LID", () => {
    expect(evolutionPhoneCandidates({
      remoteJid: "123456789012345@lid",
      remoteJidAlt: "5541995484515@s.whatsapp.net",
    })).toEqual(["5541995484515", "41995484515"]);
  });

  it("não adivinha telefone a partir de LID sem mapping telefônico", () => {
    expect(evolutionPhoneCandidates({ remoteJid: "123456789012345@lid" })).toEqual([]);
  });

  it("ignora grupos", () => {
    expect(evolutionPhoneCandidates({ remoteJid: "12345@g.us" })).toEqual([]);
  });
});

describe("Evolution incoming content", () => {
  it.each([
    ["imageMessage", "image", "image/png", "Imagem"],
    ["videoMessage", "video", "video/mp4", "Vídeo"],
    ["audioMessage", "audio", "audio/ogg", "Áudio"],
    ["stickerMessage", "sticker", "image/webp", "Figurinha"],
    ["documentMessage", "document", "application/pdf", "Documento"],
  ] as const)("preserva %s em base64", (node, type, mimetype, label) => {
    const parsed = parseEvolutionIncomingMessage({
      message: { [node]: { mimetype, base64: "AQ==", fileName: "arquivo.bin" } },
    });
    expect(parsed).toMatchObject({
      text: `[${label}]`,
      payload: { type, mimeType: mimetype, mediaData: `data:${mimetype};base64,AQ==` },
    });
  });

  it("preserva a legenda da imagem", () => {
    expect(parseEvolutionIncomingMessage({
      message: { imageMessage: { mimetype: "image/png", base64: "AQ==", caption: "Foto do pedido" } },
    })).toMatchObject({ text: "Foto do pedido", payload: { type: "image" } });
  });

  it("lê o base64 no caminho emitido pela Evolution 2.3.7", () => {
    expect(parseEvolutionIncomingMessage({
      message: { imageMessage: { mimetype: "image/jpeg" }, base64: "AQ==" },
    })).toMatchObject({ payload: { mediaData: "data:image/jpeg;base64,AQ==" } });
  });

  it.each([
    ["ephemeralMessage", "audioMessage", "audio", "audio/ogg", "Áudio"],
    ["viewOnceMessage", "imageMessage", "image", "image/jpeg", "Imagem"],
    ["viewOnceMessageV2", "videoMessage", "video", "video/mp4", "Vídeo"],
    ["documentWithCaptionMessage", "documentMessage", "document", "application/pdf", "Documento"],
  ] as const)("unwraps %s before normalizing %s", (wrapper, node, type, mimeType, label) => {
    const parsed = parseEvolutionIncomingMessage({
      message: { [wrapper]: { message: { [node]: { mimetype: mimeType, base64: "QQ==", fileName: "safe.bin" } } } },
    });
    expect(parsed).toMatchObject({
      text: `[${label}]`,
      payload: { type, mimeType, mediaData: `data:${mimeType};base64,QQ==`, fileName: "safe.bin" },
    });
  });

  it("unwraps an ephemeral iOS audio before requesting provider media", () => {
    expect(evolutionMediaDownloadEnvelope({
      key: { id: "ios-audio" },
      message: { ephemeralMessage: { message: { audioMessage: { mimetype: "audio/ogg", mediaKey: "key" } } } },
    })).toEqual({
      key: { id: "ios-audio" },
      message: { audioMessage: { mimetype: "audio/ogg", mediaKey: "key" } },
    });
  });

  it("converts inbound media into V2 metadata before canonical persistence", async () => {
    const reference = { version: 2 as const, storage: "local" as const, storageKey: "tenants/tenant-a/conversation-media/22/22222222-2222-4222-8222-222222222222.bin", mimeType: "image/png", byteSize: 1, sha256: "a".repeat(64) };
    const write = vi.fn().mockResolvedValue(reference);
    const prepared = await prepareInboundConversationMedia("tenant-a", {
      type: "image", mediaData: "data:image/png;base64,QQ==", mimeType: "image/png", fileName: "photo.png",
    }, write);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ clientId: "tenant-a", bytes: Buffer.from("A"), mimeType: "image/png" }));
    expect(prepared.reference).toEqual(reference);
    expect(JSON.stringify(prepared)).not.toMatch(/mediaData|base64|dataUrl|data:.*;base64/i);
  });

  it("converte contato em cartão acionável", () => {
    expect(parseEvolutionIncomingMessage({
      message: { contactMessage: { displayName: "Gerente", vcard: "BEGIN:VCARD\nTEL:+5541999999999\nEND:VCARD" } },
    })).toMatchObject({
      text: "[Contato]",
      payload: { type: "contact", contact: { name: "Gerente", vcard: "BEGIN:VCARD\nTEL:+5541999999999\nEND:VCARD" } },
    });
  });
  it("audita o pushName do payload real e preserva nomes manuais/ERP", () => {
    expect(extractEvolutionProviderName({ pushName: " Maria   dos Santos " })).toBe("Maria dos Santos");
    expect(selectInboundContactName(null, "Maria dos Santos", "5511999999999")).toBe("Maria dos Santos");
    expect(selectInboundContactName("Contato sem nome", "Maria dos Santos", "5511999999999")).toBe("Maria dos Santos");
    expect(selectInboundContactName("Maria Santos", "Maria dos Santos do Rosario", "5511999999999")).toBe("Maria Santos");
    expect(selectInboundContactName("Cliente ERP", "Nome WhatsApp", "5511999999999")).toBe("Cliente ERP");
    expect(selectInboundContactName(null, "", "5511999999999")).toBe("Contato sem nome");
  });

  it("reads quoted stanzaId from the prepared Evolution context", () => {
    expect(extractEvolutionQuotedExternalMessageId({
      contextInfo: { stanzaId: "original-prepared", participant: "5541999999999@s.whatsapp.net" },
      message: { conversation: "Resposta" },
    })).toBe("original-prepared");
    expect(extractEvolutionQuotedExternalMessageId({
      message: { extendedTextMessage: { text: "Resposta", contextInfo: { stanzaId: "original-raw" } } },
    })).toBe("original-raw");
  });
});

describe("Evolution inbound media persistence", () => {
  it("compensates a newly written V2 object when canonical persistence fails", async () => {
    const reference = { version: 2 as const, storage: "local" as const, storageKey: "tenants/tenant-a/conversation-media/22/22222222-2222-4222-8222-222222222222.bin", mimeType: "image/png", byteSize: 1, sha256: "a".repeat(64) };
    const persistenceFailure = new Error("canonical persistence failed");
    const connection = {
      beginTransaction: vi.fn().mockResolvedValue(undefined), commit: vi.fn().mockResolvedValue(undefined), rollback: vi.fn().mockResolvedValue(undefined), release: vi.fn(),
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }]];
        if (sql.includes("INSERT INTO megadesk_domain_conversations_messages")) throw persistenceFailure;
        if (sql.includes("external_message_id")) return [[]];
        if (sql.includes("SELECT contact_id")) return [[{ contact_id: "contact-a" }]];
        if (sql.includes("FROM megadesk_domain_conversations")) return [[{ conversation_id: "conv-a", messages_json: "[]", customer_name: "Cliente" }]];
        return [{ affectedRows: 1 }];
      }),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    const write = vi.fn().mockResolvedValue(reference);
    const remove = vi.fn().mockResolvedValue(undefined);

    await expect(saveIncomingMessage("tenant-a", "instance-a", "external-media-a", ["5541999999999"], "Known", "[Imagem]", new Date(),
      { type: "image", mediaData: "data:image/png;base64,QQ==", mimeType: "image/png" }, {}, { write, remove }))
      .rejects.toBe(persistenceFailure);
    expect(remove).toHaveBeenCalledWith({ clientId: "tenant-a", reference });
    expect(connection.rollback).toHaveBeenCalledOnce();
  });
});

describe("Evolution webhook HTTP contract", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    webhookMocks.getConnection.mockResolvedValue({
      beginTransaction: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      rollback: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
      execute: vi.fn(async (sql: string, values?: unknown[]) => {
        if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }]];
        if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }]];
        return webhookMocks.poolExecute(sql, values);
      }),
    });
  });

  it("returns 400 for an invalid payload and 404 for an unknown instance", async () => {
    let res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {} } as any, res);
    expect(res.statusCode).toBe(400);
    webhookMocks.poolExecute.mockResolvedValueOnce([[]]);
    res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: { event: "MESSAGES_UPSERT", instance: "unknown", data: {} } } as any, res);
    expect(res.statusCode).toBe(404);
  });

  it("returns 204 for an authenticated unsupported event", async () => {
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: { event: "PRESENCE_UPDATE", instance: "megadesk-tenant-a", data: {} } } as any, res);
    expect(res.statusCode).toBe(204);
    expect(res.json).not.toHaveBeenCalledWith({ ok: true });
  });

  it("returns 400 instead of silently accepting an unsupported MESSAGES_UPSERT envelope", async () => {
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {
      event: "MESSAGES_UPSERT", instance: "megadesk-tenant-a", data: {},
    } } as any, res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Unprocessable MESSAGES_UPSERT payload" });
    expect(webhookMocks.getConnection).not.toHaveBeenCalled();
  });

  it("acknowledges a provider-originated outbound echo as ignored without an inbound write", async () => {
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {
      event: "MESSAGES_UPSERT", instance: "megadesk-tenant-a", data: {
        key: { id: "outbound-echo", remoteJid: "5541995484515@s.whatsapp.net", fromMe: true },
        message: { conversation: "Echo" },
      },
    } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, outcome: "ignored" });
    expect(webhookMocks.getConnection).not.toHaveBeenCalled();
  });

  it("persists an outbound MESSAGES_UPDATE receipt without touching inbound rows", async () => {
    webhookMocks.poolExecute
      .mockResolvedValueOnce([[{ clientId: "tenant-a" }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {
      event: "messages.update", instance: "megadesk-tenant-a", data: { keyId: "provider-read", status: "READ" },
    } } as any, res);
    expect(res.statusCode).toBe(200);
    const [sql, values] = webhookMocks.poolExecute.mock.calls[1];
    expect(String(sql)).toContain("external_message_id = ? AND direction = 'outbound'");
    expect(String(sql)).toContain("status <> 'failed'");
    expect(String(sql)).toContain("? = 'failed' AND status IN ('pending', 'sent')");
    expect(String(sql)).toContain("FIELD(?, 'pending', 'sent', 'delivered', 'read', 'played')");
    expect(values).toEqual([
      "read", "tenant-a", "evolution", "megadesk-tenant-a", "provider-read", "read", "read", "read",
    ]);
    expect(webhookMocks.socketEmit).toHaveBeenCalledWith("tenant-a", "conversation:receipt", expect.objectContaining({
      clientId: "tenant-a",
      status: "read",
    }));
  });

  it("CAUSAL acknowledges a zero-match receipt only after durable pending persistence commits", async () => {
    webhookMocks.poolExecute
      .mockResolvedValueOnce([[{ clientId: "tenant-a" }]])
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ status: "read" }]])
      .mockResolvedValueOnce([{ affectedRows: 0 }]);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {
      event: "messages.update", instance: "megadesk-tenant-a", data: { keyId: "provider-before-send-result", status: "READ" },
    } } as any, res);
    const connection = await webhookMocks.getConnection.mock.results[0].value;
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(200);
    expect(webhookMocks.socketEmit).not.toHaveBeenCalled();
    expect(webhookMocks.poolExecute.mock.calls.some(call => String(call[0]).includes("INSERT INTO megadesk_conversation_pending_receipts"))).toBe(true);
  });

  it.each([
    ["SERVER_ACK", "sent"],
    ["DELIVERY_ACK", "delivered"],
    ["READ", "read"],
    ["PLAYED", "played"],
  ] as const)("records and emits the tenant-scoped %s receipt", async (providerStatus, canonicalStatus) => {
    const execute = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    const emit = vi.fn().mockResolvedValue(deliveredRealtime);
    const recordTelemetry = vi.fn();

    await handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: `private-provider-${canonicalStatus}`,
      status: providerStatus,
      timestamp: "2026-09-29T19:59:58.750Z",
    }, {
      execute,
      emit,
      recordTelemetry,
      now: () => new Date("2026-09-29T20:00:00.000Z"),
    });

    expect(execute.mock.calls[0][1]).toEqual([
      canonicalStatus, "tenant-a", "evolution", "instance-a", `private-provider-${canonicalStatus}`,
      canonicalStatus, canonicalStatus, canonicalStatus,
    ]);
    expect(emit).toHaveBeenCalledWith("tenant-a", "conversation:receipt", {
      clientId: "tenant-a",
      externalMessageId: `private-provider-${canonicalStatus}`,
      status: canonicalStatus,
      receivedAt: "2026-09-29T20:00:00.000Z",
    });
    expect(emit).toHaveBeenCalledWith("tenant-a", "message:status_updated", {
      clientId: "tenant-a",
      externalMessageId: `private-provider-${canonicalStatus}`,
      status: canonicalStatus,
      receivedAt: "2026-09-29T20:00:00.000Z",
    });
    const telemetry = recordTelemetry.mock.calls[0][0];
    expect(telemetry).toMatchObject({
      event: "evolution_receipt_update",
      status: canonicalStatus,
      clientId: "tenant-a",
      integrationId: "instance-a",
      affectedRows: 1,
      matchedRows: 1,
      applied: true,
      zeroMatch: false,
      storedStatus: canonicalStatus,
      receivedAt: "2026-09-29T20:00:00.000Z",
      providerEventAt: "2026-09-29T19:59:58.750Z",
      providerToWebhookMs: 1250,
      persistenceCompletedAt: "2026-09-29T20:00:00.000Z",
      webhookToPersistenceMs: 0,
      realtimeEmittedAt: "2026-09-29T20:00:00.000Z",
      persistenceToRealtimeMs: 0,
      realtimeAttempted: true,
      realtimeEmitSucceeded: true,
      realtimeRecipientCount: 1,
      realtimeOutcome: "delivered",
      realtimeFailureClass: null,
    });
    expect(telemetry.externalMessageIdHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(telemetry)).not.toContain(`private-provider-${canonicalStatus}`);
  });

  it("maps the production realtime adapter delivery and rejection outcomes without exposing payload data", async () => {
    const delivered = await emitToClient("tenant-a", "conversation:receipt", { private: "message" }, async () => ({
      emitOperationalTenantEventAsync: vi.fn().mockResolvedValue({ candidates: 2, emitted: 1, disconnected: 1, roleFiltered: 0 }),
    }));
    expect(delivered).toEqual({ attempted: true, succeeded: true, recipientCount: 1, candidateCount: 2,
      outcome: "partial", failureClass: null });

    const noRecipients = await emitToClient("tenant-a", "conversation:receipt", {}, async () => ({
      emitOperationalTenantEventAsync: vi.fn().mockResolvedValue({ candidates: 0, emitted: 0, disconnected: 0, roleFiltered: 0 }),
    }));
    expect(noRecipients).toEqual({ attempted: false, succeeded: false, recipientCount: 0, candidateCount: 0,
      outcome: "no_recipients", failureClass: null });

    const noEligible = await emitToClient("tenant-a", "conversation:receipt", {}, async () => ({
      emitOperationalTenantEventAsync: vi.fn().mockResolvedValue({ candidates: 2, emitted: 0, disconnected: 1, roleFiltered: 1 }),
    }));
    expect(noEligible).toEqual({ attempted: true, succeeded: false, recipientCount: 0, candidateCount: 2,
      outcome: "no_eligible_recipients", failureClass: "NO_ELIGIBLE_RECIPIENTS" });

    const failed = await emitToClient("tenant-a", "conversation:receipt", { private: "message" }, async () => ({
      emitOperationalTenantEventAsync: vi.fn().mockRejectedValue(new Error("socket failed with private payload")),
    }));
    expect(failed).toEqual({ attempted: true, succeeded: false, recipientCount: 0, candidateCount: 0,
      outcome: "failed", failureClass: "SOCKET_DELIVERY_FAILED" });
  });

  it("keeps a persisted receipt successful when realtime rejects and records the failure truthfully", async () => {
    const recordTelemetry = vi.fn();
    await expect(handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: "private-provider-read",
      status: "READ",
    }, {
      execute: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
      emit: vi.fn().mockRejectedValue(new Error("socket unavailable")),
      recordTelemetry,
      now: () => new Date("2026-09-29T20:00:00.000Z"),
    })).resolves.toBeUndefined();

    expect(recordTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      applied: true,
      realtimeAttempted: true,
      realtimeEmitSucceeded: false,
      realtimeRecipientCount: 0,
      realtimeOutcome: "failed",
      realtimeFailureClass: "SOCKET_DELIVERY_FAILED",
    }));
  });

  it("keeps webhook persistence successful but never reports realtime success when there are no recipients", async () => {
    const recordTelemetry = vi.fn();
    await expect(handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: "private-provider-read", status: "READ",
    }, {
      execute: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
      emit: vi.fn().mockResolvedValue({ attempted: false, succeeded: false, recipientCount: 0,
        candidateCount: 0, outcome: "no_recipients", failureClass: null }),
      recordTelemetry,
      now: () => new Date("2026-09-29T20:00:00.000Z"),
    })).resolves.toBeUndefined();
    expect(recordTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      applied: true,
      realtimeAttempted: false,
      realtimeEmitSucceeded: false,
      realtimeOutcome: "no_recipients",
    }));
  });

  it("records an explicit zero-match without emitting a realtime update", async () => {
    const emit = vi.fn().mockResolvedValue(deliveredRealtime);
    const recordTelemetry = vi.fn();
    await handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: "provider-missing",
      status: "READ",
    }, {
      execute: vi.fn()
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ status: "read" }]]),
      emit,
      recordTelemetry,
      now: () => new Date("2026-09-29T20:00:00.000Z"),
    });

    expect(recordTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      clientId: "tenant-a",
      status: "read",
      affectedRows: 0,
      matchedRows: 0,
      applied: false,
      zeroMatch: true,
      deferred: true,
      persistenceOutcome: "RECEIPT_DEFERRED",
      storedStatus: "read",
    }));
    expect(emit).not.toHaveBeenCalled();
  });

  it("distinguishes a stale or duplicate receipt from a true zero-match", async () => {
    const emit = vi.fn().mockResolvedValue(deliveredRealtime);
    const recordTelemetry = vi.fn();
    const execute = vi.fn()
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([[{ status: "read" }]]);

    await handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: "provider-already-read",
      status: "DELIVERY_ACK",
    }, { execute, emit, recordTelemetry });

    expect(recordTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      status: "delivered",
      affectedRows: 0,
      matchedRows: 1,
      applied: false,
      zeroMatch: false,
      storedStatus: "read",
    }));
    expect(emit).not.toHaveBeenCalled();
  });

  it("does not replace a delivered/read/played or failed terminal state with a late failure", async () => {
    const emit = vi.fn().mockResolvedValue(deliveredRealtime);
    const recordTelemetry = vi.fn();
    const execute = vi.fn()
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([[{ status: "read" }]]);

    await handleMessagesUpdate("tenant-a", "instance-a", {
      keyId: "provider-already-read",
      status: "FAILED",
    }, { execute, emit, recordTelemetry });

    expect(String(execute.mock.calls[0][0])).toContain("status <> 'failed'");
    expect(recordTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
      matchedRows: 1,
      applied: false,
      zeroMatch: false,
      storedStatus: "read",
    }));
    expect(emit).not.toHaveBeenCalled();
  });

  it("cannot update or emit across tenants when the receipt belongs to another tenant", async () => {
    const emit = vi.fn().mockResolvedValue(deliveredRealtime);
    const execute = vi.fn(async (sql: string, values: unknown[]) => String(sql).includes("UPDATE")
      ? [{ affectedRows: values[1] === "tenant-owner" ? 1 : 0 }]
      : [[]]);

    await handleMessagesUpdate("tenant-other", "instance-a", {
      keyId: "provider-owned-by-tenant-owner",
      status: "DELIVERY_ACK",
    }, { execute, emit, recordTelemetry: vi.fn() });

    expect(execute.mock.calls[0][1]).toContain("tenant-other");
    expect(emit).not.toHaveBeenCalled();
  });

  it("returns 200 for a duplicate without appending it again", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[{ conversation_id: "conv-a", messages_json: "[]", customer_name: "Cliente" }]])
        .mockRejectedValueOnce({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry for key 'uq_mdcm_external'" })
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    webhookMocks.getConnection.mockResolvedValueOnce(connection);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: { event: "MESSAGES_UPSERT", instance: "megadesk-tenant-a", data: { messages: [{ key: { id: "external-a", remoteJid: "5541995484515@s.whatsapp.net", fromMe: false }, message: { conversation: "Olá" } }] } } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("acknowledges a direct Evolution data.message envelope only after persistence", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[{ conversation_id: "conv-a", messages_json: "[]", customer_name: "Cliente" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    webhookMocks.getConnection.mockResolvedValueOnce(connection);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: {
      event: "messages.upsert", instance: "megadesk-tenant-a", data: {
        key: { id: "external-direct", remoteJid: "5541995484515@s.whatsapp.net", fromMe: false },
        message: { conversation: "Hello" },
      },
    } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, outcome: "persisted" });
    expect(connection.commit).toHaveBeenCalledOnce();
    const persisted = connection.execute.mock.calls.find(call => String(call[0]).includes("INSERT INTO megadesk_domain_conversations_messages"));
    expect(persisted?.[1]).toContain("tenant-a");
    expect(webhookMocks.socketEmit).toHaveBeenCalledWith("tenant-a", "conversation:message", expect.objectContaining({ clientId: "tenant-a", conversationId: "conv-a" }));
  });

  it("returns 200 after a supported event is persisted", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[{ conversation_id: "conv-a", messages_json: "[]", customer_name: "Cliente" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    webhookMocks.getConnection.mockResolvedValueOnce(connection);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: { event: "MESSAGES_UPSERT", instance: "megadesk-tenant-a", data: { messages: [{ key: { id: "external-c", remoteJid: "5541995484515@s.whatsapp.net", fromMe: false }, message: { conversation: "Olá" } }] } } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it("returns 503 when persistence fails so the provider can retry", async () => {
    const connection = { beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), execute: vi.fn().mockResolvedValueOnce([[{ acquired: 1 }]]).mockRejectedValueOnce(new Error("db unavailable")).mockResolvedValueOnce([{}]) };
    webhookMocks.poolExecute.mockResolvedValueOnce([[{ clientId: "tenant-a" }]]);
    webhookMocks.getConnection.mockResolvedValueOnce(connection);
    const res = responseDouble();
    await handleEvolutionWebhook({ headers: { "x-megadesk-webhook-secret": "webhook-secret" }, body: { event: "MESSAGES_UPSERT", instance: "megadesk-tenant-a", data: { messages: [{ key: { id: "external-b", remoteJid: "5541995484515@s.whatsapp.net", fromMe: false }, message: { conversation: "Olá" } }] } } } as any, res);
    expect(res.statusCode).toBe(503);
  });
});

describe("Evolution inbound attendance lifecycle", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(["open", "bot"])("appends an inbound message to an existing %s attendance", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[{ conversation_id: "conv-active", messages_json: "[]", customer_name: "Known" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    await expect(saveIncomingMessage("tenant-a", "instance-a", "event-a", ["5541999999999"], "Known", "Oi", new Date()))
      .resolves.toBe("persisted");
    const sql = connection.execute.mock.calls.map(call => String(call[0])).join("\n");
    expect(sql).toContain("status IN ('open', 'bot', 'in_progress', 'waiting_human')");
    expect(sql).not.toContain("INSERT INTO megadesk_domain_conversations\n          (");
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it("links an inbound quoted message only inside the same tenant and attendance", async () => {
    const providerReference = { key: { id: "event-reply", remoteJid: "5541999999999@s.whatsapp.net", fromMe: false }, message: { conversation: "Resposta" } };
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[{ conversation_id: "conv-active", messages_json: "[]", customer_name: "Known" }]])
        .mockResolvedValueOnce([[{ message_id: "original-a" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    await expect(saveIncomingMessage("tenant-a", "instance-a", "event-reply", ["5541999999999"], "Known", "Resposta", new Date(), {}, {
      quotedExternalMessageId: "original-external", providerMessageReference: providerReference,
    })).resolves.toBe("persisted");
    const lookup = connection.execute.mock.calls.find(call => String(call[0]).includes("conversation_id = ? AND provider = 'evolution'"));
    expect(lookup?.[1]).toEqual(["tenant-a", "conv-active", "instance-a", "original-external"]);
    const insert = connection.execute.mock.calls.find(call => String(call[0]).includes("INSERT INTO megadesk_domain_conversations_messages"));
    expect(insert?.[1][7]).toBe("original-a");
    expect(insert?.[1][8]).toContain("event-reply");
  });

  it("creates a new unassigned bot attendance when only closed history exists", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ contact_id: "contact-a" }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{}])
        .mockResolvedValue([{}]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    await expect(saveIncomingMessage("tenant-a", "instance-a", "event-new", ["5541999999999"], "Known", "Nova", new Date()))
      .resolves.toBe("persisted");
    const insert = connection.execute.mock.calls.find(call => String(call[0]).includes("INSERT INTO megadesk_domain_conversations\n"));
    expect(insert).toBeTruthy();
    expect(String(insert?.[0])).toContain("'bot'");
    expect(insert?.[1][1]).toBe("tenant-a");
    expect(insert?.[1][2]).toMatch(/^CV-/);
    expect(String(insert?.[1][0])).toMatch(/^conv-/);
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it("deduplicates before creating contacts or attendances, scoped by tenant and integration", async () => {
    const connection = {
      beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn()
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        .mockResolvedValueOnce([[{ message_id: "event-a" }]])
        .mockResolvedValueOnce([{}]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    await expect(saveIncomingMessage("tenant-a", "instance-a", "event-a", ["5541999999999"], "", "Oi", new Date()))
      .resolves.toBe("duplicate");
    expect(connection.execute.mock.calls[1][1]).toEqual(["tenant-a", "instance-a", "event-a"]);
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.rollback).toHaveBeenCalledOnce();
  });

  it("acquires the canonical phone lock before opening the transaction", async () => {
    const order: string[] = [];
    const connection = {
      beginTransaction: vi.fn(async () => { order.push("transaction"); }), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("GET_LOCK")) { order.push("lock"); return [[{ acquired: 1 }]]; }
        if (sql.includes("external_message_id")) return [[{ message_id: "duplicate" }]];
        return [{}];
      }),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);
    await saveIncomingMessage("tenant-a", "instance-a", "event-a", ["5541999999999"], "", "Oi", new Date());
    expect(order).toEqual(["lock", "transaction"]);
  });
});

describe("Evolution interactive menus & buttons extraction", () => {
  it("extrai listMessage com título, descrição e todas as opções em [Opções do Menu Recebido]", () => {
    const raw = {
      ephemeralMessage: {
        message: {
          listMessage: {
            title: "Atendimento Supermercado Central",
            description: "Escolha com qual setor deseja falar:",
            buttonText: "Ver setores",
            sections: [
              {
                title: "Setores",
                rows: [
                  { rowId: "opt-1", title: "Compras", description: "Novos fornecedores e cotações" },
                  { rowId: "opt-2", title: "Financeiro", description: "Boletos e pagamentos" },
                  { rowId: "opt-3", title: "RH" },
                ],
              },
            ],
          },
        },
      },
    };

    const extracted = extractInboundInteractiveContent(raw);
    expect(extracted).toContain("Atendimento Supermercado Central");
    expect(extracted).toContain("Escolha com qual setor deseja falar:");
    expect(extracted).toContain("[Opções do Menu Recebido]");
    expect(extracted).toContain("1. Compras — Novos fornecedores e cotações");
    expect(extracted).toContain("2. Financeiro — Boletos e pagamentos");
    expect(extracted).toContain("3. RH");

    const parsed = parseEvolutionIncomingMessage({ message: raw });
    expect(parsed).toMatchObject({
      text: extracted,
      payload: { type: "text" },
    });
  });

  it("extrai buttonsMessage com contentText, footerText e todos os botões", () => {
    const raw = {
      buttonsMessage: {
        contentText: "Olá! Como podemos direcionar seu contato hoje?",
        footerText: "Selecione uma opção abaixo",
        buttons: [
          { buttonId: "1", buttonText: { displayText: "Comercial / Vendas" } },
          { buttonId: "2", buttonText: { displayText: "Suporte Técnico" } },
        ],
      },
    };

    const parsed = parseEvolutionIncomingMessage({ message: raw });
    expect(parsed?.payload.type).toBe("text");
    expect(parsed?.text).toContain("Olá! Como podemos direcionar seu contato hoje?");
    expect(parsed?.text).toContain("Selecione uma opção abaixo");
    expect(parsed?.text).toContain("[Opções do Menu Recebido]");
    expect(parsed?.text).toContain("1. Comercial / Vendas");
    expect(parsed?.text).toContain("2. Suporte Técnico");
  });

  it("extrai interactiveMessage (nativeFlowMessage) com header, body e opções de buttonParamsJson", () => {
    const raw = {
      viewOnceMessageV2: {
        message: {
          interactiveMessage: {
            header: { title: "Central B2B" },
            body: { text: "Para agilizar, selecione o departamento:" },
            footer: { text: "Atendimento automático" },
            nativeFlowMessage: {
              buttons: [
                {
                  name: "single_select",
                  buttonParamsJson: JSON.stringify({
                    title: "Selecionar Setor",
                    sections: [
                      {
                        rows: [
                          { id: "s1", title: "Orçamentos e Compras", description: "Cotar produtos" },
                          { id: "s2", title: "Informações Gerais" },
                        ],
                      },
                    ],
                  }),
                },
                {
                  name: "quick_reply",
                  buttonParamsJson: JSON.stringify({ display_text: "Falar com Recepção" }),
                },
              ],
            },
          },
        },
      },
    };

    const parsed = parseEvolutionIncomingMessage({ message: raw });
    expect(parsed?.text).toContain("Central B2B");
    expect(parsed?.text).toContain("Para agilizar, selecione o departamento:");
    expect(parsed?.text).toContain("1. Orçamentos e Compras — Cotar produtos");
    expect(parsed?.text).toContain("2. Informações Gerais");
    expect(parsed?.text).toContain("3. Falar com Recepção");
  });
});

describe("Evolution B2B prospecting conversation unification", () => {
  it("unifies inbound reply (13-digit / @lid resolved) into existing prospeccao_b2b conversation without duplicating or diverting to Typebot", async () => {
    webhookMocks.enqueueDebouncedBotMessage.mockReset();
    webhookMocks.enqueueDebouncedBotMessage.mockResolvedValue(undefined);

    // Simula inbound vindo via @lid com remoteJidAlt de 13 dígitos (+55 41 99992-6530)
    const inboundCandidates = evolutionPhoneCandidates({
      remoteJid: "12345678901234@lid",
      remoteJidAlt: "5541999926530@s.whatsapp.net",
    });
    expect(inboundCandidates[0]).toBe("5541999926530");

    const connection = {
      beginTransaction: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      rollback: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
      execute: vi.fn()
        // 1. GET_LOCK
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        // 2. Dedup external_message_id
        .mockResolvedValueOnce([[]])
        // 3. Upsert canonical contact
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // 4. SELECT contact_id across 12/13-digit variants (retorna ambos os contatos se legado existir)
        .mockResolvedValueOnce([
          [{ contact_id: "contact-cris-13d" }, { contact_id: "contact-b2b-12d" }],
        ])
        // 5. SELECT conversa ativa (prioriza origin = 'prospeccao_b2b')
        .mockResolvedValueOnce([
          [
            {
              conversation_id: "conv-b2b-existing",
              messages_json: "[]",
              customer_name: "Aluguel Organizadores de Filas",
              status: "bot",
              origin: "prospeccao_b2b",
              ia_active: 1,
              assigned_user_id: "bot_system",
              bot_suspended_at: null,
            },
          ],
        ])
        // 6. INSERT canonical message
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // 7. SELECT messages_json (legacy sync)
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        // 8..10 UPDATE conversation + RELEASE_LOCK
        .mockResolvedValue([{ affectedRows: 1 }]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);

    await expect(
      saveIncomingMessage(
        "tenant-fayers",
        "megadesk-fayers",
        "evt-b2b-reply-1",
        inboundCandidates,
        "Cris",
        "Boa noite, tenho interesse",
        new Date("2026-12-09T23:31:11.000Z"),
        { type: "text" }
      )
    ).resolves.toBe("persisted");

    // Aguarda o setImmediate interno que enfileira no debouncer do bot
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Verifica que a busca de contatos e conversas incluiu as variantes 12 e 13 dígitos
    const contactSelectCall = connection.execute.mock.calls[3];
    expect(contactSelectCall[1]).toEqual(
      expect.arrayContaining(["5541999926530", "554199926530"])
    );

    const convSelectCall = connection.execute.mock.calls[4];
    expect(String(convSelectCall[0])).toContain(
      "ORDER BY CASE WHEN origin = 'prospeccao_b2b' THEN 0 ELSE 1 END"
    );
    expect(convSelectCall[1]).toEqual(
      expect.arrayContaining([
        "contact-cris-13d",
        "contact-b2b-12d",
        "5541999926530",
        "554199926530",
      ])
    );

    // NÃO deve criar uma segunda conversa
    const newConvInsert = connection.execute.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO megadesk_domain_conversations\n")
    );
    expect(newConvInsert).toBeUndefined();

    // Deve disparar a IA em modo isB2bProspecting = true na conversa existente (sem cair no Typebot)
    expect(webhookMocks.enqueueDebouncedBotMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-existing",
        isB2bProspecting: true,
      })
    );
  });

  it("cria nova conversa receptiva (origin = 'inbound') e aciona bot padrão para novo contato da JC BoxTruss", async () => {
    webhookMocks.enqueueDebouncedBotMessage.mockReset();
    webhookMocks.enqueueDebouncedBotMessage.mockResolvedValue(undefined);

    const inboundCandidates = evolutionPhoneCandidates({
      remoteJid: "5541998887766@s.whatsapp.net",
    });

    const connection = {
      beginTransaction: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      rollback: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
      execute: vi.fn()
        // 1. GET_LOCK
        .mockResolvedValueOnce([[{ acquired: 1 }]])
        // 2. Dedup external_message_id
        .mockResolvedValueOnce([[]])
        // 3. Upsert contact
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // 4. SELECT contact_id
        .mockResolvedValueOnce([[{ contact_id: "contact-jc-inbound-1" }]])
        // 5. SELECT conversa ativa -> nenhuma conversa aberta anterior
        .mockResolvedValueOnce([[]])
        // 6. INSERT nova conversa
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // 7. INSERT canonical message
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // 8. SELECT messages_json FOR UPDATE
        .mockResolvedValueOnce([[{ messages_json: "[]" }]])
        // 9..N UPDATE conversation, INSERT event, RELEASE_LOCK
        .mockResolvedValue([{ affectedRows: 1 }]),
    };
    webhookMocks.getConnection.mockResolvedValue(connection);

    await expect(
      saveIncomingMessage(
        "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        "megadesk-cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        "evt-jc-inbound-1",
        inboundCandidates,
        "Novo Cliente",
        "Olá, gostaria de um orçamento de BoxTruss",
        new Date("2026-12-10T01:12:00.000Z"),
        { type: "text" }
      )
    ).resolves.toBe("persisted");

    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));

    const newConvInsert = connection.execute.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO megadesk_domain_conversations\n")
    );
    expect(newConvInsert).toBeDefined();
    expect(String(newConvInsert?.[0])).toContain("'inbound'");
    expect(String(newConvInsert?.[0])).toContain("'bot'");
    expect(newConvInsert?.[1][1]).toBe("cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0");

    expect(webhookMocks.enqueueDebouncedBotMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        phone: "5541998887766",
        text: "Olá, gostaria de um orçamento de BoxTruss",
      })
    );
    const botCall = webhookMocks.enqueueDebouncedBotMessage.mock.calls[0]?.[0];
    expect(botCall?.isB2bProspecting).toBeUndefined();
  });
});
