/**
 * Notification Center state, watermarks (read/cleared), filtering, live events and navigation helpers.
 */
import {
  buildNotificationScopeKey,
  isNotificationCategoryEnabled,
  type NotificationCategoryKey,
  type NotificationPreferences,
  type NotificationSessionIdentity,
} from "./notification-preferences";

export type NotificationFeedSource =
  | "persisted"
  | "conversation"
  | "ticket"
  | "opportunity"
  | "lead"
  | "sale"
  | "campaign"
  | "ai_routine"
  | "ai_usage"
  | "live";

export type NotificationSeverityType =
  | "info"
  | "success"
  | "warning"
  | "error"
  | "system";

export interface NotificationFeedItem {
  id: string;
  source: NotificationFeedSource;
  persistedNotificationId: string | null;
  category: NotificationCategoryKey;
  type: NotificationSeverityType;
  title: string;
  message: string;
  isRead: boolean;
  actionUrl: string | null;
  metaLabel: string | null;
  createdAt: string;
  eventEpochMs: number;
}

export type NotificationCenterFilterTab =
  | "all"
  | "unread"
  | "messages"
  | "leads"
  | "tickets"
  | "ai"
  | "system";

export interface NotificationCenterLocalState {
  readWatermarks: Record<string, number>;
  clearedWatermarks: Record<string, number>;
  liveItems: NotificationFeedItem[];
}

export const NOTIFICATION_STATE_EVENT = "megadesk:notification-state-updated";
export const NOTIFICATION_CONVERSATION_INTENT_KEY =
  "megadesk-notification-conversation-id";

const STATE_STORAGE_PREFIX = "megadesk_notification_center_state_v1_";
const MAX_WATERMARK_ENTRIES = 400;
const MAX_LIVE_ITEMS = 35;

let activeOpenConversationId: string | null = null;

export function setOpenConversationId(conversationId: string | null): void {
  activeOpenConversationId = conversationId || null;
}

export function getOpenConversationId(): string | null {
  return activeOpenConversationId;
}

export function createEmptyNotificationCenterState(): NotificationCenterLocalState {
  return {
    readWatermarks: {},
    clearedWatermarks: {},
    liveItems: [],
  };
}

function pruneWatermarks(
  map: Record<string, number>
): Record<string, number> {
  const entries = Object.entries(map).filter(
    ([, value]) => typeof value === "number" && Number.isFinite(value)
  );
  if (entries.length <= MAX_WATERMARK_ENTRIES) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_WATERMARK_ENTRIES));
}

export function readNotificationCenterState(
  identity?: NotificationSessionIdentity
): NotificationCenterLocalState {
  if (typeof window === "undefined") return createEmptyNotificationCenterState();
  try {
    const raw = window.localStorage?.getItem(
      `${STATE_STORAGE_PREFIX}${buildNotificationScopeKey(identity)}`
    );
    if (!raw) return createEmptyNotificationCenterState();
    const parsed = JSON.parse(raw) as Partial<NotificationCenterLocalState>;
    return {
      readWatermarks:
        parsed.readWatermarks && typeof parsed.readWatermarks === "object"
          ? pruneWatermarks(parsed.readWatermarks)
          : {},
      clearedWatermarks:
        parsed.clearedWatermarks && typeof parsed.clearedWatermarks === "object"
          ? pruneWatermarks(parsed.clearedWatermarks)
          : {},
      liveItems: Array.isArray(parsed.liveItems)
        ? parsed.liveItems.slice(0, MAX_LIVE_ITEMS)
        : [],
    };
  } catch {
    return createEmptyNotificationCenterState();
  }
}

export function writeNotificationCenterState(
  state: NotificationCenterLocalState,
  identity?: NotificationSessionIdentity
): NotificationCenterLocalState {
  const sanitized: NotificationCenterLocalState = {
    readWatermarks: pruneWatermarks(state.readWatermarks),
    clearedWatermarks: pruneWatermarks(state.clearedWatermarks),
    liveItems: state.liveItems.slice(0, MAX_LIVE_ITEMS),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem(
        `${STATE_STORAGE_PREFIX}${buildNotificationScopeKey(identity)}`,
        JSON.stringify(sanitized)
      );
      window.dispatchEvent(new CustomEvent(NOTIFICATION_STATE_EVENT));
    } catch {
      // ignore storage errors
    }
  }
  return sanitized;
}

export function mergeLiveNotificationItem(
  state: NotificationCenterLocalState,
  incoming: NotificationFeedItem
): NotificationCenterLocalState {
  const deduped = state.liveItems.filter((item) => item.id !== incoming.id);
  const nextLive = [incoming, ...deduped]
    .sort((a, b) => b.eventEpochMs - a.eventEpochMs)
    .slice(0, MAX_LIVE_ITEMS);
  return {
    ...state,
    liveItems: nextLive,
  };
}

