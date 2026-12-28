import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Globe,
  History,
  Info,
  ListChecks,
  Loader2,
  Play,
  Plug,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Trash2,
  UtensilsCrossed,
  WifiOff,
  XCircle,
  Zap,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  normalizeClientWebsiteSyncConfig,
  summarizeTenantIntegrations,
  type ClientWebsiteCatalogItem,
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
    case "client_website":
      return Globe;
    case "meta_social":
      return Share2;
    default:
      return Plug;
  }
}

function formatCheckTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function StatusPill({ status }: { status: IntegrationConnectionStatus }) {
  if (status === "active") {
    return (
      <span
        data-testid="integration-status-badge-active"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
        Ativo
      </span>
    );
  }
  if (status === "attention") {
    return (
      <span
        data-testid="integration-status-badge-attention"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
        Atenção
      </span>
    );
  }
  return (
    <span
      data-testid="integration-status-badge-disconnected"
      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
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

  // Mutations (ambos escopos para manter regras dos hooks estáveis)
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

  // Modal de configuração por plataforma
  const [editingPlatform, setEditingPlatform] = useState<IntegrationPlatformDefinition | null>(null);
  const [draft, setDraft] = useState<IntegrationConfigDraft>({
    enabled: false,
    identifier: "",
    credential: "",
    notes: "",
    websiteConfig: normalizeClientWebsiteSyncConfig(null),
  });
  const [showCredential, setShowCredential] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    status: IntegrationSyncResultStatus;
    message: string;
  } | null>(null);

  const isWebsiteModalOpen = editingPlatform?.id === "client_website";
  const tenantCatalogPreviewQuery = trpc.integrations?.listWebsiteCatalogPreview?.useQuery?.(
    undefined,
    {
      enabled: !isMegaAdmin && isWebsiteModalOpen && Boolean(activeClientId) && !initialSnapshot,
      staleTime: 30_000,
    }
  );
  const adminCatalogPreviewQuery = trpc.admin?.integrations?.listWebsiteCatalogPreview?.useQuery?.(
    { clientId: activeClientId },
    {
      enabled: isMegaAdmin && isWebsiteModalOpen && Boolean(activeClientId) && !initialSnapshot,
      staleTime: 30_000,
    }
  );
  const websiteCatalogItems: ClientWebsiteCatalogItem[] = useMemo(() => {
    const query = isMegaAdmin ? adminCatalogPreviewQuery : tenantCatalogPreviewQuery;
    return Array.isArray(query?.data) ? query.data : [];
  }, [isMegaAdmin, adminCatalogPreviewQuery?.data, tenantCatalogPreviewQuery?.data]);
  const isLoadingWebsiteCatalog = Boolean(
    isMegaAdmin ? adminCatalogPreviewQuery?.isLoading : tenantCatalogPreviewQuery?.isLoading
  );

  useEffect(() => {
    setEditingPlatform(null);
    setTestFeedback(null);
    setHistoryProviderFilter("all");
  }, [activeClientId]);

  const records: Record<IntegrationPlatformId, TenantIntegrationRecord> = useMemo(() => {
    if (initialSnapshot?.items) return initialSnapshot.items;
    if (activeListQuery?.data?.items) return activeListQuery.data.items;
    return createDefaultTenantIntegrations();
  }, [initialSnapshot?.items, activeListQuery?.data?.items]);

  const queueJobs: IntegrationSyncJobRecord[] = useMemo(() => {
    if (initialSnapshot?.queue) return initialSnapshot.queue;
    return activeListQuery?.data?.queue ?? [];
  }, [initialSnapshot?.queue, activeListQuery?.data?.queue]);

  const historyEntries: IntegrationSyncHistoryRecord[] = useMemo(() => {
    if (initialSnapshot?.history) return initialSnapshot.history;
    return activeListQuery?.data?.history ?? [];
  }, [initialSnapshot?.history, activeListQuery?.data?.history]);

  const lastGlobalCheckAt =
    initialSnapshot?.checkedAt ?? activeListQuery?.data?.checkedAt ?? null;

  const summary = useMemo(() => summarizeTenantIntegrations(records), [records]);
  const pendingQueueJobsCount = useMemo(
    () => queueJobs.filter((job) => job.status === "pending" || job.status === "running").length,
    [queueJobs]
  );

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

  const editingPlatformHistory = useMemo(
    () =>
      editingPlatform
        ? historyEntries.filter((entry) => entry.provider === editingPlatform.id).slice(0, 5)
        : [],
    [editingPlatform, historyEntries]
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

      if (result.record.status === "active") {
        toast.success(`${platform.name} marcada como Ativa.`);
      } else if (result.record.status === "attention") {
        toast.warning(
          `${platform.name} habilitada com Atenção: abra "Configurar" para preencher identificador e credencial.`
        );
      } else {
        toast.info(`${platform.name} desativada (Sem conexão).`);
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

  const openConfigModal = (platform: IntegrationPlatformDefinition) => {
    const current = records[platform.id];
    setEditingPlatform(platform);
    setDraft({
      enabled: current.enabled,
      identifier: current.identifier,
      credential: "",
      notes: current.notes,
      websiteConfig: normalizeClientWebsiteSyncConfig(current.websiteConfig),
    });
    setShowCredential(false);
    setTestFeedback(null);
  };

  const handleTestConnection = async () => {
    if (!editingPlatform || !activeClientId || isTestingConnection) return;
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        editingPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const payload = {
        provider: editingPlatform.id,
        identifier: cleanIdentifier,
        credential: draft.credential.trim() || undefined,
        enabled: true,
        ...(normalizedWebsite ? { websiteConfig: normalizedWebsite } : {}),
        persistCheck: false,
      };
      const result = isMegaAdmin
        ? await adminTestMut.mutateAsync({ clientId: activeClientId, ...payload })
        : await tenantTestMut.mutateAsync(payload);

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
      toast.error(error?.message || `Erro ao testar conexão de ${editingPlatform.name}.`);
    }
  };

  const handleModalSyncNow = async () => {
    if (!editingPlatform || !activeClientId || syncingProviderId || isSaving) return;
    setSyncingProviderId(editingPlatform.id);
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        editingPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const shouldEnable =
        draft.enabled ||
        (editingPlatform.id === "client_website" &&
          Boolean(cleanIdentifier) &&
          Boolean(normalizedWebsite?.syncEndpointUrl));

      // Garante que o endpoint/identificador preenchido no modal seja persistido antes de sincronizar
      const savePayload = {
        provider: editingPlatform.id,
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
            provider: editingPlatform.id,
            action: "manual_sync",
            executeImmediately: true,
          })
        : await tenantEnqueueSyncMut.mutateAsync({
            provider: editingPlatform.id,
            action: "manual_sync",
            executeImmediately: true,
          });
      await refetchCurrentTenant();

      const outcome = result.job.resultStatus ?? "warning";
      const summaryMsg =
        result.job.resultSummary || `Verificação de ${editingPlatform.name} registrada na fila.`;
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
      toast.error(error?.message || `Não foi possível sincronizar ${editingPlatform.name}.`);
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPlatform || !activeClientId || isSaving) return;
    try {
      const cleanIdentifier = draft.identifier.trim();
      const normalizedWebsite =
        editingPlatform.id === "client_website"
          ? normalizeClientWebsiteSyncConfig(draft.websiteConfig, cleanIdentifier)
          : undefined;
      const payload = {
        provider: editingPlatform.id,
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
      setEditingPlatform(null);
      setTestFeedback(null);

      if (result.record.status === "active") {
        toast.success(
          `${editingPlatform.name} salva como Ativa e pronta para sincronização.`
        );
      } else if (result.record.status === "attention") {
        toast.warning(
          `${editingPlatform.name} salva em Atenção: ${result.record.statusMessage}`
        );
      } else {
        toast.success(`Configuração de ${editingPlatform.name} salva.`);
      }
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível salvar ${editingPlatform.name}.`);
    }
  };

  const handleClearConfig = async () => {
    if (!editingPlatform || !activeClientId || isClearing) return;
    try {
      if (isMegaAdmin) {
        await adminClearMut.mutateAsync({
          clientId: activeClientId,
          provider: editingPlatform.id,
        });
      } else {
        await tenantClearMut.mutateAsync({ provider: editingPlatform.id });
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
      toast.info(`Credenciais e vínculo de ${editingPlatform.name} removidos.`);
    } catch (error: any) {
      toast.error(error?.message || `Não foi possível limpar ${editingPlatform.name}.`);
    }
  };

  const formattedLastGlobalCheck = formatCheckTime(lastGlobalCheckAt);

  return (
    <div data-testid="admin-integrations-page" className="space-y-6 animate-fade-in">
      {/* Cabeçalho Principal estilo Conexão WhatsApp */}
      <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={cn(
                "w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 border",
                summary.active > 0
                  ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                  : summary.attention > 0
                    ? "bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
              )}
            >
              <Plug className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-foreground">
                  Central de Integrações
                </h3>
                <Badge
                  className={cn(
                    "text-[11px] font-semibold",
                    summary.active > 0
                      ? "bg-emerald-500 text-white"
                      : summary.attention > 0
                        ? "bg-amber-500 text-white"
                        : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  )}
                >
                  {summary.active > 0
                    ? `${summary.active} de ${summary.total} ativa(s)`
                    : summary.attention > 0
                      ? `${summary.attention} em atenção`
                      : "Nenhuma ativa"}
                </Badge>
                {pendingQueueJobsCount > 0 && (
                  <Badge
                    variant="outline"
                    className="text-[11px] font-semibold border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-300"
                  >
                    {pendingQueueJobsCount} na fila
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                Gerencie credenciais criptografadas, testes de conexão e fila de sincronização
                {activeCompanyLabel ? ` (${activeCompanyLabel})` : ""}.
                {formattedLastGlobalCheck ? ` Última verificação às ${formattedLastGlobalCheck}.` : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {tenantOptions.length > 0 && (
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-muted-foreground hidden sm:block" />
                <Select value={activeClientId} onValueChange={setSelectedClientId}>
                  <SelectTrigger
                    data-testid="integrations-tenant-selector"
                    aria-label="Selecionar cliente"
                    className="h-9 w-[220px] rounded-xl text-xs bg-background border-border"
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

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="integrations-refresh-status-btn"
              onClick={() => void handleRefreshAllStatus()}
              disabled={isRefreshing || !activeClientId}
              className="h-9 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", isRefreshing && "animate-spin")} />
              <span>{isRefreshing ? "Verificando..." : "Atualizar / Verificar status"}</span>
            </Button>
          </div>
        </div>

        {/* Faixa de Resumo / KPIs Clicáveis */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              id: "all" as const,
              label: "Plataformas disponíveis",
              value: summary.total,
              icon: Plug,
              tone: "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border-blue-200/70 dark:border-blue-800/60",
              activeRing: "ring-2 ring-blue-500/40 border-blue-400 dark:border-blue-600",
            },
            {
              id: "active" as const,
              label: "Ativas",
              value: summary.active,
              icon: CheckCircle2,
              tone: "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200/70 dark:border-emerald-800/60",
              activeRing: "ring-2 ring-emerald-500/40 border-emerald-400 dark:border-emerald-600",
            },
            {
              id: "attention" as const,
              label: "Atenção",
              value: summary.attention,
              icon: AlertTriangle,
              tone: "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200/70 dark:border-amber-800/60",
              activeRing: "ring-2 ring-amber-500/40 border-amber-400 dark:border-amber-600",
            },
            {
              id: "disconnected" as const,
              label: "Sem conexão",
              value: summary.disconnected,
              icon: WifiOff,
              tone: "text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700",
              activeRing: "ring-2 ring-slate-400/40 border-slate-400 dark:border-slate-500",
            },
          ].map((kpi) => {
            const Icon = kpi.icon;
            const isSelected = statusFilter === kpi.id;
            return (
              <button
                key={kpi.id}
                type="button"
                data-testid={`integrations-kpi-${kpi.id}`}
                onClick={() => setStatusFilter(kpi.id)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3.5 text-left transition-all hover:bg-muted/40 cursor-pointer",
                  isSelected && kpi.activeRing
                )}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-muted-foreground truncate">
                    {kpi.label}
                  </p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-foreground">
                    {kpi.value}
                  </p>
                </div>
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    kpi.tone
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </button>
            );
          })}
        </div>

        {/* Erro seguro de carregamento, caso ocorra */}
        {activeListQuery?.isError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200"
          >
            <span>
              Não foi possível carregar os dados mais recentes das integrações. Tente atualizar novamente.
            </span>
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

        {/* Nota informativa discreta da etapa */}
        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-blue-500 dark:text-blue-400" />
          <span>
            As configurações, credenciais criptografadas, testes de conexão e a fila de sincronização já estão ativos por empresa. Os conectores específicos de cada plataforma externa serão liberados na próxima etapa.
          </span>
        </div>
      </div>

      {/* Barra de Busca e Filtros por Categoria */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {INTEGRATION_CATEGORIES.map((category) => {
            const isActive = categoryFilter === category.id;
            return (
              <button
                key={category.id}
                type="button"
                data-testid={`integrations-category-${category.id}`}
                onClick={() => setCategoryFilter(category.id)}
                className={cn(
                  "px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer",
                  isActive
                    ? "bg-blue-600 text-white border-blue-600 shadow-xs"
                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/50"
                )}
              >
                {category.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            data-testid="integrations-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar plataforma ou categoria..."
            className="h-9 pl-9 rounded-xl text-xs bg-card border-border"
          />
        </div>
      </div>

      {/* Estado de carregamento inicial */}
      {hasTrpcClient && activeListQuery?.isLoading && !initialSnapshot ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center text-xs text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2 text-blue-500" />
          Carregando integrações da empresa...
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          data-testid="integrations-empty-state"
          className="rounded-2xl border border-dashed border-border bg-card/60 p-10 text-center space-y-3"
        >
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <Search className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">
              Nenhuma plataforma encontrada para os filtros atuais
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Limpe a busca ou altere o filtro de categoria e status para ver todas as integrações.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setCategoryFilter("all");
              setStatusFilter("all");
              setSearchQuery("");
            }}
            className="text-xs rounded-xl cursor-pointer"
          >
            Mostrar todas as integrações
          </Button>
        </div>
      ) : (
        <div
          data-testid="integrations-grid"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
        >
          {visibleItems.map(({ definition, record }) => {
            const Icon = getPlatformIcon(definition.id);
            const checkedLabel = formatIntegrationDateTime(record.lastCheckedAt);
            const syncedLabel = formatIntegrationDateTime(record.lastSyncedAt);
            const isSyncingThis = syncingProviderId === definition.id;
            const isTogglingThis = togglingProviderId === definition.id;
            return (
              <article
                key={definition.id}
                data-testid={`integration-card-${definition.id}`}
                className={cn(
                  "flex flex-col justify-between rounded-2xl border bg-card p-5 shadow-xs transition-all hover:shadow-sm",
                  record.status === "active"
                    ? "border-emerald-500/35 dark:border-emerald-500/30"
                    : record.status === "attention"
                      ? "border-amber-500/35 dark:border-amber-500/30"
                      : "border-border"
                )}
              >
                <div className="space-y-3.5">
                  {/* Topo do Card: Ícone + Nome + Badge de Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border",
                          definition.accentClass
                        )}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-foreground truncate">
                          {definition.name}
                        </h4>
                        <p className="text-[11px] font-medium text-muted-foreground truncate">
                          {definition.categoryLabel}
                        </p>
                      </div>
                    </div>
                    <StatusPill status={record.status} />
                  </div>

                  {/* Descrição */}
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {definition.description}
                  </p>

                  {/* Resumo de estado atual / credencial / última verificação e sync */}
                  <div className="rounded-xl border border-border/70 bg-muted/25 px-3 py-2.5 space-y-1.5">
                    <p className="text-[11px] font-medium text-foreground/90 leading-snug">
                      {record.statusMessage}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
                      <span className="truncate font-mono">
                        {record.identifier
                          ? `${definition.id === "client_website" ? "Site" : "Conta"}: ${record.identifier}`
                          : "Sem identificador salvo"}
                      </span>
                      {record.credentialConfigured && (
                        <span className="shrink-0 font-mono text-emerald-600 dark:text-emerald-400">
                          Chave {record.credentialPreview || "••••"}
                        </span>
                      )}
                    </div>
                    {definition.id === "client_website" && (
                      <div className="text-[10px] text-muted-foreground truncate font-mono">
                        {record.websiteConfig?.syncEndpointUrl
                          ? `Endpoint: ${record.websiteConfig.syncEndpointUrl}`
                          : "Endpoint de sincronização: não configurado"}
                      </div>
                    )}
                    {(checkedLabel || syncedLabel) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground pt-0.5 border-t border-border/50">
                        {checkedLabel && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-2.5 w-2.5" />
                            Verificado {checkedLabel}
                          </span>
                        )}
                        {syncedLabel && (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            Sync {syncedLabel}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Rodapé do Card: Toggle Rápido + Sincronizar + Configurar */}
                <div className="mt-4 pt-3.5 border-t border-border/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Switch
                      variant="status"
                      checked={record.enabled}
                      disabled={isTogglingThis}
                      onCheckedChange={(checked) => void handleQuickToggle(definition, checked)}
                      aria-label={`Ativar ou desativar ${definition.name}`}
                      data-testid={`integration-toggle-${definition.id}`}
                    />
                    <span
                      className={cn(
                        "text-[11px] font-semibold",
                        record.enabled
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      )}
                    >
                      {record.enabled ? "Ativado" : "Desativado"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid={`integration-sync-${definition.id}`}
                      disabled={isSyncingThis || !activeClientId}
                      onClick={() => void handleEnqueueSync(definition, "manual_sync")}
                      title={`Sincronizar / verificar ${definition.name}`}
                      className="h-8 px-2.5 rounded-xl text-xs font-semibold gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {isSyncingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}
                      <span className="hidden sm:inline">Sincronizar</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`integration-configure-${definition.id}`}
                      onClick={() => openConfigModal(definition)}
                      className="h-8 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span>Configurar</span>
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Painel de Fila & Histórico de Sincronização */}
      <section
        data-testid="integrations-sync-activity-panel"
        className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
              <History className="h-4 w-4 text-blue-500" />
              Fila &amp; Histórico de Sincronização
            </h4>
            <p className="text-xs text-muted-foreground mt-0.5">
              Acompanhamento isolado por empresa de testes de conexão, alterações e execuções na fila.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                data-testid="integrations-activity-tab-history"
                onClick={() => setActivityTab("history")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer",
                  activityTab === "history"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <History className="h-3.5 w-3.5" />
                <span>Histórico ({filteredHistory.length})</span>
              </button>
              <button
                type="button"
                data-testid="integrations-activity-tab-queue"
                onClick={() => setActivityTab("queue")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer",
                  activityTab === "queue"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <ListChecks className="h-3.5 w-3.5" />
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
                className="h-8 w-[180px] rounded-xl text-xs bg-background border-border"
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
              className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground"
            >
              Nenhum evento de sincronização ou verificação registrado ainda para esta empresa.
            </div>
          ) : (
            <div
              data-testid="integrations-history-list"
              className="divide-y divide-border rounded-xl border border-border overflow-hidden"
            >
              {filteredHistory.slice(0, 12).map((entry) => {
                const platformName =
                  INTEGRATION_CATALOG_BY_ID[entry.provider]?.name ?? entry.provider;
                return (
                  <div
                    key={entry.eventId}
                    data-testid="integrations-history-row"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-card px-4 py-3 text-xs hover:bg-muted/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-foreground">{platformName}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {formatIntegrationSyncActionLabel(entry.action)}
                        </span>
                        <SyncResultBadge status={entry.status} />
                      </div>
                      <p className="text-xs text-muted-foreground leading-snug">
                        {entry.summary}
                      </p>
                    </div>
                    <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">
                        {formatIntegrationDateTime(entry.createdAt) ?? "Agora"}
                      </span>
                      {entry.triggeredBy && (
                        <span className="truncate max-w-[160px] text-[10px]">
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
            className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground"
          >
            Nenhum job enfileirado ainda. Use o botão &ldquo;Sincronizar&rdquo; em qualquer plataforma para enfileirar uma verificação segura.
          </div>
        ) : (
          <div
            data-testid="integrations-queue-list"
            className="divide-y divide-border rounded-xl border border-border overflow-hidden"
          >
            {filteredQueue.slice(0, 12).map((job) => {
              const platformName =
                INTEGRATION_CATALOG_BY_ID[job.provider]?.name ?? job.provider;
              return (
                <div
                  key={job.jobId}
                  data-testid="integrations-queue-row"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-card px-4 py-3 text-xs hover:bg-muted/30 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">{platformName}</span>
                      <Badge variant="outline" className="text-[10px] font-semibold">
                        {formatIntegrationJobStatusLabel(job.status)}
                      </Badge>
                      {job.resultStatus && <SyncResultBadge status={job.resultStatus} />}
                    </div>
                    <p className="text-xs text-muted-foreground leading-snug">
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

      {/* Modal de Configuração da Integração */}
      <Dialog
        open={Boolean(editingPlatform)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingPlatform(null);
            setTestFeedback(null);
          }
        }}
      >
        <DialogContent
          data-testid="integration-config-modal"
          className="sm:max-w-lg bg-card text-foreground border border-border max-h-[90vh] overflow-y-auto"
        >
          {editingPlatform && (
            <form
              onSubmit={(e) => void handleSaveConfig(e)}
              autoComplete="off"
              className="space-y-4"
            >
              <DialogHeader>
                <div className="flex items-center justify-between gap-3 pr-6">
                  <div className="flex items-center gap-3 min-w-0">
                    {(() => {
                      const Icon = getPlatformIcon(editingPlatform.id);
                      return (
                        <div
                          className={cn(
                            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border",
                            editingPlatform.accentClass
                          )}
                        >
                          <Icon className="h-5 w-5" />
                        </div>
                      );
                    })()}
                    <div className="min-w-0">
                      <DialogTitle className="text-base font-bold text-foreground truncate">
                        Configurar {editingPlatform.name}
                      </DialogTitle>
                      <DialogDescription className="text-xs text-muted-foreground">
                        {editingPlatform.categoryLabel} · {editingPlatform.nextStepHint}
                      </DialogDescription>
                    </div>
                  </div>
                </div>
              </DialogHeader>

              {/* Toggle de ativação */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">Status da integração</p>
                  <p className="text-[11px] text-muted-foreground">
                    Ative para habilitar este canal na operação da empresa.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Switch
                    variant="status"
                    checked={draft.enabled}
                    onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, enabled: checked }))}
                    aria-label={`Ativar ${editingPlatform.name}`}
                    data-testid="integration-modal-enabled-switch"
                  />
                  <span
                    className={cn(
                      "text-xs font-semibold w-20 text-right",
                      draft.enabled
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    )}
                  >
                    {draft.enabled ? "Ativado" : "Desativado"}
                  </span>
                </div>
              </div>

              {/* Identificador */}
              <div className="space-y-1.5">
                <Label htmlFor="integration-identifier" className="text-xs font-semibold text-foreground">
                  {editingPlatform.identifierLabel}
                </Label>
                <Input
                  id="integration-identifier"
                  name={`megadesk_integration_identifier_${editingPlatform.id}`}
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
                  placeholder={editingPlatform.identifierPlaceholder}
                  className="text-xs rounded-xl bg-background border-border"
                />
              </div>

              {/* Campos específicos do Conector Piloto: Site do Cliente */}
              {editingPlatform.id === "client_website" && (
                <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3.5">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="integration-website-endpoint"
                      className="text-xs font-semibold text-foreground"
                    >
                      Endpoint / Webhook de Sincronização (opcional)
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
                      placeholder="Ex.: https://suaempresa.com.br/api/integrations/megadesk/catalog"
                      className="text-xs rounded-xl bg-background border-border font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Se o site ainda for estático/SPA sem API própria, deixe em branco para validar apenas a disponibilidade do site. Quando houver endpoint POST JSON, o MegaDesk enviará o catálogo com chave de idempotência.
                    </p>
                  </div>

                  <div className="space-y-2 pt-1 border-t border-border/70">
                    <Label className="text-xs font-semibold text-foreground">
                      Itens do catálogo/portfólio para sincronizar
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="integration-website-scope-all"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            websiteConfig: { ...prev.websiteConfig, syncScope: "all_active" },
                          }))
                        }
                        className={cn(
                          "px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer",
                          draft.websiteConfig.syncScope === "all_active"
                            ? "bg-blue-600 text-white border-blue-600"
                            : "bg-background text-muted-foreground border-border hover:text-foreground"
                        )}
                      >
                        Todos os produtos ativos
                      </button>
                      <button
                        type="button"
                        data-testid="integration-website-scope-selected"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            websiteConfig: { ...prev.websiteConfig, syncScope: "selected" },
                          }))
                        }
                        className={cn(
                          "px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer",
                          draft.websiteConfig.syncScope === "selected"
                            ? "bg-blue-600 text-white border-blue-600"
                            : "bg-background text-muted-foreground border-border hover:text-foreground"
                        )}
                      >
                        Selecionar itens ({draft.websiteConfig.selectedProductIds.length})
                      </button>
                    </div>

                    {draft.websiteConfig.syncScope === "selected" && (
                      <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border">
                        {isLoadingWebsiteCatalog ? (
                          <div className="p-3 text-center text-[11px] text-muted-foreground">
                            Carregando catálogo do ERP...
                          </div>
                        ) : websiteCatalogItems.length === 0 ? (
                          <div className="p-3 text-center text-[11px] text-muted-foreground">
                            Nenhum produto cadastrado no ERP desta empresa.
                          </div>
                        ) : (
                          websiteCatalogItems.map((item) => {
                            const checked = draft.websiteConfig.selectedProductIds.includes(
                              item.externalId
                            );
                            return (
                              <label
                                key={item.externalId}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] hover:bg-muted/40 cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const nextIds = e.target.checked
                                        ? [...draft.websiteConfig.selectedProductIds, item.externalId]
                                        : draft.websiteConfig.selectedProductIds.filter(
                                            (id) => id !== item.externalId
                                          );
                                      setDraft((prev) => ({
                                        ...prev,
                                        websiteConfig: {
                                          ...prev.websiteConfig,
                                          selectedProductIds: nextIds,
                                        },
                                      }));
                                    }}
                                    className="rounded border-border"
                                  />
                                  <span className="truncate font-medium text-foreground">
                                    {item.title}
                                  </span>
                                  {item.sku && (
                                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                      {item.sku}
                                    </span>
                                  )}
                                </span>
                                <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
                                  {item.priceFormatted}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Credencial / Token */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="integration-credential" className="text-xs font-semibold text-foreground">
                    {editingPlatform.credentialLabel}
                  </Label>
                  {records[editingPlatform.id]?.credentialConfigured && (
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Credencial salva ({records[editingPlatform.id].credentialPreview})
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="integration-credential"
                    name={`megadesk_integration_api_token_${editingPlatform.id}`}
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
                      records[editingPlatform.id]?.credentialConfigured
                        ? "Deixe em branco para manter a credencial atual"
                        : editingPlatform.credentialPlaceholder
                    }
                    style={
                      !showCredential
                        ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                        : undefined
                    }
                    className="text-xs rounded-xl pr-10 bg-background border-border font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCredential((prev) => !prev)}
                    aria-label={showCredential ? "Ocultar credencial" : "Mostrar credencial"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {showCredential ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Observação opcional */}
              <div className="space-y-1.5">
                <Label htmlFor="integration-notes" className="text-xs font-semibold text-foreground">
                  Observações internas (opcional)
                </Label>
                <Textarea
                  id="integration-notes"
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Ex.: Conta principal da matriz, responsável técnico..."
                  className="text-xs rounded-xl resize-none bg-background border-border"
                />
              </div>

              {/* Feedback de teste de conexão */}
              {testFeedback && (
                <div
                  role="status"
                  data-testid="integration-modal-test-feedback"
                  className={cn(
                    "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs",
                    testFeedback.status === "success"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                      : testFeedback.status === "error"
                        ? "border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200"
                        : "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                  )}
                >
                  {testFeedback.status === "success" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  ) : testFeedback.status === "error" ? (
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  )}
                  <span>{testFeedback.message}</span>
                </div>
              )}

              {/* Histórico recente da plataforma dentro do modal */}
              {editingPlatformHistory.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-border bg-muted/20 p-3">
                  <p className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-muted-foreground" />
                    Últimos eventos de {editingPlatform.name}
                  </p>
                  <div className="space-y-1.5">
                    {editingPlatformHistory.map((item) => (
                      <div
                        key={item.eventId}
                        className="flex items-start justify-between gap-2 text-[11px] text-muted-foreground"
                      >
                        <span className="min-w-0 leading-snug">{item.summary}</span>
                        <span className="shrink-0 tabular-nums text-[10px]">
                          {formatIntegrationDateTime(item.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <DialogFooter className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-border">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-modal-test-btn"
                    onClick={() => void handleTestConnection()}
                    disabled={isTestingConnection}
                    className="text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    {isTestingConnection ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5 text-blue-500" />
                    )}
                    <span>{isTestingConnection ? "Testando..." : "Testar conexão"}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-modal-sync-btn"
                    onClick={() => void handleModalSyncNow()}
                    disabled={syncingProviderId === editingPlatform.id || isSaving || !activeClientId}
                    className="text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    {syncingProviderId === editingPlatform.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3 text-emerald-500" />
                    )}
                    <span>Sincronizar agora</span>
                  </Button>

                  {(records[editingPlatform.id]?.identifier ||
                    records[editingPlatform.id]?.credentialConfigured) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isClearing}
                      onClick={() => void handleClearConfig()}
                      className="text-xs rounded-xl text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Limpar</span>
                    </Button>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingPlatform(null)}
                    className="text-xs rounded-xl cursor-pointer"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSaving}
                    data-testid="integration-modal-save-btn"
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl gap-1.5 cursor-pointer"
                  >
                    {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Salvar configuração</span>
                  </Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default AdminIntegrationsTab;
