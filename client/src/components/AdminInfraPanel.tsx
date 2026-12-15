import { useState } from "react";
import { Activity, AlertTriangle, Cpu, HardDrive, MemoryStick, RefreshCw, ShieldAlert, Coins, Server, Clock3 } from "lucide-react";
import { trpc } from "@/lib/trpc";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d ? `${d}d` : null, d || h ? `${h}h` : null, `${m}m`].filter(Boolean).join(" ");
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function Bar({ percent, tone }: { percent: number; tone?: "ok" | "warning" | "critical" }) {
  const auto = percent >= 90 ? "critical" : percent >= 75 ? "warning" : "ok";
  const level = tone ?? auto;
  return (
    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={cn("h-full rounded-full transition-all", level === "critical" ? "bg-rose-500" : level === "warning" ? "bg-amber-400" : "bg-emerald-400")}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </div>
  );
}

function Card({ title, icon: Icon, children, className }: { title: string; icon: any; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-3xl border border-white/10 bg-white/[.03] p-5", className)}>
      <div className="mb-3 flex items-center gap-2 text-sm text-slate-400">
        <Icon className="h-4 w-4 text-emerald-300" /> {title}
      </div>
      {children}
    </div>
  );
}

const severityStyle: Record<string, string> = {
  critical: "border-rose-400/40 bg-rose-500/10 text-rose-200",
  warning: "border-amber-300/40 bg-amber-400/10 text-amber-200",
  info: "border-sky-300/30 bg-sky-400/10 text-sky-200",
};
const severityLabel: Record<string, string> = { critical: "Crítico", warning: "Atenção", info: "Info" };
const levelLabel: Record<string, string> = { ok: "Normal", warning: "Próximo do teto", critical: "Teto atingido", blocked: "Bloqueado (cota 0)" };

