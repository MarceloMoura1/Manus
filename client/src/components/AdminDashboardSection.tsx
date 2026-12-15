import { Activity, Building2, Coins, Database, HardDrive, Plus, ShieldCheck, Users, Bot, Settings, Wifi } from "lucide-react";
import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";

type NavTarget = "infra" | "clients" | "users" | "hermes" | "admins" | "settings" | "backups";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

function Kpi({ title, value, caption, icon: Icon, tone = "ok", onClick }: { title: string; value: string | number; caption: string; icon: React.ElementType; tone?: "ok" | "warning" | "critical"; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-3xl border bg-slate-950/70 p-5 text-left shadow-2xl shadow-black/20 transition hover:-translate-y-0.5",
        tone === "critical" ? "border-rose-400/40" : tone === "warning" ? "border-amber-300/40" : "border-white/10 hover:border-emerald-400/40",
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-400">{title}</p>
          <strong className="mt-2 block text-3xl font-semibold text-white">{value}</strong>
          <span className="mt-1 block text-xs text-slate-500">{caption}</span>
        </div>
        <div className="rounded-2xl bg-gradient-to-br from-emerald-400/20 to-cyan-400/20 p-3 text-emerald-300 ring-1 ring-white/10">
          <Icon className="h-6 w-6" />
        </div>
      </div>
    </button>
  );
}

const SHORTCUTS: Array<{ key: NavTarget; label: string; hint: string; icon: React.ElementType }> = [
  { key: "infra", label: "Infraestrutura e segurança", hint: "Servidor, tokens e acessos", icon: Activity },
  { key: "clients", label: "Clientes", hint: "Cadastro, módulos e cotas", icon: Building2 },
  { key: "users", label: "Usuários", hint: "Online/offline e filtros", icon: Users },
  { key: "hermes", label: "Escritório do Assistente", hint: "Métricas agregadas da plataforma", icon: Bot },
  { key: "admins", label: "Administradores", hint: "Acessos ao MegaAdmin", icon: ShieldCheck },
  { key: "settings", label: "Configurações", hint: "WhatsApp e dados da empresa", icon: Settings },
  { key: "backups", label: "Backups", hint: "Snapshots e integridade", icon: Database },
];

