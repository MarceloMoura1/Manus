/**
 * Per-user/per-tenant notification preferences store with backend sync + local fallback.
 */
import {
  clampSoundVolume,
  isNotificationSoundTone,
  type NotificationSoundTone,
} from "./notification-sound";

export type NotificationAlertMode = "active" | "silent" | "dnd";

export type NotificationCategoryKey =
  | "messages"
  | "leads"
  | "tickets"
  | "ai"
  | "system";

export interface NotificationCategoryPreferences {
  messages: boolean;
  leads: boolean;
  tickets: boolean;
  ai: boolean;
  system: boolean;
}

export interface NotificationPreferences {
  notificationsEnabled: boolean;
  alertMode: NotificationAlertMode;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM
  quietHoursEnd: string; // HH:MM
  soundEnabled: boolean;
  soundTone: NotificationSoundTone;
  soundVolume: number; // 0..100
  sidebarBadgeEnabled: boolean;
  desktopNotificationsEnabled: boolean;
  muteWhenConversationOpen: boolean;
  showMessagePreview: boolean;
  categories: NotificationCategoryPreferences;
}

export interface BackendNotificationPreferencesPayload {
  notificationsEnabled?: boolean;
  soundEnabled?: boolean;
  soundVolume?: number;
  desktopNotificationsEnabled?: boolean;
  whatsappNotificationsEnabled?: boolean;
  ticketsNotificationsEnabled?: boolean;
  iaNotificationsEnabled?: boolean;
  erpNotificationsEnabled?: boolean;
  trackingNotificationsEnabled?: boolean;
  showMessagePreview?: boolean;
  muteUntil?: string | null;
}

export interface NotificationSessionIdentity {
  clientId?: string;
  userEmail?: string;
  userId?: string;
}

export const NOTIFICATION_PREFERENCES_EVENT =
  "megadesk:notification-preferences-updated";

const SESSION_KEY = "megadesk_session_v1";
const STORAGE_PREFIX = "megadesk_notification_prefs_v2_";

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  notificationsEnabled: true,
  alertMode: "active",
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  soundEnabled: true,
  soundTone: "chime",
  soundVolume: 70,
  sidebarBadgeEnabled: true,
  desktopNotificationsEnabled: true,
  muteWhenConversationOpen: true,
  showMessagePreview: true,
  categories: {
    messages: true,
    leads: true,
    tickets: true,
    ai: true,
    system: true,
  },
};

export function readNotificationSessionIdentity(): NotificationSessionIdentity {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage?.getItem(SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      clientId:
        typeof parsed.clientId === "string" ? parsed.clientId : undefined,
      userEmail:
        typeof parsed.userEmail === "string" ? parsed.userEmail : undefined,
      userId: typeof parsed.userId === "string" ? parsed.userId : undefined,
    };
  } catch {
    return {};
  }
}

export function buildNotificationScopeKey(
  identity?: NotificationSessionIdentity
): string {
  const effective = identity ?? readNotificationSessionIdentity();
  const tenant = (effective.clientId || "default").trim();
  const user = (
    effective.userId ||
    effective.userEmail ||
    "anon"
  )
    .trim()
    .toLowerCase();
  return `${tenant}::${user}`;
}

export function normalizeTimeHHMM(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!/^\d{2}:\d{2}$/.test(trimmed)) return fallback;
  const [hh, mm] = trimmed.split(":").map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function normalizeAlertMode(value: unknown): NotificationAlertMode {
  if (value === "active" || value === "silent" || value === "dnd") return value;
  return "active";
}

export function normalizeNotificationPreferences(
  input?: Partial<NotificationPreferences> | null
): NotificationPreferences {
  const base = DEFAULT_NOTIFICATION_PREFERENCES;
  const cats = (input?.categories ?? {}) as Partial<NotificationCategoryPreferences>;
  return {
    notificationsEnabled:
      typeof input?.notificationsEnabled === "boolean"
        ? input.notificationsEnabled
        : base.notificationsEnabled,
    alertMode: normalizeAlertMode(input?.alertMode),
    quietHoursEnabled:
      typeof input?.quietHoursEnabled === "boolean"
        ? input.quietHoursEnabled
        : base.quietHoursEnabled,
    quietHoursStart: normalizeTimeHHMM(
      input?.quietHoursStart,
      base.quietHoursStart
    ),
    quietHoursEnd: normalizeTimeHHMM(input?.quietHoursEnd, base.quietHoursEnd),
    soundEnabled:
      typeof input?.soundEnabled === "boolean"
        ? input.soundEnabled
        : base.soundEnabled,
    soundTone: isNotificationSoundTone(input?.soundTone)
      ? input.soundTone
      : base.soundTone,
    soundVolume: clampSoundVolume(input?.soundVolume, base.soundVolume),
    sidebarBadgeEnabled:
      typeof input?.sidebarBadgeEnabled === "boolean"
        ? input.sidebarBadgeEnabled
        : base.sidebarBadgeEnabled,
    desktopNotificationsEnabled:
      typeof input?.desktopNotificationsEnabled === "boolean"
        ? input.desktopNotificationsEnabled
        : base.desktopNotificationsEnabled,
    muteWhenConversationOpen:
      typeof input?.muteWhenConversationOpen === "boolean"
        ? input.muteWhenConversationOpen
        : base.muteWhenConversationOpen,
    showMessagePreview:
      typeof input?.showMessagePreview === "boolean"
        ? input.showMessagePreview
        : base.showMessagePreview,
    categories: {
      messages:
        typeof cats.messages === "boolean"
          ? cats.messages
          : base.categories.messages,
      leads:
        typeof cats.leads === "boolean" ? cats.leads : base.categories.leads,
      tickets:
        typeof cats.tickets === "boolean"
          ? cats.tickets
          : base.categories.tickets,
      ai: typeof cats.ai === "boolean" ? cats.ai : base.categories.ai,
      system:
        typeof cats.system === "boolean" ? cats.system : base.categories.system,
    },
  };
}