export function AdminInfraPanel() {
  const [severity, setSeverity] = useState<"" | "info" | "warning" | "critical">("");
  const [source, setSource] = useState<"" | "megaadmin" | "host_auth_log">("");
  const snapshot = trpc.admin.infra.snapshot.useQuery(undefined, { refetchInterval: 15_000, refetchOnWindowFocus: true });
  const tokens = trpc.admin.infra.prospectingTokens.useQuery(undefined, { refetchInterval: 60_000 });
  const storage = trpc.admin.infra.tenantStorage.useQuery(undefined, { refetchInterval: 120_000 });
  const security = trpc.admin.infra.securityEvents.useQuery(
    { severity: severity || undefined, source: source || undefined, limit: 100 },
    { refetchInterval: 20_000 },
  );
  const s = snapshot.data;

  const refetchAll = () => {
    void snapshot.refetch();
    void tokens.refetch();
    void storage.refetch();
    void security.refetch();
  };

  return (
    <section className="space-y-6" data-testid="admin-infra-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold text-white">Servidor, recursos e segurança</h3>
          <p className="text-sm text-slate-400">
            Dados medidos agora na VPS e no banco. Atualização automática a cada 15 s ·{" "}
            <span data-testid="infra-last-update">
              última coleta: {s ? formatWhen(s.collectedAt) : snapshot.isError ? "falhou" : "carregando…"}
            </span>
          </p>
        </div>
        <button
          onClick={refetchAll}
          className="inline-flex items-center gap-2 rounded-2xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:border-cyan-400/40"
        >
          <RefreshCw className={cn("h-4 w-4", snapshot.isFetching && "animate-spin")} /> Atualizar agora
        </button>
      </div>

      {snapshot.isError && (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          Não foi possível coletar os dados do servidor: {snapshot.error.message}
        </div>
      )}

      {s && (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card title="CPU" icon={Cpu}>
              <p className="text-3xl font-semibold text-white">{s.cpu.usagePercent === null ? "—" : `${s.cpu.usagePercent}%`}</p>
              <p className="text-xs text-slate-400">
                {s.cpu.cores} núcleos · load {s.cpu.loadAverage.one.toFixed(2)} / {s.cpu.loadAverage.five.toFixed(2)} / {s.cpu.loadAverage.fifteen.toFixed(2)}
              </p>
              <Bar percent={s.cpu.usagePercent ?? s.cpu.loadPerCorePercent} />
              {s.cpu.note && <p className="mt-2 text-xs text-amber-300">{s.cpu.note}</p>}
            </Card>
            <Card title="Memória RAM (host)" icon={MemoryStick}>
              <p className="text-3xl font-semibold text-white">{s.memory.usedPercent}%</p>
              <p className="text-xs text-slate-400">
                {formatBytes(s.memory.usedBytes)} usados de {formatBytes(s.memory.totalBytes)} · disponível {formatBytes(s.memory.availableBytes)}
              </p>
              <Bar percent={s.memory.usedPercent} />
              <p className="mt-2 text-xs text-slate-500">
                Processo da aplicação: {formatBytes(s.memory.process.rssBytes)} (RSS) · container:{" "}
                {s.memory.container.usedBytes !== null ? formatBytes(s.memory.container.usedBytes) : "n/d"}
                {s.memory.container.limitBytes ? ` / limite ${formatBytes(s.memory.container.limitBytes)}` : " (sem limite definido)"}
              </p>
            </Card>
            <Card title="Armazenamento interno" icon={HardDrive}>
              {s.disk.root.available ? (
                <>
                  <p className="text-3xl font-semibold text-white">{s.disk.root.usedPercent}%</p>
                  <p className="text-xs text-slate-400">
                    {formatBytes(s.disk.root.usedBytes)} usados · {formatBytes(s.disk.root.freeBytes)} livres de {formatBytes(s.disk.root.totalBytes)}
                  </p>
                  <Bar percent={s.disk.root.usedPercent} />
                </>
              ) : (
                <p className="text-sm text-amber-300">{s.disk.root.reason}</p>
              )}
              {s.disk.storage.available && (
                <p className="mt-2 text-xs text-slate-500">
                  Volume de arquivos ({s.disk.storage.path}): {formatBytes(s.disk.storage.freeBytes)} livres
                </p>
              )}
            </Card>
            <Card title="Saúde geral" icon={Activity}>
              <p className="text-lg font-semibold text-emerald-300">megadesk-app · {s.app.state}</p>
              <p className="text-xs text-slate-400">
                Uptime host {formatUptime(s.uptime.hostSeconds)} · app {formatUptime(s.uptime.appSeconds)} · Node {s.app.node}
              </p>
              <p className="mt-2 text-xs text-slate-500">{s.app.stateNote}</p>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {s.services.map((service) => (
              <div key={service.key} className="rounded-3xl border border-white/10 bg-white/[.03] p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm text-white"><Server className="h-4 w-4 text-cyan-300" /> {service.name}</span>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-xs",
                      service.status === "up" || service.status === "configured"
                        ? severityStyle.info.replace("sky", "emerald")
                        : service.status === "down"
                          ? severityStyle.critical
                          : severityStyle.warning,
                    )}
                  >
                    {service.status === "up" ? "Online" : service.status === "down" ? "Fora do ar" : service.status === "configured" ? "Configurado" : "Não configurado"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  {service.detail}
                  {service.latencyMs !== null ? ` · ${service.latencyMs} ms` : ""}
                </p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">RAM por cliente: {s.perClientMemory.reason}</p>
        </>
      )}

      <Card title="Tokens (créditos) de Prospecção B2B no mês" icon={Coins}>
        {tokens.isLoading && <p className="text-sm text-slate-400">Carregando…</p>}
        {tokens.isError && <p className="text-sm text-rose-300">Falha ao carregar: {tokens.error.message}</p>}
        {tokens.data && (
          <>
            <p className="mb-3 text-sm text-slate-300">
              Total usado no mês: <strong className="text-white">{tokens.data.totals.usedThisMonth}</strong> de {tokens.data.totals.allocatedThisMonth} liberados · acumulado histórico {tokens.data.totals.usedAllTime} ·{" "}
              <span className={tokens.data.totals.clientsNearLimit ? "text-amber-300" : "text-slate-400"}>{tokens.data.totals.clientsNearLimit} cliente(s) próximos do teto</span>
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr><th className="py-2">Cliente</th><th>Usado / Limite</th><th>Buscas</th><th>Situação</th></tr>
                </thead>
                <tbody>
                  {tokens.data.clients.map((client) => (
                    <tr key={client.clientId} className="border-t border-white/5">
                      <td className="py-2 text-slate-200">{client.company}</td>
                      <td className="min-w-[160px]">
                        <span className="text-slate-300">{client.usedThisMonth} / {client.monthlyLimit}</span>
                        <Bar percent={client.usedPercent} tone={client.level === "critical" || client.level === "blocked" ? "critical" : client.level === "warning" ? "warning" : "ok"} />
                      </td>
                      <td className="text-slate-400">{client.searchesThisMonth}</td>
                      <td>
                        <span className={cn("rounded-full border px-2 py-0.5 text-xs", client.level === "ok" ? "border-emerald-400/30 text-emerald-200" : client.level === "warning" ? severityStyle.warning : severityStyle.critical)}>
                          {levelLabel[client.level]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Card title="Armazenamento por cliente (banco físico e arquivos)" icon={HardDrive}>
        {storage.isLoading && <p className="text-sm text-slate-400">Carregando…</p>}
        {storage.isError && <p className="text-sm text-rose-300">Falha ao carregar: {storage.error.message}</p>}
        {storage.data && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-2">Cliente</th><th>Banco</th><th>Tamanho do banco</th><th>Arquivos</th></tr></thead>
              <tbody>
                {storage.data.clients.map((client) => (
                  <tr key={client.clientId} className="border-t border-white/5">
                    <td className="py-2 text-slate-200">{client.company}</td>
                    <td className="text-slate-400">{client.databaseName ?? "banco principal"}</td>
                    <td className="text-slate-300">{client.databaseBytes !== null ? formatBytes(client.databaseBytes) : <span className="text-xs text-slate-500">{client.databaseNote ?? "n/d"}</span>}</td>
                    <td className="text-slate-300">{client.filesBytes !== null ? formatBytes(client.filesBytes) : <span className="text-xs text-slate-500">{client.filesNote}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Cibersegurança — eventos reais de acesso" icon={ShieldAlert}>
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <select value={severity} onChange={(e) => setSeverity(e.target.value as any)} className="rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-slate-200" aria-label="Filtrar por severidade">
            <option value="">Todas as severidades</option>
            <option value="critical">Crítico</option>
            <option value="warning">Atenção</option>
            <option value="info">Info</option>
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value as any)} className="rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-slate-200" aria-label="Filtrar por origem">
            <option value="">Todas as origens</option>
            <option value="megaadmin">Login do MegaAdmin</option>
            <option value="host_auth_log">SSH / sudo do servidor</option>
          </select>
          {security.data && (
            <span className="text-xs text-slate-400">
              {security.data.totals.critical} críticos · {security.data.totals.warning} atenção · {security.data.totals.info} info
            </span>
          )}
        </div>
        {security.data && !security.data.hostAuthLog.available && (
          <div className="mb-3 flex items-start gap-2 rounded-2xl border border-amber-300/30 bg-amber-400/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Eventos de SSH/sudo indisponíveis: {security.data.hostAuthLog.reason} Enquanto o log do host não for disponibilizado ao container, apenas os acessos ao MegaAdmin
              registrados desde {formatWhen(security.data.appBufferSince)} são exibidos — nenhum evento é simulado.
            </span>
          </div>
        )}
        {security.isError && <p className="text-sm text-rose-300">Falha ao carregar: {security.error.message}</p>}
        {security.data && security.data.events.length === 0 && (
          <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-400">Nenhum evento registrado para os filtros atuais.</p>
        )}
        <ul className="max-h-96 space-y-2 overflow-y-auto">
          {security.data?.events.map((event) => (
            <li key={event.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-2 text-sm">
              <span className={cn("rounded-full border px-2.5 py-0.5 text-xs", severityStyle[event.severity])}>{severityLabel[event.severity]}</span>
              <span className="text-slate-200">{event.detail}</span>
              {event.actor && <span className="text-xs text-slate-400">usuário: {event.actor}</span>}
              {event.ip && <span className="font-mono text-xs text-slate-400">{event.ip}</span>}
              <span className="ml-auto flex items-center gap-1 text-xs text-slate-500"><Clock3 className="h-3 w-3" /> {formatWhen(event.at)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

