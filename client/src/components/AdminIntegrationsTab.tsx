import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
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
  Zap,
} from "lucide-react";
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
  INTEGRATION_CATEGORIES,
  applyIntegrationConfigUpdate,
  clearIntegrationRecord,
  deriveIntegrationStatus,
  filterAdminIntegrations,
  readTenantIntegrations,
  summarizeTenantIntegrations,
  toggleIntegrationEnabled,
  writeTenantIntegrations,
  type IntegrationCategoryId,
  type IntegrationConfigDraft,
  type IntegrationConnectionStatus,
  type IntegrationPlatformDefinition,
  type IntegrationPlatformId,
  type TenantIntegrationRecord,
} from "@/lib/admin-integrations";

export interface AdminIntegrationsTenantOption {
  clientId: string;
  company: string;
}

interface AdminIntegrationsTabProps {
  tenantKey: string;
  companyName?: string | null;
  availableTenants?: AdminIntegrationsTenantOption[];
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

function formatCheckTime(iso: string | null): string | null {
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

export function AdminIntegrationsTab({
  tenantKey,
  companyName,
  availableTenants,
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

  const [records, setRecords] = useState<Record<IntegrationPlatformId, TenantIntegrationRecord>>(() =>
    readTenantIntegrations(activeClientId)
  );
  const [categoryFilter, setCategoryFilter] = useState<"all" | IntegrationCategoryId>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | IntegrationConnectionStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastGlobalCheckAt, setLastGlobalCheckAt] = useState<string>(() =>
    new Date().toISOString()
  );

  // Modal de configuração por plataforma
  const [editingPlatform, setEditingPlatform] = useState<IntegrationPlatformDefinition | null>(null);
  const [draft, setDraft] = useState<IntegrationConfigDraft>({
    enabled: false,
    identifier: "",
    credential: "",
    notes: "",
  });
  const [showCredential, setShowCredential] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    status: IntegrationConnectionStatus;
    message: string;
  } | null>(null);

  useEffect(() => {
    setRecords(readTenantIntegrations(activeClientId));
    setEditingPlatform(null);
    setTestFeedback(null);
    setLastGlobalCheckAt(new Date().toISOString());
  }, [activeClientId]);

  const persistRecords = (
    nextRecords: Record<IntegrationPlatformId, TenantIntegrationRecord>
  ) => {
    setRecords(nextRecords);
    writeTenantIntegrations(activeClientId, nextRecords);
  };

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

  const handleRefreshAllStatus = () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    window.setTimeout(() => {
      const nowIso = new Date().toISOString();
      const reloaded = readTenantIntegrations(activeClientId);
      const checked = { ...reloaded };
      for (const def of ADMIN_INTEGRATION_CATALOG) {
        const current = checked[def.id];
        const derived = deriveIntegrationStatus({
          enabled: current.enabled,
          identifier: current.identifier,
          credentialConfigured: current.credentialConfigured,
        });
        checked[def.id] = {
          ...current,
          status: derived.status,
          statusMessage: derived.statusMessage,
          lastCheckedAt: nowIso,
        };
      }
      persistRecords(checked);
      setLastGlobalCheckAt(nowIso);
      setIsRefreshing(false);
      const nextSummary = summarizeTenantIntegrations(checked);
      toast.success(
        `Status verificado: ${nextSummary.active} ativa(s), ${nextSummary.attention} em atenção e ${nextSummary.disconnected} sem conexão.`
      );
    }, 350);
  };

