import { useEffect, useState } from "react";
import {
  Building2,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Coins,
  History,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { formatDateTime } from "@/lib/conversationDateTime";

export interface AdminProspectingQuotaPanelProps {
  clientId: string;
  initialMonthlyLimit?: number;
  onQuotaSaved?: () => void;
}

const QUICK_QUOTA_PRESETS = [
  { value: 0, label: "0 - Bloqueado" },
  { value: 25, label: "25" },
  { value: 50, label: "50" },
  { value: 100, label: "100" },
  { value: 250, label: "250" },
  { value: 500, label: "500" },
];

const ADMIN_REFERENCE_BUDGET_CREDITS = 2500;

export function AdminProspectingQuotaPanel({
  clientId,
  initialMonthlyLimit = 100,
  onQuotaSaved,
}: AdminProspectingQuotaPanelProps) {
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const { data, isLoading, isFetching, refetch } =
    trpc.admin.clientProspectingUsage.useQuery(
      { clientId, page, pageSize },
      { enabled: Boolean(clientId), refetchOnWindowFocus: false }
    );

  const [limitInput, setLimitInput] = useState<string>(String(initialMonthlyLimit));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (data?.monthlyLimit !== undefined && !dirty) {
      setLimitInput(String(data.monthlyLimit));
    }
  }, [data?.monthlyLimit, dirty]);

  const updateQuota = trpc.megaadmin.updateClientInfo.useMutation({
    onSuccess() {
      toast.success("Cota mensal de Prospecção B2B atualizada com sucesso.");
      setDirty(false);
      void refetch();
      onQuotaSaved?.();
    },
    onError(err) {
      toast.error(err.message || "Falha ao salvar cota mensal de Prospecção B2B.");
    },
  });

  const parsedLimit = Math.max(
    0,
    Math.min(100000, Number.parseInt(limitInput || "0", 10) || 0)
  );
  const estimatedCompaniesForInput = parsedLimit * 20;
  const adminBudgetPct = Math.min(
    100,
    Math.round((parsedLimit / ADMIN_REFERENCE_BUDGET_CREDITS) * 1000) / 10
  );

  const monthlyLimit = data?.monthlyLimit ?? initialMonthlyLimit;
  const usedThisMonth = data?.usedThisMonth ?? 0;
  const remainingThisMonth = data?.remainingThisMonth ?? Math.max(0, monthlyLimit - usedThisMonth);
  const estimatedCompaniesRemaining = data?.estimatedCompaniesRemaining ?? remainingThisMonth * 20;
  const searchesCountThisMonth = data?.searchesCountThisMonth ?? 0;
  const companiesFoundThisMonth = data?.companiesFoundThisMonth ?? 0;
  const totalCreditsAllTime = data?.totalCreditsAllTime ?? 0;

  const percentUsed =
    monthlyLimit <= 0
      ? 100
      : Math.min(100, Math.round((usedThisMonth / monthlyLimit) * 100));

  const progressBarColor =
    monthlyLimit <= 0 || percentUsed >= 100
      ? "bg-rose-500"
      : percentUsed >= 80
        ? "bg-amber-500"
        : "bg-emerald-500";

  const handleSaveQuota = () => {
    updateQuota.mutate({
      clientId,
      monthlyProspectingLimit: parsedLimit,
    });
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-cyan-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Cota & Histórico de Prospecção B2B
            </h3>
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
              Serper.dev / Google Maps
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Controle a franquia mensal individual de créditos de busca B2B e audite todas as pesquisas executadas por este cliente.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin text-cyan-400" : ""}`} />
          Atualizar
        </button>
      </div>

      {/* BLOCO A — Configuração & Calculadora de Cota Mensal */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[.02] lg:col-span-7">
          <div className="flex items-center gap-2">
            <Coins className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Configuração da Cota Mensal
            </h4>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Créditos Mensais Liberados (Prospecção B2B)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="number"
                min={0}
                max={100000}
                step={1}
                value={limitInput}
                onChange={(e) => {
                  setLimitInput(e.target.value);
                  setDirty(true);
                }}
                className="w-40 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold tabular-nums text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-white/15 dark:bg-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleSaveQuota}
                disabled={updateQuota.isPending}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-sm transition hover:opacity-95 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {updateQuota.isPending ? "Salvando..." : "Salvar Cota de Prospecção"}
              </button>
            </div>
          </div>

          {/* Atalhos rápidos em pílula */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Atalhos rápidos:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUOTA_PRESETS.map((preset) => {
                const isSelected = parsedLimit === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => {
                      setLimitInput(String(preset.value));
                      setDirty(true);
                    }}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      isSelected
                        ? preset.value === 0
                          ? "border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                          : "border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-white/25 dark:hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Card Calculadora em Tempo Real */}
        <div className="flex flex-col justify-between rounded-2xl border border-cyan-200/80 bg-cyan-50/50 p-5 shadow-sm dark:border-cyan-500/20 dark:bg-cyan-500/5 lg:col-span-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                Calculadora em Tempo Real
              </h4>
            </div>
            {parsedLimit === 0 ? (
              <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                <strong>Prospecção bloqueada:</strong> este cliente não poderá executar novas pesquisas B2B até que créditos mensais sejam liberados.
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                Equivale a até{" "}
                <strong className="text-sm font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
                  {estimatedCompaniesForInput.toLocaleString("pt-BR")} empresas prospectadas/mês
                </strong>{" "}
                (considerando 20 empresas por crédito Serper.dev).
              </p>
            )}
          </div>

          <div className="mt-4 rounded-xl border border-cyan-200/70 bg-white/80 p-3 text-[11px] text-slate-600 dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-300">
            <div className="flex items-center justify-between">
              <span>Fatia do pacote base ({ADMIN_REFERENCE_BUDGET_CREDITS.toLocaleString("pt-BR")} créd.):</span>
              <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                {adminBudgetPct}%
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between text-slate-500 dark:text-slate-400">
              <span>Histórico acumulado (all-time):</span>
              <span className="font-semibold tabular-nums">
                {totalCreditsAllTime.toLocaleString("pt-BR")} crédito(s)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* BLOCO B — Resumo de Consumo do Mês Atual (4 mini-KPIs + barra de progresso) */}
      <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[.02]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-blue-500 dark:text-blue-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Consumo no Mês Atual
            </h4>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
              monthlyLimit <= 0 || percentUsed >= 100
                ? "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                : percentUsed >= 80
                  ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            }`}
          >
            {monthlyLimit <= 0 ? "Bloqueado (0 créd.)" : `${percentUsed}% utilizado`}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-white/10 dark:bg-slate-900/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Liberado no Mês
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {monthlyLimit.toLocaleString("pt-BR")}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              créditos configurados
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-white/10 dark:bg-slate-900/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Consumido no Mês
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {usedThisMonth.toLocaleString("pt-BR")}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {searchesCountThisMonth.toLocaleString("pt-BR")}{" "}
              {searchesCountThisMonth === 1 ? "busca realizada" : "buscas realizadas"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-white/10 dark:bg-slate-900/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Saldo Restante
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {remainingThisMonth.toLocaleString("pt-BR")}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              até {estimatedCompaniesRemaining.toLocaleString("pt-BR")} empresas
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-white/10 dark:bg-slate-900/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Empresas Encontradas no Mês
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
              {companiesFoundThisMonth.toLocaleString("pt-BR")}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              resultados retornados
            </div>
          </div>
        </div>

        {/* Barra de progresso visual */}
        <div className="space-y-1.5">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className={`h-full rounded-full transition-all duration-300 ${progressBarColor}`}
              style={{ width: `${percentUsed}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>0 créditos</span>
            <span className="tabular-nums font-medium">
              {usedThisMonth.toLocaleString("pt-BR")} / {monthlyLimit.toLocaleString("pt-BR")} créditos
            </span>
          </div>
        </div>
      </div>

      {/* BLOCO C — Histórico Auditável de Pesquisas do Cliente */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-white/10 dark:bg-white/[.02]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Histórico Auditável de Pesquisas
            </h4>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data?.totalLogs ?? 0} {(data?.totalLogs ?? 0) === 1 ? "registro" : "registros"}
          </span>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-xs text-slate-500 dark:text-slate-400">
            <RefreshCw className="h-4 w-4 animate-spin text-cyan-400" />
            Carregando histórico de pesquisas...
          </div>
        ) : !data?.logs || data.logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
              <Search className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Nenhuma pesquisa B2B realizada ainda
            </p>
            <p className="max-w-md text-xs text-slate-500 dark:text-slate-400">
              Assim que algum operador deste cliente utilizar o buscador de Prospecção B2B, cada consulta aparecerá auditada aqui com data, nicho, região e créditos debitados.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-white/10 dark:bg-slate-900/80 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Data/Hora</th>
                    <th className="px-4 py-3 font-semibold">Usuário</th>
                    <th className="px-4 py-3 font-semibold">Nicho Pesquisado</th>
                    <th className="px-4 py-3 font-semibold">Cidade/UF</th>
                    <th className="px-4 py-3 text-right font-semibold">Empresas Retornadas</th>
                    <th className="px-4 py-3 text-right font-semibold">Créditos Gastos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {data.logs.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[.03]"
                    >
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">
                        {log.userName || log.userId || "Operador"}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {log.niche}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">
                        {log.city && log.state
                          ? `${log.city} / ${log.state}`
                          : log.city || log.state || "Brasil"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3 w-3 text-slate-400" />
                          {log.resultsCount}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                          -{log.creditsUsed} {log.creditsUsed === 1 ? "crédito" : "créditos"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Paginação */}
            {data.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200/80 px-5 py-3 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
                <span className="tabular-nums">
                  Página {data.page} de {data.totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={page >= data.totalPages}
                    onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300"
                  >
                    Próxima
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

