import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { ConversationListItem } from "@/components/ConversationListItem";
import {
  hasUnsavedConversationBackground,
} from "@/components/UserPersonalizationTab";
import {
  readStoredUiAccentColors,
  writeStoredUiAccentColors,
} from "@/hooks/useUserPersonalization";
import {
  applyLocallyReadConversations,
  clearConversationUnreadInList,
  normalizeUnreadMessageCount,
} from "@/lib/conversation-unread";
import {
  appendSocketMessageToTimelineCache,
  buildConversationPreviewFingerprint,
  isTimelineBehindConversationPreview,
} from "@/lib/conversationTimeline";
import { socketOrigin } from "@/lib/trpc-url";
import {
  DEFAULT_CONVERSATION_BACKGROUND,
  resolveNotificationBadgeStyle,
  resolveSelectedItemSurface,
} from "@shared/user-personalization";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("Não lidas ao clicar (estilo WhatsApp) e personalização de cores", () => {
  beforeEach(() => {
    (globalThis as any).React = React;
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
        dispatchEvent: () => true,
        matchMedia: () => ({ matches: false }),
      },
      configurable: true,
    });
  });

  it("zera imediatamente o contador ao clicar e impede refetch atrasado de reabrir o badge", () => {
    const initial = [
      {
        id: "conv-1",
        unreadCount: 3,
        isUnread: true,
        lastMessageAt: "2026-12-23T12:00:00.000Z",
      },
      {
        id: "conv-2",
        unreadCount: 2,
        isUnread: true,
        lastMessageAt: "2026-12-23T11:55:00.000Z",
      },
    ];

    const cleared = clearConversationUnreadInList(initial, "conv-1");
    expect(cleared[0]).toMatchObject({ id: "conv-1", unreadCount: 0, isUnread: false });
    expect(cleared[1]).toMatchObject({ id: "conv-2", unreadCount: 2, isUnread: true });

    // Refetch em voo retorna conv-1 ainda com unreadCount: 3 de antes do clique
    const clickEpoch = Date.parse("2026-12-23T12:00:05.000Z");
    const afterStaleRefetch = applyLocallyReadConversations(
      [
        {
          id: "conv-1",
          unreadCount: 3,
          lastMessageAt: "2026-12-23T12:00:00.000Z",
        },
        {
          id: "conv-2",
          unreadCount: 2,
          lastMessageAt: "2026-12-23T11:55:00.000Z",
        },
      ],
      { "conv-1": clickEpoch },
      null
    );
    expect(afterStaleRefetch[0]).toMatchObject({ unreadCount: 0, isUnread: false });
    expect(afterStaleRefetch[1]).toMatchObject({ unreadCount: 2, isUnread: true });

    // Quando chega uma NOVA mensagem do cliente após a leitura (e a conversa não está aberta), volta a contar
    const afterNewCustomerMessage = applyLocallyReadConversations(
      [
        {
          id: "conv-1",
          unreadCount: 1,
          lastMessageAt: "2026-12-23T12:02:00.000Z",
        },
      ],
      { "conv-1": clickEpoch },
      "conv-2"
    );
    expect(afterNewCustomerMessage[0]).toMatchObject({ unreadCount: 1, isUnread: true });

    expect(normalizeUnreadMessageCount(-4)).toBe(0);
    expect(normalizeUnreadMessageCount(4.9)).toBe(4);
  });

  it("persiste e isola por usuário/tenant as cores de notificação e seleção suave", () => {
    const userA = { clientId: "tenant-1", userEmail: "marcelo@empresa.com" };
    const userB = { clientId: "tenant-1", userEmail: "christyan@empresa.com" };

    writeStoredUiAccentColors(userA, {
      notificationBadgeColor: "#10b981",
      selectedItemColor: "#eff6ff",
    });

    expect(readStoredUiAccentColors(userA)).toEqual({
      notificationBadgeColor: "#10B981",
      selectedItemColor: "#EFF6FF",
    });
    expect(readStoredUiAccentColors(userB)).toEqual({
      notificationBadgeColor: null,
      selectedItemColor: null,
    });

    const draft = {
      ...DEFAULT_CONVERSATION_BACKGROUND,
      notificationBadgeColor: "#10B981",
      selectedItemColor: "#EFF6FF",
    };
    expect(
      hasUnsavedConversationBackground(draft, DEFAULT_CONVERSATION_BACKGROUND, false)
    ).toBe(true);
  });

  it("aplica cor personalizada do badge de notificação e tom suave do item selecionado no claro e escuro", () => {
    expect(resolveNotificationBadgeStyle("#10B981")).toEqual({
      backgroundColor: "#10B981",
      color: "#0F172A",
    });
    expect(resolveNotificationBadgeStyle("#2563EB")).toEqual({
      backgroundColor: "#2563EB",
      color: "#FFFFFF",
    });

    const softLight = resolveSelectedItemSurface("#EFF6FF", "light");
    const softDark = resolveSelectedItemSurface("#EFF6FF", "dark");
    expect(softLight?.backgroundColor).toContain("rgba(239, 246, 255");
    expect(softDark?.backgroundColor).toContain("rgba(239, 246, 255");

    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        null,
        createElement(ConversationListItem, {
          name: "Cliente Teste",
          lastMessage: "Olá!",
          timestamp: "2026-12-23T12:00:00.000Z",
          unreadCount: 4,
          selected: true,
          avatarColor: "bg-blue-500",
          initials: "CT",
          notificationBadgeColor: "#10B981",
          selectedItemColor: "#EFF6FF",
          onSelect: () => undefined,
        })
      )
    );

    expect(html).toContain('data-testid="conversation-unread-badge"');
    expect(html).toContain("background-color:#10B981");
    expect(html).toContain("rgba(239, 246, 255");
  });

  it("não bloqueia a renderização inicial na tela 'Carregando dados operacionais do servidor...' e usa refreshSession leve", () => {
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain("shouldBlockInitialRenderForSessionValidation");
    expect(homeSource).toMatch(
      /useState<boolean>\(\s*\(\)\s*=>\s*shouldBlockInitialRenderForSessionValidation\(loadSession\(\)\)\s*\)/
    );

    const routersSource = readFileSync(
      path.resolve(process.cwd(), "server/routers.ts"),
      "utf8"
    );
    const refreshStart = routersSource.indexOf("refreshSession: megadeskProcedure");
    const refreshBlock = routersSource.slice(refreshStart, refreshStart + 1800);
    expect(refreshBlock).toContain("FROM megadesk_domain_clients c");
    expect(refreshBlock).toContain("JOIN megadesk_domain_client_users u");
  });

  it("injeta nova mensagem Socket.IO na timeline aberta em 0ms e deduplica por externalMessageId/id", () => {
    const initialCache = {
      source: "normalized" as const,
      messages: [
        {
          id: "msg-1",
          externalMessageId: "ext-1",
          sender: "agent",
          from: "agent",
          direction: "outbound",
          text: "Oi!",
          timestamp: "2026-12-23T15:27:00.000Z",
          status: "sent",
        },
      ],
      events: [],
      indeterminateHistory: [],
    };

    const afterSocket = appendSocketMessageToTimelineCache(initialCache, {
      id: "ext-2",
      externalMessageId: "ext-2",
      from: "customer",
      text: "bora",
      timestamp: "2026-12-23T15:28:00.000Z",
    });

    expect(afterSocket.messages).toHaveLength(2);
    expect(afterSocket.messages[1]).toMatchObject({
      id: "ext-2",
      externalMessageId: "ext-2",
      direction: "inbound",
      sender: "customer",
      text: "bora",
      status: "received",
    });

    // Reentrega/refetch com o mesmo externalMessageId não duplica
    const afterDuplicate = appendSocketMessageToTimelineCache(afterSocket, {
      id: "ext-2",
      externalMessageId: "ext-2",
      from: "customer",
      text: "bora",
      timestamp: "2026-12-23T15:28:00.000Z",
    });
    expect(afterDuplicate.messages).toHaveLength(2);

    // Garante que Home.tsx usa a mesma chave { conversationId, limit: 200 } no setData e no useQuery,
    // injeta mensagens mesmo para conversas fora do foco (targetConvId), conecta no socketOrigin() com
    // withCredentials: true e mantém guarda reativa entre card lateral e chat ao abrir/reabrir conversa
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain("appendSocketMessageToTimelineCache(old, rawMessage)");
    expect(homeSource).toContain("{ conversationId: targetConvId, limit: 200 }");
    expect(homeSource).toContain("staleTime: 0");
    expect(homeSource).toContain("refetchOnMount: 'always'");
    expect(homeSource).toContain("void utils.conversations.messages.invalidate({ conversationId: selectedConversation, limit: 200 });");
    expect(homeSource).toContain("isTimelineBehindConversationPreview(currentRow, conversationMessageResult.messages)");
    expect(homeSource).toContain("io(socketOrigin(), {");
    expect(homeSource).toContain("withCredentials: true");
    expect(homeSource).toContain("socket.on('wa:new_message'");
    expect(homeSource).toContain("buildConversationPreviewFingerprint(currentRow)");
    expect(homeSource).toContain("void refetchMessagesRef.current();");

    // Garante que socketOrigin aponta para api.megadesk.online em produção
    expect(socketOrigin("megadesk.online")).toBe("https://api.megadesk.online");
    expect(socketOrigin("app.megadesk.online")).toBe("https://api.megadesk.online");

    // Garante que buildConversationPreviewFingerprint detecta avanço no card lateral
    const fp1 = buildConversationPreviewFingerprint({
      id: "conv-1",
      lastMessage: "Oi!",
      lastMessageAt: "2026-12-23T15:27:00.000Z",
    });
    const fp2 = buildConversationPreviewFingerprint({
      id: "conv-1",
      lastMessage: "bora",
      lastMessageAt: "2026-12-23T15:28:00.000Z",
    });
    expect(fp1).not.toBe(fp2);
  });

  it("detecta timeline atrasada quando mensagem chega fora da conversa selecionada e reconcilia ao voltar", () => {
    const cachedBeforeLeaving = {
      messages: [
        {
          id: "msg-old",
          externalMessageId: "ext-old",
          sender: "customer",
          from: "customer",
          direction: "inbound",
          text: "Tudo certo",
          timestamp: "2026-12-23T15:20:00.000Z",
          status: "received",
        },
      ],
      events: [],
      indeterminateHistory: [],
    };

    const previewAfterOffFocusMessage = {
      id: "conv-off-focus",
      lastMessage: "Primeira mensagem nova",
      lastMessageAt: "2026-12-23T15:25:00.000Z",
    };

    // Antes de injetar/refazer fetch, a timeline em cache está atrás do card lateral
    expect(
      isTimelineBehindConversationPreview(previewAfterOffFocusMessage, cachedBeforeLeaving.messages)
    ).toBe(true);

    // Após o socket injetar a mensagem no cache da conversa fora do foco, ao voltar já aparece de imediato
    const updatedOffFocusCache = appendSocketMessageToTimelineCache(cachedBeforeLeaving, {
      id: "msg-new",
      externalMessageId: "ext-new",
      from: "customer",
      text: "Primeira mensagem nova",
      timestamp: "2026-12-23T15:25:00.000Z",
    });
    expect(updatedOffFocusCache.messages).toHaveLength(2);
    expect(updatedOffFocusCache.messages[1]?.text).toBe("Primeira mensagem nova");
    expect(
      isTimelineBehindConversationPreview(previewAfterOffFocusMessage, updatedOffFocusCache.messages)
    ).toBe(false);
  });

  it("mantém a tela de login sempre no estilo claro normal mesmo com o modo escuro ativo", () => {
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    const loginStart = homeSource.indexOf("export function MegaDeskLoginGate");
    expect(loginStart).toBeGreaterThan(-1);
    const loginEnd = homeSource.indexOf("\nfunction ", loginStart + 1);
    const loginBlock = homeSource.slice(loginStart, loginEnd > loginStart ? loginEnd : loginStart + 12000);

    // Isola o documento durante o login removendo `.dark` e restaurando ao autenticar/desmontar
    expect(loginBlock).toContain('root.classList.remove("dark")');
    expect(loginBlock).toContain('root.style.colorScheme = "light"');
    expect(loginBlock).toContain('storedTheme = localStorage.getItem("megadesk_theme")');
    expect(loginBlock).toContain('root.classList.add("dark")');

    // Mantém superfície clara, texto escuro, inputs claros e botão azul de entrada sem classes dark:
    expect(loginBlock).toContain('data-theme="light"');
    expect(loginBlock).toContain('data-testid="megadesk-login-gate"');
    expect(loginBlock).toContain('bg-white text-slate-950');
    expect(loginBlock).toContain('bg-slate-50 py-3.5 pl-11 pr-4 text-sm text-slate-900');
    expect(loginBlock).toContain('bg-blue-600 py-3.5 text-sm font-bold text-white');
    expect(loginBlock).not.toContain('dark:');

    // LoadingSpinner antes do gate de login também força fundo claro
    const spinnerStart = homeSource.indexOf("function LoadingSpinner()");
    const spinnerBlock = homeSource.slice(spinnerStart, spinnerStart + 600);
    expect(spinnerBlock).toContain('bg-white text-slate-900');
    expect(spinnerBlock).toContain('colorScheme: "light"');
  });
});
