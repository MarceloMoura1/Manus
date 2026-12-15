import { useMemo, useState } from "react";
import { Search, Settings } from "lucide-react";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

type PresenceMap = Record<string, { online: boolean; lastActivityAt: string | null }>;

export function formatLastActivity(iso: string | null | undefined): string {
  if (!iso) return "sem atividade registrada";
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `há ${diffMin} min`;
  const hours = Math.round(diffMin / 60);
  if (hours < 48) return `há ${hours} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function filterAdminUsers(
  rows: Array<{ user: any; client: any }>,
  filters: { search: string; presence: "all" | "online" | "offline"; role: string; clientId: string; accountStatus: string },
  presence: PresenceMap | undefined,
) {
  const term = filters.search.trim().toLowerCase();
  return rows.filter(({ user, client }) => {
    if (term && !(`${user.name ?? ""}`.toLowerCase().includes(term) || `${user.email ?? ""}`.toLowerCase().includes(term))) return false;
    if (filters.role && user.role !== filters.role) return false;
    if (filters.clientId && client.clientId !== filters.clientId) return false;
    if (filters.accountStatus && user.status !== filters.accountStatus) return false;
    if (filters.presence !== "all") {
      const online = Boolean(presence?.[user.id]?.online);
      if (filters.presence === "online" && !online) return false;
      if (filters.presence === "offline" && online) return false;
    }
    return true;
  });
}

export function AdminUsersSection({
  clients,
  presence,
  presenceError,
  presenceWindowMinutes,
  onManage,
}: {
  clients: any[];
  presence: PresenceMap | undefined;
  presenceError: string | null;
  presenceWindowMinutes?: number;
  onManage: (client: any) => void;
}) {
  const [search, setSearch] = useState("");
  const [presenceFilter, setPresenceFilter] = useState<"all" | "online" | "offline">("all");
  const [role, setRole] = useState("");
  const [clientId, setClientId] = useState("");
  const [accountStatus, setAccountStatus] = useState("");

  const rows = useMemo(() => clients.flatMap((client) => (client.users ?? []).map((user: any) => ({ user, client }))), [clients]);
  const roles = useMemo(() => Array.from(new Set(rows.map((row) => row.user.role).filter(Boolean))).sort(), [rows]);
  const filtered = filterAdminUsers(rows, { search, presence: presenceFilter, role, clientId, accountStatus }, presence);
  const onlineCount = presence ? rows.filter((row) => presence[row.user.id]?.online).length : null;
  const selectClass = "rounded-xl border border-white/10 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400";

  return (
    <section className="rounded-[2rem] border border-white/10 bg-slate-950/70 p-6" data-testid="admin-users-section">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-xl font-semibold text-white">Todos os usuários</h3>
          <p className="mt-1 text-sm text-slate-400">
            {rows.length} usuário(s){onlineCount !== null ? ` · ${onlineCount} online agora` : ""} · online = atividade nos últimos {presenceWindowMinutes ?? 10} min (sessão real).
          </p>
        </div>
      </div>
      {presenceError && (
        <p className="mt-3 rounded-xl border border-amber-300/30 bg-amber-400/10 p-3 text-xs text-amber-200">
          Não foi possível carregar a presença agora ({presenceError}). Os status Online/Offline não serão exibidos até a próxima atualização.
        </p>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <div className="relative xl:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
          <input
            type="text"
            placeholder="Pesquisar usuário por nome ou email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-slate-900 py-2.5 pl-9 pr-4 text-sm text-white outline-none focus:border-cyan-400"
          />
        </div>
        <select aria-label="Filtrar por presença" value={presenceFilter} onChange={(e) => setPresenceFilter(e.target.value as any)} className={selectClass}>
          <option value="all">Online e offline</option>
          <option value="online">Somente online</option>
          <option value="offline">Somente offline</option>
        </select>
        <select aria-label="Filtrar por função" value={role} onChange={(e) => setRole(e.target.value)} className={selectClass}>
          <option value="">Todas as funções</option>
          {roles.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select aria-label="Filtrar por cliente" value={clientId} onChange={(e) => setClientId(e.target.value)} className={selectClass}>
          <option value="">Todos os clientes</option>
          {clients.map((client) => <option key={client.clientId} value={client.clientId}>{client.company}</option>)}
        </select>
        <select aria-label="Filtrar por situação da conta" value={accountStatus} onChange={(e) => setAccountStatus(e.target.value)} className={selectClass}>
          <option value="">Todas as situações</option>
          <option value="active">Conta ativa</option>
          <option value="blocked">Conta bloqueada</option>
        </select>
      </div>

      <div className="mt-5 space-y-3">
        {clients.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-400">Nenhum cliente cadastrado ainda.</p>
        ) : filtered.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-400">Nenhum usuário encontrado para os filtros atuais.</p>
        ) : (
          filtered.map(({ user, client }) => {
            const info = presence?.[user.id];
            return (
              <div key={`${client.clientId}-${user.id}`} className="flex flex-col gap-3 rounded-3xl border border-white/10 bg-white/[.03] p-5 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h4 className="flex items-center gap-2 font-semibold text-white">
                    {user.name}
                    {presence && (
                      <span
                        data-testid={`presence-${user.id}`}
                        className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium", info?.online ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" : "border-slate-600/50 bg-slate-800/50 text-slate-400")}
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", info?.online ? "bg-emerald-400" : "bg-slate-500")} />
                        {info?.online ? "Online" : "Offline"}
                      </span>
                    )}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {user.email} • {client.company} • <span className="text-slate-300">{user.role}</span> •{" "}
                    <span className={user.status === "active" ? "text-emerald-300" : "text-red-300"}>{user.status}</span>
                  </p>
                  {presence && <p className="text-xs text-slate-500">Última atividade: {formatLastActivity(info?.lastActivityAt)}</p>}
                </div>
                <button onClick={() => onManage(client)} className="rounded-2xl border border-white/10 px-4 py-2 text-sm text-slate-300 hover:border-cyan-400/40">
                  <Settings className="mr-2 inline h-4 w-4" />
                  Gerenciar
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

