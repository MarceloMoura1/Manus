import { describe, expect, it, vi } from "vitest";
import {
  MESSAGE_EDIT_EXPIRED_ERROR,
  MESSAGE_EDIT_WINDOW_MS,
  buildEditedMessagePayloads,
  executeConversationMessageEdit,
  type EditableMessageRow,
} from "./conversation-message-edit";
import {
  extractEvolutionMessageEdit,
  handleMessagesUpdate,
} from "./evolution/webhook";

function createFakePool(rows: EditableMessageRow[]) {
  const executed: Array<{ sql: string; values: unknown[] }> = [];
  return {
    executed,
    async execute(sql: string, values: unknown[] = []) {
      executed.push({ sql, values });
      if (/^SELECT/i.test(sql.trim())) {
        const [clientId, conversationId, messageId] = values;
        const matched = rows.filter(
          (r) =>
            r.clientId === clientId &&
            r.conversationId === conversationId &&
            r.messageId === messageId
        );
        return [matched, []] as any;
      }
      return [{ affectedRows: 1 }, []] as any;
    },
  };
}

describe("WhatsApp message editing (conversations.editMessage)", () => {
  const baseNow = new Date("2026-12-08T01:30:00.000Z");

  it("edits an outbound text message within 15 minutes, preserves operator signature in WhatsApp, updates DB with edited_at, and emits realtime event", async () => {
    const row: EditableMessageRow = {
      messageId: "msg-1",
      conversationId: "conv-1",
      clientId: "tenant-a",
      externalMessageId: "BAE599999999",
      provider: "evolution",
      integrationId: "inst-tenant-a",
      providerMessageReference: JSON.stringify({
        key: { id: "BAE599999999", remoteJid: "5511999998888@s.whatsapp.net", fromMe: true },
      }),
      direction: "outbound",
      messageType: "text",
      senderNameSnapshot: "Marcelo Moura",
      message: "Olá, seu orçamento está pronto!",
      timestamp: new Date(baseNow.getTime() - 5 * 60 * 1000).toISOString(),
      conversationPhone: "5511999998888",
    };

    const pool = createFakePool([row]);
    const evoUpdateMessage = vi.fn().mockResolvedValue({ ok: true });
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    const result = await executeConversationMessageEdit(
      pool as any,
      {
        clientId: "tenant-a",
        conversationId: "conv-1",
        messageId: "msg-1",
        text: "Olá, seu orçamento atualizado está pronto!",
      },
      {
        evoUpdateMessage,
        instanceNameFor: () => "fallback-inst",
        emitEvent,
        now: () => baseNow,
      }
    );

    expect(evoUpdateMessage).toHaveBeenCalledTimes(1);
    expect(evoUpdateMessage).toHaveBeenCalledWith("inst-tenant-a", {
      number: "5511999998888",
      key: {
        remoteJid: "5511999998888@s.whatsapp.net",
        fromMe: true,
        id: "BAE599999999",
      },
      text: "*Marcelo Moura*\n\nOlá, seu orçamento atualizado está pronto!",
    });

    expect(result).toEqual({
      success: true,
      messageId: "msg-1",
      conversationId: "conv-1",
      externalMessageId: "BAE599999999",
      text: "Olá, seu orçamento atualizado está pronto!",
      message: "Olá, seu orçamento atualizado está pronto!",
      editedAt: baseNow.toISOString(),
    });

    const updateMsgQuery = pool.executed.find((q) =>
      /UPDATE megadesk_domain_conversations_messages/i.test(q.sql)
    );
    expect(updateMsgQuery).toBeDefined();
    expect(updateMsgQuery?.values[0]).toBe("Olá, seu orçamento atualizado está pronto!");
    expect(updateMsgQuery?.values[1]).toEqual(baseNow);

    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-a",
      "conversation:message_edited",
      expect.objectContaining({
        conversationId: "conv-1",
        messageId: "msg-1",
        externalMessageId: "BAE599999999",
        text: "Olá, seu orçamento atualizado está pronto!",
        editedAt: baseNow.toISOString(),
      })
    );
  });

  it("preserves literal *Operator* header prefix if original DB message already had it", () => {
    const built = buildEditedMessagePayloads({
      originalMessage: "*Ana Paula*\n\nTexto antigo",
      senderNameSnapshot: "Ana Paula",
      newText: "Texto corrigido",
    });

    expect(built.cleanText).toBe("Texto corrigido");
    expect(built.whatsAppText).toBe("*Ana Paula*\n\nTexto corrigido");
    expect(built.storedMessage).toBe("*Ana Paula*\n\nTexto corrigido");
  });

  it("rejects edits after the 15-minute WhatsApp window expires", async () => {
    const row: EditableMessageRow = {
      messageId: "msg-old",
      conversationId: "conv-1",
      clientId: "tenant-a",
      externalMessageId: "BAE5OLD",
      provider: "evolution",
      integrationId: "inst-tenant-a",
      providerMessageReference: null,
      direction: "outbound",
      messageType: "text",
      senderNameSnapshot: "Marcelo Moura",
      message: "Mensagem antiga",
      timestamp: new Date(baseNow.getTime() - MESSAGE_EDIT_WINDOW_MS - 1000).toISOString(),
      conversationPhone: "5511999998888",
    };

    const pool = createFakePool([row]);
    const evoUpdateMessage = vi.fn();

    await expect(
      executeConversationMessageEdit(
        pool as any,
        {
          clientId: "tenant-a",
          conversationId: "conv-1",
          messageId: "msg-old",
          text: "Tentativa tardia",
        },
        {
          evoUpdateMessage,
          instanceNameFor: () => "inst-tenant-a",
          now: () => baseNow,
        }
      )
    ).rejects.toThrow(MESSAGE_EDIT_EXPIRED_ERROR);

    expect(evoUpdateMessage).not.toHaveBeenCalled();
  });

  it("blocks editing inbound customer messages and cross-tenant messages", async () => {
    const inboundRow: EditableMessageRow = {
      messageId: "msg-in",
      conversationId: "conv-1",
      clientId: "tenant-a",
      externalMessageId: "BAE5IN",
      provider: "evolution",
      integrationId: "inst-tenant-a",
      providerMessageReference: null,
      direction: "inbound",
      messageType: "text",
      senderNameSnapshot: null,
      message: "Mensagem do cliente",
      timestamp: new Date(baseNow.getTime() - 60_000).toISOString(),
      conversationPhone: "5511999998888",
    };

    const pool = createFakePool([inboundRow]);
    const evoUpdateMessage = vi.fn();

    // Inbound message from same tenant -> FORBIDDEN
    await expect(
      executeConversationMessageEdit(
        pool as any,
        {
          clientId: "tenant-a",
          conversationId: "conv-1",
          messageId: "msg-in",
          text: "Editando cliente",
        },
        { evoUpdateMessage, instanceNameFor: () => "inst-tenant-a", now: () => baseNow }
      )
    ).rejects.toThrow(/Somente mensagens enviadas pelo atendente/);

    // Cross-tenant attempt -> NOT_FOUND
    await expect(
      executeConversationMessageEdit(
        pool as any,
        {
          clientId: "tenant-b",
          conversationId: "conv-1",
          messageId: "msg-in",
          text: "Ataque cross-tenant",
        },
        { evoUpdateMessage, instanceNameFor: () => "inst-tenant-b", now: () => baseNow }
      )
    ).rejects.toThrow(/não encontrada/i);

    expect(evoUpdateMessage).not.toHaveBeenCalled();
  });
});

