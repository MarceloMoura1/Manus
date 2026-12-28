import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_PREFERENCES_EVENT,
  hasLocalNotificationPreferences,
  mergeBackendNotificationPreferences,
  normalizeNotificationPreferences,
  readLocalNotificationPreferences,
  readNotificationSessionIdentity,
  toBackendNotificationPreferencesPayload,
  writeLocalNotificationPreferences,
  type NotificationPreferences,
} from "@/lib/notification-preferences";

export function useNotificationPreferences(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const identity = readNotificationSessionIdentity();
  const scopeKey = `${identity.clientId ?? ""}::${identity.userId ?? identity.userEmail ?? ""}`;

  const [preferences, setPreferences] = useState<NotificationPreferences>(() =>
    readLocalNotificationPreferences(identity)
  );
  const hydratedBackendRef = useRef(false);

  const backendQuery = trpc.notifications.getPreferences.useQuery(undefined, {
    enabled: enabled && Boolean(identity.clientId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const updateMutation = trpc.notifications.updatePreferences.useMutation();

  // Re-ler preferências ao trocar de usuário/tenant
  useEffect(() => {
    hydratedBackendRef.current = false;
    setPreferences(readLocalNotificationPreferences(readNotificationSessionIdentity()));
  }, [scopeKey]);

  // Hidratar do backend na primeira carga (preservando campos estendidos locais)
  useEffect(() => {
    if (!backendQuery.data || hydratedBackendRef.current) return;
    hydratedBackendRef.current = true;
    const currentId = readNotificationSessionIdentity();
    const local = readLocalNotificationPreferences(currentId);
    // Se já há preferência local mais recente com modo silencioso/DND definido, mescla apenas campos base do backend quando ainda não havia override local
    const merged = hasLocalNotificationPreferences(currentId)
      ? normalizeNotificationPreferences({
          ...mergeBackendNotificationPreferences(local, backendQuery.data),
          // Mantém escolhas locais estendidas intactas
          alertMode: local.alertMode,
          quietHoursEnabled: local.quietHoursEnabled,
          quietHoursStart: local.quietHoursStart,
          quietHoursEnd: local.quietHoursEnd,
          soundTone: local.soundTone,
          sidebarBadgeEnabled: local.sidebarBadgeEnabled,
          muteWhenConversationOpen: local.muteWhenConversationOpen,
          categories: {
            ...mergeBackendNotificationPreferences(local, backendQuery.data).categories,
            leads: local.categories.leads,
            system: local.categories.system,
          },
        })
      : mergeBackendNotificationPreferences(local, backendQuery.data);
    setPreferences(merged);
    writeLocalNotificationPreferences(merged, currentId);
  }, [backendQuery.data]);

  // Sincronização em tempo real entre abas/componentes do MegaDesk
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleSync = () => {
      setPreferences(readLocalNotificationPreferences(readNotificationSessionIdentity()));
    };
    window.addEventListener(NOTIFICATION_PREFERENCES_EVENT, handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      window.removeEventListener(NOTIFICATION_PREFERENCES_EVENT, handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, []);

  const savePreferences = useCallback(
    async (
      next: NotificationPreferences,
      opts?: { syncBackend?: boolean }
    ): Promise<{ savedLocally: boolean; syncedBackend: boolean }> => {
      const currentId = readNotificationSessionIdentity();
      const normalized = writeLocalNotificationPreferences(next, currentId);
      setPreferences(normalized);

      if (opts?.syncBackend === false || !currentId.clientId) {
        return { savedLocally: true, syncedBackend: false };
      }

      try {
        await updateMutation.mutateAsync(
          toBackendNotificationPreferencesPayload(normalized)
        );
        return { savedLocally: true, syncedBackend: true };
      } catch {
        // Fallback local seguro quando offline ou backend indisponível
        return { savedLocally: true, syncedBackend: false };
      }
    },
    [updateMutation]
  );

  const resetPreferences = useCallback(async () => {
    return savePreferences({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories },
    });
  }, [savePreferences]);

  return {
    preferences,
    isLoading: backendQuery.isLoading,
    isSaving: updateMutation.isPending,
    savePreferences,
    resetPreferences,
  };
}