export function readLocalNotificationPreferences(
  identity?: NotificationSessionIdentity
): NotificationPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_NOTIFICATION_PREFERENCES, categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories } };
  try {
    const raw = window.localStorage?.getItem(
      `${STORAGE_PREFIX}${buildNotificationScopeKey(identity)}`
    );
    if (!raw) {
      return {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories },
      };
    }
    return normalizeNotificationPreferences(JSON.parse(raw));
  } catch {
    return {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories },
    };
  }
}

export function hasLocalNotificationPreferences(
  identity?: NotificationSessionIdentity
): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(
      window.localStorage?.getItem(
        `${STORAGE_PREFIX}${buildNotificationScopeKey(identity)}`
      )
    );
  } catch {
    return false;
  }
}

export function writeLocalNotificationPreferences(
  prefs: NotificationPreferences,
  identity?: NotificationSessionIdentity
): NotificationPreferences {
  const normalized = normalizeNotificationPreferences(prefs);
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem(
        `${STORAGE_PREFIX}${buildNotificationScopeKey(identity)}`,
        JSON.stringify(normalized)
      );
      window.dispatchEvent(new CustomEvent(NOTIFICATION_PREFERENCES_EVENT));
    } catch {
      // ignore storage quota failures
    }
  }
  return normalized;
}

export function mergeBackendNotificationPreferences(
  local: NotificationPreferences,
  backend?: BackendNotificationPreferencesPayload | null
): NotificationPreferences {
  if (!backend) return normalizeNotificationPreferences(local);
  return normalizeNotificationPreferences({
    ...local,
    notificationsEnabled:
      typeof backend.notificationsEnabled === "boolean"
        ? backend.notificationsEnabled
        : local.notificationsEnabled,
    soundEnabled:
      typeof backend.soundEnabled === "boolean"
        ? backend.soundEnabled
        : local.soundEnabled,
    soundVolume:
      typeof backend.soundVolume === "number"
        ? backend.soundVolume
        : local.soundVolume,
    desktopNotificationsEnabled:
      typeof backend.desktopNotificationsEnabled === "boolean"
        ? backend.desktopNotificationsEnabled
        : local.desktopNotificationsEnabled,
    showMessagePreview:
      typeof backend.showMessagePreview === "boolean"
        ? backend.showMessagePreview
        : local.showMessagePreview,
    categories: {
      ...local.categories,
      messages:
        typeof backend.whatsappNotificationsEnabled === "boolean"
          ? backend.whatsappNotificationsEnabled
          : local.categories.messages,
      tickets:
        typeof backend.ticketsNotificationsEnabled === "boolean"
          ? backend.ticketsNotificationsEnabled
          : local.categories.tickets,
      ai:
        typeof backend.iaNotificationsEnabled === "boolean"
          ? backend.iaNotificationsEnabled
          : local.categories.ai,
    },
  });
}

export function toBackendNotificationPreferencesPayload(
  prefs: NotificationPreferences
): BackendNotificationPreferencesPayload {
  return {
    notificationsEnabled: prefs.notificationsEnabled,
    soundEnabled: prefs.soundEnabled,
    soundVolume: clampSoundVolume(prefs.soundVolume, 70),
    desktopNotificationsEnabled: prefs.desktopNotificationsEnabled,
    whatsappNotificationsEnabled: prefs.categories.messages,
    ticketsNotificationsEnabled: prefs.categories.tickets,
    iaNotificationsEnabled: prefs.categories.ai,
    erpNotificationsEnabled: prefs.categories.system,
    trackingNotificationsEnabled: prefs.categories.system,
    showMessagePreview: prefs.showMessagePreview,
  };
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = normalizeTimeHHMM(hhmm, "00:00").split(":").map(Number);
  return h * 60 + m;
}

export function isWithinQuietHours(
  now: Date,
  startHHMM: string,
  endHHMM: string
): boolean {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const start = timeToMinutes(startHHMM);
  const end = timeToMinutes(endHHMM);
  if (start === end) return false;
  if (start < end) {
    return currentMinutes >= start && currentMinutes < end;
  }
  // Faixa que atravessa a meia-noite (ex.: 22:00 -> 08:00)
  return currentMinutes >= start || currentMinutes < end;
}

