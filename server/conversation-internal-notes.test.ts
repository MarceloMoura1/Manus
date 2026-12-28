import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createConversationInternalNote,
  listConversationInternalNotes,
  resetInternalNotesTableEnsuredForTest,
} from "./conversation-internal-notes";

describe("conversation-internal-notes (isolamento multitenant e sem envio WhatsApp)", () => {
  beforeEach(() => {
    resetInternalNotesTableEnsuredForTest();
  });

  it("cria nota interna apenas em megadesk_conversation_internal_notes dentro do tenant autenticado", async () => {
    const executedSqls: Array<{ sql: string; params: unknown[] }> = [];
    const fakePool = {
      execute: vi.fn(async (sql: string, params: unknown[] = []) => {
        executedSqls.push({ sql, params });
        if (sql.includes("CREATE TABLE IF NOT EXISTS")) return [{ affectedRows: 0 }];
        if (sql.includes("FROM megadesk_domain_conversations")) {
          const [clientId, convId] = params;
          return [
            clientId === "tenant-a" && convId === "conv-1"
              ? [{ conversation_id: "conv-1" }]
              : [],
          ];
        }
        if (sql.includes("FROM megadesk_domain_client_users")) {
          return [[{ name: "Marcelo Moura" }]];
        }
        if (sql.includes("INSERT INTO megadesk_conversation_internal_notes")) {
          return [{ affectedRows: 1 }];
        }
        return [[]];
      }),
    };

    const note = await createConversationInternalNote(fakePool, {
      clientId: "tenant-a",
      conversationId: "conv-1",
      authorUserId: "user-1",
      content: "Cliente pediu desconto de 5%, confirmar com gerência.",
    });

    expect(note).toMatchObject({
      conversationId: "conv-1",
      sender: "internal_note",
      direction: "system",
      type: "internal_note",
      isInternalNote: true,
      status: "internal",
      agentName: "Marcelo Moura",
      text: "Cliente pediu desconto de 5%, confirmar com gerência.",
    });

    // Garante que NUNCA escreveu na tabela de mensagens do WhatsApp
    expect(
      executedSqls.some((entry) =>
        entry.sql.includes("megadesk_domain_conversations_messages")
      )
    ).toBe(false);

    // Garante isolamento: outro tenant recebe NOT_FOUND
    await expect(
      createConversationInternalNote(fakePool, {
        clientId: "tenant-b",
        conversationId: "conv-1",
        authorUserId: "user-2",
        content: "Tentativa cross-tenant",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lista notas internas apenas da conversa e tenant informados", async () => {
    const fakePool = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("CREATE TABLE IF NOT EXISTS")) return [{ affectedRows: 0 }];
        return [
          [
            {
              noteId: "note-1",
              conversationId: "conv-1",
              authorUserId: "user-1",
              authorName: "Ana Equipe",
              content: "Aguardando retorno do financeiro.",
              createdAt: "2026-12-28 17:00:00",
            },
          ],
        ];
      }),
    };

    const notes = await listConversationInternalNotes(fakePool, {
      clientId: "tenant-a",
      conversationId: "conv-1",
    });

    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: "note-1",
      isInternalNote: true,
      agentName: "Ana Equipe",
      text: "Aguardando retorno do financeiro.",
      timestamp: "2026-12-28T17:00:00Z",
    });
    expect(fakePool.execute).toHaveBeenLastCalledWith(
      expect.stringContaining("WHERE n.client_id = ? AND n.conversation_id = ?"),
      ["tenant-a", "conv-1"]
    );
  });
});

describe("megadeskSettingsRouter attendance shortcuts (escopo por tenant + usuário)", () => {
  it("normaliza e persiste atalhos para operadores comuns (sem exigir admin)", async () => {
    const shortcutsByScope = new Map<string, Map<string, { id: string; key: string; message: string }>>();
    const execute = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM megadesk_user_settings")) return [[]];
      if (sql.includes("SELECT id, shortcut_key")) {
        const scope = `${params[0]}::${params[1]}`;
        const rows = Array.from(shortcutsByScope.get(scope)?.values() ?? []).map((item) => ({
          id: item.id,
          shortcutKey: item.key,
          shortcutMessage: item.message,
        }));
        return [rows];
      }
      if (sql.includes("SELECT id FROM megadesk_user_shortcuts")) {
        const scope = `${params[0]}::${params[1]}`;
        const found = shortcutsByScope.get(scope)?.get(String(params[2]));
        return [found ? [{ id: found.id }] : []];
      }
      if (sql.includes("INSERT INTO megadesk_user_shortcuts")) {
        const [id, clientId, userId, key, message] = params as string[];
        const scope = `${clientId}::${userId}`;
        if (!shortcutsByScope.has(scope)) shortcutsByScope.set(scope, new Map());
        shortcutsByScope.get(scope)!.set(key, { id, key, message });
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("DELETE FROM megadesk_user_shortcuts")) {
        const [clientId, userId, key] = params as string[];
        shortcutsByScope.get(`${clientId}::${userId}`)?.delete(key);
        return [{ affectedRows: 1 }];
      }
      return [[]];
    });

    vi.resetModules();
    vi.doMock("./db", () => ({ getPool: () => ({ execute }) }));
    vi.doMock("./sync-megadesk", () => ({
      syncClientDataToDb: vi.fn(),
      syncTeamUsersToDb: vi.fn(),
      validateSyncIntegrity: vi.fn(),
      getSyncedClientData: vi.fn().mockResolvedValue(null),
    }));

    const { megadeskSettingsRouter } = await import("./routers-megadesk-settings");
    const agentCaller = megadeskSettingsRouter.createCaller({
      tenantId: "tenant-a",
      operationalUserId: "agent-1",
      operationalUserRole: "agent",
      userEmail: "agent@empresa.test",
      user: null,
      req: {},
      res: {},
    } as never);

    const saved = await agentCaller.upsertUserShortcut({
      key: "/Saudação",
      message: "Olá! Como posso ajudar hoje?",
    });
    expect(saved.key).toBe("saudacao");

    const listed = await agentCaller.getAttendanceSettings();
    expect(listed.shortcuts).toHaveLength(1);
    expect(listed.shortcuts[0]).toMatchObject({
      key: "saudacao",
      message: "Olá! Como posso ajudar hoje?",
    });

    await agentCaller.deleteUserShortcut({ key: "/saudacao" });
    const afterDelete = await agentCaller.getAttendanceSettings();
    expect(afterDelete.shortcuts).toHaveLength(0);
  });
});
