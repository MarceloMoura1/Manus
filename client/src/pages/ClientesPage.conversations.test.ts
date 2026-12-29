import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildClientConversationNavigationDetail,
  resolveClientConversationInbox,
} from "./ClientesPage";

describe("ClientesPage — aba Conversas clicável e visualizador completo", () => {
  it("mapeia corretamente status da conversa para a caixa de destino no Atendimento", () => {
    expect(resolveClientConversationInbox("open")).toBe("open");
    expect(resolveClientConversationInbox("bot")).toBe("bot");
    expect(resolveClientConversationInbox("waiting_human")).toBe("bot");
    expect(resolveClientConversationInbox("closed")).toBe("closed");
    expect(resolveClientConversationInbox(undefined)).toBe("open");
  });

  it("gera o payload de navegação megadesk-navigate para Instagram e WhatsApp (BOT, Aberta e Encerrada)", () => {
    expect(
      buildClientConversationNavigationDetail({
        id: "conv-ig-bot",
        status: "bot",
        channel: "instagram",
      })
    ).toEqual({
      route: "conversations",
      conversationId: "conv-ig-bot",
      conversationInbox: "bot",
      channel: "instagram",
    });

    expect(
      buildClientConversationNavigationDetail({
        id: "conv-ig-closed",
        status: "closed",
        channel: "instagram",
      })
    ).toEqual({
      route: "conversations",
      conversationId: "conv-ig-closed",
      conversationInbox: "closed",
      channel: "instagram",
    });

    expect(
      buildClientConversationNavigationDetail({
        id: "conv-wa-open",
        status: "open",
        channel: "whatsapp",
      })
    ).toEqual({
      route: "conversations",
      conversationId: "conv-wa-open",
      conversationInbox: "open",
      channel: "whatsapp",
    });
  });

  it("torna os cards da aba Conversas clicáveis e abre o visualizador com opção Abrir no Atendimento", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/ClientesPage.tsx"),
      "utf-8"
    );

    expect(source).toContain('data-testid={`client-conversation-item-${c.channel || "whatsapp"}`}');
    expect(source).toContain("onClick={() => setSelectedConversation(c)}");
    expect(source).toContain("cursor-pointer");
    expect(source).toContain("Ver conversa");
    expect(source).toContain('data-testid="client-conversation-viewer-modal"');
    expect(source).toContain("trpc.conversations.messages.useQuery");
    expect(source).toContain('data-testid="open-conversation-in-atendimento-btn"');
    expect(source).toContain("Abrir no Atendimento");
    expect(source).toContain('new CustomEvent("megadesk-navigate"');
    expect(source).toContain("<ConversationMedia");
  });
});

