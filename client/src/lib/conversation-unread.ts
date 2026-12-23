export type ConversationUnreadLike = {
  id: string;
  unreadCount?: number | null;
  lastMessageFrom?: string | null;
  timestamp?: string | number | Date | null;
  lastMessageAt?: string | number | Date | null;
  isUnread?: boolean;
};

export function normalizeUnreadMessageCount(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function toEpochMs(value: string | number | Date | null | undefined): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Zera imediatamente o contador de não lidas de uma conversa específica na lista.
 */
export function clearConversationUnreadInList<T extends ConversationUnreadLike>(
  conversations: readonly T[],
  conversationId: string
): T[] {
  let changed = false;
  const next = conversations.map((conv) => {
    if (conv.id !== conversationId) return conv;
    const currentCount = normalizeUnreadMessageCount(conv.unreadCount);
    if (currentCount === 0 && !conv.isUnread) return conv;
    changed = true;
    return {
      ...conv,
      unreadCount: 0,
      isUnread: false,
    };
  });
  return changed ? next : (conversations as T[]);
}

/**
 * Garante que conversas recém-clicadas/abertas pelo usuário não reexibam o badge
 * por causa de um refetch em voo ou evento atrasado de Socket.IO anterior à leitura.
 */
export function applyLocallyReadConversations<T extends ConversationUnreadLike>(
  conversations: readonly T[],
  locallyReadAtById: Readonly<Record<string, number>>,
  activeConversationId?: string | null
): T[] {
  return conversations.map((conv) => {
    const serverCount = normalizeUnreadMessageCount(conv.unreadCount);
    const readAt = locallyReadAtById[conv.id];
    const isCurrentlySelected = Boolean(activeConversationId && conv.id === activeConversationId);

    if (isCurrentlySelected) {
      if (serverCount === 0 && !conv.isUnread) return conv;
      return {
        ...conv,
        unreadCount: 0,
        isUnread: false,
      };
    }

    if (typeof readAt === "number" && serverCount > 0) {
      const msgMs = toEpochMs(conv.lastMessageAt ?? conv.timestamp);
      // Se o dado retornado ainda é anterior (ou dentro da janela de 1.5s) ao clique de leitura,
      // mantém zerado para evitar flicker/reabertura indevida do contador.
      if (msgMs === null || msgMs <= readAt + 1500) {
        return {
          ...conv,
          unreadCount: 0,
          isUnread: false,
        };
      }
    }

    return {
      ...conv,
      unreadCount: serverCount,
      isUnread: serverCount > 0,
    };
  });
}