export function markNotificationItemReadInState(
  state: NotificationCenterLocalState,
  item: Pick<NotificationFeedItem, "id" | "eventEpochMs">,
  nowMs: number = Date.now()
): NotificationCenterLocalState {
  const watermark = Math.max(nowMs, item.eventEpochMs);
  return {
    ...state,
    readWatermarks: {
      ...state.readWatermarks,
      [item.id]: watermark,
    },
    liveItems: state.liveItems.map((entry) =>
      entry.id === item.id ? { ...entry, isRead: true } : entry
    ),
  };
}

export function markAllNotificationItemsReadInState(
  state: NotificationCenterLocalState,
  items: ReadonlyArray<Pick<NotificationFeedItem, "id" | "eventEpochMs">>,
  nowMs: number = Date.now()
): NotificationCenterLocalState {
  const nextRead = { ...state.readWatermarks };
  for (const item of items) {
    nextRead[item.id] = Math.max(nowMs, item.eventEpochMs, nextRead[item.id] ?? 0);
  }
  return {
    ...state,
    readWatermarks: nextRead,
    liveItems: state.liveItems.map((entry) => ({ ...entry, isRead: true })),
  };
}

export function clearReadNotificationItemsInState(
  state: NotificationCenterLocalState,
  resolvedItems: ReadonlyArray<
    Pick<NotificationFeedItem, "id" | "eventEpochMs" | "isRead">
  >,
  nowMs: number = Date.now()
): NotificationCenterLocalState {
  const nextCleared = { ...state.clearedWatermarks };
  const clearedIds = new Set<string>();
  for (const item of resolvedItems) {
    if (!item.isRead) continue;
    nextCleared[item.id] = Math.max(
      nowMs,
      item.eventEpochMs,
      nextCleared[item.id] ?? 0
    );
    clearedIds.add(item.id);
  }
  return {
    ...state,
    clearedWatermarks: nextCleared,
    liveItems: state.liveItems.filter((entry) => !clearedIds.has(entry.id)),
  };
}

export function applyNotificationCenterState(
  feedItems: ReadonlyArray<NotificationFeedItem>,
  localState: NotificationCenterLocalState,
  prefs?: NotificationPreferences
): {
  items: NotificationFeedItem[];
  unreadCount: number;
  readCount: number;
  countsByCategory: Record<NotificationCategoryKey, number>;
} {
  // Merge backend feed + live socket items (newest wins per id)
  const byId = new Map<string, NotificationFeedItem>();
  for (const item of feedItems) {
    byId.set(item.id, item);
  }
  for (const live of localState.liveItems) {
    const existing = byId.get(live.id);
    if (!existing || live.eventEpochMs >= existing.eventEpochMs) {
      byId.set(live.id, live);
    }
  }

  const resolved: NotificationFeedItem[] = [];
  const countsByCategory: Record<NotificationCategoryKey, number> = {
    messages: 0,
    leads: 0,
    tickets: 0,
    ai: 0,
    system: 0,
  };

  for (const raw of Array.from(byId.values())) {
    if (prefs && !isNotificationCategoryEnabled(prefs, raw.category)) {
      continue;
    }

    const clearedAt = localState.clearedWatermarks[raw.id];
    if (typeof clearedAt === "number" && clearedAt >= raw.eventEpochMs) {
      continue;
    }

    const readAt = localState.readWatermarks[raw.id];
    const isRead =
      raw.isRead || (typeof readAt === "number" && readAt >= raw.eventEpochMs);

    const item: NotificationFeedItem = {
      ...raw,
      isRead,
    };
    resolved.push(item);
    countsByCategory[item.category] += 1;
  }

  resolved.sort((a, b) => {
    if (a.isRead !== b.isRead) {
      // Keep strict chronological ordering while keeping tie-breaking stable
      return b.eventEpochMs - a.eventEpochMs || (a.isRead ? 1 : -1);
    }
    return b.eventEpochMs - a.eventEpochMs || b.id.localeCompare(a.id);
  });

  let unreadCount = 0;
  let readCount = 0;
  for (const item of resolved) {
    if (item.isRead) readCount += 1;
    else unreadCount += 1;
  }

  return {
    items: resolved,
    unreadCount,
    readCount,
    countsByCategory,
  };
}

export function filterNotificationItems(
  items: ReadonlyArray<NotificationFeedItem>,
  options: {
    activeTab: NotificationCenterFilterTab;
    searchQuery?: string;
  }
): NotificationFeedItem[] {
  const query = (options.searchQuery ?? "").trim().toLowerCase();
  return items.filter((item) => {
    if (options.activeTab === "unread" && item.isRead) return false;
    if (
      options.activeTab !== "all" &&
      options.activeTab !== "unread" &&
      item.category !== options.activeTab
    ) {
      return false;
    }
    if (!query) return true;
    const haystack = `${item.title} ${item.message} ${item.metaLabel ?? ""}`.toLowerCase();
    return haystack.includes(query);
  });
}

