import React, { useState, useMemo, useCallback, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { useCrmLiveSync } from "@/hooks/useCrmLiveSync";
import { toast } from "sonner";
import type { CrmWhatsAppIntent } from "../../../../shared/crm";
import type {
  OpportunityView,
  OpportunityStatus,
  ActivityType,
} from "../../../../server/modules/crm/opportunities/contracts";
import type {
  PipelineView,
  StageView,
} from "../../../../server/modules/crm/pipeline/contracts";
import {
  Target,
  Plus,
  Search,
  Filter,
  DollarSign,
  Calendar,
  User,
  Building2,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowRight,
  TrendingUp,
  RotateCcw,
  RefreshCw,
  Kanban,
  Table as TableIcon,
  MessageSquare,
  History,
  CheckSquare,
  PhoneCall,
  Users,
  FileText,
  AlertCircle,
  AlertTriangle,
  ChevronRight,
  Sparkles,
  ExternalLink,
  Trash2,
  Save,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RiskRadar } from "./RiskRadar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

interface PipelinePageProps {
  onNavigate?: (section: any) => void;
  onClientNavigate?: (intent: CrmWhatsAppIntent) => void;
  whatsappConnected?: boolean;
  canStartConversation?: boolean;
}

function formatCentsToBrl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function parseBrlToCents(val: string): number {
  if (!val) return 0;
  const trimmed = val.replace(/[^\d,\.]/g, "");
  if (!trimmed) return 0;
  let normalized = trimmed;
  if (trimmed.includes(",")) {
    normalized = trimmed.replace(/\./g, "").replace(",", ".");
  }
  const num = parseFloat(normalized);
  return isNaN(num) ? 0 : Math.round(num * 100);
}

export function PipelinePage({
  onNavigate,
  onClientNavigate,
  whatsappConnected,
  canStartConversation,
}: PipelinePageProps) {
  const utils = trpc.useUtils();

  // View mode: Kanban vs Table
  const [viewMode, setViewMode] = useState<"kanban" | "table">("kanban");
  const [showRiskRadar, setShowRiskRadar] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"open" | "won" | "lost" | "all">("open");
  const [responsibleFilter, setResponsibleFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const radarQuery = trpc.crm.opportunities.radar.useQuery(undefined, { refetchOnWindowFocus: false });
  const totalAtRisk = radarQuery.data?.totalAtRisk || 0;

  // Modals state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isLossModalOpen, setIsLossModalOpen] = useState(false);
  const [selectedOpportunity, setSelectedOpportunity] = useState<OpportunityView | null>(null);
  const [targetLossStageId, setTargetLossStageId] = useState<string | null>(null);
  const [lossReasonInput, setLossReasonInput] = useState("");

  // Create Form State
  const [formTitle, setFormTitle] = useState("");
  const [formValue, setFormValue] = useState("");
  const [formStageId, setFormStageId] = useState("");
  const [formCrmClientId, setFormCrmClientId] = useState("");
  const [formConvertLead, setFormConvertLead] = useState(false);
  const [formResponsible, setFormInternalResponsible] = useState("");
  const [formExpectedCloseDate, setFormExpectedCloseDate] = useState("");
  const [formObservations, setFormObservations] = useState("");

  // Activity Form State inside Detail
  const [activityType, setActivityType] = useState<ActivityType>("task");
  const [activityTitle, setActivityTitle] = useState("");
  const [activityDescription, setActivityDescription] = useState("");
  const [activityDueAt, setActivityDueAt] = useState("");
  const [activityAssignedTo, setActivityAssignedTo] = useState("");

  // Detail Active Tab & Inline Edit State
  const [detailTab, setDetailTab] = useState<"details" | "activities" | "history">("details");
  const [editTitle, setEditTitle] = useState("");
  const [editValue, setEditValue] = useState("");
  const [editExpectedCloseDate, setEditExpectedCloseDate] = useState("");
  const [editResponsible, setEditResponsible] = useState("");
  const [editObservations, setEditObservations] = useState("");

  useEffect(() => {
    if (!selectedOpportunity) return;
    setEditTitle(selectedOpportunity.title || "");
    setEditValue(
      selectedOpportunity.valueCents > 0
        ? (selectedOpportunity.valueCents / 100).toFixed(2).replace(".", ",")
        : ""
    );
    setEditExpectedCloseDate(selectedOpportunity.expectedCloseDate || "");
    setEditResponsible(selectedOpportunity.internalResponsible || "");
    setEditObservations(selectedOpportunity.observations || "");
  }, [selectedOpportunity]);

  const handleSaveOpportunityDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpportunity) return;
    if (!editTitle.trim()) {
      toast.error("O título da oportunidade não pode ficar vazio.");
      return;
    }
    updateOpportunityMutation.mutate({
      opportunityPublicId: selectedOpportunity.publicId,
      title: editTitle.trim(),
      valueCents: parseBrlToCents(editValue),
      expectedCloseDate: editExpectedCloseDate || "",
      internalResponsible: editResponsible.trim(),
      observations: editObservations.trim() || null,
    });
  };

  const { isConnected: isLiveConnected } = useCrmLiveSync({
    invalidateOpportunities: true,
    invalidateLeads: true,
  });

  // Queries
  const defaultPipelineQuery = trpc.crm.pipelines.getDefault.useQuery();
  const pipelinesListQuery = trpc.crm.pipelines.list.useQuery();

  const activePipeline: PipelineView | undefined = useMemo(() => {
    if (selectedPipelineId && pipelinesListQuery.data?.pipelines) {
      const found = pipelinesListQuery.data.pipelines.find(p => p.publicId === selectedPipelineId);
      if (found) return found;
    }
    return defaultPipelineQuery.data?.pipeline;
  }, [selectedPipelineId, pipelinesListQuery.data, defaultPipelineQuery.data]);

  const effectivePipelineId = activePipeline?.publicId;

  const metricsQuery = trpc.crm.opportunities.metrics.useQuery(
    effectivePipelineId
      ? {
          pipelinePublicId: effectivePipelineId,
          internalResponsible: responsibleFilter || undefined,
          search: searchTerm || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        }
      : undefined,
    {
      enabled: !!effectivePipelineId,
      refetchInterval: 10_000,
      refetchIntervalInBackground: false,
    }
  );

  const opportunitiesQuery = trpc.crm.opportunities.list.useQuery(
    {
      pipelinePublicId: effectivePipelineId,
      status: statusFilter,
      internalResponsible: responsibleFilter || undefined,
      search: searchTerm || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      pageSize: 150,
    },
    {
      enabled: !!effectivePipelineId,
      refetchInterval: 10_000,
      refetchIntervalInBackground: false,
    }
  );

  // Clients list query for dropdown association
  const clientsQuery = trpc.crm.list.useQuery(
    { lifecycle: "active" },
    { staleTime: 60000 }
  );
  const leadsQuery = trpc.crm.leads.list.useQuery(
    { status: "lead", pageSize: 100 },
    { staleTime: 60000 }
  );

  // Queries for details modal
  const historyQuery = trpc.crm.opportunities.history.useQuery(
    { opportunityPublicId: selectedOpportunity?.publicId || "" },
    { enabled: !!selectedOpportunity && isDetailOpen }
  );

  const activitiesQuery = trpc.crm.opportunities.listActivities.useQuery(
    { opportunityPublicId: selectedOpportunity?.publicId || "" },
    { enabled: !!selectedOpportunity && isDetailOpen }
  );

  // Mutations
  const createOpportunityMutation = trpc.crm.opportunities.create.useMutation({
    onSuccess: () => {
      toast.success("Oportunidade cadastrada com sucesso!");
      setIsCreateOpen(false);
      resetCreateForm();
      utils.crm.opportunities.list.invalidate();
      utils.crm.opportunities.metrics.invalidate();
      utils.crm.leads.list.invalidate();
    },
    onError: error => {
      toast.error(error.message || "Erro ao cadastrar oportunidade.");
    },
  });

  const transitionStageMutation = trpc.crm.opportunities.transitionStage.useMutation({
    onSuccess: data => {
      toast.success(`Estágio atualizado: "${data.opportunity.title}"`);
      utils.crm.opportunities.list.invalidate();
      utils.crm.opportunities.metrics.invalidate();
      if (selectedOpportunity && selectedOpportunity.publicId === data.opportunity.publicId) {
        setSelectedOpportunity(data.opportunity);
        utils.crm.opportunities.history.invalidate();
      }
    },
    onError: error => {
      toast.error(error.message || "Erro ao mover oportunidade de estágio.");
    },
  });

  const updateOpportunityMutation = trpc.crm.opportunities.update.useMutation({
    onSuccess: data => {
      toast.success("Oportunidade atualizada com sucesso!");
      utils.crm.opportunities.list.invalidate();
      utils.crm.opportunities.metrics.invalidate();
      if (selectedOpportunity && selectedOpportunity.publicId === data.opportunity.publicId) {
        setSelectedOpportunity(data.opportunity);
        utils.crm.opportunities.history.invalidate();
      }
    },
    onError: error => {
      toast.error(error.message || "Erro ao atualizar oportunidade.");
    },
  });

  const createActivityMutation = trpc.crm.opportunities.createActivity.useMutation({
    onSuccess: () => {
      toast.success("Atividade comercial registrada!");
      setActivityTitle("");
      setActivityDescription("");
      setActivityDueAt("");
      setActivityAssignedTo("");
      utils.crm.opportunities.listActivities.invalidate();
    },
    onError: error => {
      toast.error(error.message || "Erro ao registrar atividade.");
    },
  });

  const updateActivityMutation = trpc.crm.opportunities.updateActivity.useMutation({
    onSuccess: () => {
      toast.success("Atividade concluída com sucesso!");
      utils.crm.opportunities.listActivities.invalidate();
    },
    onError: error => {
      toast.error(error.message || "Erro ao atualizar status da atividade.");
    },
  });

  const deleteOpportunityMutation = trpc.crm.opportunities.delete.useMutation({
    onSuccess: () => {
      toast.success("Oportunidade excluída com sucesso.");
      setIsDetailOpen(false);
      setSelectedOpportunity(null);
      utils.crm.opportunities.list.invalidate();
      utils.crm.opportunities.metrics.invalidate();
      utils.crm.opportunities.radar.invalidate();
    },
    onError: error => {
      toast.error(error.message || "Erro ao excluir oportunidade.");
    },
  });

  // Helpers
  const resetCreateForm = () => {
    setFormTitle("");
    setFormValue("");
    setFormStageId(activePipeline?.stages?.[0]?.publicId || stages?.[0]?.publicId || "");
    setFormCrmClientId("");
    setFormConvertLead(false);
    setFormInternalResponsible("");
    setFormExpectedCloseDate("");
    setFormObservations("");
  };

  const handleOpenCreateModal = (defaultStageId?: string, defaultClientId?: string) => {
    resetCreateForm();
    const fallbackStage = defaultStageId || activePipeline?.stages?.[0]?.publicId || stages?.[0]?.publicId || "";
    setFormStageId(fallbackStage);
    if (defaultClientId) setFormCrmClientId(defaultClientId);
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) {
      toast.error("Informe o título da oportunidade.");
      return;
    }
    const resolvedStageId = formStageId || activePipeline?.stages?.[0]?.publicId || stages?.[0]?.publicId || "";
    if (!effectivePipelineId || !resolvedStageId) {
      toast.error("Selecione o estágio do funil.");
      return;
    }

    createOpportunityMutation.mutate({
      pipelinePublicId: effectivePipelineId,
      stagePublicId: resolvedStageId,
      crmClientId: formCrmClientId.trim() || null,
      convertLead: formConvertLead,
      title: formTitle.trim(),
      valueCents: parseBrlToCents(formValue),
      currency: "BRL",
      expectedCloseDate: formExpectedCloseDate.trim() || null,
      internalResponsible: formResponsible.trim(),
      observations: formObservations.trim() || null,
    });
  };

  const handleStageTransition = (
    opportunity: OpportunityView,
    toStagePublicId: string
  ) => {
    const targetStage = activePipeline?.stages?.find(s => s.publicId === toStagePublicId);
    if (!targetStage) return;

    // A mudança de estágio NÃO deduz estado comercial pela probabilidade (0%, 50%, 100%).
    // Transiciona o estágio preservando ou restaurando o estado aberto ("open") se estava encerrada.
    transitionStageMutation.mutate({
      opportunityPublicId: opportunity.publicId,
      toStagePublicId,
      status: "open",
    });
  };

  const handleConfirmLoss = () => {
    if (!selectedOpportunity) return;
    if (!lossReasonInput.trim()) {
      toast.error("Informe o motivo de perda da oportunidade.");
      return;
    }

    if (targetLossStageId) {
      transitionStageMutation.mutate({
        opportunityPublicId: selectedOpportunity.publicId,
        toStagePublicId: targetLossStageId,
        status: "lost",
        lossReason: lossReasonInput.trim(),
        notes: `Perda: ${lossReasonInput.trim()}`,
      });
    } else {
      updateOpportunityMutation.mutate({
        opportunityPublicId: selectedOpportunity.publicId,
        status: "lost",
        lossReason: lossReasonInput.trim(),
      });
    }

    setIsLossModalOpen(false);
    setTargetLossStageId(null);
  };

  const handleDragStart = (e: React.DragEvent, opp: OpportunityView) => {
    e.dataTransfer.setData("application/json", JSON.stringify(opp));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDropOnStage = (e: React.DragEvent, stagePublicId: string) => {
    e.preventDefault();
    try {
      const dataStr = e.dataTransfer.getData("application/json");
      if (!dataStr) return;
      const opp = JSON.parse(dataStr) as OpportunityView;
      if (opp.stagePublicId !== stagePublicId) {
        handleStageTransition(opp, stagePublicId);
      }
    } catch (err) {
      console.error("Drop error:", err);
    }
  };

  // Group opportunities by stage
  const stages = activePipeline?.stages || [];
  const opportunities = opportunitiesQuery.data?.opportunities || [];

  const opportunitiesByStage = useMemo(() => {
    const map = new Map<string, OpportunityView[]>();
    for (const stage of stages) {
      map.set(stage.publicId, []);
    }
    for (const opp of opportunities) {
      const list = map.get(opp.stagePublicId);
      if (list) {
        list.push(opp);
      }
    }
    return map;
  }, [stages, opportunities]);

  const metrics = metricsQuery.data || {
    openCount: 0,
    openValueCents: 0,
    wonCount: 0,
    wonValueCents: 0,
    lostCount: 0,
    lostValueCents: 0,
    totalCount: 0,
    totalValueCents: 0,
  };

  const conversionRate = useMemo(() => {
    const closed = metrics.wonCount + metrics.lostCount;
    if (closed === 0) return 0;
    return Math.round((metrics.wonCount / closed) * 100);
  }, [metrics]);

  const allClientsAndLeads = useMemo(() => {
    const clientList = Array.isArray(clientsQuery.data?.clients)
      ? clientsQuery.data.clients
      : [];
    const clients = clientList.map((c: any) => ({
      crmClientId: String(c.crmClientId || c.crm_client_id || ""),
      name: String(c.companyName || c.company_name || "Cliente"),
      isLead: false,
    }));
    const leads = (leadsQuery.data?.leads || []).map(l => ({
      crmClientId: l.crmClientId,
      name: `${l.companyName} (Lead)`,
      isLead: true,
    }));
    return [...leads, ...clients];
  }, [clientsQuery.data, leadsQuery.data]);

  const isLoading = defaultPipelineQuery.isLoading || opportunitiesQuery.isLoading;

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="pipeline-page">
      {/* 1. Cabeçalho Executivo Limpo */}
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Funil de Vendas Comercial
            </h1>
            <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
              {activePipeline?.name || "Pipeline Padrão"}
            </span>
            <span
              title={
                isLiveConnected
                  ? "Conectado em tempo real (Socket.IO + atualização automática a cada 10s)"
                  : "Sincronização automática ativa a cada 10s"
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
            >
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Sincronizado ao vivo
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Gestão visual de oportunidades, etapas comerciais e taxa de conversão em tempo real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pílula Única de Status */}
          <div
            role="group"
            aria-label="Filtrar status das oportunidades"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
          >
            {(
              [
                { value: "open", label: "Em Andamento" },
                { value: "won", label: "Ganhas" },
                { value: "lost", label: "Perdidas" },
                { value: "all", label: "Todas" },
              ] as const
            ).map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setStatusFilter(opt.value)}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                  statusFilter === opt.value
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Alternador Kanban / Tabela */}
          <div
            role="group"
            aria-label="Modo de visualização do funil"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
          >
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                viewMode === "kanban"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                viewMode === "table"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
            >
              <TableIcon className="h-3.5 w-3.5" />
              Tabela
            </button>
          </div>

          {/* Radar de Risco */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowRiskRadar(v => !v)}
            className={`h-9 gap-1.5 rounded-xl border text-xs font-semibold ${
              showRiskRadar
                ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                : totalAtRisk > 0
                ? "border-amber-300 bg-white text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-400 dark:hover:bg-amber-950/30"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <AlertTriangle className={`h-3.5 w-3.5 ${totalAtRisk > 0 ? "text-amber-600 dark:text-amber-400" : ""}`} />
            Radar de Risco
            {totalAtRisk > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {totalAtRisk}
              </span>
            )}
          </Button>

          {/* Atualizar (ícone) */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              opportunitiesQuery.refetch();
              metricsQuery.refetch();
              radarQuery.refetch();
            }}
            disabled={opportunitiesQuery.isRefetching}
            title="Atualizar funil"
            aria-label="Atualizar funil"
            className="h-9 w-9 rounded-xl border-slate-200 bg-white p-0 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-4 w-4 ${opportunitiesQuery.isRefetching ? "animate-spin" : ""}`} />
          </Button>

          {/* CTA Primário */}
          <Button
            size="sm"
            onClick={() => handleOpenCreateModal()}
            className="h-9 gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-blue-500"
          >
            <Plus className="h-4 w-4" />
            Nova Oportunidade
          </Button>
        </div>
      </header>

      {/* 2. 4 Cards Executivos de KPI */}
      <section aria-label="Indicadores do funil" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Oportunidades Abertas
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Target className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatCentsToBrl(metrics.openValueCents)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.openCount} {metrics.openCount === 1 ? "negócio em andamento" : "negócios em andamento"}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Negócios Ganhos
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatCentsToBrl(metrics.wonValueCents)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.wonCount} {metrics.wonCount === 1 ? "oportunidade ganha" : "oportunidades ganhas"}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Negócios Perdidos
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
              <XCircle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatCentsToBrl(metrics.lostValueCents)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.lostCount} {metrics.lostCount === 1 ? "oportunidade perdida" : "oportunidades perdidas"}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Taxa de Conversão
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {conversionRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Total histórico: {metrics.totalCount} oportunidades
          </div>
        </div>
      </section>

      {/* Radar de Oportunidades e Atividades em Risco */}
      {showRiskRadar && (
        <div>
          <RiskRadar
            onNavigate={onNavigate}
            onClientNavigate={onClientNavigate}
            whatsappConnected={whatsappConnected}
            canStartConversation={canStartConversation}
            onQuickTask={(oppPublicId) => {
              const found = opportunitiesQuery.data?.opportunities.find(o => o.publicId === oppPublicId);
              if (found) {
                setSelectedOpportunity(found);
                setDetailTab("activities");
                setIsDetailOpen(true);
              }
            }}
          />
        </div>
      )}

      {/* 3. Barra de Busca & Filtros Unificada (sem seletor duplicado/cortado) */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-xs dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            placeholder="Buscar por título, empresa ou contato..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        <div className="relative min-w-[190px]">
          <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            placeholder="Filtrar responsável..."
            value={responsibleFilter}
            onChange={e => setResponsibleFilter(e.target.value)}
            className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span className="font-medium">De</span>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <span className="font-medium">Até</span>
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        {(searchTerm || statusFilter !== "open" || responsibleFilter || dateFrom || dateTo) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSearchTerm("");
              setStatusFilter("open");
              setResponsibleFilter("");
              setDateFrom("");
              setDateTo("");
            }}
            className="h-9 rounded-xl border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Limpar
          </Button>
        )}
      </div>

      {/* Main View Area */}
      {isLoading ? (
        <div className="flex h-64 items-center justify-center rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <RefreshCw className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" />
            Carregando funil de oportunidades...
          </div>
        </div>
      ) : viewMode === "kanban" ? (
        /* Kanban Columns */
        <div className="flex items-stretch gap-4 overflow-x-auto pb-6">
          {stages.map(stage => {
            const stageOpps = opportunitiesByStage.get(stage.publicId) || [];
            const stageTotalCents = stageOpps.reduce((sum, o) => sum + o.valueCents, 0);
            const stageColor = stage.color || "#6366F1";

            return (
              <div
                key={stage.publicId}
                onDragOver={handleDragOver}
                onDrop={e => handleDropOnStage(e, stage.publicId)}
                style={{ borderTopColor: stageColor }}
                className="flex min-h-[calc(100vh-350px)] w-[290px] flex-shrink-0 flex-col rounded-2xl border border-slate-200/80 border-t-[3px] bg-slate-50/90 p-3 shadow-sm dark:border-slate-800/90 dark:bg-slate-900/50"
              >
                {/* Stage Header */}
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 flex-shrink-0 rounded-full ring-2 ring-white dark:ring-slate-900"
                      style={{ backgroundColor: stageColor }}
                    />
                    <h3
                      className="truncate text-xs font-bold text-slate-900 dark:text-slate-100"
                      title={stage.name}
                    >
                      {stage.name}
                    </h3>
                  </div>

                  <div className="flex flex-shrink-0 items-center gap-1.5">
                    <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {stage.probabilityPct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOpenCreateModal(stage.publicId)}
                      title={`Adicionar oportunidade em ${stage.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-500 dark:hover:bg-blue-950/60 dark:hover:text-blue-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Stage Summary Line */}
                <div className="flex items-center justify-between py-2 text-[11px]">
                  <span className="rounded-full border border-slate-200/80 bg-white px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 dark:border-slate-700/80 dark:bg-slate-950/70 dark:text-slate-300">
                    {stageOpps.length} {stageOpps.length === 1 ? "card" : "cards"}
                  </span>
                  <span className="font-bold tabular-nums text-slate-800 dark:text-slate-200">
                    {formatCentsToBrl(stageTotalCents)}
                  </span>
                </div>

                {/* Opportunity Cards List */}
                <div className="mt-1 flex flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
                  {stageOpps.length === 0 ? (
                    <div className="flex flex-1 min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white/40 px-4 text-center dark:border-slate-800/80 dark:bg-slate-950/20">
                      <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        Nenhuma oportunidade neste estágio
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenCreateModal(stage.publicId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/60 dark:hover:text-blue-400"
                      >
                        <Plus className="h-3 w-3" />
                        Adicionar card
                      </button>
                    </div>
                  ) : (
                    stageOpps.map(opp => {
                      const isB2bAi = opp.title.includes("[Prospecção B2B]");
                      return (
                        <div
                          key={opp.publicId}
                          draggable
                          onDragStart={e => handleDragStart(e, opp)}
                          onClick={() => {
                            setSelectedOpportunity(opp);
                            setIsDetailOpen(true);
                          }}
                          className="group cursor-grab active:cursor-grabbing rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition-all hover:border-blue-400/60 hover:shadow-md dark:border-slate-800 dark:bg-[#0B1120] dark:hover:border-blue-500/50"
                        >
                          {/* Top badges (AI Origin / Status) */}
                          {(isB2bAi || opp.status !== "open") && (
                            <div className="mb-2 flex flex-wrap items-center gap-1.5">
                              {isB2bAi && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  Prospecção IA
                                </span>
                              )}
                              {opp.status === "won" && (
                                <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  Ganha
                                </span>
                              )}
                              {opp.status === "lost" && (
                                <span className="inline-flex items-center rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
                                  Perdida
                                </span>
                              )}
                            </div>
                          )}

                          {/* Title */}
                          <h4 className="line-clamp-2 text-xs font-bold leading-snug text-slate-900 transition-colors group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {opp.title}
                          </h4>

                          {/* Customer Link / Name */}
                          {opp.companyName && (
                            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                              <Building2 className="h-3 w-3 flex-shrink-0 text-slate-400 dark:text-slate-500" />
                              <span className="truncate">{opp.companyName}</span>
                            </div>
                          )}

                          {/* Value & Close Date */}
                          <div className="mt-3 flex items-baseline justify-between gap-2">
                            <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                              {formatCentsToBrl(opp.valueCents)}
                            </span>
                            {opp.expectedCloseDate && (
                              <div
                                className="flex items-center gap-1 text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-400"
                                title={`Previsão de fechamento: ${opp.expectedCloseDate}`}
                              >
                                <Calendar className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                                <span>{opp.expectedCloseDate.slice(5)}</span>
                              </div>
                            )}
                          </div>

                          {/* Footer / Responsible & Actions */}
                          <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5 text-[10px] text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
                            <span
                              className="flex min-w-0 items-center gap-1 truncate"
                              title={opp.internalResponsible || "Sem responsável"}
                            >
                              <User className="h-3 w-3 flex-shrink-0 text-slate-400 dark:text-slate-500" />
                              <span className="truncate">
                                {opp.internalResponsible || "Sem atribuição"}
                              </span>
                            </span>

                            {/* Quick stage selector & explicit actions */}
                            <div className="flex flex-shrink-0 items-center gap-1">
                              <select
                                value={opp.stagePublicId}
                                onClick={e => e.stopPropagation()}
                                onChange={e => handleStageTransition(opp, e.target.value)}
                                className="max-w-[92px] rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-medium text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                                title="Mover de estágio"
                              >
                                {stages.map(s => (
                                  <option key={s.publicId} value={s.publicId}>
                                    {s.name} ({s.probabilityPct}%)
                                  </option>
                                ))}
                              </select>

                              {opp.status !== "won" && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    updateOpportunityMutation.mutate({
                                      opportunityPublicId: opp.publicId,
                                      status: "won",
                                    });
                                  }}
                                  title="Marcar Ganha"
                                  className="rounded-md p-1 text-emerald-600 transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                              )}

                              {opp.status !== "lost" && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setSelectedOpportunity(opp);
                                    setTargetLossStageId(null);
                                    setLossReasonInput("");
                                    setIsLossModalOpen(true);
                                  }}
                                  title="Marcar Perdida"
                                  className="rounded-md p-1 text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                </button>
                              )}

                              {opp.status !== "open" && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    updateOpportunityMutation.mutate({
                                      opportunityPublicId: opp.publicId,
                                      status: "open",
                                    });
                                  }}
                                  title="Reabrir Negócio"
                                  className="rounded-md p-1 text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/60"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  if (window.confirm(`Excluir permanentemente a oportunidade "${opp.title}"?`)) {
                                    deleteOpportunityMutation.mutate({ opportunityPublicId: opp.publicId });
                                  }
                                }}
                                title="Excluir Oportunidade"
                                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3 font-semibold">Título</th>
                <th className="px-4 py-3 font-semibold">Cliente / Lead</th>
                <th className="px-4 py-3 font-semibold">Estágio</th>
                <th className="px-4 py-3 font-semibold">Valor</th>
                <th className="px-4 py-3 font-semibold">Responsável</th>
                <th className="px-4 py-3 font-semibold">Previsão</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {opportunities.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-400 dark:text-slate-500">
                    Nenhuma oportunidade encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                opportunities.map(opp => (
                  <tr
                    key={opp.publicId}
                    onClick={() => {
                      setSelectedOpportunity(opp);
                      setIsDetailOpen(true);
                    }}
                    className="cursor-pointer transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-2">
                        <span>{opp.title}</span>
                        {opp.title.includes("[Prospecção B2B]") && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                            <Sparkles className="h-2.5 w-2.5" />
                            IA
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                      {opp.companyName || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: `${opp.stageColor || "#6366F1"}18`,
                          color: opp.stageColor || "#6366F1",
                        }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: opp.stageColor || "#6366F1" }}
                        />
                        {opp.stageName || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatCentsToBrl(opp.valueCents)}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                      {opp.internalResponsible || "—"}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                      {opp.expectedCloseDate || "—"}
                    </td>
                    <td className="px-4 py-3">
                      {opp.status === "won" && (
                        <Badge className="border-0 bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                          Ganha
                        </Badge>
                      )}
                      {opp.status === "lost" && (
                        <Badge className="border-0 bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
                          Perdida
                        </Badge>
                      )}
                      {opp.status === "open" && (
                        <Badge
                          variant="outline"
                          className="border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          Aberta
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={e => {
                          e.stopPropagation();
                          setSelectedOpportunity(opp);
                          setIsDetailOpen(true);
                        }}
                        className="h-7 rounded-lg text-xs text-slate-700 hover:bg-slate-100 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                      >
                        Detalhes
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal: Nova Oportunidade */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="max-w-md rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
              Nova Oportunidade Comercial
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
              Cadastre um novo negócio no funil de vendas.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Título da Oportunidade *
              </label>
              <input
                type="text"
                placeholder="Ex.: Implantação Sistema CRM - Lote 1"
                value={formTitle}
                onChange={e => setFormTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Valor Estimado (R$)
                </label>
                <input
                  type="text"
                  placeholder="0,00"
                  value={formValue}
                  onChange={e => setFormValue(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Estágio Inicial *
                </label>
                <select
                  value={formStageId}
                  onChange={e => setFormStageId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  required
                >
                  {stages.map(s => (
                    <option key={s.publicId} value={s.publicId}>
                      {s.name} ({s.probabilityPct}%)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Cliente ou Lead Vinculado
              </label>
              <select
                value={formCrmClientId}
                onChange={e => setFormCrmClientId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="">Nenhum (avulso)</option>
                {allClientsAndLeads.map(item => (
                  <option key={item.crmClientId} value={item.crmClientId}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            {/* If lead selected, allow instant atomic conversion */}
            {allClientsAndLeads.find(c => c.crmClientId === formCrmClientId)?.isLead && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                <input
                  type="checkbox"
                  id="convertLead"
                  checked={formConvertLead}
                  onChange={e => setFormConvertLead(e.target.checked)}
                  className="rounded border-amber-300 dark:border-amber-700"
                />
                <label htmlFor="convertLead" className="cursor-pointer">
                  Converter este <strong>Lead em Cliente Ativo</strong> agora
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Responsável Interno
                </label>
                <input
                  type="text"
                  placeholder="Nome do consultor"
                  value={formResponsible}
                  onChange={e => setFormInternalResponsible(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Previsão de Fechamento
                </label>
                <input
                  type="date"
                  value={formExpectedCloseDate}
                  onChange={e => setFormExpectedCloseDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Observações Iniciais
              </label>
              <textarea
                rows={2}
                placeholder="Detalhes sobre a negociação..."
                value={formObservations}
                onChange={e => setFormObservations(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsCreateOpen(false)}
                className="rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={createOpportunityMutation.isPending}
                className="rounded-xl bg-blue-600 text-white hover:bg-blue-700"
              >
                {createOpportunityMutation.isPending ? "Cadastrando..." : "Cadastrar Oportunidade"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Detalhes da Oportunidade */}
      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          {selectedOpportunity && (
            <div className="space-y-4">
              <DialogHeader>
                <div className="flex items-center justify-between gap-2 pr-6">
                  <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white">
                    {selectedOpportunity.title}
                  </DialogTitle>
                  <div className="flex items-center gap-1.5">
                    {selectedOpportunity.status === "won" && (
                      <Badge className="border-0 bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                        Ganha
                      </Badge>
                    )}
                    {selectedOpportunity.status === "lost" && (
                      <Badge className="border-0 bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
                        Perdida
                      </Badge>
                    )}
                    {selectedOpportunity.status === "open" && (
                      <Badge
                        variant="outline"
                        className="border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                      >
                        Em Andamento
                      </Badge>
                    )}
                  </div>
                </div>
                <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedOpportunity.companyName ? `Cliente: ${selectedOpportunity.companyName}` : "Sem cliente vinculado"}
                </DialogDescription>
              </DialogHeader>

              {/* Status Actions Bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/90 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                <span className="font-semibold text-slate-600 dark:text-slate-400">Mudar Estágio:</span>
                <select
                  value={selectedOpportunity.stagePublicId}
                  onChange={e => handleStageTransition(selectedOpportunity, e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {stages.map(s => (
                    <option key={s.publicId} value={s.publicId}>
                      {s.name} ({s.probabilityPct}%)
                    </option>
                  ))}
                </select>

                <div className="ml-auto flex items-center gap-2">
                  {selectedOpportunity.status !== "won" && (
                    <Button
                      size="sm"
                      onClick={() => {
                        updateOpportunityMutation.mutate({
                          opportunityPublicId: selectedOpportunity.publicId,
                          status: "won",
                        });
                      }}
                      className="h-7 rounded-lg bg-emerald-600 text-[11px] text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                      Marcar Ganha
                    </Button>
                  )}

                  {selectedOpportunity.status !== "lost" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTargetLossStageId(null);
                        setLossReasonInput("");
                        setIsLossModalOpen(true);
                      }}
                      className="h-7 rounded-lg border-rose-200 bg-white text-[11px] text-rose-600 hover:bg-rose-50 dark:border-rose-900/70 dark:bg-slate-950 dark:text-rose-400 dark:hover:bg-rose-950/50"
                    >
                      <XCircle className="mr-1 h-3 w-3" />
                      Marcar Perdida
                    </Button>
                  )}

                  {selectedOpportunity.status !== "open" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        updateOpportunityMutation.mutate({
                          opportunityPublicId: selectedOpportunity.publicId,
                          status: "open",
                        });
                      }}
                      className="h-7 rounded-lg border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Reabrir
                    </Button>
                  )}
                </div>
              </div>

              {/* Tabs Navigation */}
              <div className="flex border-b border-slate-200 text-xs dark:border-slate-800">
                <button
                  onClick={() => setDetailTab("details")}
                  className={`px-4 py-2 font-semibold transition-colors ${
                    detailTab === "details"
                      ? "border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  Dados da Negociação
                </button>
                <button
                  onClick={() => setDetailTab("activities")}
                  className={`px-4 py-2 font-semibold transition-colors ${
                    detailTab === "activities"
                      ? "border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  Atividades & Tarefas
                </button>
                <button
                  onClick={() => setDetailTab("history")}
                  className={`px-4 py-2 font-semibold transition-colors ${
                    detailTab === "history"
                      ? "border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  Histórico de Estágios
                </button>
              </div>

              {/* Tab 1: Details (Edição direta + atalho Cadastro do Cliente) */}
              {detailTab === "details" && (
                <form
                  onSubmit={handleSaveOpportunityDetails}
                  data-testid="opportunity-detail-edit-form"
                  className="space-y-4 text-xs"
                >
                  <div className="space-y-3 rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/60">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                        Título da Negociação *
                      </label>
                      <input
                        type="text"
                        required
                        value={editTitle}
                        onChange={e => setEditTitle(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                          Valor Estimado (R$)
                        </label>
                        <input
                          type="text"
                          placeholder="0,00"
                          value={editValue}
                          onChange={e => setEditValue(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                          Previsão de Fechamento
                        </label>
                        <input
                          type="date"
                          value={editExpectedCloseDate}
                          onChange={e => setEditExpectedCloseDate(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                          Responsável Interno
                        </label>
                        <input
                          type="text"
                          placeholder="Nome do vendedor / responsável"
                          value={editResponsible}
                          onChange={e => setEditResponsible(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                        />
                      </div>
                      <div>
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                          Criada em
                        </span>
                        <div className="flex h-[34px] items-center rounded-xl border border-slate-200/80 bg-slate-100/70 px-3 font-semibold tabular-nums text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                          {selectedOpportunity.createdAt.slice(0, 10)}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                        Observações / Notas da Negociação
                      </label>
                      <textarea
                        rows={4}
                        placeholder="Adicione detalhes do orçamento, contato, prazos, medidas ou anotações comerciais..."
                        value={editObservations}
                        onChange={e => setEditObservations(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  {selectedOpportunity.lossReason && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                      <strong>Motivo de Perda:</strong> {selectedOpportunity.lossReason}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <div>
                      {selectedOpportunity.crmClientId && onNavigate && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setIsDetailOpen(false);
                            onNavigate("clients");
                          }}
                          className="gap-1.5 rounded-xl border-slate-200 bg-white text-xs text-blue-600 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400 dark:hover:bg-blue-950/50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Abrir Cadastro do Cliente
                        </Button>
                      )}
                    </div>

                    <Button
                      type="submit"
                      size="sm"
                      data-testid="opportunity-detail-save-btn"
                      disabled={updateOpportunityMutation.isPending}
                      className="gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      {updateOpportunityMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      {updateOpportunityMutation.isPending ? "Salvando..." : "Salvar alterações"}
                    </Button>
                  </div>
                </form>
              )}

              {/* Tab 2: Activities */}
              {detailTab === "activities" && (
                <div className="space-y-4 text-xs">
                  {/* Add Activity Form */}
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
                    <h5 className="font-bold text-slate-900 dark:text-white">Registrar Nova Atividade</h5>
                    <div className="mt-2.5 grid grid-cols-3 gap-2">
                      <select
                        value={activityType}
                        onChange={e => setActivityType(e.target.value as any)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="task">Tarefa</option>
                        <option value="call">Ligação</option>
                        <option value="meeting">Reunião</option>
                        <option value="followup">Follow-up</option>
                        <option value="note">Anotação</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Título da atividade *"
                        value={activityTitle}
                        onChange={e => setActivityTitle(e.target.value)}
                        className="col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={activityDueAt}
                        onChange={e => setActivityDueAt(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        placeholder="Atribuído a..."
                        value={activityAssignedTo}
                        onChange={e => setActivityAssignedTo(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                    <div className="mt-2.5 flex justify-end">
                      <Button
                        size="sm"
                        disabled={!activityTitle.trim() || createActivityMutation.isPending}
                        onClick={() => {
                          createActivityMutation.mutate({
                            opportunityPublicId: selectedOpportunity.publicId,
                            type: activityType,
                            title: activityTitle.trim(),
                            description: activityDescription || null,
                            dueAt: activityDueAt || null,
                            assignedTo: activityAssignedTo.trim() || "",
                          });
                        }}
                        className="h-7 rounded-lg bg-blue-600 text-[11px] text-white hover:bg-blue-700"
                      >
                        Salvar Atividade
                      </Button>
                    </div>
                  </div>

                  {/* Activities List */}
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-900 dark:text-white">Atividades Registradas</h5>
                    {activitiesQuery.data?.activities && activitiesQuery.data.activities.length > 0 ? (
                      activitiesQuery.data.activities.map(act => (
                        <div
                          key={act.publicId}
                          className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/70"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className="border-slate-200 bg-slate-50 text-[10px] capitalize text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                              >
                                {act.type}
                              </Badge>
                              <span
                                className={`font-semibold ${
                                  act.status === "completed"
                                    ? "line-through text-slate-400 dark:text-slate-500"
                                    : "text-slate-900 dark:text-white"
                                }`}
                              >
                                {act.title}
                              </span>
                            </div>
                            {act.dueAt && (
                              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                Vencimento: {act.dueAt.slice(0, 10)}
                              </div>
                            )}
                          </div>
                          {act.status !== "completed" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                updateActivityMutation.mutate({
                                  activityPublicId: act.publicId,
                                  status: "completed",
                                });
                              }}
                              className="h-7 rounded-lg text-xs text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                            >
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                              Concluir
                            </Button>
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="text-slate-400 dark:text-slate-500">Nenhuma atividade registrada.</p>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 3: History (Append-only) */}
              {detailTab === "history" && (
                <div className="space-y-3 text-xs">
                  <h5 className="font-bold text-slate-900 dark:text-white">Linha do Tempo de Estágios</h5>
                  <div className="space-y-2">
                    {historyQuery.data?.history && historyQuery.data.history.length > 0 ? (
                      historyQuery.data.history.map(item => (
                        <div
                          key={item.publicId}
                          className="flex items-start gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60"
                        >
                          <History className="mt-0.5 h-4 w-4 flex-shrink-0 text-slate-400 dark:text-slate-500" />
                          <div className="flex-1">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {item.notes || "Movimentação de estágio"}
                            </div>
                            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                              Por: <strong>{item.author}</strong> em {item.createdAt.slice(0, 19).replace("T", " ")}
                            </div>
                          </div>
                          <div className="font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatCentsToBrl(item.toValueCents)}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-slate-400 dark:text-slate-500">Sem histórico registrado.</p>
                    )}
                  </div>
                </div>
              )}

              {/* Rodapé do Modal de Detalhes: Excluir Oportunidade */}
              <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={deleteOpportunityMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Excluir permanentemente a oportunidade "${selectedOpportunity.title}"?`)) {
                      deleteOpportunityMutation.mutate({ opportunityPublicId: selectedOpportunity.publicId });
                    }
                  }}
                  className="gap-1.5 rounded-xl text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir Oportunidade
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIsDetailOpen(false)}
                  className="rounded-xl border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Fechar
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: Motivo de Perda */}
      <Dialog open={isLossModalOpen} onOpenChange={setIsLossModalOpen}>
        <DialogContent className="max-w-sm rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
              Marcar como Oportunidade Perdida
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
              Informe o motivo de perda para fins de histórico e inteligência comercial.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Motivo da Perda *
              </label>
              <textarea
                rows={3}
                placeholder="Ex.: Preço superior ao concorrente, timing desfavorável, descontinuidade do projeto..."
                value={lossReasonInput}
                onChange={e => setLossReasonInput(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                required
              />
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsLossModalOpen(false)}
              className="rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleConfirmLoss}
              className="rounded-xl bg-rose-600 text-white hover:bg-rose-700"
            >
              Confirmar Perda
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
