/**
 * Admin Integrations client helpers — re-exports the shared catalog & status rules
 * and adds UI filtering, summary, action/status labels and safe fallback helpers.
 */

import {
  ADMIN_INTEGRATION_CATALOG,
  ATTENDANCE_MESSAGING_INTEGRATION_IDS,
  INTEGRATION_CATALOG_BY_ID,
  INTEGRATION_CATEGORIES,
  INTEGRATION_PLATFORM_IDS,
  PRODUCT_PUBLICATION_CHANNELS,
  PRODUCT_PUBLICATION_CHANNELS_BY_ID,
  PRODUCT_PUBLICATION_CHANNEL_IDS,
  deriveIntegrationStatus,
  isAttendanceMessagingIntegrationId,
  isIntegrationPlatformId,
  isProductPublicationChannelId,
  maskCredentialPreview,
  normalizeClientWebsiteSites,
  normalizeClientWebsiteSyncConfig,
  normalizeProductPublicationChannels,
  type AttendanceMessagingIntegrationId,
  type ClientWebsiteCatalogItem,
  type ClientWebsiteSiteEntry,
  type ClientWebsiteSyncConfig,
  type IntegrationCategoryId,
  type IntegrationConnectionStatus,
  type IntegrationPlatformDefinition,
  type IntegrationPlatformId,
  type IntegrationSyncAction,
  type IntegrationSyncHistoryRecord,
  type IntegrationSyncJobRecord,
  type IntegrationSyncJobStatus,
  type IntegrationSyncResultStatus,
  type ProductPublicationChannelDefinition,
  type ProductPublicationChannelId,
  type TenantIntegrationRecord,
} from "@shared/integrations-catalog";

export {
  ADMIN_INTEGRATION_CATALOG,
  ATTENDANCE_MESSAGING_INTEGRATION_IDS,
  INTEGRATION_CATALOG_BY_ID,
  INTEGRATION_CATEGORIES,
  INTEGRATION_PLATFORM_IDS,
  PRODUCT_PUBLICATION_CHANNELS,
  PRODUCT_PUBLICATION_CHANNELS_BY_ID,
  PRODUCT_PUBLICATION_CHANNEL_IDS,
  deriveIntegrationStatus,
  isAttendanceMessagingIntegrationId,
  isIntegrationPlatformId,
  isProductPublicationChannelId,
  maskCredentialPreview,
  normalizeClientWebsiteSites,
  normalizeClientWebsiteSyncConfig,
  normalizeProductPublicationChannels,
  type AttendanceMessagingIntegrationId,
  type ClientWebsiteCatalogItem,
  type ClientWebsiteSiteEntry,
  type ClientWebsiteSyncConfig,
  type IntegrationCategoryId,
  type IntegrationConnectionStatus,
  type IntegrationPlatformDefinition,
  type IntegrationPlatformId,
  type IntegrationSyncAction,
  type IntegrationSyncHistoryRecord,
  type IntegrationSyncJobRecord,
  type IntegrationSyncJobStatus,
  type IntegrationSyncResultStatus,
  type ProductPublicationChannelDefinition,
  type ProductPublicationChannelId,
  type TenantIntegrationRecord,
};

export interface IntegrationConfigDraft {
  enabled: boolean;
  identifier: string;
  credential: string;
  notes: string;
  websiteConfig: ClientWebsiteSyncConfig;
}

const STORAGE_PREFIX = "megadesk_admin_integrations_v1::";

export function createDefaultTenantIntegrations(): Record<
  IntegrationPlatformId,
  TenantIntegrationRecord
> {
  const map = {} as Record<IntegrationPlatformId, TenantIntegrationRecord>;
  for (const item of ADMIN_INTEGRATION_CATALOG) {
    map[item.id] = {
      platformId: item.id,
      enabled: false,
      identifier: "",
      credentialConfigured: false,
      credentialPreview: "",
      notes: "",
      status: "disconnected",
      statusMessage: "Nenhuma conexão configurada.",
      lastCheckedAt: null,
      lastSyncedAt: null,
      updatedAt: null,
      pendingJobsCount: 0,
    };
  }
  return map;
}

