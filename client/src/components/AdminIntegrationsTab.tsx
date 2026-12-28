import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  History,
  Info,
  ListChecks,
  Loader2,
  MessageCircle,
  Play,
  Plug,
  Receipt,
  RefreshCw,
  Save,
  Search,
  Share2,
  ShoppingBag,
  Store,
  Trash2,
  UtensilsCrossed,
  Webhook,
  XCircle,
  Zap,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  ADMIN_INTEGRATION_CATALOG,
  INTEGRATION_CATALOG_BY_ID,
  INTEGRATION_CATEGORIES,
  createDefaultTenantIntegrations,
  filterAdminIntegrations,
  formatIntegrationDateTime,
  formatIntegrationJobStatusLabel,
  formatIntegrationSyncActionLabel,
  isProductPublicationChannelId,
  normalizeClientWebsiteSyncConfig,
  summarizeTenantIntegrations,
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

function getPlatformIcon(platformId: IntegrationPlatformId) {
  switch (platformId) {
    case "ifood":
    case "99food":
      return UtensilsCrossed;
    case "mercado_livre":
    case "shopee":
    case "amazon":
      return ShoppingBag;
    case "bling":
      return Store;
    case "fiscal_gateway":
      return Receipt;
    case "mercado_pago":
      return CreditCard;
    case "client_website":
      return Globe;
    case "google_sheets":
      return FileSpreadsheet;
    case "webhook_http":
      return Webhook;
    case "whatsapp_api":
      return MessageCircle;
    case "meta_social":
      return Share2;
    default:
      return Plug;
  }
}

export function getIntegrationStatusLabel(status: IntegrationConnectionStatus): string {
  if (status === "active") return "Conexão ativa";
  if (status === "attention") return "Atenção";
  return "Sem conexão";
}

function StatusLabelBadge({ status }: { status: IntegrationConnectionStatus }) {
  if (status === "active") {
    return (
      <span
        data-testid="integration-status-badge-active"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        Conexão ativa
      </span>
    );
  }
  if (status === "attention") {
    return (
      <span
        data-testid="integration-status-badge-attention"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
        Atenção
      </span>
    );
  }
  return (
    <span
      data-testid="integration-status-badge-disconnected"
      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
      Sem conexão
    </span>
  );
}

function SyncResultBadge({ status }: { status: IntegrationSyncResultStatus }) {
  if (status === "success") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Sucesso
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
        <XCircle className="h-3 w-3" />
        Erro
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
      <AlertTriangle className="h-3 w-3" />
      Atenção
    </span>
  );
}

