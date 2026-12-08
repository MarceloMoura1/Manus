import React, { useState } from "react";
import { trpc } from "@/lib/trpc";
import type { CrmWhatsAppIntent } from "../../../../shared/crm";
import {
  AlertTriangle,
  Clock,
  CheckCircle2,
  Phone,
  MessageSquare,
  ArrowRight,
  Target,
  Building2,
  Calendar,
  Sparkles,
  RefreshCw,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface RiskRadarProps {
  onNavigate?: (section: any) => void;
  onClientNavigate?: (intent: CrmWhatsAppIntent) => void;
  whatsappConnected?: boolean;
  canStartConversation?: boolean;
  onQuickTask?: (opportunityPublicId: string) => void;
}

function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function RiskRadar({
  onNavigate,
  onClientNavigate,
  whatsappConnected,
  canStartConversation,
  onQuickTask,
}: RiskRadarProps) {
  const [activeBucket, setActiveBucket] = useState<"stalled" | "overdue" | "no_step">("stalled");

  const { data: radar, isLoading, refetch, isFetching } =
    trpc.crm.opportunities.radar.useQuery(undefined, { refetchOnWindowFocus: false });

  const stalled = radar?.stalledDeals || [];
  const overdue = radar?.overdueActivities || [];
  const noStep = radar?.dealsWithoutNextStep || [];
  const totalAtRisk = radar?.totalAtRisk || 0;

  if (isLoading) {
    return (
      <div className="flex animate-pulse items-center justify-center rounded-2xl border border-slate-200/90 bg-white p-4 py-8 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
        <RefreshCw className="mr-2 h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400" />
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Varrendo oportunidades e atividades em risco...
        </span>
      </div>
    );
  }

  if (totalAtRisk === 0) {
    return (
      <div className="flex items-center justify-between rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-4 shadow-sm dark:border-emerald-900/60 dark:bg-emerald-950/20">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h4 className="text-xs font-bold text-emerald-900 dark:text-emerald-300">
              Radar Comercial: Nenhuma demanda em risco no momento
            </h4>
            <p className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
              Todas as oportunidades ativas possuem movimentação recente ou próximo passo agendado.
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => refetch()}
          className="h-7 rounded-lg text-xs text-emerald-700 hover:bg-emerald-100/70 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-amber-200/90 bg-amber-50/50 p-4 shadow-sm dark:border-amber-900/60 dark:bg-amber-950/20">
      {/* Header */}
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            Radar de Risco Comercial ({totalAtRisk} demandas necessitam de atenção)
          </h4>
        </div>

        {/* Filter Buckets */}
        <div className="flex items-center gap-1 rounded-xl border border-amber-200/90 bg-white p-0.5 dark:border-amber-900/60 dark:bg-[#0B1120]">
          <button
            type="button"
            onClick={() => setActiveBucket("stalled")}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              activeBucket === "stalled"
                ? "bg-amber-500 text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            Parados 7d+ ({stalled.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveBucket("overdue")}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              activeBucket === "overdue"
                ? "bg-rose-600 text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            Tarefas Atrasadas ({overdue.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveBucket("no_step")}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              activeBucket === "no_step"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            Sem Próximo Passo ({noStep.length})
          </button>
        </div>
      </div>

      {/* Items List */}
      <div className="max-h-60 space-y-2 overflow-y-auto">
        {activeBucket === "stalled" &&
          stalled.map((deal) => (
            <div
              key={deal.publicId}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white p-3 text-xs shadow-sm dark:border-slate-800 dark:bg-[#0B1120]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-slate-900 dark:text-white">
                    {deal.title}
                  </span>
                  <Badge
                    variant="outline"
                    className="border-amber-300 bg-amber-50 px-1.5 py-0 text-[10px] text-amber-700 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    Parado há {deal.daysStalled} dias
                  </Badge>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Estágio: <strong className="text-slate-700 dark:text-slate-200">{deal.stageName}</strong></span>
                  {deal.companyName && <span>Cliente: {deal.companyName}</span>}
                  <span className="tabular-nums">Valor: {formatMoney(deal.valueCents)}</span>
                </div>
              </div>

              <div className="flex flex-shrink-0 items-center gap-1.5">
                {onQuickTask && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onQuickTask(deal.publicId)}
                    className="h-7 gap-1 rounded-lg border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3 w-3" /> Agendar Ação
                  </Button>
                )}
                {onNavigate && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onNavigate("pipeline")}
                    className="h-7 rounded-lg text-[11px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
                  >
                    Ir ao Funil
                  </Button>
                )}
              </div>
            </div>
          ))}

        {activeBucket === "overdue" &&
          overdue.map((act) => (
            <div
              key={act.publicId}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white p-3 text-xs shadow-sm dark:border-slate-800 dark:bg-[#0B1120]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-slate-900 dark:text-white">
                    {act.title}
                  </span>
                  <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">
                    Atrasada há {act.daysOverdue} dia(s)
                  </Badge>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  {act.opportunityTitle && <span>Deal: {act.opportunityTitle}</span>}
                  {act.companyName && <span>Cliente: {act.companyName}</span>}
                  {act.assignedTo && <span>Resp: {act.assignedTo}</span>}
                </div>
              </div>

              <div className="flex flex-shrink-0 items-center gap-1.5">
                {onNavigate && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onNavigate("activities")}
                    className="h-7 gap-1 rounded-lg border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Concluir / Remarcar
                  </Button>
                )}
              </div>
            </div>
          ))}

        {activeBucket === "no_step" &&
          noStep.map((deal) => (
            <div
              key={deal.publicId}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white p-3 text-xs shadow-sm dark:border-slate-800 dark:bg-[#0B1120]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-slate-900 dark:text-white">
                    {deal.title}
                  </span>
                  <Badge
                    variant="outline"
                    className="border-indigo-200 bg-indigo-50 px-1.5 py-0 text-[10px] text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-300"
                  >
                    Sem follow-up futuro
                  </Badge>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Estágio: <strong className="text-slate-700 dark:text-slate-200">{deal.stageName}</strong></span>
                  {deal.companyName && <span>Cliente: {deal.companyName}</span>}
                  <span className="tabular-nums">Valor: {formatMoney(deal.valueCents)}</span>
                </div>
              </div>

              <div className="flex flex-shrink-0 items-center gap-1.5">
                {onQuickTask && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onQuickTask(deal.publicId)}
                    className="h-7 gap-1 rounded-lg border-indigo-200 bg-indigo-50 text-[11px] text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70"
                  >
                    <Plus className="h-3 w-3" /> Agendar Próximo Passo
                  </Button>
                )}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
