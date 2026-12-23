import { useCallback, useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import {
  DEFAULT_CONVERSATION_BACKGROUND,
  isConversationBubbleStyle,
  normalizeConversationBackgroundPreference,
  normalizeConversationBubbleColor,
  type ConversationBubbleStyle,
} from "@shared/user-personalization";

const SESSION_KEY = "megadesk_session_v1";
const PERSONALIZATION_EVENT = "megadesk:user-personalization-updated";

type SessionIdentity = { clientId?: string; userEmail?: string };

function readSessionIdentity(): SessionIdentity {
  try {
    const value = localStorage.getItem(SESSION_KEY);
    if (!value) return {};
    const parsed = JSON.parse(value) as SessionIdentity;
    return { clientId: parsed.clientId, userEmail: parsed.userEmail };
  } catch {
    return {};
  }
}

function userScopeKey(identity: SessionIdentity): string {
  const client = identity.clientId || "default";
  const email = (identity.userEmail || "").trim().toLowerCase() || "anon";
  return `${client}::${email}`;
}

function getStoredBubbleStyle(clientId?: string): ConversationBubbleStyle {
  if (typeof window === "undefined") return "classic_tail";
  try {
    const stored = localStorage.getItem(
      `megadesk_bubble_style_${clientId || "default"}`
    );
    if (stored && isConversationBubbleStyle(stored)) return stored;
  } catch {}
  return "classic_tail";
}

export type LocalUiAccentColors = {
  notificationBadgeColor: string | null;
  selectedItemColor: string | null;
};

export function readStoredUiAccentColors(
  identity: SessionIdentity
): LocalUiAccentColors {
  if (typeof window === "undefined") {
    return { notificationBadgeColor: null, selectedItemColor: null };
  }
  try {
    const raw = localStorage.getItem(
      `megadesk_ui_accent_colors_${userScopeKey(identity)}`
    );
    if (!raw) return { notificationBadgeColor: null, selectedItemColor: null };
    const parsed = JSON.parse(raw) as Partial<LocalUiAccentColors>;
    return {
      notificationBadgeColor: normalizeConversationBubbleColor(
        parsed.notificationBadgeColor
      ),
      selectedItemColor: normalizeConversationBubbleColor(
        parsed.selectedItemColor
      ),
    };
  } catch {
    return { notificationBadgeColor: null, selectedItemColor: null };
  }
}

export function writeStoredUiAccentColors(
  identity: SessionIdentity,
  colors: Partial<LocalUiAccentColors>
): LocalUiAccentColors {
  const current = readStoredUiAccentColors(identity);
  const next: LocalUiAccentColors = {
    notificationBadgeColor:
      colors.notificationBadgeColor !== undefined
        ? normalizeConversationBubbleColor(colors.notificationBadgeColor)
        : current.notificationBadgeColor,
    selectedItemColor:
      colors.selectedItemColor !== undefined
        ? normalizeConversationBubbleColor(colors.selectedItemColor)
        : current.selectedItemColor,
  };
  try {
    localStorage.setItem(
      `megadesk_ui_accent_colors_${userScopeKey(identity)}`,
      JSON.stringify(next)
    );
    window.dispatchEvent(new CustomEvent(PERSONALIZATION_EVENT));
  } catch {}
  return next;
}

export function useUserPersonalization() {
  const identity = readSessionIdentity();
  const input = useMemo(
    () => ({
      clientId: identity.clientId || undefined,
      userEmail: identity.userEmail || undefined,
    }),
    [identity.clientId, identity.userEmail]
  );

  const [localBubbleStyle, setLocalBubbleStyle] =
    useState<ConversationBubbleStyle>(() =>
      getStoredBubbleStyle(identity.clientId)
    );
  const [localUiColors, setLocalUiColors] = useState<LocalUiAccentColors>(() =>
    readStoredUiAccentColors(identity)
  );

  useEffect(() => {
    setLocalBubbleStyle(getStoredBubbleStyle(identity.clientId));
    setLocalUiColors(readStoredUiAccentColors(identity));
  }, [identity.clientId, identity.userEmail]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncLocalPreferences = () => {
      setLocalBubbleStyle(getStoredBubbleStyle(identity.clientId));
      setLocalUiColors(readStoredUiAccentColors(identity));
    };
    window.addEventListener(PERSONALIZATION_EVENT, syncLocalPreferences);
    window.addEventListener("storage", syncLocalPreferences);
    return () => {
      window.removeEventListener(PERSONALIZATION_EVENT, syncLocalPreferences);
      window.removeEventListener("storage", syncLocalPreferences);
    };
  }, [identity.clientId, identity.userEmail]);

  const setBubbleStyle = useCallback(
    (style: ConversationBubbleStyle) => {
      try {
        localStorage.setItem(
          `megadesk_bubble_style_${identity.clientId || "default"}`,
          style
        );
        window.dispatchEvent(new CustomEvent(PERSONALIZATION_EVENT));
      } catch {}
      setLocalBubbleStyle(style);
    },
    [identity.clientId]
  );

  const setUiAccentColors = useCallback(
    (colors: Partial<LocalUiAccentColors>) => {
      const next = writeStoredUiAccentColors(identity, colors);
      setLocalUiColors(next);
    },
    [identity.clientId, identity.userEmail]
  );

  const query = trpc.userPersonalization.get.useQuery(input, {
    enabled: Boolean(input.clientId && input.userEmail),
    staleTime: 30_000,
  });

  const preference = useMemo(() => {
    const base = normalizeConversationBackgroundPreference(
      query.data ?? DEFAULT_CONVERSATION_BACKGROUND
    );
    return {
      ...base,
      bubbleStyle: localBubbleStyle,
      notificationBadgeColor: localUiColors.notificationBadgeColor,
      selectedItemColor: localUiColors.selectedItemColor,
    };
  }, [
    query.data,
    localBubbleStyle,
    localUiColors.notificationBadgeColor,
    localUiColors.selectedItemColor,
  ]);

  return {
    ...query,
    cacheIdentity: input,
    preference,
    setBubbleStyle,
    setUiAccentColors,
  };
}