function buildDraftFromRecord(record: TenantIntegrationRecord | undefined): IntegrationConfigDraft {
  return {
    enabled: Boolean(record?.enabled),
    identifier: record?.identifier ?? "",
    credential: "",
    notes: record?.notes ?? "",
    websiteConfig: normalizeClientWebsiteSyncConfig(record?.websiteConfig),
  };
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

  // Queries isoladas por escopo (MegaDesk Admin -> ctx.tenantId | MegaAdmin -> clientId selecionado)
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

  // Mutations (ambos escopos para manter ordem estável dos hooks)
  const tenantSaveMut = trpc.integrations?.saveConfig?.useMutation?.();
  const adminSaveMut = trpc.admin?.integrations?.saveConfig?.useMutation?.();

  const tenantToggleMut = trpc.integrations?.toggleEnabled?.useMutation?.();
  const adminToggleMut = trpc.admin?.integrations?.toggleEnabled?.useMutation?.();

  const tenantClearMut = trpc.integrations?.clearConfig?.useMutation?.();
  const adminClearMut = trpc.admin?.integrations?.clearConfig?.useMutation?.();

  const tenantTestMut = trpc.integrations?.testConnection?.useMutation?.();
  const adminTestMut = trpc.admin?.integrations?.testConnection?.useMutation?.();

  const tenantRecheckAllMut = trpc.integrations?.recheckAll?.useMutation?.();
  const adminRecheckAllMut = trpc.admin?.integrations?.recheckAll?.useMutation?.();

  const tenantEnqueueSyncMut = trpc.integrations?.enqueueSync?.useMutation?.();
  const adminEnqueueSyncMut = trpc.admin?.integrations?.enqueueSync?.useMutation?.();

  const [categoryFilter, setCategoryFilter] = useState<"all" | IntegrationCategoryId>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | IntegrationConnectionStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [historyProviderFilter, setHistoryProviderFilter] = useState<"all" | IntegrationPlatformId>("all");
  const [activityTab, setActivityTab] = useState<"history" | "queue">("history");
  const [syncingProviderId, setSyncingProviderId] = useState<IntegrationPlatformId | null>(null);
  const [togglingProviderId, setTogglingProviderId] = useState<IntegrationPlatformId | null>(null);

  const records: Record<IntegrationPlatformId, TenantIntegrationRecord> = useMemo(() => {
    const defaults = createDefaultTenantIntegrations();
    const source = initialSnapshot?.items ?? activeListQuery?.data?.items;
    if (!source) return defaults;
    return {
      ...defaults,
      ...source,
    };
  }, [initialSnapshot?.items, activeListQuery?.data?.items]);

  const queueJobs: IntegrationSyncJobRecord[] = useMemo(() => {
    if (initialSnapshot?.queue) return initialSnapshot.queue;
    return activeListQuery?.data?.queue ?? [];
  }, [initialSnapshot?.queue, activeListQuery?.data?.queue]);

  const historyEntries: IntegrationSyncHistoryRecord[] = useMemo(() => {
    if (initialSnapshot?.history) return initialSnapshot.history;
    return activeListQuery?.data?.history ?? [];
  }, [initialSnapshot?.history, activeListQuery?.data?.history]);

  const [selectedPlatformId, setSelectedPlatformId] =
    useState<IntegrationPlatformId>("client_website");
  const [draft, setDraft] = useState<IntegrationConfigDraft>(() =>
    buildDraftFromRecord(records["client_website"])
  );
  const [showCredential, setShowCredential] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    status: IntegrationSyncResultStatus;
    message: string;
  } | null>(null);

  const selectedPlatform: IntegrationPlatformDefinition =
    INTEGRATION_CATALOG_BY_ID[selectedPlatformId] ?? ADMIN_INTEGRATION_CATALOG[0];
  const selectedRecord = records[selectedPlatform.id];

  // Sincroniza rascunho quando troca de empresa ou seleciona outro app ou quando chegam dados remotos frescos
  const selectedRecordSyncKey = `${activeClientId}::${selectedPlatform.id}::${selectedRecord?.updatedAt ?? ""}::${selectedRecord?.identifier ?? ""}::${selectedRecord?.enabled ? 1 : 0}::${selectedRecord?.websiteConfig?.syncEndpointUrl ?? ""}`;

  useEffect(() => {
    setDraft(buildDraftFromRecord(records[selectedPlatform.id]));
    setShowCredential(false);
    setTestFeedback(null);
  }, [selectedRecordSyncKey]);

  useEffect(() => {
    setHistoryProviderFilter("all");
  }, [activeClientId]);

  const summary = useMemo(() => summarizeTenantIntegrations(records), [records]);

  const visibleItems = useMemo(
    () =>
      filterAdminIntegrations({
        records,
        category: categoryFilter,
        status: statusFilter,
        search: searchQuery,
      }),
    [records, categoryFilter, statusFilter, searchQuery]
  );

  const filteredHistory = useMemo(
    () =>
      historyProviderFilter === "all"
        ? historyEntries
        : historyEntries.filter((entry) => entry.provider === historyProviderFilter),
    [historyEntries, historyProviderFilter]
  );

  const filteredQueue = useMemo(
    () =>
      historyProviderFilter === "all"
        ? queueJobs
        : queueJobs.filter((job) => job.provider === historyProviderFilter),
    [queueJobs, historyProviderFilter]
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

  const selectPlatform = (platform: IntegrationPlatformDefinition) => {
    setSelectedPlatformId(platform.id);
    setDraft(buildDraftFromRecord(records[platform.id]));
    setShowCredential(false);
    setTestFeedback(null);
  };

  const handleRefreshAllStatus = async () => {
    if (!activeClientId || isRefreshing) return;
    try {
      const result = isMegaAdmin
        ? await adminRecheckAllMut.mutateAsync({ clientId: activeClientId })
        : await tenantRecheckAllMut.mutateAsync();
      await refetchCurrentTenant();
      toast.success(
        `Status verificado: ${result.summary.active} ativa(s), ${result.summary.attention} em atenção e ${result.summary.disconnected} sem conexão.`
      );
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível verificar o status das integrações.");
    }
  };

  const handleQuickToggle = async (
    platform: IntegrationPlatformDefinition,
    nextEnabled: boolean
  ) => {
    if (!activeClientId) return;
    setTogglingProviderId(platform.id);
    try {
      const result = isMegaAdmin
        ? await adminToggleMut.mutateAsync({
            clientId: activeClientId,
            provider: platform.id,
            enabled: nextEnabled,
          })
        : await tenantToggleMut.mutateAsync({
            provider: platform.id,
            enabled: nextEnabled,
          });
      await refetchCurrentTenant();
      if (platform.id === selectedPlatform.id) {
        setDraft((prev) => ({ ...prev, enabled: nextEnabled }));
      }

      if (result.record.status === "active") {
        toast.success(`${platform.name}: conexão ativa.`);
      } else if (result.record.status === "attention") {
        toast.warning(
          `${platform.name} ativada com pendência: preencha os dados na barra de sincronia.`
        );
      } else {
        toast.info(`${platform.name}: sem conexão (desativada).`);
      }
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível alterar o status de ${platform.name}.`);
    } finally {
      setTogglingProviderId(null);
    }
  };

  const handleEnqueueSync = async (
    platform: IntegrationPlatformDefinition,
    action: "manual_sync" | "health_check" = "manual_sync"
  ) => {
    if (!activeClientId || syncingProviderId) return;
    setSyncingProviderId(platform.id);
    try {
      const result = isMegaAdmin
        ? await adminEnqueueSyncMut.mutateAsync({
            clientId: activeClientId,
            provider: platform.id,
            action,
            executeImmediately: true,
          })
        : await tenantEnqueueSyncMut.mutateAsync({
            provider: platform.id,
            action,
            executeImmediately: true,
          });
      await refetchCurrentTenant();

      const outcome = result.job.resultStatus;
      const summaryMsg =
        result.job.resultSummary || `Verificação de ${platform.name} registrada na fila.`;
      if (platform.id === selectedPlatform.id) {
        setTestFeedback({
          status: outcome ?? "warning",
          message: summaryMsg,
        });
      }
      if (outcome === "success") {
        toast.success(summaryMsg);
      } else if (outcome === "error") {
        toast.error(summaryMsg);
      } else {
        toast.warning(summaryMsg);
      }
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível enfileirar sincronização de ${platform.name}.`);
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleTestConnection = async () => {
    if (!activeClientId || isTestingConnection) return;
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        selectedPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const testPayload = {
        provider: selectedPlatform.id,
        identifier: cleanIdentifier,
        credential: draft.credential.trim() || undefined,
        enabled: draft.enabled,
        ...(normalizedWebsite ? { websiteConfig: normalizedWebsite } : {}),
        persistCheck: true,
      };
      const result = isMegaAdmin
        ? await adminTestMut.mutateAsync({ clientId: activeClientId, ...testPayload })
        : await tenantTestMut.mutateAsync(testPayload);

      setTestFeedback({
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
      toast.error(error?.message || `Erro ao testar conexão de ${selectedPlatform.name}.`);
    }
  };

  const handleSyncBarNow = async () => {
    if (!activeClientId || syncingProviderId || isSaving) return;
    setSyncingProviderId(selectedPlatform.id);
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        selectedPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const shouldEnable =
        draft.enabled ||
        (selectedPlatform.id === "client_website" &&
          Boolean(cleanIdentifier) &&
          Boolean(normalizedWebsite?.syncEndpointUrl));

      // Persiste rascunho atual (URL/endpoint/token) antes de disparar a sincronização
      const savePayload = {
        provider: selectedPlatform.id,
        enabled: shouldEnable,
        identifier: cleanIdentifier,
        credential: draft.credential.trim() || undefined,
        notes: draft.notes,
        ...(normalizedWebsite ? { websiteConfig: normalizedWebsite } : {}),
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
      setTestFeedback({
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
      toast.error(error?.message || `Não foi possível sincronizar ${selectedPlatform.name}.`);
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeClientId || isSaving) return;
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        selectedPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const payload = {
        provider: selectedPlatform.id,
        enabled: draft.enabled,
        identifier: cleanIdentifier,
        credential: draft.credential.trim() || undefined,
        notes: draft.notes,
        ...(normalizedWebsite ? { websiteConfig: normalizedWebsite } : {}),
      };
      const result = isMegaAdmin
        ? await adminSaveMut.mutateAsync({ clientId: activeClientId, ...payload })
        : await tenantSaveMut.mutateAsync(payload);
      await refetchCurrentTenant();
      setDraft((prev) => ({ ...prev, credential: "" }));
      setTestFeedback({
        status: result.record.status === "active" ? "success" : "warning",
        message: result.record.statusMessage,
      });

      if (result.record.status === "active") {
        toast.success(`${selectedPlatform.name}: conexão ativa salva.`);
      } else if (result.record.status === "attention") {
        toast.warning(`${selectedPlatform.name}: ${result.record.statusMessage}`);
      } else {
        toast.success(`Configuração de ${selectedPlatform.name} salva.`);
      }
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível salvar ${selectedPlatform.name}.`);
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
        websiteConfig: normalizeClientWebsiteSyncConfig(null),
      });
      setTestFeedback(null);
      toast.info(`Conexão de ${selectedPlatform.name} removida.`);
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível limpar ${selectedPlatform.name}.`);
    }
  };

  const SelectedIcon = getPlatformIcon(selectedPlatform.id);
  const selectedLastSyncLabel = formatIntegrationDateTime(selectedRecord?.lastSyncedAt);

  return (
    <div data-testid="admin-integrations-page" className="space-y-4 animate-fade-in">
      {/* 1. Cabeçalho compacto + busca + filtros */}
      <div className="rounded-2xl border border-border bg-card px-4 py-3.5 sm:px-5 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-400">
              <Plug className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-foreground">Integrações</h3>
                <Badge
                  className={cn(
                    "text-[11px] font-semibold",
                    summary.active > 0
                      ? "bg-emerald-500 text-white"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {summary.active > 0
                    ? `${summary.active} de ${summary.total} ativa(s)`
                    : `0 de ${summary.total} ativa(s)`}
                </Badge>
                {activeCompanyLabel && (
                  <span className="text-xs text-muted-foreground truncate">
                    · {activeCompanyLabel}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Selecione um app para configurar ou sincronizar. Produtos por canal são definidos em{" "}
                <strong className="font-semibold text-foreground">ERP &gt; Produtos</strong>.
              </p>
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

            <div className="relative w-44 sm:w-52">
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

        {/* Filtros de categoria e status em uma linha limpa */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
          <div className="flex flex-wrap items-center gap-1.5">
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

          <div className="flex flex-wrap items-center gap-1">
            {[
              { id: "all" as const, label: `Todos (${summary.total})` },
              { id: "active" as const, label: `Ativas (${summary.active})` },
              { id: "disconnected" as const, label: `Sem conexão (${summary.disconnected})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`integrations-kpi-${item.id}`}
                onClick={() => setStatusFilter(item.id)}
                className={cn(
                  "px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer",
                  statusFilter === item.id
                    ? "bg-muted text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Erro seguro de carregamento */}
      {activeListQuery?.isError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200"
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

      {/* 2. Grade compacta de apps (ícone + nome) */}
      {hasTrpcClient && activeListQuery?.isLoading && !initialSnapshot ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2 text-blue-500" />
          Carregando integrações...
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          data-testid="integrations-empty-state"
          className="rounded-2xl border border-dashed border-border bg-card/60 p-6 text-center space-y-2"
        >
          <p className="text-xs font-semibold text-foreground">
            Nenhum app encontrado para os filtros selecionados.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setCategoryFilter("all");
              setStatusFilter("all");
              setSearchQuery("");
            }}
            className="h-8 text-xs rounded-xl cursor-pointer"
          >
            Limpar filtros
          </Button>
        </div>
      ) : (
        <section aria-label="Aplicativos disponíveis">
          <div
            data-testid="integrations-grid"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5"
          >
            {visibleItems.map(({ definition, record }) => {
              const Icon = getPlatformIcon(definition.id);
              const isSelected = selectedPlatform.id === definition.id;
              return (
                <button
                  key={definition.id}
                  type="button"
                  data-testid={`integration-card-${definition.id}`}
                  aria-pressed={isSelected}
                  onClick={() => selectPlatform(definition)}
                  className={cn(
                    "group flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer",
                    isSelected
                      ? "border-blue-500 bg-blue-50/70 dark:border-blue-500/80 dark:bg-blue-950/35 ring-2 ring-blue-500/20 shadow-xs"
                      : "border-border bg-card hover:border-foreground/25 hover:bg-muted/35"
                  )}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                        definition.accentClass
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="truncate text-xs font-semibold text-foreground">
                      {definition.name}
                    </span>
                  </span>
                  <span
                    aria-label={getIntegrationStatusLabel(record.status)}
                    title={getIntegrationStatusLabel(record.status)}
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      record.status === "active"
                        ? "bg-emerald-500"
                        : record.status === "attention"
                          ? "bg-amber-500"
                          : "bg-slate-300 dark:bg-slate-600"
                    )}
                  />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Faixa horizontal de sincronia e configuração (SEM barra de rolagem) */}
      <section
        data-testid="integration-sync-bar"
        aria-label={`Configurar ${selectedPlatform.name}`}
        className="rounded-2xl border border-border bg-card p-4 sm:px-5 shadow-xs space-y-3.5"
      >
        {/* Linha superior da faixa: App selecionado + status + toggle + limpar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/70">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                selectedPlatform.accentClass
              )}
            >
              <SelectedIcon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-foreground">
                  {selectedPlatform.name}
                </h4>
                <StatusLabelBadge status={selectedRecord?.status ?? "disconnected"} />
                {isProductPublicationChannelId(selectedPlatform.id) && (
                  <span
                    data-testid="integration-modal-products-origin-note"
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <Info className="h-3 w-3 text-blue-500" />
                    <strong className="font-semibold text-foreground tabular-nums">
                      {selectedRecord?.publishedProductsCount ?? 0}
                    </strong>{" "}
                    produto(s) marcado(s) em ERP &gt; Produtos
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <Switch
                variant="status"
                checked={draft.enabled}
                onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, enabled: checked }))}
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

        {/* Formulário horizontal direto (sem scroll interno e blindado contra autofill) */}
        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          autoComplete="off"
          className="space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            {/* Campo 1: Identificador / URL */}
            <div
              className={cn(
                "space-y-1",
                selectedPlatform.id === "client_website" ? "md:col-span-4" : "md:col-span-5"
              )}
            >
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
                onChange={(e) => setDraft((prev) => ({ ...prev, identifier: e.target.value }))}
                placeholder={selectedPlatform.identifierPlaceholder}
                className="h-9 text-xs rounded-xl bg-background border-border"
              />
            </div>

            {/* Campo 2: Endpoint (para Site do Cliente) OU Token/Chave */}
            {selectedPlatform.id === "client_website" && (
              <div className="space-y-1 md:col-span-4">
                <Label
                  htmlFor="integration-website-endpoint"
                  className="text-[11px] font-semibold text-foreground"
                >
                  Endpoint / Webhook de Sincronização
                </Label>
                <Input
                  id="integration-website-endpoint"
                  name="megadesk_integration_sync_endpoint_url"
                  data-testid="integration-modal-website-endpoint"
                  type="url"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  value={draft.websiteConfig.syncEndpointUrl}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      websiteConfig: {
                        ...prev.websiteConfig,
                        syncEndpointUrl: e.target.value,
                      },
                    }))
                  }
                  placeholder="https://suaempresa.com.br/api/integrations/megadesk/catalog"
                  className="h-9 text-xs rounded-xl bg-background border-border font-mono"
                />
              </div>
            )}

            {/* Campo Token / Chave (blindado contra autofill do navegador) */}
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
                  onChange={(e) => setDraft((prev) => ({ ...prev, credential: e.target.value }))}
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
                  {showCredential ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {/* Observação compacta em linha única para apps sem endpoint separado */}
            {selectedPlatform.id !== "client_website" && (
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
                  onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Ex.: Conta matriz"
                  className="h-9 text-xs rounded-xl bg-background border-border"
                />
              </div>
            )}
          </div>

          {/* Linha de status inline + ações horizontais diretas */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-border/60">
            <div className="min-w-0 flex-1">
              {testFeedback ? (
                <div
                  role="status"
                  data-testid="integration-modal-test-feedback"
                  className={cn(
                    "inline-flex items-center gap-1.5 text-xs font-medium",
                    testFeedback.status === "success"
                      ? "text-emerald-700 dark:text-emerald-300"
                      : testFeedback.status === "error"
                        ? "text-rose-700 dark:text-rose-300"
                        : "text-amber-700 dark:text-amber-300"
                  )}
                >
                  {testFeedback.status === "success" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : testFeedback.status === "error" ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{testFeedback.message}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span className="truncate">
                    {selectedRecord?.statusMessage || "Nenhuma conexão configurada."}
                  </span>
                  {selectedLastSyncLabel && (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 shrink-0">
                      <Clock className="h-3 w-3" />
                      Última sincronia: {selectedLastSyncLabel}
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
                disabled={syncingProviderId === selectedPlatform.id || isSaving || !activeClientId}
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

      {/* 4. Lista limpa de apps e status (App — Conexão ativa / Sem conexão) */}
      {visibleItems.length > 0 && (
        <section
          data-testid="integrations-status-list"
          aria-label="Status das integrações"
          className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-muted/25">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Status dos Aplicativos
            </h4>
            <span className="text-[11px] text-muted-foreground">
              Clique em um app para editar acima
            </span>
          </div>

          <div className="divide-y divide-border">
            {visibleItems.map(({ definition, record }) => {
              const Icon = getPlatformIcon(definition.id);
              const isSelected = selectedPlatform.id === definition.id;
              const isSyncingThis = syncingProviderId === definition.id;
              const isTogglingThis = togglingProviderId === definition.id;
              const statusLabel = getIntegrationStatusLabel(record.status);

              return (
                <div
                  key={definition.id}
                  data-testid={`integration-status-row-${definition.id}`}
                  onClick={() => selectPlatform(definition)}
                  className={cn(
                    "flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors cursor-pointer",
                    isSelected
                      ? "bg-blue-50/55 dark:bg-blue-950/25"
                      : "hover:bg-muted/35"
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border",
                        definition.accentClass
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-foreground">
                        {definition.name}
                      </span>
                      <span className="text-muted-foreground/60" aria-hidden="true">
                        —
                      </span>
                      <span
                        className={cn(
                          "font-medium",
                          record.status === "active"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : record.status === "attention"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-muted-foreground"
                        )}
                      >
                        {statusLabel}
                      </span>
                      {record.identifier && (
                        <span className="hidden md:inline font-mono text-[11px] text-muted-foreground truncate max-w-[240px]">
                          · {record.identifier}
                        </span>
                      )}
                      {record.credentialConfigured && (
                        <span className="hidden lg:inline font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                          Chave {record.credentialPreview || "••••"}
                        </span>
                      )}
                      {isProductPublicationChannelId(definition.id) && (
                        <span
                          data-testid={`integration-channel-products-count-${definition.id}`}
                          className="hidden xl:inline text-[10px] text-muted-foreground"
                        >
                          · {record.publishedProductsCount ?? 0} produto(s) no ERP
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Switch
                      variant="status"
                      checked={record.enabled}
                      disabled={isTogglingThis}
                      onCheckedChange={(checked) => void handleQuickToggle(definition, checked)}
                      aria-label={`Ativar ou desativar ${definition.name}`}
                      data-testid={`integration-toggle-${definition.id}`}
                    />

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid={`integration-sync-${definition.id}`}
                      disabled={isSyncingThis || !activeClientId}
                      onClick={() => void handleEnqueueSync(definition, "manual_sync")}
                      title={`Sincronizar ${definition.name}`}
                      className="h-7 px-2 rounded-lg text-[11px] font-semibold gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {isSyncingThis ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}
                      <span className="hidden sm:inline">Sincronizar</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Painel compacto de Fila & Histórico de Sincronização */}
      <section
        data-testid="integrations-sync-activity-panel"
        className="rounded-2xl border border-border bg-card p-4 sm:px-5 shadow-xs space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-blue-500" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
              Fila &amp; Histórico de Sincronização
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                data-testid="integrations-activity-tab-history"
                onClick={() => setActivityTab("history")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                  activityTab === "history"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <History className="h-3 w-3" />
                <span>Histórico ({filteredHistory.length})</span>
              </button>
              <button
                type="button"
                data-testid="integrations-activity-tab-queue"
                onClick={() => setActivityTab("queue")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                  activityTab === "queue"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <ListChecks className="h-3 w-3" />
                <span>Fila ({filteredQueue.length})</span>
              </button>
            </div>

            <Select
              value={historyProviderFilter}
              onValueChange={(value) =>
                setHistoryProviderFilter(value as "all" | IntegrationPlatformId)
              }
            >
              <SelectTrigger
                data-testid="integrations-history-provider-filter"
                aria-label="Filtrar histórico por plataforma"
                className="h-7 w-[165px] rounded-lg text-[11px] bg-background border-border"
              >
                <SelectValue placeholder="Todas as plataformas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  Todas as plataformas
                </SelectItem>
                {ADMIN_INTEGRATION_CATALOG.map((item) => (
                  <SelectItem key={item.id} value={item.id} className="text-xs">
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {activityTab === "history" ? (
          filteredHistory.length === 0 ? (
            <div
              data-testid="integrations-history-empty"
              className="rounded-xl border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground"
            >
              Nenhum evento de sincronização registrado ainda para esta empresa.
            </div>
          ) : (
            <div
              data-testid="integrations-history-list"
              className="divide-y divide-border rounded-xl border border-border overflow-hidden"
            >
              {filteredHistory.slice(0, 8).map((entry) => {
                const platformName =
                  INTEGRATION_CATALOG_BY_ID[entry.provider]?.name ?? entry.provider;
                return (
                  <div
                    key={entry.eventId}
                    data-testid="integrations-history-row"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-card px-3.5 py-2.5 text-xs hover:bg-muted/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">{platformName}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {formatIntegrationSyncActionLabel(entry.action)}
                        </span>
                        <SyncResultBadge status={entry.status} />
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        {entry.summary}
                      </p>
                    </div>
                    <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">
                        {formatIntegrationDateTime(entry.createdAt) ?? "Agora"}
                      </span>
                      {entry.triggeredBy && (
                        <span className="truncate max-w-[150px] text-[10px]">
                          {entry.triggeredBy}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredQueue.length === 0 ? (
          <div
            data-testid="integrations-queue-empty"
            className="rounded-xl border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground"
          >
            Nenhum job na fila ainda. Use &ldquo;Sincronizar&rdquo; para executar uma sincronização.
          </div>
        ) : (
          <div
            data-testid="integrations-queue-list"
            className="divide-y divide-border rounded-xl border border-border overflow-hidden"
          >
            {filteredQueue.slice(0, 8).map((job) => {
              const platformName =
                INTEGRATION_CATALOG_BY_ID[job.provider]?.name ?? job.provider;
              return (
                <div
                  key={job.jobId}
                  data-testid="integrations-queue-row"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-card px-3.5 py-2.5 text-xs hover:bg-muted/30 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{platformName}</span>
                      <Badge variant="outline" className="text-[10px] font-semibold">
                        {formatIntegrationJobStatusLabel(job.status)}
                      </Badge>
                      {job.resultStatus && <SyncResultBadge status={job.resultStatus} />}
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      {job.resultSummary || "Aguardando processamento na fila segura."}
                    </p>
                  </div>
                  <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">
                      {formatIntegrationDateTime(job.finishedAt || job.createdAt) ?? "Agora"}
                    </span>
                    <span className="text-[10px]">
                      Tentativas: {job.attempts}/{job.maxAttempts}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default AdminIntegrationsTab;