export function AdminDashboardSection({
  summary,
  isLoading,
  error,
  onRetry,
  onNavigate,
  onOpenClient,
  onNewClient,
  presence,
  auditSlot,
}: {
  summary: any;
  isLoading: boolean;
  error: { message: string } | null;
  onRetry: () => void;
  onNavigate: (target: NavTarget) => void;
  onOpenClient: (client: any) => void;
  onNewClient: () => void;
  presence: Record<string, { online: boolean }> | undefined;
  auditSlot: ReactNode;
}) {
  const tokens = trpc.admin.infra.prospectingTokens.useQuery(undefined, { refetchInterval: 120_000 });
  const backup = trpc.megaadmin.backupHealth.useQuery(undefined, { refetchInterval: 300_000 });
  const snapshot = trpc.admin.infra.snapshot.useQuery(undefined, { refetchInterval: 60_000 });

  if (isLoading && !summary) {
    return (
      <div className="flex items-center gap-3 rounded-3xl border border-white/10 p-8 text-slate-400">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" /> Carregando indicadores reais…
      </div>
    );
  }
  if (error && !summary) {
    return (
      <div className="rounded-3xl border border-rose-400/40 bg-rose-500/10 p-6 text-sm text-rose-200">
        Não foi possível carregar o painel: {error.message}{" "}
        <button onClick={onRetry} className="ml-2 rounded-xl border border-rose-300/40 px-3 py-1 hover:bg-rose-400/10">Tentar novamente</button>
      </div>
    );
  }

  const clients: any[] = summary?.clients ?? [];
  const totalUsers = clients.reduce((sum, client) => sum + (client.users?.length ?? 0), 0);
  const onlineUsers = presence ? clients.reduce((sum, client) => sum + (client.users ?? []).filter((u: any) => presence[u.id]?.online).length, 0) : null;
  const near = tokens.data?.totals.clientsNearLimit ?? 0;
  const disk = snapshot.data?.disk.root;
  const diskPercent = disk && disk.available ? disk.usedPercent : null;

  return (
    <section className="space-y-6" data-testid="admin-dashboard">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi title="Clientes" value={summary?.totals.clients ?? 0} caption={`${summary?.totals.released ?? 0} com acesso liberado`} icon={Building2} onClick={() => onNavigate("clients")} />
        <Kpi title="Usuários" value={totalUsers} caption={onlineUsers === null ? "Presença indisponível" : `${onlineUsers} online agora`} icon={Wifi} onClick={() => onNavigate("users")} />
        <Kpi
          title="Prospecção B2B (mês)"
          value={tokens.data ? tokens.data.totals.usedThisMonth : tokens.isError ? "—" : "…"}
          caption={tokens.isError ? "Falha ao carregar" : near > 0 ? `${near} cliente(s) próximos do teto` : "Nenhum cliente próximo do teto"}
          icon={Coins}
          tone={near > 0 ? "warning" : "ok"}
          onClick={() => onNavigate("infra")}
        />
        <Kpi
          title="Disco do servidor"
          value={diskPercent === null ? (snapshot.isError ? "—" : "…") : `${diskPercent}%`}
          caption={diskPercent === null ? "Aguardando coleta" : "Usado no volume raiz"}
          icon={HardDrive}
          tone={diskPercent !== null && diskPercent >= 90 ? "critical" : diskPercent !== null && diskPercent >= 75 ? "warning" : "ok"}
          onClick={() => onNavigate("infra")}
        />
      </div>

      {backup.data && backup.data.health !== "ok" && (
        <button
          onClick={() => onNavigate("backups")}
          className="w-full rounded-2xl border border-amber-300/40 bg-amber-400/10 p-4 text-left text-sm text-amber-200"
        >
          {backup.data.health === "none" ? "Nenhum backup bem-sucedido registrado." : `Último backup bem-sucedido há ${backup.data.ageHours} h.`} {backup.data.schedule.note} Clique para abrir Backups.
        </button>
      )}

      <div className="rounded-[2rem] border border-white/10 bg-slate-950/70 p-6">
        <h3 className="mb-4 text-xl font-semibold text-white">Atalhos</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <button
            onClick={onNewClient}
            className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-3 text-left font-semibold text-slate-950"
          >
            <Plus className="h-5 w-5" /> Cadastrar novo cliente
          </button>
          {SHORTCUTS.map((shortcut) => (
            <button
              key={shortcut.key}
              onClick={() => onNavigate(shortcut.key)}
              className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[.03] px-4 py-3 text-left transition hover:border-cyan-400/40"
            >
              <shortcut.icon className="h-5 w-5 text-emerald-300" />
              <span>
                <span className="block text-sm font-medium text-white">{shortcut.label}</span>
                <span className="block text-xs text-slate-400">{shortcut.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-[2rem] border border-white/10 bg-slate-950/70 p-6">
        <h3 className="text-xl font-semibold text-white">Clientes cadastrados</h3>
        <p className="mb-5 text-sm text-slate-400">Lista geral com status e acesso à MegaDesk.</p>
        <div className="grid gap-4 lg:grid-cols-2">
          {clients.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-400 lg:col-span-2">
              Nenhum cliente cadastrado ainda. Clique em Cadastrar novo cliente para iniciar.
            </p>
          ) : (
            clients.map((client: any) => (
              <article
                key={client.id}
                onClick={() => onOpenClient(client)}
                className="cursor-pointer rounded-3xl border border-white/10 bg-white/[.03] p-5 transition hover:border-cyan-400/40"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h4 className="text-lg font-semibold text-white">{client.company}</h4>
                    <p className="mt-1 text-sm text-slate-400">{client.contact} • {client.phone}</p>
                  </div>
                  <span className={cn("rounded-full px-3 py-1 text-xs", client.accessReleased && client.status === "active" ? "border border-emerald-400/30 bg-emerald-400/10 text-emerald-200" : "border border-amber-300/30 bg-amber-300/10 text-amber-200")}>
                    {client.accessReleased && client.status === "active" ? "Ativo" : client.status}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 text-sm text-slate-400 sm:grid-cols-3">
                  <span>Plano: <strong className="text-slate-200">{client.plan}</strong></span>
                  <span>Usuários: <strong className="text-slate-200">{client.users?.length ?? 0}</strong></span>
                  <span>Módulos: <strong className="text-slate-200">{client.modules?.length ?? 0}</strong></span>
                </div>
              </article>
            ))
          )}
        </div>
      </div>

      {auditSlot}
    </section>
  );
}

