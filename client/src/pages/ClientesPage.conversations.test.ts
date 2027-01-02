import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildClientConversationNavigationDetail,
  formatChannelIdentity,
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

  it("formata identidade de canal (Instagram @username/IGSID e WhatsApp) sem corromper telefone principal", () => {
    expect(
      formatChannelIdentity({
        channel: "instagram",
        handle: "@marceelom_",
        externalIdentity: "2952891881746493",
      })
    ).toBe("@marceelom_");
    expect(
      formatChannelIdentity({
        channel: "instagram",
        handle: null,
        externalIdentity: "2952891881746493",
      })
    ).toBe("ID 2952891881746493");
    expect(
      formatChannelIdentity({
        channel: "whatsapp",
        canonicalPhone: "5511999998888",
        externalIdentity: "5511999998888",
      })
    ).toBe("(11) 99999-8888");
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

  it("expõe busca/vínculo manual e sugestões com confirmação no perfil do cliente e troca rápida de canal no Atendimento", () => {
    const clientesSource = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/ClientesPage.tsx"),
      "utf-8"
    );
    const detailsSource = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/components/ConversationDetailsPanel.tsx"),
      "utf-8"
    );

    expect(clientesSource).toContain('data-testid="client-toggle-link-channel-btn"');
    expect(clientesSource).toContain('data-testid="client-link-channel-panel"');
    expect(clientesSource).toContain('data-testid="client-suggested-channels-section"');
    expect(clientesSource).toContain("trpc.crm.getSuggestedChannels.useQuery");
    expect(clientesSource).toContain("trpc.crm.searchLinkableChannels.useQuery");
    expect(clientesSource).toContain("trpc.crm.linkChannel.useMutation");
    expect(clientesSource).toContain("Requer confirmação manual");

    expect(detailsSource).toContain('data-testid="details-linked-channel-switch"');
    expect(detailsSource).toContain('data-testid="details-multiple-suggested-clients"');
    expect(detailsSource).toContain("Possível cliente encontrado pelo @username");
  });
});

