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
import { playNotificationSound } from "@/lib/notification-sound";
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

  const feedQuery = trpc.notifications.feedV2.useQuery(
    { limit: 60 },
    {
      enabled: enabled && Boolean(clientId),
      staleTime: 15_000,
      refetchInterval: 45_000,
      refetchOnWindowFocus: false,
    }
  );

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

  // Monitor Socket.IO global para tocar som, alerta desktop e atualizar badge/feed em qualquer tela
  useEffect(() => {
    if (!enabled || !clientId) return;

    const socket = io(socketOrigin(), {
      path: "/api/ws/whatsapp",
      withCredentials: true,
      auth: { clientId },
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 3000,
    });

    const handleIncomingMessageEvent = (data?: {
      conversationId?: string;
      conversation?: {
        id?: string;
        name?: string;
        customerName?: string;
        phone?: string;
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
      if (seenAt && nowMs - seenAt < 8000) return;
      recentEventKeysRef.current.set(dedupeKey, nowMs);
      if (recentEventKeysRef.current.size > 120) {
        const cutoff = nowMs - 30_000;
        Array.from(recentEventKeysRef.current.entries()).forEach(([k, ts]) => {
          if (ts < cutoff) recentEventKeysRef.current.delete(k);
        });
      }

      const currentPrefs = readLocalNotificationPreferences();
      const openConvId = getOpenConversationId();
      const senderName = String(
        data?.conversation?.customerName ||
          data?.conversation?.name ||
          rawMsg?.senderName ||
          rawMsg?.pushName ||
          data?.conversation?.phone ||
          "Novo contato"
      ).trim();

      const liveItem: NotificationFeedItem = {
        id: `conv:${convId}`,
        source: "conversation",
        persistedNotificationId: null,
        category: "messages",
        type: "warning",
        title: `Nova mensagem de ${senderName}`,
        message: msgText || "Nova mensagem recebida pelo WhatsApp.",
        isRead: openConvId === convId,
        actionUrl: `/conversas?conversationId=${encodeURIComponent(convId)}`,
        metaLabel: data?.conversation?.phone
          ? `WhatsApp • ${data.conversation.phone}`
          : "WhatsApp",
        createdAt: new Date(nowMs).toISOString(),
        eventEpochMs: nowMs,
      };

      const nextState = mergeLiveNotificationItem(
        readNotificationCenterState(),
        liveItem
      );
      writeNotificationCenterState(nextState);
      setLocalState(nextState);

      // Reproduzir som escolhido no volume configurado (respeitando silencioso, DND, faixa horária e conversa aberta)
      if (
        shouldPlayNotificationSound(currentPrefs, {
          category: "messages",
          conversationId: convId,
          openConversationId: openConvId,
        })
      ) {
        playNotificationSound(currentPrefs.soundTone, currentPrefs.soundVolume);
      }

      // Alerta desktop/navegador quando permitido e não estiver vendo a conversa ativa com aba em foco
      const shouldNotifyDesktop =
        shouldShowDesktopNotification(currentPrefs, {
          category: "messages",
          conversationId: convId,
          openConversationId: openConvId,
        }) &&
        (typeof document === "undefined" ||
          document.hidden ||
          openConvId !== convId);

      if (shouldNotifyDesktop) {
        const target = resolveNotificationNavigationTarget(liveItem.actionUrl);
        showBrowserDesktopNotification({
          title: `MegaDesk • ${senderName}`,
          body: currentPrefs.showMessagePreview
            ? msgText || "Nova mensagem recebida no WhatsApp."
            : "Nova mensagem recebida no atendimento.",
          tag: `megadesk-conv-${convId}`,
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