export function readTenantIntegrations(
  clientId: string
): Record<IntegrationPlatformId, TenantIntegrationRecord> {
  const defaults = createDefaultTenantIntegrations();
  const safeClientId = String(clientId ?? "").trim();
  if (!safeClientId || typeof window === "undefined") return defaults;

  try {
    const raw = window.localStorage?.getItem(`${STORAGE_PREFIX}${safeClientId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<
      Record<IntegrationPlatformId, Partial<TenantIntegrationRecord>>
    >;
    if (!parsed || typeof parsed !== "object") return defaults;

    for (const def of ADMIN_INTEGRATION_CATALOG) {
      const saved = parsed[def.id];
      if (!saved || typeof saved !== "object") continue;
      const enabled = Boolean(saved.enabled);
      const identifier = typeof saved.identifier === "string" ? saved.identifier.trim() : "";
      const credentialConfigured = Boolean(saved.credentialConfigured);
      const credentialPreview =
        typeof saved.credentialPreview === "string" ? saved.credentialPreview : "";
      const notes = typeof saved.notes === "string" ? saved.notes : "";
      const derived = deriveIntegrationStatus({
        provider: def.id,
        enabled,
        identifier,
        credentialConfigured,
      });

      defaults[def.id] = {
        platformId: def.id,
        enabled,
        identifier,
        credentialConfigured,
        credentialPreview,
        notes,
        status: derived.status,
        statusMessage:
          typeof saved.statusMessage === "string" && saved.statusMessage.trim()
            ? saved.statusMessage
            : derived.statusMessage,
        lastCheckedAt: typeof saved.lastCheckedAt === "string" ? saved.lastCheckedAt : null,
        lastSyncedAt: typeof saved.lastSyncedAt === "string" ? saved.lastSyncedAt : null,
        updatedAt: typeof saved.updatedAt === "string" ? saved.updatedAt : null,
        pendingJobsCount: 0,
      };
    }
  } catch {
    return defaults;
  }

  return defaults;
}

export function writeTenantIntegrations(
  clientId: string,
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>
): void {
  const safeClientId = String(clientId ?? "").trim();
  if (!safeClientId || typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(
      `${STORAGE_PREFIX}${safeClientId}`,
      JSON.stringify(records)
    );
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function applyIntegrationConfigUpdate(
  current: TenantIntegrationRecord,
  draft: Omit<IntegrationConfigDraft, "websiteConfig"> & {
    websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
  },
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  const identifier = draft.identifier.trim();
  const newCredential = draft.credential.trim();
  const credentialConfigured = newCredential.length > 0 || current.credentialConfigured;
  const credentialPreview =
    newCredential.length > 0
      ? maskCredentialPreview(newCredential)
      : current.credentialPreview;
  const websiteConfig =
    current.platformId === "client_website"
      ? normalizeClientWebsiteSyncConfig(draft.websiteConfig ?? current.websiteConfig)
      : null;

  const derived = deriveIntegrationStatus({
    provider: current.platformId,
    enabled: draft.enabled,
    identifier,
    credentialConfigured,
    websiteConfig,
  });

  return {
    ...current,
    enabled: draft.enabled,
    identifier,
    credentialConfigured,
    credentialPreview,
    notes: draft.notes.trim(),
    websiteConfig,
    status: derived.status,
    statusMessage: derived.statusMessage,
    lastCheckedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function toggleIntegrationEnabled(
  current: TenantIntegrationRecord,
  enabled: boolean,
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  const derived = deriveIntegrationStatus({
    provider: current.platformId,
    enabled,
    identifier: current.identifier,
    credentialConfigured: current.credentialConfigured,
  });
  return {
    ...current,
    enabled,
    status: derived.status,
    statusMessage: derived.statusMessage,
    lastCheckedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function clearIntegrationRecord(
  platformId: IntegrationPlatformId,
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  return {
    platformId,
    enabled: false,
    identifier: "",
    credentialConfigured: false,
    credentialPreview: "",
    notes: "",
    status: "disconnected",
    statusMessage: "Nenhuma conexão configurada.",
    lastCheckedAt: nowIso,
    lastSyncedAt: null,
    updatedAt: nowIso,
    pendingJobsCount: 0,
  };
}

export function summarizeTenantIntegrations(
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>
): {
  total: number;
  active: number;
  attention: number;
  disconnected: number;
} {
  let active = 0;
  let attention = 0;
  let disconnected = 0;
  for (const def of ADMIN_INTEGRATION_CATALOG) {
    const status = records[def.id]?.status ?? "disconnected";
    if (status === "active") active += 1;
    else if (status === "attention") attention += 1;
    else disconnected += 1;
  }
  return {
    total: ADMIN_INTEGRATION_CATALOG.length,
    active,
    attention,
    disconnected,
  };
}

export function filterAdminIntegrations(params: {
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>;
  category: "all" | IntegrationCategoryId;
  status: "all" | IntegrationConnectionStatus;
  search: string;
}): Array<{
  definition: IntegrationPlatformDefinition;
  record: TenantIntegrationRecord;
}> {
  const query = params.search.trim().toLowerCase();
  return ADMIN_INTEGRATION_CATALOG.map((definition) => ({
    definition,
    record: params.records[definition.id] ?? clearIntegrationRecord(definition.id, ""),
  })).filter(({ definition, record }) => {
    if (params.category !== "all" && definition.category !== params.category) {
      return false;
    }
    if (params.status !== "all" && record.status !== params.status) {
      return false;
    }
    if (!query) return true;
    const haystack = `${definition.name} ${definition.categoryLabel} ${definition.description} ${record.identifier}`.toLowerCase();
    return haystack.includes(query);
  });
}

export function formatIntegrationSyncActionLabel(action: IntegrationSyncAction): string {
  switch (action) {
    case "config_saved":
      return "Configuração salva";
    case "status_toggle":
      return "Alternância de status";
    case "health_check":
      return "Teste de conexão";
    case "manual_sync":
      return "Sincronização manual";
    case "scheduled_sync":
      return "Sincronização agendada";
    case "cleared":
      return "Vínculo removido";
    default:
      return action;
  }
}

export function formatIntegrationJobStatusLabel(status: IntegrationSyncJobStatus): string {
  switch (status) {
    case "pending":
      return "Na fila";
    case "running":
      return "Executando";
    case "completed":
      return "Concluído";
    case "failed":
      return "Falhou";
    case "cancelled":
      return "Cancelado";
    default:
      return status;
  }
}

export function formatIntegrationDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