describe("Evolution webhook inbound message edits", () => {
  it("extracts edit events from MESSAGES_UPSERT protocolMessage type 14", () => {
    const payload = {
      key: { id: "PROTO-ID", remoteJid: "5511988887777@s.whatsapp.net", fromMe: false },
      message: {
        protocolMessage: {
          type: 14,
          key: { id: "ORIG-MSG-123", remoteJid: "5511988887777@s.whatsapp.net", fromMe: false },
          editedMessage: {
            conversation: "Endereço corrigido: Rua B, 200",
          },
        },
      },
    };

    expect(extractEvolutionMessageEdit(payload)).toEqual({
      externalMessageId: "ORIG-MSG-123",
      newText: "Endereço corrigido: Rua B, 200",
    });
  });

  it("applies inbound edit from MESSAGES_UPDATE to DB and emits conversation:message_edited", async () => {
    const executed: Array<{ sql: string; values: unknown[] }> = [];
    const fakeExecute = vi.fn(async (sql: string, values: unknown[]) => {
      executed.push({ sql, values });
      if (/^SELECT message_id AS messageId/i.test(sql.trim())) {
        return [[{ messageId: "msg-client-1", conversationId: "conv-99" }], []] as [unknown, unknown?];
      }
      return [{ affectedRows: 1 }, []] as [unknown, unknown?];
    });
    const fakeEmit = vi.fn().mockResolvedValue({ attempted: true, delivered: true, recipientCount: 1 });
    const now = new Date("2026-12-08T01:45:00.000Z");

    await handleMessagesUpdate(
      "tenant-a",
      "inst-tenant-a",
      {
        key: { id: "ORIG-CLIENT-WA-ID", remoteJid: "5511988887777@s.whatsapp.net", fromMe: false },
        update: {
          message: {
            editedMessage: {
              message: {
                protocolMessage: {
                  type: 14,
                  key: { id: "ORIG-CLIENT-WA-ID" },
                  editedMessage: {
                    extendedTextMessage: { text: "Quero agendar para sexta-feira" },
                  },
                },
              },
            },
          },
        },
      },
      {
        execute: fakeExecute,
        emit: fakeEmit,
        now: () => now,
      }
    );

    const updateQuery = executed.find((q) =>
      /UPDATE megadesk_domain_conversations_messages/i.test(q.sql)
    );
    expect(updateQuery).toBeDefined();
    expect(updateQuery?.values).toEqual([
      "Quero agendar para sexta-feira",
      now,
      "tenant-a",
      "conv-99",
      "msg-client-1",
    ]);

    expect(fakeEmit).toHaveBeenCalledWith(
      "tenant-a",
      "conversation:message_edited",
      expect.objectContaining({
        clientId: "tenant-a",
        conversationId: "conv-99",
        messageId: "msg-client-1",
        externalMessageId: "ORIG-CLIENT-WA-ID",
        text: "Quero agendar para sexta-feira",
        editedAt: now.toISOString(),
      })
    );
  });
});

