import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  getEffectiveAlertStatus,
  isWithinQuietHours,
  mergeBackendNotificationPreferences,
  readLocalNotificationPreferences,
  shouldPlayNotificationSound,
  shouldShowDesktopNotification,
  shouldShowSidebarNotificationBadge,
  showBrowserDesktopNotification,
  writeLocalNotificationPreferences,
} from "./notification-preferences";
import {
  NOTIFICATION_SOUND_OPTIONS,
  playNotificationSound,
  playNotificationSoundAsync,
  type MinimalAudioContext,
} from "./notification-sound";
import {
  applyNotificationCenterState,
  clearReadNotificationItemsInState,
  createEmptyNotificationCenterState,
  filterNotificationItems,
  markAllNotificationItemsReadInState,
  markConversationNotificationsReadInState,
  markNotificationItemReadInState,
  mergeLiveNotificationItem,
  parseConversationNavigationIntent,
  resolveNotificationNavigationTarget,
  type NotificationFeedItem,
} from "./notification-center";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function createFakeAudioContext() {
  const startedFrequencies: number[] = [];
  const gainTargets: number[] = [];
  let resumed = false;

  const ctx: MinimalAudioContext = {
    currentTime: 10,
    state: "suspended",
    destination: {} as AudioNode,
    resume: () => {
      resumed = true;
    },
    createOscillator: () => ({
      type: "sine",
      frequency: {
        setValueAtTime: (freq: number) => {
          startedFrequencies.push(freq);
        },
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: (val: number) => {
          gainTargets.push(val);
        },
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }),
  };

  return { ctx, startedFrequencies, gainTargets, wasResumed: () => resumed };
}

describe("Preferências de Notificações e Áudio Web Audio", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
        dispatchEvent: vi.fn(),
      },
      configurable: true,
    });
  });

  it("reproduz cada um dos 4 tons configurados respeitando o volume e silenciando em 0%", () => {
    expect(NOTIFICATION_SOUND_OPTIONS.map((o) => o.id)).toEqual([
      "chime",
      "pop",
      "pulse",
      "double",
    ]);

    for (const opt of NOTIFICATION_SOUND_OPTIONS) {
      const fake = createFakeAudioContext();
      const played = playNotificationSound(opt.id, 80, { audioContext: fake.ctx });
      expect(played).toBe(true);
      expect(fake.wasResumed()).toBe(true);
      expect(fake.startedFrequencies.length).toBeGreaterThanOrEqual(2);
      expect(fake.gainTargets.every((g) => g > 0 && g <= 0.35)).toBe(true);
    }

    const mutedFake = createFakeAudioContext();
    expect(playNotificationSound("chime", 0, { audioContext: mutedFake.ctx })).toBe(
      false
    );
    expect(mutedFake.startedFrequencies).toHaveLength(0);
  });

  it("persiste preferências isoladas por usuário/tenant e mescla retorno do backend", () => {
    const userA = { clientId: "tenant-1", userEmail: "ana@empresa.com" };
    const userB = { clientId: "tenant-1", userEmail: "bruno@empresa.com" };

    writeLocalNotificationPreferences(
      {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        alertMode: "silent",
        soundTone: "pulse",
        soundVolume: 45,
        quietHoursEnabled: true,
        quietHoursStart: "21:30",
        quietHoursEnd: "07:30",
        categories: {
          ...DEFAULT_NOTIFICATION_PREFERENCES.categories,
          leads: false,
        },
      },
      userA
    );

    const loadedA = readLocalNotificationPreferences(userA);
    const loadedB = readLocalNotificationPreferences(userB);

    expect(loadedA.alertMode).toBe("silent");
    expect(loadedA.soundTone).toBe("pulse");
    expect(loadedA.soundVolume).toBe(45);
    expect(loadedA.quietHoursEnabled).toBe(true);
    expect(loadedA.categories.leads).toBe(false);

    // Outro usuário mantém padrão isolado
    expect(loadedB.alertMode).toBe("active");
    expect(loadedB.soundTone).toBe("chime");
    expect(loadedB.categories.leads).toBe(true);

    const merged = mergeBackendNotificationPreferences(loadedA, {
      soundVolume: 85,
      ticketsNotificationsEnabled: false,
    });
    expect(merged.soundVolume).toBe(85);
    expect(merged.categories.tickets).toBe(false);
    expect(merged.soundTone).toBe("pulse");
  });

  it("avalia corretamente modo silencioso, não perturbe, faixa horária e conversa aberta", () => {
    // Faixa atravessando meia-noite: 22:00 -> 08:00
    expect(isWithinQuietHours(new Date(2026, 11, 28, 23, 15), "22:00", "08:00")).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 11, 28, 6, 30), "22:00", "08:00")).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 11, 28, 14, 0), "22:00", "08:00")).toBe(false);

    // Faixa diurna: 12:00 -> 14:00
    expect(isWithinQuietHours(new Date(2026, 11, 28, 13, 0), "12:00", "14:00")).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 11, 28, 15, 0), "12:00", "14:00")).toBe(false);

    const activePrefs = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      muteWhenConversationOpen: true,
    };

    // Toca para outra conversa, não toca para a conversa já aberta COM aba em foco,
    // mas TOCA e mostra alerta desktop quando a aba está em segundo plano / desfocada!
    expect(
      shouldPlayNotificationSound(activePrefs, {
        category: "messages",
        conversationId: "conv-1",
        openConversationId: "conv-2",
        isTabFocused: true,
      })
    ).toBe(true);
    expect(
      shouldPlayNotificationSound(activePrefs, {
        category: "messages",
        conversationId: "conv-1",
        openConversationId: "conv-1",
        isTabFocused: true,
      })
    ).toBe(false);
    expect(
      shouldPlayNotificationSound(activePrefs, {
        category: "messages",
        conversationId: "conv-1",
        openConversationId: "conv-1",
        isTabFocused: false,
      })
    ).toBe(true);
    expect(
      shouldShowDesktopNotification(activePrefs, {
        category: "messages",
        conversationId: "conv-1",
        openConversationId: "conv-1",
        isTabFocused: false,
      })
    ).toBe(true);

    // Modo silencioso: bloqueia som, mas mantém notificação visual e badge lateral
    const silentPrefs = { ...activePrefs, alertMode: "silent" as const };
    expect(getEffectiveAlertStatus(silentPrefs)).toBe("silent");
    expect(shouldPlayNotificationSound(silentPrefs, { category: "messages" })).toBe(false);
    expect(shouldShowDesktopNotification(silentPrefs, { category: "messages" })).toBe(true);
    expect(shouldShowSidebarNotificationBadge(silentPrefs, 3)).toBe(true);

    // Não perturbe: bloqueia som e desktop
    const dndPrefs = { ...activePrefs, alertMode: "dnd" as const };
    expect(getEffectiveAlertStatus(dndPrefs)).toBe("dnd");
    expect(shouldPlayNotificationSound(dndPrefs, { category: "tickets" })).toBe(false);
    expect(shouldShowDesktopNotification(dndPrefs, { category: "tickets" })).toBe(false);

    // Categoria desativada bloqueia som e desktop daquela categoria
    const noTicketsPrefs = {
      ...activePrefs,
      categories: { ...activePrefs.categories, tickets: false },
    };
    expect(shouldPlayNotificationSound(noTicketsPrefs, { category: "tickets" })).toBe(false);
    expect(shouldPlayNotificationSound(noTicketsPrefs, { category: "messages" })).toBe(true);

    // Badge lateral desativado ou contagem zero nunca exibe ponto
    expect(shouldShowSidebarNotificationBadge(activePrefs, 0)).toBe(false);
    expect(
      shouldShowSidebarNotificationBadge(
        { ...activePrefs, sidebarBadgeEnabled: false },
        5
      )
    ).toBe(false);
  });
});