export interface NotificationNavigationTarget {
  route: string;
  settingsTab?: string;
  conversationId?: string;
  crmClientId?: string;
  salePublicId?: string;
  fallbackPath: string;
}

export function resolveNotificationNavigationTarget(
  actionUrl: string | null | undefined
): NotificationNavigationTarget | null {
  if (!actionUrl || !actionUrl.startsWith("/") || actionUrl.startsWith("//")) {
    return null;
  }
  const [rawPath, rawSearch = ""] = actionUrl.split("?");
  const path = rawPath.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(rawSearch);

  if (path === "/conversas" || path.startsWith("/conversas/")) {
    const pathId = path.startsWith("/conversas/")
      ? decodeURIComponent(path.slice("/conversas/".length))
      : undefined;
    const conversationId = params.get("conversationId") || pathId || undefined;
    return {
      route: "conversations",
      conversationId,
      fallbackPath: "/",
    };
  }

  if (path === "/tickets-restaurante") {
    return { route: "tickets-restaurant", fallbackPath: "/tickets-restaurante" };
  }

  if (
    path === "/tickets" ||
    path === "/chamados" ||
    path.startsWith("/chamados/")
  ) {
    return { route: "tickets", fallbackPath: "/tickets" };
  }

  if (path === "/crm/leads") {
    return { route: "crm-leads", fallbackPath: "/crm/leads" };
  }

  if (path === "/crm/funil") {
    return { route: "crm-pipeline", fallbackPath: "/crm/funil" };
  }

  if (path === "/crm/campanhas") {
    return { route: "crm-campaigns", fallbackPath: "/crm/campanhas" };
  }

  if (path === "/crm/propostas" || path === "/crm/quotes") {
    return {
      route: "crm-proposals",
      salePublicId: params.get("salePublicId") || undefined,
      fallbackPath: "/crm/propostas",
    };
  }

  if (path === "/crm/clientes" || path === "/erp/clientes") {
    return {
      route: "crm-clients",
      crmClientId: params.get("crmClientId") || undefined,
      fallbackPath: "/crm/clientes",
    };
  }

  if (path === "/crm/prospeccao") {
    return { route: "crm-prospecting", fallbackPath: "/crm/prospeccao" };
  }

  if (path === "/crm/atividades") {
    return { route: "crm-activities", fallbackPath: "/crm/atividades" };
  }

  if (path === "/crm") {
    return { route: "crm-summary", fallbackPath: "/crm" };
  }

  if (path === "/erp/vendas") {
    return {
      route: "erp-sales",
      salePublicId: params.get("salePublicId") || undefined,
      fallbackPath: "/erp/vendas",
    };
  }

  if (path === "/erp/financeiro") {
    return { route: "erp-finance", fallbackPath: "/erp/financeiro" };
  }

  if (path === "/erp/estoque") {
    return { route: "erp-stock", fallbackPath: "/erp/estoque" };
  }

  if (path === "/erp/produtos") {
    return { route: "erp-products", fallbackPath: "/erp/produtos" };
  }

  if (path === "/erp") {
    return { route: "erp-summary", fallbackPath: "/erp" };
  }

  if (path === "/assistente-ia") {
    return { route: "ai-assistant", fallbackPath: "/assistente-ia" };
  }

  if (path === "/settings") {
    const settingsTab = params.get("tab") || "notifications";
    return {
      route: "settings",
      settingsTab,
      fallbackPath: `/settings?tab=${encodeURIComponent(settingsTab)}`,
    };
  }

  if (path === "/") {
    return { route: "home", fallbackPath: "/" };
  }

  return null;
}

export function navigateFromNotificationTarget(
  target: NotificationNavigationTarget
): void {
  if (typeof window === "undefined") return;
  if (target.conversationId) {
    try {
      window.sessionStorage?.setItem(
        NOTIFICATION_CONVERSATION_INTENT_KEY,
        target.conversationId
      );
    } catch {
      // ignore sessionStorage error
    }
  }

  // If rendered on standalone /notifications route, navigate directly
  const pathname = window.location.pathname.toLowerCase();
  if (pathname === "/notifications" || pathname.startsWith("/notifications/")) {
    window.location.assign(target.fallbackPath);
    return;
  }

  window.dispatchEvent(
    new CustomEvent("megadesk-navigate", {
      detail: {
        route: target.route,
        settingsTab: target.settingsTab,
        conversationId: target.conversationId,
        crmClientId: target.crmClientId,
        salePublicId: target.salePublicId,
      },
    })
  );
}

