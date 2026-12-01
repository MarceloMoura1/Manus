import { useState } from "react";
import { RefreshCw, TrendingUp, Cpu, Building2, Users, Activity, Clock } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { formatDateTime } from "@/lib/conversationDateTime";

export interface AdminTokenUsagePanelProps {
  fixedClientId?: string;
  clients?: Array<{ clientId: string; company: string }>;
}

type PeriodOption = "today" | "week" | "month" | "current_cycle" | "all";

function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`;
  }
  return n.toLocaleString("pt-BR");
}

function formatBRL(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function formatUSD(v: number): string {
  return `$${v.toFixed(4)} USD`;
}

export function AdminTokenUsagePanel({ fixedClientId, clients = [] }: AdminTokenUsagePanelProps) {
  const [selectedClientId, setSelectedClientId] = useState<string>(fixedClientId || "all");
  const [period, setPeriod] = useState<PeriodOption>("current_cycle");

  const activeClientId = fixedClientId || selectedClientId;

  const { data, isLoading, isFetching, refetch } = trpc.tokenUsage.getSummary.useQuery(
    { clientId: activeClientId, period },
    { refetchOnWindowFocus: false }
  );

  const { data: history, refetch: refetchHistory } = trpc.tokenUsage.getHistory.useQuery(
    { clientId: activeClientId, limit: 20, offset: 0 },
    { refetchOnWindowFocus: false }
  );

  const periods: Array<{ key: PeriodOption; label: string }> = [
    { key: "today", label: "Hoje" },
    { key: "week", label: "7 dias" },
    { key: "month", label: "30 dias" },
    { key: "current_cycle", label: "Ciclo Atual" },
    { key: "all", label: "Total" },
  ];

  const handleRefresh = () => {
    void refetch();
    void refetchHistory();
  };

  return (
    <div className="rounded-2xl border border-purple-400/20 bg-purple-400/5 p-5 space-y-5">
      {/* Cabeçalho + Filtros */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-5 w-5 text-purple-400" />
          <h4 className="text-sm font-semibold text-white">Uso de Tokens de IA (Fonte Única)</h4>
          <span className="rounded-full bg-purple-400/10 border border-purple-400/20 px-2 py-0.5 text-xs text-purple-300">
            Auditoria Financeira
          </span>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isFetching}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1 text-xs text-slate-300 hover:text-white transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin text-purple-300" : ""}`} />
          Atualizar
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Seletor de período */}
        <div className="flex flex-wrap gap-1.5">
          {periods.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPeriod(p.key)}
              className={`rounded-lg px-3 py-1.5 text-xs transition ${
                period === p.key
                  ? "bg-purple-500 text-white font-medium"
                  : "border border-white/10 text-slate-400 hover:text-white"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Filtro por Cliente / Tenant (visão global do MegaAdmin) */}
        {!fixedClientId && (
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-slate-400" />
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="rounded-xl border border-white/10 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-purple-400"
            >
              <option value="all">Todos os Clientes</option>
              <option value="megaadmin">Plataforma / Hermes (MegaAdmin)</option>
              {clients.map((c) => (
                <option key={c.clientId} value={c.clientId}>
                  {c.company}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-8 text-slate-400 text-sm">Carregando telemetria...</div>
      ) : data ? (
        <>
          {/* KPIs Principais */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 text-center">
              <div className="text-2xl font-bold text-purple-300">{formatTokens(data.totalTokens)}</div>
              <div className="text-xs text-slate-400 mt-0.5">Total de Tokens</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 text-center">
              <div className="text-xl font-bold text-emerald-300">{formatBRL(data.estimatedCostBRL)}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {formatUSD(data.estimatedCostUSD)} • USD/BRL {data.usdToBrlRate.toFixed(2)}
              </div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 text-center">
              <div className="text-2xl font-bold text-cyan-300">{data.totalCalls}</div>
              <div className="text-xs text-slate-400 mt-0.5">Chamadas Gemini</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 text-center">
              <div className="text-2xl font-bold text-yellow-300">{data.uniqueUsers}</div>
              <div className="text-xs text-slate-400 mt-0.5">Operadores / Bot</div>
            </div>
          </div>

          {/* Quebra técnica: Entrada / Raciocínio / Saída */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 space-y-1">
              <div className="text-slate-400 flex items-center justify-between">
                <span>Tokens de Entrada (Prompt)</span>
                <Cpu className="h-3.5 w-3.5 text-sky-400" />
              </div>
              <div className="text-white text-base font-semibold">{data.promptTokens.toLocaleString("pt-BR")}</div>
              <div className="text-slate-500">Cache hit: {data.cachedTokens.toLocaleString("pt-BR")} tk</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 space-y-1">
              <div className="text-slate-400 flex items-center justify-between">
                <span>Tokens de Raciocínio (Thinking)</span>
                <Cpu className="h-3.5 w-3.5 text-amber-400" />
              </div>
              <div className="text-amber-200 text-base font-semibold">{data.thinkingTokens.toLocaleString("pt-BR")}</div>
              <div className="text-slate-500">Computados na precificação real</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 space-y-1">
              <div className="text-slate-400 flex items-center justify-between">
                <span>Tokens de Saída (Candidates)</span>
                <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="text-white text-base font-semibold">{data.candidatesTokens.toLocaleString("pt-BR")}</div>
              <div className="text-slate-500">{data.functionCalls} tool/function calls</div>
            </div>
          </div>

          {/* Consumo por Atividade */}
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-2">
              <Activity className="h-3.5 w-3.5 text-purple-400" />
              Consumo por Atividade
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {data.byActivity.map((act) => (
                <div key={act.activityType} className="rounded-xl border border-white/10 bg-white/[.02] p-3 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">{act.label}</span>
                    <span className="text-slate-400 font-mono">{act.percentage}%</span>
                  </div>
                  <div className="text-sm font-bold text-purple-300">{formatTokens(act.tokens)}</div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>{act.calls} chamadas</span>
                    <span className="text-emerald-300 font-medium">{formatBRL(act.costBrl)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Ranking por Cliente (quando em modo global) */}
          {activeClientId === "all" && data.byClient.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-2">
                <Building2 className="h-3.5 w-3.5 text-cyan-400" />
                Ranking por Cliente
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {data.byClient.map((cli) => (
                  <button
                    key={cli.clientId}
                    type="button"
                    onClick={() => !fixedClientId && setSelectedClientId(cli.clientId)}
                    className="w-full text-left flex items-center justify-between rounded-lg bg-white/[.02] hover:bg-white/[.05] px-3 py-2 transition"
                  >
                    <div className="min-w-0 pr-3">
                      <span className="text-xs font-medium text-white truncate block">{cli.companyName}</span>
                      <span className="text-[11px] text-slate-500">{cli.calls} chamadas • {cli.percentage}% do volume</span>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-semibold text-purple-300 block">{formatTokens(cli.tokens)}</span>
                      <span className="text-[11px] text-emerald-300">{formatBRL(cli.costBrl)} ({formatUSD(cli.costUsd)})</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Ranking por Usuário / Operador */}
          {data.topUsers.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-2">
                <Users className="h-3.5 w-3.5 text-emerald-400" />
                Consumo por Usuário / Sistema
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {data.topUsers.map((u) => (
                  <div key={u.userId} className="flex items-center justify-between rounded-lg bg-white/[.02] px-3 py-2">
                    <div className="min-w-0 pr-3">
                      <span className="text-xs font-medium text-slate-200 truncate block">{u.name}</span>
                      {u.email && <span className="text-[11px] text-slate-500 font-mono truncate block">{u.email}</span>}
                    </div>
                    <div className="flex items-center gap-4 shrink-0 text-right">
                      <div>
                        <span className="text-xs font-semibold text-purple-300 block">{formatTokens(u.tokens)}</span>
                        <span className="text-[11px] text-slate-500">{u.calls} chamadas</span>
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-emerald-300 block">{formatBRL(u.costBrl)}</span>
                        <span className="text-[10px] text-slate-500">{formatUSD(u.costUsd)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.totalCalls === 0 && (
            <div className="text-center py-4 text-slate-500 text-sm">
              Nenhum consumo Gemini registrado no período selecionado.
            </div>
          )}
        </>
      ) : null}

      {/* Auditoria Recente (sem duplicações) */}
      {history && history.items.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-2">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            Auditoria Recente ({history.total} registros)
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {history.items.map((item) => (
              <div key={item.id} className="flex items-center justify-between rounded-lg bg-white/[.02] px-3 py-2 text-xs gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="rounded-md border border-purple-400/20 bg-purple-400/10 px-1.5 py-0.5 text-[10px] text-purple-200">
                      {item.activityLabel}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">{item.model}</span>
                    <span className="text-slate-500">{formatDateTime(item.createdAt)}</span>
                  </div>
                  <div className="text-slate-300 truncate mt-0.5">{item.userEmail}</div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-mono font-semibold text-purple-300 block">
                    {item.totalTokens.toLocaleString("pt-BR")} tk
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    In:{item.promptTokens} • Th:{item.thinkingTokens} • Out:{item.candidatesTokens}
                  </span>
                  <span className="text-[10px] text-emerald-300 block">{formatBRL(item.costBrl)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

