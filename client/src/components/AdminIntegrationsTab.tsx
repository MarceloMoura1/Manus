import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { IntegrationPlatformIcon } from "@/components/IntegrationPlatformIcon";
import {
  ADMIN_INTEGRATION_CATALOG,
  INTEGRATION_CATALOG_BY_ID,
  INTEGRATION_CATEGORIES,
  createDefaultTenantIntegrations,
  filterAdminIntegrations,
  formatIntegrationDateTime,
  isAttendanceMessagingIntegrationId,
  isProductPublicationChannelId,
  normalizeClientWebsiteSites,
  normalizeClientWebsiteSyncConfig,
  type ClientWebsiteSiteEntry,
  type IntegrationCategoryId,
  type IntegrationConfigDraft,
  type IntegrationConnectionStatus,
  type IntegrationPlatformDefinition,
  type IntegrationPlatformId,
  type IntegrationSyncHistoryRecord,
  type IntegrationSyncJobRecord,
  type IntegrationSyncResultStatus,
  type TenantIntegrationRecord,
} from "@/lib/admin-integrations";

export interface AdminIntegrationsTenantOption {
  clientId: string;
  company: string;
}

export interface AdminIntegrationsInitialSnapshot {
  items?: Record<IntegrationPlatformId, TenantIntegrationRecord>;
  queue?: IntegrationSyncJobRecord[];
  history?: IntegrationSyncHistoryRecord[];
  checkedAt?: string;
}

interface AdminIntegrationsTabProps {
  tenantKey: string;
  companyName?: string | null;
  availableTenants?: AdminIntegrationsTenantOption[];
  scope?: "tenant" | "megaadmin";
  initialSnapshot?: AdminIntegrationsInitialSnapshot;
}

/**
 * Rótulo direto de conexão em tempo real:
 * - active -> "Conectado"
 * - attention (perda de conexão / falha / pendência) ou disconnected -> "Sem conexão"
 */
export function getIntegrationStatusLabel(status: IntegrationConnectionStatus): string {
  return status === "active" ? "Conectado" : "Sem conexão";
}

function StatusBadge({
  status,
  statusMessage,
}: {
  status: IntegrationConnectionStatus;
  statusMessage?: string;
}) {
  if (status === "active") {
    return (
      <span
        data-testid="integration-status-badge-active"
        title={statusMessage}
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        Conectado
      </span>
    );
  }
  if (status === "attention") {
    return (
      <span
        data-testid="integration-status-badge-attention"
        title={statusMessage || "Conexão perdida ou pendente"}
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
        Sem conexão
      </span>
    );
  }
  return (
    <span
      data-testid="integration-status-badge-disconnected"
      title={statusMessage}
      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
      Sem conexão
    </span>
  );
}

function ensureEditableSites(record: TenantIntegrationRecord | undefined): ClientWebsiteSiteEntry[] {
  const existing = normalizeClientWebsiteSites(
    record?.websiteConfig?.sites,
    record?.identifier,
    record?.websiteConfig?.syncEndpointUrl
  );
  if (existing.length > 0) {
    return existing.map((s) => ({
      ...s,
      credential: "",
    }));
  }
  return [
    {
      id: "site-1",
      label: "Site Principal",
      siteUrl: record?.identifier ?? "",
      syncEndpointUrl: record?.websiteConfig?.syncEndpointUrl ?? "",
      enabled: true,
      credentialConfigured: Boolean(record?.credentialConfigured),
      credentialPreview: record?.credentialPreview ?? "",
      credential: "",
    },
  ];
}

function buildDraftFromRecord(record: TenantIntegrationRecord | undefined): IntegrationConfigDraft {
  const normalizedWebsite = normalizeClientWebsiteSyncConfig(
    record?.websiteConfig,
    record?.identifier
  );
  return {
    enabled: Boolean(record?.enabled),
    identifier: record?.identifier ?? "",
    credential: "",
    notes: record?.notes ?? "",
    websiteConfig: {
      ...normalizedWebsite,
      sites: ensureEditableSites(record),
    },
  };
}

function buildWebhookUrlForChannel(provider: string, clientId: string): string {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://app.megadesk.online";
  return `${origin}/api/webhooks/integrations/${encodeURIComponent(provider)}/${encodeURIComponent(clientId)}`;
}