export type EffectiveAlertStatus =
  | "active"
  | "silent"
  | "dnd"
  | "quiet_hours"
  | "disabled";

export function getEffectiveAlertStatus(
  prefs: NotificationPreferences,
  now: Date = new Date()
): EffectiveAlertStatus {
  if (!prefs.notificationsEnabled) return "disabled";
  if (prefs.alertMode === "dnd") return "dnd";
  if (
    prefs.quietHoursEnabled &&
    isWithinQuietHours(now, prefs.quietHoursStart, prefs.quietHoursEnd)
  ) {
    return "quiet_hours";
  }
  if (prefs.alertMode === "silent") return "silent";
  return "active";
}

export function isNotificationCategoryEnabled(
  prefs: NotificationPreferences,
  category: NotificationCategoryKey
): boolean {
  return Boolean(prefs.categories[category]);
}

export function shouldPlayNotificationSound(
  prefs: NotificationPreferences,
  context: {
    category: NotificationCategoryKey;
    conversationId?: string | null;
    openConversationId?: string | null;
    /** When false (tab hidden or browser window unfocused), never mute due to openConversationId. */
    isTabFocused?: boolean;
    now?: Date;
  }
): boolean {
  if (!prefs.notificationsEnabled) return false;
  if (!prefs.soundEnabled) return false;
  if (clampSoundVolume(prefs.soundVolume, 0) <= 0) return false;
  if (!isNotificationCategoryEnabled(prefs, context.category)) return false;

  const status = getEffectiveAlertStatus(prefs, context.now);
  if (status !== "active") return false;

  const isViewingConversation =
    context.isTabFocused !== false &&
    Boolean(context.conversationId) &&
    Boolean(context.openConversationId) &&
    context.conversationId === context.openConversationId;

  if (
    context.category === "messages" &&
    prefs.muteWhenConversationOpen &&
    isViewingConversation
  ) {
    return false;
  }

  return true;
}

export function shouldShowDesktopNotification(
  prefs: NotificationPreferences,
  context: {
    category: NotificationCategoryKey;
    conversationId?: string | null;
    openConversationId?: string | null;
    /** When false (tab hidden or browser window unfocused), still show desktop alert even if conversation is open. */
    isTabFocused?: boolean;
    now?: Date;
  }
): boolean {
  if (!prefs.notificationsEnabled) return false;
  if (!prefs.desktopNotificationsEnabled) return false;
  if (!isNotificationCategoryEnabled(prefs, context.category)) return false;

  const status = getEffectiveAlertStatus(prefs, context.now);
  if (status === "disabled" || status === "dnd" || status === "quiet_hours") {
    return false;
  }

  const isViewingConversation =
    context.isTabFocused !== false &&
    Boolean(context.conversationId) &&
    Boolean(context.openConversationId) &&
    context.conversationId === context.openConversationId;

  if (
    context.category === "messages" &&
    prefs.muteWhenConversationOpen &&
    isViewingConversation
  ) {
    return false;
  }

  return true;
}

export function shouldShowSidebarNotificationBadge(
  prefs: NotificationPreferences,
  unreadCount: number
): boolean {
  if (!prefs.notificationsEnabled) return false;
  if (!prefs.sidebarBadgeEnabled) return false;
  return unreadCount > 0;
}

export type BrowserNotificationPermissionState =
  | "granted"
  | "denied"
  | "default"
  | "unsupported";

export function getBrowserNotificationPermission(): BrowserNotificationPermissionState {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") {
    return "unsupported";
  }
  const perm = window.Notification.permission;
  if (perm === "granted" || perm === "denied" || perm === "default") {
    return perm;
  }
  return "unsupported";
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermissionState> {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") {
    return "unsupported";
  }
  try {
    const result = await window.Notification.requestPermission();
    if (result === "granted" || result === "denied" || result === "default") {
      return result;
    }
    return "unsupported";
  } catch {
    return getBrowserNotificationPermission();
  }
}

export function showBrowserDesktopNotification(options: {
  title: string;
  body: string;
  tag?: string;
  onClick?: () => void;
}): boolean {
  if (getBrowserNotificationPermission() !== "granted") return false;
  try {
    // Use unique per-alert tag when none provided (or renotify) so consecutive
    // messages from the same contact are never silently swallowed by Chrome/Windows.
    const uniqueTag =
      options.tag || `megadesk-alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const notificationOptions: NotificationOptions & { renotify?: boolean } = {
      body: options.body,
      tag: uniqueTag,
      renotify: true,
      silent: false,
    };
    let notification: Notification;
    try {
      notification = new window.Notification(options.title, notificationOptions);
    } catch {
      notification = new window.Notification(options.title, {
        body: options.body,
        tag: uniqueTag,
      });
    }
    if (options.onClick) {
      notification.onclick = () => {
        window.focus();
        options.onClick?.();
        notification.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