describe("Central de Notificações — filtros, leitura, limpeza e navegação", () => {
  const sampleFeed: NotificationFeedItem[] = [
    {
      id: "conv:c-101",
      source: "conversation",
      persistedNotificationId: null,
      category: "messages",
      type: "warning",
      title: "João Souza • 2 mensagens não lidas",
      message: "Olá, consegue enviar o orçamento atualizado?",
      isRead: false,
      actionUrl: "/conversas?conversationId=c-101",
      metaLabel: "WhatsApp • 41999990000",
      createdAt: "2026-12-28T02:00:00.000Z",
      eventEpochMs: 1_798_423_200_000,
    },
    {
      id: "ticket:t-55",
      source: "ticket",
      persistedNotificationId: null,
      category: "tickets",
      type: "error",
      title: "Chamado #0055: Entrega atrasada",
      message: "Cliente aguardando retorno urgente",
      isRead: false,
      actionUrl: "/tickets-restaurante",
      metaLabel: "Tickets • Restaurante",
      createdAt: "2026-12-28T01:30:00.000Z",
      eventEpochMs: 1_798_421_400_000,
    },
    {
      id: "opp:o-9",
      source: "opportunity",
      persistedNotificationId: null,
      category: "leads",
      type: "success",
      title: "Oportunidade no Funil: Evento Corporativo",
      message: "Ganha • R$ 12.500,00",
      isRead: true,
      actionUrl: "/crm/funil",
      metaLabel: "CRM • Funil",
      createdAt: "2026-12-27T20:00:00.000Z",
      eventEpochMs: 1_798_401_600_000,
    },
    {
      id: "ai-routine:r-1",
      source: "ai_routine",
      persistedNotificationId: null,
      category: "ai",
      type: "info",
      title: "Rotina IA: Resumo diário",
      message: "Resumo consolidado pronto no Assistente IA",
      isRead: true,
      actionUrl: "/assistente-ia",
      metaLabel: "Rotinas IA",
      createdAt: "2026-12-27T18:00:00.000Z",
      eventEpochMs: 1_798_394_400_000,
    },
  ];

  it("filtra por categoria, não lidas e busca rápida", () => {
    const base = applyNotificationCenterState(
      sampleFeed,
      createEmptyNotificationCenterState(),
      DEFAULT_NOTIFICATION_PREFERENCES
    );
    expect(base.unreadCount).toBe(2);
    expect(base.readCount).toBe(2);

    expect(
      filterNotificationItems(base.items, { activeTab: "unread" }).map((i) => i.id)
    ).toEqual(["conv:c-101", "ticket:t-55"]);

    expect(
      filterNotificationItems(base.items, { activeTab: "tickets" }).map((i) => i.id)
    ).toEqual(["ticket:t-55"]);

    expect(
      filterNotificationItems(base.items, {
        activeTab: "all",
        searchQuery: "corporativo",
      }).map((i) => i.id)
    ).toEqual(["opp:o-9"]);
  });

  it("marca item como lido, marca todas como lidas, limpa lidas e reaparece se chegar evento mais novo", () => {
    let state = createEmptyNotificationCenterState();

    // Marcar 1 item como lido
    state = markNotificationItemReadInState(state, sampleFeed[0]);
    let resolved = applyNotificationCenterState(sampleFeed, state, DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolved.unreadCount).toBe(1);
    expect(resolved.items.find((i) => i.id === "conv:c-101")?.isRead).toBe(true);

    // Marcar todas como lidas
    state = markAllNotificationItemsReadInState(state, resolved.items);
    resolved = applyNotificationCenterState(sampleFeed, state, DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolved.unreadCount).toBe(0);
    expect(resolved.readCount).toBe(4);

    // Limpar lidas remove tudo que está lido
    state = clearReadNotificationItemsInState(state, resolved.items);
    resolved = applyNotificationCenterState(sampleFeed, state, DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolved.items).toHaveLength(0);

    // Nova mensagem individual (msg:<id>) da mesma conversa aparece imediatamente como não lida
    // mesmo que a conversa antiga tenha sido limpa/lida anteriormente!
    const newerMessage: NotificationFeedItem = {
      ...sampleFeed[0],
      id: "msg:3EB0NEWMSG",
      message: "Chegou mais uma mensagem nova!",
      eventEpochMs: 1_798_430_000_000,
      createdAt: new Date(1_798_430_000_000).toISOString(),
    };
    state = mergeLiveNotificationItem(state, newerMessage);
    resolved = applyNotificationCenterState(sampleFeed, state, DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolved.items).toHaveLength(1);
    expect(resolved.items[0].id).toBe("msg:3EB0NEWMSG");
    expect(resolved.items[0].isRead).toBe(false);
    expect(resolved.unreadCount).toBe(1);

    // Abrir a conversa marca também as notificações msg:* daquela conversa como lidas
    state = markConversationNotificationsReadInState(state, "c-101", 1_798_431_000_000);
    resolved = applyNotificationCenterState(sampleFeed, state, DEFAULT_NOTIFICATION_PREFERENCES);
    expect(resolved.unreadCount).toBe(0);
  });

  it("aguarda AudioContext.resume() antes de agendar tons e envia notificação desktop com renotify", async () => {
    let resumeResolved = false;
    const events: string[] = [];
    const asyncCtx: MinimalAudioContext = {
      currentTime: 5,
      state: "suspended",
      destination: {} as AudioNode,
      resume: async () => {
        await Promise.resolve();
        resumeResolved = true;
        events.push("resumed");
      },
      createOscillator: () => ({
        type: "sine",
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: () => {
          events.push(resumeResolved ? "started-after-resume" : "started-before-resume");
        },
        stop: vi.fn(),
      }),
      createGain: () => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }),
    };

    const ok = await playNotificationSoundAsync("pop", 75, { audioContext: asyncCtx });
    expect(ok).toBe(true);
    expect(events[0]).toBe("resumed");
    expect(events.slice(1).every((e) => e === "started-after-resume")).toBe(true);

    const createdNotifications: Array<{ title: string; opts: any }> = [];
    class FakeNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(title: string, opts: any) {
        createdNotifications.push({ title, opts });
      }
      close() {}
    }
    (window as any).Notification = FakeNotification;
    expect(
      showBrowserDesktopNotification({
        title: "MegaDesk • Maria",
        body: "Oi!",
        tag: "megadesk-msg-1",
      })
    ).toBe(true);
    expect(createdNotifications[0]).toMatchObject({
      title: "MegaDesk • Maria",
      opts: expect.objectContaining({ tag: "megadesk-msg-1", renotify: true }),
    });
  });

  it("renderiza Switch variant='status' com alto contraste verde (ativado) e vermelho (desativado)", () => {
    vi.stubGlobal("React", React);
    const checkedHtml = renderToStaticMarkup(
      createElement(Switch, { variant: "status", checked: true })
    );
    const uncheckedHtml = renderToStaticMarkup(
      createElement(Switch, { variant: "status", checked: false })
    );
    expect(checkedHtml).toContain('data-variant="status"');
    expect(checkedHtml).toContain("data-[state=checked]:bg-emerald-500");
    expect(checkedHtml).toContain("data-[state=unchecked]:bg-rose-500");
    expect(checkedHtml).toContain("dark:data-[state=unchecked]:bg-rose-600");
    expect(checkedHtml).toContain("bg-white");
    expect(uncheckedHtml).toContain('data-state="unchecked"');
  });

  it("resolve corretamente destinos internos exatos (conversa+inbox, ticketId, campaignId, opportunityId) e bloqueia links externos", () => {
    expect(
      resolveNotificationNavigationTarget("/conversas?conversationId=conv-42&inbox=bot")
    ).toMatchObject({
      route: "conversations",
      conversationId: "conv-42",
      conversationInbox: "bot",
    });

    expect(
      parseConversationNavigationIntent(
        JSON.stringify({ conversationId: "conv-42", inbox: "bot" })
      )
    ).toEqual({ conversationId: "conv-42", inbox: "bot" });
    expect(parseConversationNavigationIntent("conv-legacy")).toEqual({
      conversationId: "conv-legacy",
    });

    expect(
      resolveNotificationNavigationTarget("/tickets-restaurante?ticketId=t-99")
    ).toMatchObject({ route: "tickets-restaurant", ticketId: "t-99" });

    expect(
      resolveNotificationNavigationTarget("/crm/campanhas?campaignId=camp-7")
    ).toMatchObject({ route: "crm-campaigns", campaignId: "camp-7" });

    expect(
      resolveNotificationNavigationTarget("/crm/funil?opportunityId=opp-3")
    ).toMatchObject({ route: "crm-pipeline", opportunityId: "opp-3" });

    expect(
      resolveNotificationNavigationTarget("/settings?tab=notifications")
    ).toMatchObject({ route: "settings", settingsTab: "notifications" });

    expect(resolveNotificationNavigationTarget("https://evil.invalid")).toBeNull();
    expect(resolveNotificationNavigationTarget("//evil.invalid")).toBeNull();
    expect(resolveNotificationNavigationTarget(null)).toBeNull();
  });
});

