import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import { trpc } from "@/lib/trpc";
import { socketOrigin } from "@/lib/trpc-url";
import { useNotificationPreferences } from "./useNotificationPreferences";
import {
  getEffectiveAlertStatus,
  readLocalNotificationPreferences,
  shouldPlayNotificationSound,
  shouldShowDesktopNotification,
  shouldShowSidebarNotificationBadge,
  showBrowserDesktopNotification,
} from "@/lib/notification-preferences";
import {
  installNotificationAudioUnlockListeners,
  playNotificationSound,
} from "@/lib/notification-sound";
import {
  NOTIFICATION_STATE_EVENT,
  applyNotificationCenterState,
  getOpenConversationId,
  mergeLiveNotificationItem,
  navigateFromNotificationTarget,
  readNotificationCenterState,
  resolveNotificationNavigationTarget,
  writeNotificationCenterState,
  type NotificationFeedItem,
} from "@/lib/notification-center";

function isIncomingCustomerMessage(rawMessage: any): boolean {
  if (!rawMessage || typeof rawMessage !== "object") return false;
  if (rawMessage.fromMe === true) return false;
  const sender = String(
    rawMessage.sender ?? rawMessage.from ?? rawMessage.direction ?? ""
  )
    .trim()
    .toLowerCase();
  if (
    sender === "agent" ||
    sender === "bot" ||
    sender === "assistant" ||
    sender === "outbound" ||
    sender === "system" ||
    sender === "me"
  ) {
    return false;
  }
  return true;
}

function isBrowserTabActivelyFocused(): boolean {
  if (typeof document === "undefined") return true;
  if (document.hidden) return false;
  if (typeof document.hasFocus === "function") {
    return document.hasFocus();
  }
  return true;
}

