import { useState } from "react";
import { toast } from "sonner";
import { Database, RefreshCw, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

function when(value: string | Date | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function AdminBackupsSection() {
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const health = trpc.megaadmin.backupHealth.useQuery();
  const list = trpc.megaadmin.listBackups.useQuery();
  const info = trpc.megaadmin.getBackupInfo.useQuery({ backupId: selected || "" }, { enabled: Boolean(selected) });
  const create = trpc.megaadmin.createBackup.useMutation();
  const verify = trpc.megaadmin.verifyBackup.useMutation();
  const restore = trpc.megaadmin.restoreBackup.useMutation();

  const refreshAll = () => {
    void health.refetch();
    void list.refetch();
  };

  const onCreate = async () => {
    try {
      const result = await create.mutateAsync();
      toast.success(`Backup ${result.backupId} criado.`);
      refreshAll();
    } catch (error: any) {
      toast.error(error?.message || "Erro ao criar backup");
    }
  };

  const onVerify = async (backupId: string) => {
    try {
      const result = await verify.mutateAsync({ backupId });
      if (result.ok) toast.success("Integridade verificada: todos os testes passaram.");
      else toast.error("Integridade com problemas: veja os detalhes abaixo.");
    } catch (error: any) {
      toast.error(error?.message || "Erro ao verificar backup");
    }
  };

  const onRestore = async (backupId: string) => {
    try {
      await restore.mutateAsync({ backupId, confirmation: "RESTAURAR" });
      toast.success("Backup restaurado. Os dados foram recarregados do banco.");
      setConfirmText("");
      setSelected(null);
      refreshAll();
    } catch (error: any) {
      toast.error(error?.message || "Erro ao restaurar backup");
    }
  };

  const h = health.data;
  const backups: any[] = list.data?.backups ?? [];

  return (
    <section className="space-y-6" data-testid="admin-backups-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Backups</h2>
          <p className="mt-1 text-sm text-slate-400">Snapshots do estado administrativo dos clientes, com verificação de integridade.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={refreshAll} className="inline-flex items-center gap-2 rounded-2xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:border-cyan-400/40">
            <RefreshCw className={cn("h-4 w-4", (health.isFetching || list.isFetching) && "animate-spin")} /> Atualizar
          </button>
          <button
            onClick={onCreate}
            disabled={create.isPending}
            className="rounded-2xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-600"
          >
            {create.isPending ? "Criando..." : "+ Criar backup manual"}
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-3xl border border-white/10 bg-white/[.03] p-5">
          <p className="text-sm text-slate-400">Situação</p>
          <p className={cn("mt-1 text-xl font-semibold", h?.health === "ok" ? "text-emerald-300" : h ? "text-amber-300" : "text-slate-300")}>
            {!h ? "Carregando…" : h.health === "ok" ? "Backup recente" : h.health === "stale" ? "Backup desatualizado" : h.health === "none" ? "Sem backup bem-sucedido" : "Banco não configurado"}
          </p>
          <p className="mt-1 text-xs text-slate-500">Último sucesso: {when(h?.lastSuccessAt)}{h?.ageHours !== null && h?.ageHours !== undefined ? ` (há ${h.ageHours} h)` : ""}</p>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/[.03] p-5">
          <p className="text-sm text-slate-400">Agendamento automático</p>
          <p className="mt-1 text-xl font-semibold text-amber-300">{h?.schedule.configured ? "Configurado" : "Não configurado"}</p>
          <p className="mt-1 text-xs text-slate-500">{h?.schedule.note}</p>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/[.03] p-5">
          <p className="text-sm text-slate-400">Backups armazenados</p>
          <p className="mt-1 text-xl font-semibold text-white">{h?.total ?? "—"}</p>
          <p className="mt-1 text-xs text-slate-500">{h?.scope}</p>
        </div>
      </div>

      {(health.isError || list.isError) && (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          Falha ao carregar backups: {health.error?.message ?? list.error?.message}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70 lg:col-span-2">
          <div className="border-b border-white/10 p-4 font-semibold text-white">Histórico de backups</div>
          <div className="max-h-96 divide-y divide-white/5 overflow-y-auto">
            {backups.length > 0 ? (
              backups.map((backup) => (
                <button
                  key={backup.backupId}
                  onClick={() => { setSelected(backup.backupId); setConfirmText(""); verify.reset(); }}
                  className={cn("block w-full p-4 text-left transition", selected === backup.backupId ? "border-l-2 border-blue-500 bg-blue-900/30" : "hover:bg-white/[.03]")}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-white">{when(backup.backupTimestamp)}</p>
                      <p className="mt-1 text-xs text-slate-400">{backup.totalClients} clientes • {backup.totalConversations} conversas • {backup.totalTickets} chamados</p>
                    </div>
                    <span className={cn("rounded px-2 py-1 text-xs font-medium", backup.status === "success" ? "bg-green-900/30 text-green-400" : backup.status === "failed" ? "bg-red-900/30 text-red-400" : "bg-yellow-900/30 text-yellow-400")}>
                      {backup.status === "success" ? "✓ OK" : backup.status === "failed" ? "✗ Erro" : "⚠ Parcial"}
                    </span>
                  </div>
                </button>
              ))
            ) : (
              <div className="p-8 text-center text-slate-400">
                <Database className="mx-auto mb-2 h-12 w-12 opacity-50" />
                <p>{list.isLoading ? "Carregando…" : "Nenhum backup disponível. Use “Criar backup manual” para gerar o primeiro."}</p>
              </div>
            )}
          </div>
        </div>

        {selected && info.data && (
          <div className="space-y-4 rounded-3xl border border-white/10 bg-slate-950/70 p-4">
            <h3 className="font-semibold text-white">Detalhes do backup</h3>
            <dl className="space-y-2 text-sm">
              <div><dt className="text-slate-400">ID</dt><dd className="break-all font-mono text-xs text-white">{info.data.backupId}</dd></div>
              <div><dt className="text-slate-400">Criado em</dt><dd className="text-white">{when(info.data.backupTimestamp)}</dd></div>
              <div><dt className="text-slate-400">Status</dt><dd className={info.data.status === "success" ? "text-green-400" : "text-red-400"}>{info.data.status}</dd></div>
              {info.data.errorMessage && <div><dt className="text-slate-400">Erro registrado</dt><dd className="text-red-300">{info.data.errorMessage}</dd></div>}
            </dl>
            <button
              onClick={() => onVerify(selected)}
              disabled={verify.isPending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-400/40 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-400/10 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" /> {verify.isPending ? "Verificando…" : "Verificar integridade"}
            </button>
            {verify.data && verify.data.backupId === selected && (
              <ul className="space-y-1 text-xs" data-testid="backup-verification">
                {verify.data.checks.map((check) => (
                  <li key={check.name} className={check.ok ? "text-emerald-300" : "text-rose-300"}>
                    {check.ok ? "✓" : "✗"} {check.name}: {check.detail}
                  </li>
                ))}
              </ul>
            )}
            <div className="rounded-xl border border-amber-300/30 bg-amber-400/10 p-3 text-xs text-amber-200">
              Restaurar substitui os dados administrativos atuais por este snapshot. Digite <strong>RESTAURAR</strong> para habilitar.
              <input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="RESTAURAR"
                className="mt-2 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-white outline-none"
              />
            </div>
            <button
              onClick={() => onRestore(selected)}
              disabled={restore.isPending || confirmText !== "RESTAURAR"}
              className="w-full rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:bg-gray-600"
            >
              {restore.isPending ? "Restaurando..." : "Restaurar backup"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