export function AdminIntegrationsTab({
  tenantKey,
  companyName,
  availableTenants,
  scope = "tenant",
  initialSnapshot,
}: AdminIntegrationsTabProps) {
  const tenantOptions = useMemo(
    () => (availableTenants ?? []).filter((item) => Boolean(item.clientId)),
    [availableTenants]
  );

  const [selectedClientId, setSelectedClientId] = useState<string>(
    tenantKey || tenantOptions[0]?.clientId || ""
  );

  useEffect(() => {
    if (tenantKey && (!tenantOptions.length || tenantOptions.some((t) => t.clientId === tenantKey))) {
      setSelectedClientId(tenantKey);
    } else if (!selectedClientId && tenantOptions[0]?.clientId) {
      setSelectedClientId(tenantOptions[0].clientId);
    }
  }, [tenantKey, tenantOptions, selectedClientId]);

  const activeClientId = selectedClientId || tenantKey;
  const activeCompanyLabel = useMemo(() => {
    const match = tenantOptions.find((t) => t.clientId === activeClientId);
    return match?.company || companyName || null;
  }, [tenantOptions, activeClientId, companyName]);

  const isMegaAdmin = scope === "megaadmin";
  const hasTrpcClient = Boolean(
    typeof window !== "undefined" &&
      (trpc as any)?.integrations?.list?.useQuery &&
      (trpc as any)?.admin?.integrations?.list?.useQuery
  );

  const tenantListQuery = trpc.integrations?.list?.useQuery?.(undefined, {
    enabled: !isMegaAdmin && Boolean(activeClientId) && !initialSnapshot,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });

  const adminListQuery = trpc.admin?.integrations?.list?.useQuery?.(
    { clientId: activeClientId },
    {
      enabled: isMegaAdmin && Boolean(activeClientId) && !initialSnapshot,
      staleTime: 10_000,
      refetchOnWindowFocus: true,
    }
  );

  const activeListQuery = isMegaAdmin ? adminListQuery : tenantListQuery;

  const tenantSaveMut = trpc.integrations?.saveConfig?.useMutation?.();
  const adminSaveMut = trpc.admin?.integrations?.saveConfig?.useMutation?.();

  const tenantClearMut = trpc.integrations?.clearConfig?.useMutation?.();
  const adminClearMut = trpc.admin?.integrations?.clearConfig?.useMutation?.();

  const tenantTestMut = trpc.integrations?.testConnection?.useMutation?.();
  const adminTestMut = trpc.admin?.integrations?.testConnection?.useMutation?.();

  const tenantRecheckAllMut = trpc.integrations?.recheckAll?.useMutation?.();
  const adminRecheckAllMut = trpc.admin?.integrations?.recheckAll?.useMutation?.();

  const tenantEnqueueSyncMut = trpc.integrations?.enqueueSync?.useMutation?.();
  const adminEnqueueSyncMut = trpc.admin?.integrations?.enqueueSync?.useMutation?.();

  const [categoryFilter, setCategoryFilter] = useState<"all" | IntegrationCategoryId>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [syncingProviderId, setSyncingProviderId] = useState<IntegrationPlatformId | null>(null);

  const records: Record<IntegrationPlatformId, TenantIntegrationRecord> = useMemo(() => {
    const defaults = createDefaultTenantIntegrations();
    const source = initialSnapshot?.items ?? activeListQuery?.data?.items;
    if (!source) return defaults;
    return {
      ...defaults,
      ...source,
    };
  }, [initialSnapshot?.items, activeListQuery?.data?.items]);

  const [selectedPlatformId, setSelectedPlatformId] =
    useState<IntegrationPlatformId>("client_website");
  const [draft, setDraft] = useState<IntegrationConfigDraft>(() =>
    buildDraftFromRecord(records["client_website"])
  );
  const [activeSiteIndex, setActiveSiteIndex] = useState(0);
  const [showCredential, setShowCredential] = useState(false);
  const [inlineFeedback, setInlineFeedback] = useState<{
    status: IntegrationSyncResultStatus;
    message: string;
  } | null>(null);

  const selectedPlatform: IntegrationPlatformDefinition =
    INTEGRATION_CATALOG_BY_ID[selectedPlatformId] ?? ADMIN_INTEGRATION_CATALOG[0];
  const selectedRecord = records[selectedPlatform.id];

  const sitesSignature = (selectedRecord?.websiteConfig?.sites ?? [])
    .map((s) => `${s.id}:${s.label}:${s.siteUrl}:${s.syncEndpointUrl}:${s.enabled ? 1 : 0}`)
    .join("|");
  const selectedRecordSyncKey = `${activeClientId}::${selectedPlatform.id}::${selectedRecord?.updatedAt ?? ""}::${selectedRecord?.identifier ?? ""}::${selectedRecord?.enabled ? 1 : 0}::${sitesSignature}`;

  useEffect(() => {
    setDraft(buildDraftFromRecord(records[selectedPlatform.id]));
    setActiveSiteIndex(0);
    setShowCredential(false);
    setInlineFeedback(null);
  }, [selectedRecordSyncKey]);

  const visibleItems = useMemo(
    () =>
      filterAdminIntegrations({
        records,
        category: categoryFilter,
        status: "all",
        search: searchQuery,
      }),
    [records, categoryFilter, searchQuery]
  );

  const refetchCurrentTenant = async () => {
    await activeListQuery?.refetch?.();
  };

  const isRefreshing =
    Boolean(activeListQuery?.isFetching) ||
    Boolean(tenantRecheckAllMut?.isPending) ||
    Boolean(adminRecheckAllMut?.isPending);

  const isSaving =
    Boolean(tenantSaveMut?.isPending) || Boolean(adminSaveMut?.isPending);

  const isClearing =
    Boolean(tenantClearMut?.isPending) || Boolean(adminClearMut?.isPending);

  const isTestingConnection =
    Boolean(tenantTestMut?.isPending) || Boolean(adminTestMut?.isPending);

  const editableSites: ClientWebsiteSiteEntry[] = useMemo(() => {
    const list = draft.websiteConfig?.sites ?? [];
    if (list.length > 0) return list;
    return ensureEditableSites(selectedRecord);
  }, [draft.websiteConfig?.sites, selectedRecord]);

  const safeSiteIndex = Math.min(activeSiteIndex, Math.max(0, editableSites.length - 1));
  const currentSite = editableSites[safeSiteIndex] ?? editableSites[0];

  const updateCurrentSite = (patch: Partial<ClientWebsiteSiteEntry>) => {
    setDraft((prev) => {
      const base =
        prev.websiteConfig?.sites && prev.websiteConfig.sites.length > 0
          ? prev.websiteConfig.sites
          : ensureEditableSites(selectedRecord);
      const nextSites = base.map((site, idx) =>
        idx === safeSiteIndex ? { ...site, ...patch } : site
      );
      const primary = nextSites.find((s) => s.enabled && s.siteUrl) ?? nextSites[0];
      return {
        ...prev,
        identifier: primary?.siteUrl ?? prev.identifier,
        websiteConfig: {
          ...prev.websiteConfig,
          syncEndpointUrl: primary?.syncEndpointUrl ?? prev.websiteConfig.syncEndpointUrl,
          sites: nextSites,
        },
      };
    });
  };

  const handleAddSite = () => {
    if (editableSites.length >= 20) {
      toast.warning("Limite máximo de 20 sites atingido.");
      return;
    }
    const nextNum = editableSites.length + 1;
    const newSite: ClientWebsiteSiteEntry = {
      id: `site-${Date.now().toString(36)}-${nextNum}`,
      label: `Site ${nextNum}`,
      siteUrl: "",
      syncEndpointUrl: "",
      enabled: true,
      credentialConfigured: false,
      credentialPreview: "",
      credential: "",
    };
    const nextSites = [...editableSites, newSite];
    setDraft((prev) => ({
      ...prev,
      websiteConfig: {
        ...prev.websiteConfig,
        sites: nextSites,
      },
    }));
    setActiveSiteIndex(nextSites.length - 1);
    setShowCredential(false);
    setInlineFeedback(null);
  };

  const handleRemoveSite = (indexToRemove: number) => {
    if (editableSites.length <= 1) return;
    const nextSites = editableSites.filter((_, idx) => idx !== indexToRemove);
    const primary = nextSites.find((s) => s.enabled && s.siteUrl) ?? nextSites[0];
    setDraft((prev) => ({
      ...prev,
      identifier: primary?.siteUrl ?? "",
      websiteConfig: {
        ...prev.websiteConfig,
        syncEndpointUrl: primary?.syncEndpointUrl ?? "",
        sites: nextSites,
      },
    }));
    setActiveSiteIndex(Math.max(0, indexToRemove - 1));
  };

  const selectPlatform = (platform: IntegrationPlatformDefinition) => {
    setSelectedPlatformId(platform.id);
    setDraft(buildDraftFromRecord(records[platform.id]));
    setActiveSiteIndex(0);
    setShowCredential(false);
    setInlineFeedback(null);
  };

  const buildWebsitePayload = () => {
    const cleanedSites = editableSites
      .map((site, idx) => ({
        id: site.id || `site-${idx + 1}`,
        label: site.label.trim() || (idx === 0 ? "Site Principal" : `Site ${idx + 1}`),
        siteUrl: site.siteUrl.trim(),
        syncEndpointUrl: site.syncEndpointUrl.trim(),
        enabled: site.enabled !== false,
        ...(site.credential?.trim() ? { credential: site.credential.trim() } : {}),
      }))
      .filter((site, idx) => idx === 0 || Boolean(site.siteUrl || site.syncEndpointUrl));

    const primary = cleanedSites.find((s) => s.enabled && s.siteUrl) ?? cleanedSites[0];
    return {
      primaryIdentifier: primary?.siteUrl ?? "",
      websiteConfig: normalizeClientWebsiteSyncConfig(
        {
          syncEndpointUrl: primary?.syncEndpointUrl ?? "",
          includeInactive: Boolean(draft.websiteConfig?.includeInactive),
          sites: cleanedSites,
        },
        primary?.siteUrl
      ),
    };
  };

  const handleRefreshAllStatus = async () => {
    if (!activeClientId || isRefreshing) return;
    try {
      await (isMegaAdmin
        ? adminRecheckAllMut.mutateAsync({ clientId: activeClientId })
        : tenantRecheckAllMut.mutateAsync());
      await refetchCurrentTenant();
      toast.success("Status das integrações atualizado.");
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível verificar o status das integrações.");
    }
  };

  const handleTestConnection = async () => {
    if (!activeClientId || isTestingConnection) return;
    try {
      const isWebsite = selectedPlatform.id === "client_website";
      const websiteBuilt = isWebsite ? buildWebsitePayload() : null;
      const cleanIdentifier = isWebsite
        ? websiteBuilt!.primaryIdentifier
        : draft.identifier.trim();

      const testPayload = {
        provider: selectedPlatform.id,
        identifier: cleanIdentifier,
        credential: isWebsite
          ? currentSite?.credential?.trim() || undefined
          : draft.credential.trim() || undefined,
        enabled: draft.enabled,
        ...(websiteBuilt ? { websiteConfig: websiteBuilt.websiteConfig } : {}),
        persistCheck: true,
      };
      const result = isMegaAdmin
        ? await adminTestMut.mutateAsync({ clientId: activeClientId, ...testPayload })
        : await tenantTestMut.mutateAsync(testPayload);

      setInlineFeedback({
        status: result.resultStatus,
        message: result.message,
      });
      await refetchCurrentTenant();

      if (result.resultStatus === "success") {
        toast.success(result.message);
      } else if (result.resultStatus === "error") {
        toast.error(result.message);
      } else {
        toast.warning(result.message);
      }
    } catch (error: any) {
      const errMsg = error?.message || `Erro ao testar conexão de ${selectedPlatform.name}.`;
      setInlineFeedback({ status: "error", message: errMsg });
      toast.error(errMsg);
    }
  };

  const handleSyncBarNow = async () => {
    if (!activeClientId || syncingProviderId || isSaving) return;
    setSyncingProviderId(selectedPlatform.id);
    try {
      const isWebsite = selectedPlatform.id === "client_website";
      const websiteBuilt = isWebsite ? buildWebsitePayload() : null;
      const cleanIdentifier = isWebsite
        ? websiteBuilt!.primaryIdentifier
        : draft.identifier.trim();

      const shouldEnable =
        draft.enabled ||
        (isWebsite &&
          Boolean(cleanIdentifier) &&
          Boolean(websiteBuilt?.websiteConfig.syncEndpointUrl));

      const savePayload = {
        provider: selectedPlatform.id,
        enabled: shouldEnable,
        identifier: cleanIdentifier,
        credential: isWebsite
          ? currentSite?.credential?.trim() || undefined
          : draft.credential.trim() || undefined,
        notes: draft.notes,
        ...(websiteBuilt ? { websiteConfig: websiteBuilt.websiteConfig } : {}),
      };
      if (isMegaAdmin) {
        await adminSaveMut.mutateAsync({ clientId: activeClientId, ...savePayload });
      } else {
        await tenantSaveMut.mutateAsync(savePayload);
      }
      if (shouldEnable !== draft.enabled) {
        setDraft((prev) => ({ ...prev, enabled: shouldEnable }));
      }

      const result = isMegaAdmin
        ? await adminEnqueueSyncMut.mutateAsync({
            clientId: activeClientId,
            provider: selectedPlatform.id,
            action: "manual_sync",
            executeImmediately: true,
          })
        : await tenantEnqueueSyncMut.mutateAsync({
            provider: selectedPlatform.id,
            action: "manual_sync",
            executeImmediately: true,
          });
      await refetchCurrentTenant();

      const outcome = result.job.resultStatus ?? "warning";
      const summaryMsg =
        result.job.resultSummary || `Sincronização de ${selectedPlatform.name} concluída.`;
      setInlineFeedback({
        status: outcome,
        message: summaryMsg,
      });

      if (outcome === "success") {
        toast.success(summaryMsg);
      } else if (outcome === "error") {
        toast.error(summaryMsg);
      } else {
        toast.warning(summaryMsg);
      }
    } catch (error: any) {
      const errMsg = error?.message || `Não foi possível sincronizar ${selectedPlatform.name}.`;
      setInlineFeedback({ status: "error", message: errMsg });
      toast.error(errMsg);
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeClientId || isSaving) return;
    try {
      const isWebsite = selectedPlatform.id === "client_website";
      const websiteBuilt = isWebsite ? buildWebsitePayload() : null;
      const cleanIdentifier = isWebsite
        ? websiteBuilt!.primaryIdentifier
        : draft.identifier.trim();

      const payload = {
        provider: selectedPlatform.id,
        enabled: draft.enabled,
        identifier: cleanIdentifier,
        credential: isWebsite
          ? currentSite?.credential?.trim() || undefined
          : draft.credential.trim() || undefined,
        notes: draft.notes,
        ...(websiteBuilt ? { websiteConfig: websiteBuilt.websiteConfig } : {}),
      };
      const result = isMegaAdmin
        ? await adminSaveMut.mutateAsync({ clientId: activeClientId, ...payload })
        : await tenantSaveMut.mutateAsync(payload);
      await refetchCurrentTenant();
      setDraft((prev) => ({
        ...prev,
        credential: "",
        websiteConfig: {
          ...prev.websiteConfig,
          sites: (prev.websiteConfig.sites ?? []).map((s) => ({ ...s, credential: "" })),
        },
      }));
      setInlineFeedback({
        status: result.record.status === "active" ? "success" : "warning",
        message: result.record.statusMessage,
      });

      if (result.record.status === "active") {
        toast.success(`${selectedPlatform.name}: Conectado.`);
      } else if (result.record.status === "attention") {
        toast.warning(`${selectedPlatform.name}: ${result.record.statusMessage}`);
      } else {
        toast.success(`Configuração de ${selectedPlatform.name} salva.`);
      }
    } catch (error: any) {
      const errMsg = error?.message || `Não foi possível salvar ${selectedPlatform.name}.`;
      setInlineFeedback({ status: "error", message: errMsg });
      toast.error(errMsg);
    }
  };

  const handleClearConfig = async () => {
    if (!activeClientId || isClearing) return;
    try {
      if (isMegaAdmin) {
        await adminClearMut.mutateAsync({
          clientId: activeClientId,
          provider: selectedPlatform.id,
        });
      } else {
        await tenantClearMut.mutateAsync({ provider: selectedPlatform.id });
      }
      await refetchCurrentTenant();
      setDraft({
        enabled: false,
        identifier: "",
        credential: "",
        notes: "",
        websiteConfig: {
          syncEndpointUrl: "",
          includeInactive: false,
          sites: [
            {
              id: "site-1",
              label: "Site Principal",
              siteUrl: "",
              syncEndpointUrl: "",
              enabled: true,
              credentialConfigured: false,
              credentialPreview: "",
              credential: "",
            },
          ],
        },
      });
      setActiveSiteIndex(0);
      setInlineFeedback({
        status: "warning",
        message: "Conexão removida.",
      });
      toast.info(`Conexão de ${selectedPlatform.name} removida.`);
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível limpar ${selectedPlatform.name}.`);
    }
  };

  const selectedLastUpdateLabel = formatIntegrationDateTime(
    selectedRecord?.lastSyncedAt || selectedRecord?.updatedAt
  );
  const isAttendanceChannel = isAttendanceMessagingIntegrationId(selectedPlatform.id);
  const channelWebhookUrl =
    isAttendanceChannel && activeClientId
      ? buildWebhookUrlForChannel(selectedPlatform.id, activeClientId)
      : null;

  const handleCopyWebhookUrl = async () => {
    if (!channelWebhookUrl) return;
    try {
      await navigator.clipboard?.writeText(channelWebhookUrl);
      toast.success("URL do webhook copiada.");
    } catch {
      toast.info(channelWebhookUrl);
    }
  };

  return (
    <div data-testid="admin-integrations-page" className="space-y-3.5 animate-fade-in">
      {/* Cabeçalho simples e opcional (sem cobrança de "X de Y conectado(s)") */}
      <div className="rounded-2xl border border-border bg-card px-4 py-3 shadow-xs space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-400">
              <Plug className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">Integrações</h3>
              {activeCompanyLabel && (
                <span className="text-xs text-muted-foreground truncate">
                  · {activeCompanyLabel}
                </span>
              )}
              <span className="text-[11px] text-muted-foreground hidden sm:inline">
                Conecte apenas os canais que sua operação utiliza
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {tenantOptions.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-muted-foreground hidden sm:block" />
                <Select value={activeClientId} onValueChange={setSelectedClientId}>
                  <SelectTrigger
                    data-testid="integrations-tenant-selector"
                    aria-label="Selecionar cliente"
                    className="h-8 w-[190px] rounded-xl text-xs bg-background border-border"
                  >
                    <SelectValue placeholder="Selecione a empresa" />
                  </SelectTrigger>
                  <SelectContent>
                    {tenantOptions.map((tenant) => (
                      <SelectItem key={tenant.clientId} value={tenant.clientId} className="text-xs">
                        {tenant.company}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="relative w-44">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                data-testid="integrations-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar app..."
                className="h-8 pl-8 rounded-xl text-xs bg-background border-border"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="integrations-refresh-status-btn"
              onClick={() => void handleRefreshAllStatus()}
              disabled={isRefreshing || !activeClientId}
              className="h-8 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} />
              <span>{isRefreshing ? "Verificando..." : "Verificar status"}</span>
            </Button>
          </div>
        </div>

        {/* Filtros discretos por categoria */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60">
          {INTEGRATION_CATEGORIES.map((category) => {
            const isActive = categoryFilter === category.id;
            return (
              <button
                key={category.id}
                type="button"
                data-testid={`integrations-category-${category.id}`}
                onClick={() => setCategoryFilter(category.id)}
                className={cn(
                  "px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer",
                  isActive
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted/50"
                )}
              >
                {category.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Erro seguro de carregamento */}
      {activeListQuery?.isError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200"
        >
          <span>Não foi possível carregar as integrações desta empresa.</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void refetchCurrentTenant()}
            className="h-7 rounded-lg text-xs cursor-pointer"
          >
            Tentar novamente
          </Button>
        </div>
      )}

      {/* Layout limpo: 2 colunas compactas à esquerda + faixa horizontal central sem scroll */}
      {hasTrpcClient && activeListQuery?.isLoading && !initialSnapshot ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2 text-blue-500" />
          Carregando integrações...
        </div>
      ) : (
        <div
          data-testid="integrations-split-layout"
          className="grid grid-cols-1 xl:grid-cols-[400px_minmax(0,1fr)] gap-4 items-start"
        >
          {/* ESQUERDA: Lista única compacta em 2 colunas pequenas */}
          <aside
            data-testid="integrations-left-list"
            aria-label="Lista de aplicativos e status de conexão"
            className="rounded-2xl border border-border bg-card p-3 shadow-xs space-y-2"
          >
            <div className="flex items-center justify-between px-1">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Canais &amp; Apps
              </h4>
            </div>

            {visibleItems.length === 0 ? (
              <div
                data-testid="integrations-empty-state"
                className="rounded-xl border border-dashed border-border bg-muted/20 p-5 text-center space-y-2"
              >
                <p className="text-xs font-medium text-muted-foreground">
                  Nenhum app encontrado.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCategoryFilter("all");
                    setSearchQuery("");
                  }}
                  className="h-7 text-[11px] rounded-lg cursor-pointer"
                >
                  Mostrar todos
                </Button>
              </div>
            ) : (
              <div
                data-testid="integrations-two-col-list"
                className="grid grid-cols-1 sm:grid-cols-2 gap-1.5"
              >
                {visibleItems.map(({ definition, record }) => {
                  const isSelected = selectedPlatform.id === definition.id;
                  const statusLabel = getIntegrationStatusLabel(record.status);

                  return (
                    <button
                      key={definition.id}
                      type="button"
                      data-testid={`integration-item-${definition.id}`}
                      aria-pressed={isSelected}
                      title={`${definition.name} — ${statusLabel}`}
                      onClick={() => selectPlatform(definition)}
                      className={cn(
                        "group flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-all cursor-pointer min-w-0",
                        isSelected
                          ? "border-blue-500 bg-blue-50/75 dark:border-blue-500/80 dark:bg-blue-950/35 ring-2 ring-blue-500/20"
                          : "border-border/80 bg-background/60 hover:border-foreground/25 hover:bg-muted/45"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border",
                          definition.accentClass
                        )}
                      >
                        <IntegrationPlatformIcon platformId={definition.id} className="h-4 w-4" />
                      </span>

                      <span className="min-w-0 flex-1 flex flex-col">
                        <span className="truncate text-[11px] font-semibold text-foreground leading-tight">
                          {definition.name}
                        </span>
                        <span className="flex items-center gap-1 mt-0.5 text-[10px] leading-tight">
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              record.status === "active"
                                ? "bg-emerald-500"
                                : record.status === "attention"
                                  ? "bg-amber-500"
                                  : "bg-slate-400 dark:bg-slate-600"
                            )}
                            aria-hidden="true"
                          />
                          <span
                            className={cn(
                              "truncate font-medium",
                              record.status === "active"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : record.status === "attention"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-muted-foreground"
                            )}
                          >
                            {statusLabel}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* CENTRO: Faixa horizontal limpa e direta SEM barra de rolagem */}
          <section
            data-testid="integration-sync-bar"
            aria-label={`Configurar ${selectedPlatform.name}`}
            className="rounded-2xl border border-border bg-card p-4 sm:px-5 shadow-xs space-y-3.5 overflow-visible"
          >
            {/* Cabeçalho do app selecionado */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/70">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    selectedPlatform.accentClass
                  )}
                >
                  <IntegrationPlatformIcon platformId={selectedPlatform.id} className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-foreground">
                    {selectedPlatform.name}
                  </h4>
                  <StatusBadge
                    status={selectedRecord?.status ?? "disconnected"}
                    statusMessage={selectedRecord?.statusMessage}
                  />
                  {isProductPublicationChannelId(selectedPlatform.id) && (
                    <span
                      data-testid="integration-modal-products-origin-note"
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      <Info className="h-3 w-3 text-blue-500" />
                      <strong className="font-semibold text-foreground tabular-nums">
                        {selectedRecord?.publishedProductsCount ?? 0}
                      </strong>{" "}
                      produto(s) em ERP &gt; Produtos
                    </span>
                  )}
                  {isAttendanceChannel && (
                    <span
                      data-testid="integration-attendance-channel-note"
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      <Info className="h-3 w-3 text-blue-500" />
                      Mensagens entram no Atendimento
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  <Switch
                    variant="status"
                    checked={draft.enabled}
                    onCheckedChange={(checked) =>
                      setDraft((prev) => ({ ...prev, enabled: checked }))
                    }
                    aria-label={`Ativar ${selectedPlatform.name}`}
                    data-testid="integration-modal-enabled-switch"
                  />
                  <span
                    className={cn(
                      "text-xs font-semibold",
                      draft.enabled
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground"
                    )}
                  >
                    {draft.enabled ? "Ativado" : "Desativado"}
                  </span>
                </div>

                {(selectedRecord?.identifier || selectedRecord?.credentialConfigured) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isClearing}
                    onClick={() => void handleClearConfig()}
                    className="h-7 px-2 rounded-lg text-[11px] text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 gap-1 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Limpar</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Seletor de múltiplos sites (somente no canal Site) */}
            {selectedPlatform.id === "client_website" && (
              <div
                data-testid="integration-sites-selector"
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {editableSites.map((site, idx) => {
                    const isCurrent = idx === safeSiteIndex;
                    return (
                      <div
                        key={site.id}
                        className={cn(
                          "inline-flex items-center rounded-lg border text-xs transition-colors",
                          isCurrent
                            ? "border-blue-500 bg-blue-50/80 text-blue-700 dark:border-blue-500/70 dark:bg-blue-950/40 dark:text-blue-200 font-semibold"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <button
                          type="button"
                          data-testid={`integration-site-tab-${idx}`}
                          onClick={() => {
                            setActiveSiteIndex(idx);
                            setShowCredential(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 cursor-pointer"
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              site.enabled && site.siteUrl.trim()
                                ? "bg-emerald-500"
                                : "bg-slate-400"
                            )}
                          />
                          <span>{site.label || `Site ${idx + 1}`}</span>
                        </button>
                        {editableSites.length > 1 && (
                          <button
                            type="button"
                            data-testid={`integration-remove-site-${idx}`}
                            aria-label={`Remover ${site.label || `Site ${idx + 1}`}`}
                            onClick={() => handleRemoveSite(idx)}
                            className="pr-1.5 pl-0.5 text-muted-foreground hover:text-rose-600 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-add-site-btn"
                    onClick={handleAddSite}
                    className="h-7 px-2 rounded-lg text-[11px] font-semibold gap-1 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Adicionar site</span>
                  </Button>
                </div>

                {editableSites.length > 1 && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={currentSite?.enabled !== false}
                      onChange={(e) => updateCurrentSite({ enabled: e.target.checked })}
                      className="rounded border-border"
                    />
                    <span>Site ativo na sincronização</span>
                  </label>
                )}
              </div>
            )}

            {/* Webhook de recebimento para canais de Atendimento (Facebook, Instagram, OLX) */}
            {channelWebhookUrl && (
              <div
                data-testid="integration-channel-webhook-box"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/25 px-3 py-2 text-[11px]"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span className="font-semibold text-foreground shrink-0">Webhook:</span>
                  <code
                    data-testid="integration-channel-webhook-url"
                    className="truncate font-mono text-[11px] text-muted-foreground"
                  >
                    {channelWebhookUrl}
                  </code>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleCopyWebhookUrl()}
                  className="h-6 px-2 rounded-md text-[11px] gap-1 shrink-0 cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copiar</span>
                </Button>
              </div>
            )}

            {/* Campos essenciais em faixa horizontal sem barra de rolagem */}
            <form
              onSubmit={(e) => void handleSaveConfig(e)}
              autoComplete="off"
              className="space-y-3.5"
            >
              {selectedPlatform.id === "client_website" ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="space-y-1 md:col-span-2">
                    <Label
                      htmlFor="integration-site-label"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      Nome
                    </Label>
                    <Input
                      id="integration-site-label"
                      name={`megadesk_site_label_${currentSite?.id ?? "1"}`}
                      data-testid="integration-site-label"
                      type="text"
                      autoComplete="off"
                      value={currentSite?.label ?? ""}
                      onChange={(e) => updateCurrentSite({ label: e.target.value })}
                      placeholder="Site Principal"
                      className="h-9 text-xs rounded-xl bg-background border-border"
                    />
                  </div>

                  <div className="space-y-1 md:col-span-3">
                    <Label
                      htmlFor="integration-identifier"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      URL do Site
                    </Label>
                    <Input
                      id="integration-identifier"
                      name={`megadesk_site_url_${currentSite?.id ?? "1"}`}
                      data-testid="integration-modal-identifier"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      value={currentSite?.siteUrl ?? ""}
                      onChange={(e) => updateCurrentSite({ siteUrl: e.target.value })}
                      placeholder="https://suaempresa.com.br"
                      className="h-9 text-xs rounded-xl bg-background border-border"
                    />
                  </div>

                  <div className="space-y-1 md:col-span-4">
                    <Label
                      htmlFor="integration-website-endpoint"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      Endpoint / Webhook de Sincronização
                    </Label>
                    <Input
                      id="integration-website-endpoint"
                      name={`megadesk_site_endpoint_${currentSite?.id ?? "1"}`}
                      data-testid="integration-modal-website-endpoint"
                      type="url"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      value={currentSite?.syncEndpointUrl ?? ""}
                      onChange={(e) => updateCurrentSite({ syncEndpointUrl: e.target.value })}
                      placeholder="https://suaempresa.com.br/api/integrations/megadesk/catalog"
                      className="h-9 text-xs rounded-xl bg-background border-border font-mono"
                    />
                  </div>

                  {/* Token / Chave do site (blindado contra autofill do navegador) */}
                  <div className="space-y-1 md:col-span-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="integration-credential"
                        className="text-[11px] font-semibold text-foreground truncate"
                      >
                        Token (opcional)
                      </Label>
                      {(currentSite?.credentialConfigured ||
                        (safeSiteIndex === 0 && selectedRecord?.credentialConfigured)) && (
                        <span className="text-[10px] font-mono font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                          Salva (
                          {currentSite?.credentialPreview ||
                            selectedRecord?.credentialPreview ||
                            "••••"}
                          )
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        id="integration-credential"
                        name={`megadesk_site_token_${currentSite?.id ?? "1"}`}
                        data-testid="integration-modal-credential"
                        type="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        value={currentSite?.credential ?? ""}
                        onChange={(e) => updateCurrentSite({ credential: e.target.value })}
                        placeholder={
                          currentSite?.credentialConfigured ||
                          (safeSiteIndex === 0 && selectedRecord?.credentialConfigured)
                            ? "Manter chave atual"
                            : "Token Bearer / HMAC"
                        }
                        style={
                          !showCredential
                            ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                            : undefined
                        }
                        className="h-9 text-xs rounded-xl pr-9 bg-background border-border font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCredential((prev) => !prev)}
                        aria-label={showCredential ? "Ocultar credencial" : "Mostrar credencial"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {showCredential ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="space-y-1 md:col-span-5">
                    <Label
                      htmlFor="integration-identifier"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      {selectedPlatform.identifierLabel}
                    </Label>
                    <Input
                      id="integration-identifier"
                      name={`megadesk_integration_identifier_${selectedPlatform.id}`}
                      data-testid="integration-modal-identifier"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      value={draft.identifier}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, identifier: e.target.value }))
                      }
                      placeholder={selectedPlatform.identifierPlaceholder}
                      className="h-9 text-xs rounded-xl bg-background border-border"
                    />
                  </div>

                  {/* Token / Chave (blindado contra autofill do navegador) */}
                  <div className="space-y-1 md:col-span-4">
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="integration-credential"
                        className="text-[11px] font-semibold text-foreground truncate"
                      >
                        {selectedPlatform.credentialLabel}
                      </Label>
                      {selectedRecord?.credentialConfigured && (
                        <span className="text-[10px] font-mono font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                          Salva ({selectedRecord.credentialPreview || "••••"})
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        id="integration-credential"
                        name={`megadesk_integration_api_token_${selectedPlatform.id}`}
                        data-testid="integration-modal-credential"
                        type="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        value={draft.credential}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, credential: e.target.value }))
                        }
                        placeholder={
                          selectedRecord?.credentialConfigured
                            ? "Manter chave atual ou digitar nova"
                            : selectedPlatform.credentialPlaceholder
                        }
                        style={
                          !showCredential
                            ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                            : undefined
                        }
                        className="h-9 text-xs rounded-xl pr-9 bg-background border-border font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCredential((prev) => !prev)}
                        aria-label={showCredential ? "Ocultar credencial" : "Mostrar credencial"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {showCredential ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 md:col-span-3">
                    <Label
                      htmlFor="integration-notes"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      Observação (opcional)
                    </Label>
                    <Input
                      id="integration-notes"
                      name={`megadesk_integration_notes_${selectedPlatform.id}`}
                      type="text"
                      autoComplete="off"
                      value={draft.notes}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, notes: e.target.value }))
                      }
                      placeholder="Ex.: Conta principal"
                      className="h-9 text-xs rounded-xl bg-background border-border"
                    />
                  </div>
                </div>
              )}

              {/* Feedback curto direto + botões Testar, Sincronizar e Salvar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-border/60">
                <div className="min-w-0 flex-1">
                  {inlineFeedback ? (
                    <div
                      role="status"
                      data-testid="integration-inline-feedback"
                      className={cn(
                        "inline-flex items-center gap-1.5 text-xs font-medium",
                        inlineFeedback.status === "success"
                          ? "text-emerald-700 dark:text-emerald-300"
                          : inlineFeedback.status === "error"
                            ? "text-rose-700 dark:text-rose-300"
                            : "text-amber-700 dark:text-amber-300"
                      )}
                    >
                      {inlineFeedback.status === "success" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : inlineFeedback.status === "error" ? (
                        <XCircle className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">{inlineFeedback.message}</span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="truncate">
                        {selectedRecord?.statusMessage || "Opcional — configure apenas se utilizar este canal."}
                      </span>
                      {selectedLastUpdateLabel && (
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <Clock className="h-3 w-3" />
                          Atualizado em {selectedLastUpdateLabel}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-modal-test-btn"
                    onClick={() => void handleTestConnection()}
                    disabled={isTestingConnection || !activeClientId}
                    className="h-8 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
                  >
                    {isTestingConnection ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5 text-blue-500" />
                    )}
                    <span>{isTestingConnection ? "Testando..." : "Testar"}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-modal-sync-btn"
                    onClick={() => void handleSyncBarNow()}
                    disabled={
                      syncingProviderId === selectedPlatform.id || isSaving || !activeClientId
                    }
                    className="h-8 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
                  >
                    {syncingProviderId === selectedPlatform.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3 text-emerald-500" />
                    )}
                    <span>Sincronizar</span>
                  </Button>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSaving || !activeClientId}
                    data-testid="integration-modal-save-btn"
                    className="h-8 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl gap-1.5 cursor-pointer"
                  >
                    {isSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>Salvar</span>
                  </Button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default AdminIntegrationsTab;