export function useRealtimeNotificationsMonitor(options: {
  clientId?: string | null;
  enabled: boolean;
}) {
  const { clientId, enabled } = options;
  const utils = trpc.useUtils();
  const { preferences } = useNotificationPreferences({ enabled });
  const [localState, setLocalState] = useState(() =>
    readNotificationCenterState()
  );
  const recentEventKeysRef = useRef<Map<string, number>>(new Map());
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const feedBaselineReadyRef = useRef(false);

  const feedQuery = trpc.notifications.feedV2.useQuery(
    { limit: 60 },
    {
      enabled: enabled && Boolean(clientId),
      staleTime: 5_000,
      refetchInterval: 15_000,
      refetchOnWindowFocus: true,
    }
  );

  // Destrava o AudioContext no primeiro gesto do usuário na janela
  useEffect(() => {
    if (!enabled) return;
    return installNotificationAudioUnlockListeners();
  }, [enabled]);

  // Reseta baseline ao trocar de tenant
  useEffect(() => {
    seenFeedIdsRef.current.clear();
    feedBaselineReadyRef.current = false;
  }, [clientId]);

  // Sincronizar estado local de leitura/limpeza/live entre componentes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncState = () => setLocalState(readNotificationCenterState());
    syncState();
    window.addEventListener(NOTIFICATION_STATE_EVENT, syncState);
    window.addEventListener("storage", syncState);
    return () => {
      window.removeEventListener(NOTIFICATION_STATE_EVENT, syncState);
      window.removeEventListener("storage", syncState);
    };
  }, [clientId]);

  // Fallback de disparo de alerta por polling diff de feedV2 (garante som + desktop mesmo se o WebSocket oscilar)
  useEffect(() => {
    const items = (feedQuery.data?.items ?? []) as NotificationFeedItem[];
    if (!enabled || !clientId) return;

    if (!feedBaselineReadyRef.current) {
      if (feedQuery.isFetched) {
        for (const item of items) {
          seenFeedIdsRef.current.add(item.id);
        }
        feedBaselineReadyRef.current = true;
      }
      return;
    }

    const newlyArrived = items.filter(
      (item) => !item.isRead && !seenFeedIdsRef.current.has(item.id)
    );
    for (const item of items) {
      seenFeedIdsRef.current.add(item.id);
    }

    if (newlyArrived.length === 0) return;

    const currentPrefs = readLocalNotificationPreferences();
    const openConvId = getOpenConversationId();
    const isTabFocused = isBrowserTabActivelyFocused();
    const latest = newlyArrived[0];
    const target = resolveNotificationNavigationTarget(latest.actionUrl);
    const targetConvId = target?.conversationId ?? null;
    const alertKey = `poll:${latest.id}`;
    const nowMs = Date.now();
    const seenAt = recentEventKeysRef.current.get(alertKey);
    if (seenAt && nowMs - seenAt < 15_000) return;
    recentEventKeysRef.current.set(alertKey, nowMs);

    if (
      shouldPlayNotificationSound(currentPrefs, {
        category: latest.category,
        conversationId: targetConvId,
        openConversationId: openConvId,
        isTabFocused,
      })
    ) {
      playNotificationSound(currentPrefs.soundTone, currentPrefs.soundVolume);
    }

    if (
      shouldShowDesktopNotification(currentPrefs, {
        category: latest.category,
        conversationId: targetConvId,
        openConversationId: openConvId,
        isTabFocused,
      })
    ) {
      showBrowserDesktopNotification({
        title: `MegaDesk • ${latest.title}`,
        body: currentPrefs.showMessagePreview
          ? latest.message
          : "Novo evento recebido no MegaDesk.",
        tag: `megadesk-feed-${latest.id}`,
        onClick: target
          ? () => navigateFromNotificationTarget(target)
          : undefined,
      });
    }
  }, [clientId, enabled, feedQuery.data?.items, feedQuery.isFetched]);

  // Monitor Socket.IO global para tocar som, alerta desktop e atualizar badge/feed em qualquer tela
  useEffect(() => {
    if (!enabled || !clientId) return;

    const socket = io(socketOrigin(), {
      path: "/api/ws/whatsapp",
      withCredentials: true,
      auth: { clientId },
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2500,
    });

    const handleIncomingMessageEvent = (data?: {
      conversationId?: string;
      conversation?: {
        id?: string;
        name?: string;
        customerName?: string;
        phone?: string;
        status?: string;
        lastMessage?: string;
      };
      message?: any;
    }) => {
      const convId = String(
        data?.conversationId || data?.conversation?.id || ""
      ).trim();
      const rawMsg = data?.message;
      if (!convId || !isIncomingCustomerMessage(rawMsg)) return;

      const msgId = String(
        rawMsg?.id ?? rawMsg?.messageId ?? rawMsg?.externalMessageId ?? ""
      ).trim();
      const msgText = String(
        rawMsg?.text ?? rawMsg?.message ?? data?.conversation?.lastMessage ?? ""
      ).trim();
      const nowMs = Date.now();
      const dedupeKey = msgId
        ? `${convId}:${msgId}`
        : `${convId}:${msgText.slice(0, 48)}:${Math.floor(nowMs / 2500)}`;

      const seenAt = recentEventKeysRef.current.get(dedupeKey);
      if (seenAt && nowMs - seenAt < 10_000) return;
      recentEventKeysRef.current.set(dedupeKey, nowMs);

      const itemId = msgId ? `msg:${msgId}` : `conv:${convId}:${nowMs}`;
      // Marca como já alertado para o polling diff não disparar em dobro
      seenFeedIdsRef.current.add(itemId);
      recentEventKeysRef.current.set(`poll:${itemId}`, nowMs);

      if (recentEventKeysRef.current.size > 200) {
        const cutoff = nowMs - 60_000;
        Array.from(recentEventKeysRef.current.entries()).forEach(([k, ts]) => {
          if (ts < cutoff) recentEventKeysRef.current.delete(k);
        });
      }

      const currentPrefs = readLocalNotificationPreferences();
      const openConvId = getOpenConversationId();
      const isTabFocused = isBrowserTabActivelyFocused();
      const isViewingThisConversation =
        isTabFocused && openConvId === convId;

      const senderName = String(
        data?.conversation?.customerName ||
          data?.conversation?.name ||
          rawMsg?.senderName ||
          rawMsg?.pushName ||
          data?.conversation?.phone ||
          "Contato WhatsApp"
      ).trim();

      const inboxParam =
        data?.conversation?.status === "closed"
          ? "closed"
          : data?.conversation?.status === "bot"
            ? "bot"
            : "open";

      const rawTs = rawMsg?.timestamp ?? rawMsg?.createdAt;
      const parsedTs = rawTs ? new Date(rawTs).getTime() : NaN;
      const eventEpochMs = Number.isFinite(parsedTs) ? parsedTs : nowMs;

      const liveItem: NotificationFeedItem = {
        id: itemId,
        source: "conversation",
        persistedNotificationId: null,
        category: "messages",
        type: "warning",
        title: `Nova mensagem de ${senderName}`,
        message: msgText || "Nova mensagem recebida pelo WhatsApp.",
        isRead: isViewingThisConversation,
        actionUrl: `/conversas?conversationId=${encodeURIComponent(convId)}&inbox=${encodeURIComponent(inboxParam)}`,
        metaLabel: data?.conversation?.phone
          ? `WhatsApp • ${data.conversation.phone}`
          : "WhatsApp",
        createdAt: new Date(eventEpochMs).toISOString(),
        eventEpochMs,
      };

      const nextState = mergeLiveNotificationItem(
        readNotificationCenterState(),
        liveItem
      );
      writeNotificationCenterState(nextState);
      setLocalState(nextState);

      // Reproduzir som escolhido no volume configurado (somente silencia por conversa aberta se a aba estiver em foco!)
      if (
        shouldPlayNotificationSound(currentPrefs, {
          category: "messages",
          conversationId: convId,
          openConversationId: openConvId,
          isTabFocused,
        })
      ) {
        playNotificationSound(currentPrefs.soundTone, currentPrefs.soundVolume);
      }

      // Alerta desktop/navegador com tag única por mensagem para nunca ser engolido pelo OS/Chrome
      if (
        shouldShowDesktopNotification(currentPrefs, {
          category: "messages",
          conversationId: convId,
          openConversationId: openConvId,
          isTabFocused,
        })
      ) {
        const target = resolveNotificationNavigationTarget(liveItem.actionUrl);
        showBrowserDesktopNotification({
          title: `MegaDesk • ${senderName}`,
          body: currentPrefs.showMessagePreview
            ? msgText || "Nova mensagem recebida no WhatsApp."
            : "Nova mensagem recebida no atendimento.",
          tag: `megadesk-msg-${msgId || nowMs}`,
          onClick: target
            ? () => navigateFromNotificationTarget(target)
            : undefined,
        });
      }

      void utils.notifications.feedV2.invalidate();
    };

    const handleConversationNew = (data?: { conversation?: any }) => {
      const conv = data?.conversation;
      const convId = String(conv?.id || conv?.conversationId || "").trim();
      if (!convId) {
        void utils.notifications.feedV2.invalidate();
        return;
      }
      handleIncomingMessageEvent({
        conversationId: convId,
        conversation: conv,
        message: {
          id: `new-${convId}`,
          sender: conv?.lastMessageFrom ?? "customer",
          text: conv?.lastMessage || "Nova conversa iniciada pelo WhatsApp.",
        },
      });
    };

    socket.on("connect", () => {
      socket.emit("wa:join_client", clientId);
      void utils.notifications.feedV2.invalidate();
    });
    socket.on("conversation:message", handleIncomingMessageEvent);
    socket.on("wa:new_message", handleIncomingMessageEvent);
    socket.on("conversation:new", handleConversationNew);

    return () => {
      socket.emit("wa:leave_client", clientId);
      socket.disconnect();
    };
  }, [clientId, enabled, utils.notifications.feedV2]);

  const computed = useMemo(() => {
    const feedItems = (feedQuery.data?.items ?? []) as NotificationFeedItem[];
    return applyNotificationCenterState(feedItems, localState, preferences);
  }, [feedQuery.data?.items, localState, preferences]);

  const effectiveStatus = useMemo(
    () => getEffectiveAlertStatus(preferences),
    [preferences]
  );

  const showSidebarBadge = shouldShowSidebarNotificationBadge(
    preferences,
    computed.unreadCount
  );

  return {
    unreadCount: computed.unreadCount,
    showSidebarBadge,
    effectiveStatus,
  };
}