  const handleQuickToggle = (platform: IntegrationPlatformDefinition, nextEnabled: boolean) => {
    const current = records[platform.id];
    const updatedRecord = toggleIntegrationEnabled(current, nextEnabled);
    const nextRecords = { ...records, [platform.id]: updatedRecord };
    persistRecords(nextRecords);

    if (updatedRecord.status === "active") {
      toast.success(`${platform.name} marcada como Ativa.`);
    } else if (updatedRecord.status === "attention") {
      toast.warning(
        `${platform.name} habilitada com Atenção: abra "Configurar" para preencher identificador e credencial.`
      );
    } else {
      toast.info(`${platform.name} desativada (Sem conexão).`);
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
    });
    setShowCredential(false);
    setTestFeedback(null);
  };

  const handleTestConnection = () => {
    if (!editingPlatform || isTestingConnection) return;
    setIsTestingConnection(true);
    const current = records[editingPlatform.id];
    window.setTimeout(() => {
      const credentialReady =
        draft.credential.trim().length > 0 || current.credentialConfigured;
      const derived = deriveIntegrationStatus({
        enabled: true,
        identifier: draft.identifier,
        credentialConfigured: credentialReady,
      });
      setIsTestingConnection(false);
      if (derived.status === "active") {
        setTestFeedback({
          status: "active",
          message:
            "Validação base concluída com sucesso. A sincronização automática e webhooks desta plataforma entram na próxima etapa.",
        });
        toast.success(`Teste base de ${editingPlatform.name} concluído.`);
      } else {
        setTestFeedback({
          status: "attention",
          message: derived.statusMessage,
        });
        toast.warning(derived.statusMessage);
      }
    }, 320);
  };

  const handleSaveConfig = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPlatform) return;
    const current = records[editingPlatform.id];
    const updatedRecord = applyIntegrationConfigUpdate(current, draft);
    const nextRecords = { ...records, [editingPlatform.id]: updatedRecord };
    persistRecords(nextRecords);
    setEditingPlatform(null);
    setTestFeedback(null);

    if (updatedRecord.status === "active") {
      toast.success(
        `${editingPlatform.name} salva como Ativa. A sincronização automática completa será liberada na próxima etapa.`
      );
    } else if (updatedRecord.status === "attention") {
      toast.warning(
        `${editingPlatform.name} salva em Atenção: ${updatedRecord.statusMessage}`
      );
    } else {
      toast.success(`Configuração de ${editingPlatform.name} salva.`);
    }
  };

  const handleClearConfig = () => {
    if (!editingPlatform) return;
    const cleared = clearIntegrationRecord(editingPlatform.id);
    const nextRecords = { ...records, [editingPlatform.id]: cleared };
    persistRecords(nextRecords);
    setDraft({ enabled: false, identifier: "", credential: "", notes: "" });
    setTestFeedback(null);
    toast.info(`Credenciais e vínculo de ${editingPlatform.name} removidos.`);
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
              </div>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                Gerencie o status e as credenciais das plataformas conectadas à sua operação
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
              onClick={handleRefreshAllStatus}
              disabled={isRefreshing}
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

        {/* Nota informativa discreta da etapa */}
        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-blue-500 dark:text-blue-400" />
          <span>
            Configure aqui os identificadores e credenciais base de cada canal. A sincronização automática de pedidos, estoque e webhooks em tempo real será conectada na próxima etapa.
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

      {/* Grid de Plataformas */}
      {visibleItems.length === 0 ? (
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
            const checkedTime = formatCheckTime(record.lastCheckedAt);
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

                  {/* Resumo de estado atual / credencial */}
                  <div className="rounded-xl border border-border/70 bg-muted/25 px-3 py-2.5 space-y-1">
                    <p className="text-[11px] font-medium text-foreground/90 leading-snug">
                      {record.statusMessage}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                      <span className="truncate font-mono">
                        {record.identifier
                          ? `Conta: ${record.identifier}`
                          : "Sem identificador salvo"}
                      </span>
                      {checkedTime && <span className="shrink-0">Verificado {checkedTime}</span>}
                    </div>
                  </div>
                </div>

                {/* Rodapé do Card: Toggle Rápido + Configurar */}
                <div className="mt-4 pt-3.5 border-t border-border/80 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Switch
                      variant="status"
                      checked={record.enabled}
                      onCheckedChange={(checked) => handleQuickToggle(definition, checked)}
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
              </article>
            );
          })}
        </div>
      )}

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
          className="sm:max-w-lg bg-card text-foreground border border-border"
        >
          {editingPlatform && (
            <form onSubmit={handleSaveConfig} className="space-y-4">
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
                  data-testid="integration-modal-identifier"
                  value={draft.identifier}
                  onChange={(e) => setDraft((prev) => ({ ...prev, identifier: e.target.value }))}
                  placeholder={editingPlatform.identifierPlaceholder}
                  className="text-xs rounded-xl bg-background border-border"
                />
              </div>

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
                    data-testid="integration-modal-credential"
                    type={showCredential ? "text" : "password"}
                    value={draft.credential}
                    onChange={(e) => setDraft((prev) => ({ ...prev, credential: e.target.value }))}
                    placeholder={
                      records[editingPlatform.id]?.credentialConfigured
                        ? "Deixe em branco para manter a credencial atual"
                        : editingPlatform.credentialPlaceholder
                    }
                    className="text-xs rounded-xl pr-10 bg-background border-border"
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
                    testFeedback.status === "active"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                  )}
                >
                  {testFeedback.status === "active" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  )}
                  <span>{testFeedback.message}</span>
                </div>
              )}

              <DialogFooter className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-border">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="integration-modal-test-btn"
                    onClick={handleTestConnection}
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

                  {(records[editingPlatform.id]?.identifier ||
                    records[editingPlatform.id]?.credentialConfigured) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleClearConfig}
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
                    data-testid="integration-modal-save-btn"
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
                  >
                    Salvar configuração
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

