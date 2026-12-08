import {
  ArrowLeft,
  Bot,
  Building2,
  Check,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCog,
  UserPlus,
  Users,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { formatDateTime } from "@/lib/conversationDateTime";
import { MODULE_LABELS, normalizeModuleNamesToAdmin } from "@shared/const";
import { TenantNicheModuleMatrix } from "@/components/TenantNicheModuleMatrix";
import { AdminTokenUsagePanel } from "@/components/AdminTokenUsagePanel";
import { AdminProspectingQuotaPanel } from "@/components/AdminProspectingQuotaPanel";
import {
  TenantNicheProfile,
  TenantModuleKey,
  MODULE_CATALOG,
  resolveTenantEnabledModules,
  extractUserAllowedModules,
  resolveEffectiveUserModules,
} from "@shared/tenant-modules";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

type ClientTab = "dados" | "usuarios" | "permissoes" | "prospeccao" | "apis" | "acesso";

const PLAN_OPTIONS = [
  "Suporte + WhatsApp",
  "Atendimento BOT",
  "Integração avançada",
  "Plano Básico",
  "Plano Profissional",
  "Plano Enterprise",
];

// Módulos configuráveis da MegaDesk — exatamente as 6 páginas canônicas
const ALL_MODULES = [
  "conversas",
  "chamados",
  "rastreio",
  "crm",
  "erp",
  "assistente_ia",
];

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  manager: "Gerente",
  agent: "Agente",
  viewer: "Visualizador",
};

// Permissões por página/módulo da MegaDesk (usar MODULE_LABELS do shared/const.ts)
const PERMISSION_LABELS = MODULE_LABELS;

// Permissões padrão por função (espelha rolePermissions do backend)
const ROLE_DEFAULT_PERMISSIONS: Record<string, string[]> = {
  admin:   ["conversas", "chamados", "rastreio", "crm", "erp", "assistente_ia"],
  manager: ["conversas", "chamados", "rastreio", "crm", "erp", "assistente_ia"],
  agent:   ["conversas", "chamados"],
  viewer:  ["chamados"],
};

// ─── Aba: Dados do Cliente ────────────────────────────────────────────────────
function DadosTab({ client, onSaved }: { client: any; onSaved: () => void }) {
  const [form, setForm] = useState({
    company: client.company ?? "",
    contact: client.contact ?? "",
    email: client.email ?? "",
    phone: client.phone ?? "",
    cnpj: client.cnpj ?? "",
    plan: client.plan ?? "",
    maxUsers: client.maxUsers ?? 5,
    statusType: (client.statusType ?? "test") as "active" | "test",
  });
  const [dirty, setDirty] = useState(false);

  const update = trpc.megaadmin.updateClientInfo.useMutation({
    onSuccess() {
      toast.success("Dados do cliente salvos com sucesso.");
      setDirty(false);
      onSaved();
    },
    onError(err) { toast.error(err.message); },
  });

  function setField<K extends keyof typeof form>(key: K, value: typeof form[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  return (
    <div className="space-y-6 min-h-0 w-full pb-16">
      <div className="grid gap-5 md:grid-cols-2">
        <label className="block text-sm text-slate-300">
          Empresa *
          <input
            value={form.company}
            onChange={(e) => setField("company", e.target.value)}
            placeholder="Nome da empresa"
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          Responsável *
          <input
            value={form.contact}
            onChange={(e) => setField("contact", e.target.value)}
            placeholder="Nome do responsável"
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          E-mail *
          <input
            type="email"
            value={form.email}
            onChange={(e) => setField("email", e.target.value)}
            placeholder="email@empresa.com"
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          Telefone / WhatsApp *
          <input
            type="tel"
            value={form.phone}
            onChange={(e) => setField("phone", e.target.value)}
            placeholder="+55 11 99999-9999"
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          CNPJ
          <input
            value={form.cnpj}
            onChange={(e) => setField("cnpj", e.target.value)}
            placeholder="00.000.000/0001-00"
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          Plano *
          <select
            value={form.plan}
            onChange={(e) => setField("plan", e.target.value)}
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          >
            {PLAN_OPTIONS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm text-slate-300">
          Quantidade de usuários *
          <input
            type="number"
            min={1}
            max={500}
            value={form.maxUsers}
            onChange={(e) => setField("maxUsers", Number(e.target.value))}
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          />
        </label>
        <label className="block text-sm text-slate-300">
          Status do cliente
          <select
            value={form.statusType}
            onChange={(e) => setField("statusType", e.target.value as "active" | "test")}
            className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-white outline-none transition focus:border-emerald-400"
          >
            <option value="active">Ativo</option>
            <option value="test">Teste</option>
          </select>
        </label>
      </div>
      <div className="flex justify-end gap-3 border-t border-white/10 pt-4">
        <button
          onClick={() => {
            setForm({
              company: client.company ?? "",
              contact: client.contact ?? "",
              email: client.email ?? "",
              phone: client.phone ?? "",
              cnpj: client.cnpj ?? "",
              plan: client.plan ?? "",
              maxUsers: client.maxUsers ?? 5,
              statusType: client.statusType ?? "test",
            });
            setDirty(false);
          }}
          disabled={!dirty}
          className="rounded-2xl border border-white/10 px-5 py-2.5 text-sm text-slate-300 disabled:opacity-40"
        >
          Sair sem salvar
        </button>
        <button
          onClick={() => update.mutate({ clientId: client.clientId, ...form })}
          disabled={!dirty || update.isPending}
          className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {update.isPending ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </div>
  );
}

// ─── Aba: Usuários ────────────────────────────────────────────────────────────
function UsuariosTab({ client, onRefresh }: { client: any; onRefresh: () => void }) {
  const [showAdd, setShowAdd] = useState(false);
  const [newUser, setNewUser] = useState({ name: "", email: "", role: "agent" as "admin" | "manager" | "agent" | "viewer" });
  const [resetTarget, setResetTarget] = useState<{ id: string; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<{ id: string; name: string; email: string } | null>(null);
  const [editUserForm, setEditUserForm] = useState({ name: "", email: "" });
  // Estado local otimista para cargo e status (evita reverter enquanto o refetch carrega)
  const [localRoles, setLocalRoles] = useState<Record<string, string>>({});
  const [localStatus, setLocalStatus] = useState<Record<string, string>>({});

  const users: any[] = client.users ?? [];
  const activeCount = users.filter((u: any) => u.status === "active").length;
  const maxUsers: number = client.maxUsers ?? 5;
  const limitReached = users.length >= maxUsers;

  const addUser = trpc.megaadmin.addClientUser.useMutation({
    onSuccess() {
      toast.success("Usuário adicionado.");
      setShowAdd(false);
      setNewUser({ name: "", email: "", role: "agent" });
      onRefresh();
    },
    onError(err) { toast.error(err.message); },
  });
  const updateUser = trpc.megaadmin.updateClientUser.useMutation({
    onSuccess() { toast.success("Usuário atualizado."); onRefresh(); },
    onError(err) {
      toast.error(err.message);
      // Reverte o estado local em caso de erro
      setLocalRoles({});
      setLocalStatus({});
    },
  });
  const removeUser = trpc.megaadmin.removeClientUser.useMutation({
    onSuccess() { toast.success("Usuário removido."); onRefresh(); },
    onError(err) { toast.error(err.message); },
  });
  const resetPwd = trpc.megaadmin.resetUserPassword.useMutation({
    onSuccess(data) {
      toast.success(data.message);
      setResetTarget(null);
      setNewPassword("");
    },
    onError(err) { toast.error(err.message); },
  });
  const updateUserInfo = trpc.megaadmin.updateUserInfo.useMutation({
    onSuccess() {
      toast.success("Usuário atualizado com sucesso.");
      setShowEditUserModal(false);
      setEditingUser(null);
      onRefresh();
    },
    onError(err) { toast.error(err.message); },
  });

  return (
    <div className="space-y-5">
      {/* Controle de limite */}
      <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[.03] px-5 py-4">
        <div>
          <p className="text-sm font-medium text-white">Controle de usuários</p>
          <p className="mt-0.5 text-xs text-slate-400">
            {users.length} / {maxUsers} usuários cadastrados &bull; {activeCount} online/ativos
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className={cn("h-2 w-2 rounded-full", activeCount > 0 ? "bg-emerald-400" : "bg-slate-600")} />
          <span className="text-xs text-slate-400">{activeCount} ativo(s)</span>
        </div>
      </div>

      {/* Barra de progresso */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] px-5 py-3">
        <div className="mb-1.5 flex justify-between text-xs text-slate-400">
          <span>Usuários liberados</span>
          <span className={limitReached ? "text-red-400" : "text-emerald-400"}>{users.length}/{maxUsers}</span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-800">
          <div
            className={cn("h-1.5 rounded-full transition-all", limitReached ? "bg-red-400" : "bg-emerald-400")}
            style={{ width: `${Math.min(100, (users.length / maxUsers) * 100)}%` }}
          />
        </div>
        {limitReached && <p className="mt-1.5 text-xs text-red-400">Limite de usuários atingido. Aumente o limite nos dados do cliente.</p>}
      </div>

      {/* Botão adicionar */}
      <div className="flex justify-between items-center">
        <h4 className="text-sm font-medium text-slate-300">Usuários cadastrados</h4>
        <button
          onClick={() => setShowAdd(true)}
          disabled={limitReached}
          className="flex items-center gap-2 rounded-2xl bg-emerald-400/10 border border-emerald-400/30 px-4 py-2 text-sm text-emerald-300 hover:bg-emerald-400/20 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <UserPlus className="h-4 w-4" />
          Adicionar usuário
        </button>
      </div>

      {/* Formulário de novo usuário */}
      {showAdd && (
        <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-5 space-y-4">
          <h5 className="text-sm font-semibold text-emerald-300">Novo usuário</h5>
          <div className="grid gap-4 md:grid-cols-3">
            <input
              value={newUser.name}
              onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
              placeholder="Nome completo"
              className="rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-400"
            />
            <input
              type="email"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
              placeholder="email@empresa.com"
              className="rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-400"
            />
            <select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value as any })}
              className="rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-400"
            >
              <option value="admin">Administrador</option>
              <option value="manager">Gerente</option>
              <option value="agent">Agente</option>
              <option value="viewer">Visualizador</option>
            </select>
          </div>
          <div className="flex gap-3 justify-end">
            <button onClick={() => setShowAdd(false)} className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-300">Cancelar</button>
            <button
              onClick={() => addUser.mutate({ clientId: client.clientId, ...newUser })}
              disabled={!newUser.name || !newUser.email || addUser.isPending}
              className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
            >
              {addUser.isPending ? "Adicionando..." : "Adicionar"}
            </button>
          </div>
        </div>
      )}

      {/* Lista de usuários */}
      <div className="space-y-3">
        {users.length === 0 ? (
          <p className="text-center text-sm text-slate-500 py-8">Nenhum usuário cadastrado.</p>
        ) : (
          users.map((user: any) => (
            <div key={user.id} className="rounded-2xl border border-white/10 bg-white/[.03] p-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-3">
                  <div className={cn("h-2.5 w-2.5 rounded-full flex-shrink-0", (localStatus[user.id] ?? user.status) === "active" ? "bg-emerald-400" : "bg-slate-600")} />
                  <div>
                    <p className="text-sm font-medium text-white">{user.name}</p>
                    <p className="text-xs text-slate-400">{user.email} &bull; <span className="text-slate-300">{ROLE_LABELS[localRoles[user.id] ?? user.role] ?? (localRoles[user.id] ?? user.role)}</span></p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      const newStatus = (localStatus[user.id] ?? user.status) === "active" ? "blocked" : "active";
                      setLocalStatus((prev) => ({ ...prev, [user.id]: newStatus }));
                      updateUser.mutate({ clientId: client.clientId, userId: user.id, status: newStatus as any });
                    }}
                    className={cn("flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition", (localStatus[user.id] ?? user.status) === "active" ? "border-red-400/20 text-red-300 hover:bg-red-400/10" : "border-emerald-400/20 text-emerald-300 hover:bg-emerald-400/10")}
                  >
                    {(localStatus[user.id] ?? user.status) === "active" ? <Lock className="h-3 w-3" /> : <Check className="h-3 w-3" />}
                    {(localStatus[user.id] ?? user.status) === "active" ? "Bloquear" : "Ativar"}
                  </button>
                  <select
                    value={localRoles[user.id] ?? user.role}
                    onChange={(e) => {
                      setLocalRoles((prev) => ({ ...prev, [user.id]: e.target.value }));
                      updateUser.mutate({ clientId: client.clientId, userId: user.id, role: e.target.value as any });
                    }}
                    className="rounded-xl border border-white/10 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none"
                  >
                    <option value="admin">Admin</option>
                    <option value="manager">Gerente</option>
                    <option value="agent">Agente</option>
                    <option value="viewer">Visualizador</option>
                  </select>
                  <button
                    onClick={() => {
                      setEditingUser({ id: user.id, name: user.name, email: user.email });
                      setShowEditUserModal(true);
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:border-blue-400/40"
                  >
                    <Edit3 className="h-3 w-3" />
                    Editar
                  </button>
                  <button
                    onClick={() => setResetTarget({ id: user.id, name: user.name })}
                    className="flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/40"
                  >
                    <KeyRound className="h-3 w-3" />
                    Resetar senha
                  </button>
                  <button
                    onClick={() => removeUser.mutate({ clientId: client.clientId, userId: user.id })}
                    className="flex items-center gap-1.5 rounded-xl border border-red-400/20 px-3 py-1.5 text-xs text-red-300 hover:bg-red-400/10"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remover
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal de reset de senha */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur">
          <div className="w-full max-w-sm rounded-[2rem] border border-white/10 bg-slate-950 p-6 shadow-2xl">
            <h4 className="text-lg font-semibold text-white mb-1">Resetar senha</h4>
            <p className="text-sm text-slate-400 mb-4">Defina uma nova senha para <strong className="text-white">{resetTarget.name}</strong>.</p>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nova senha (mín. 6 caracteres)"
                className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 pr-12 text-white outline-none focus:border-emerald-400"
              />
              <button onClick={() => setShowPwd(!showPwd)} className="absolute right-3 top-3 text-slate-400">
                {showPwd ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
            <div className="mt-4 flex gap-3 justify-end">
              <button onClick={() => { setResetTarget(null); setNewPassword(""); }} className="rounded-2xl border border-white/10 px-4 py-2 text-sm text-slate-300">Cancelar</button>
              <button
                onClick={() => resetPwd.mutate({ clientId: client.clientId, userId: resetTarget.id, newPassword })}
                disabled={newPassword.length < 6 || resetPwd.isPending}
                className="rounded-2xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
              >
                {resetPwd.isPending ? "Salvando..." : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de editar usuário */}
      {showEditUserModal && editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
            <h3 className="mb-4 text-lg font-bold text-white">Editar Usuário</h3>
            <div className="space-y-4">
              <label className="block text-xs text-slate-400">
                Nome
                <input
                  type="text"
                  value={editUserForm.name}
                  onChange={(e) => setEditUserForm({ ...editUserForm, name: e.target.value })}
                  placeholder="Nome do usuário"
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
                />
              </label>
              <label className="block text-xs text-slate-400">
                Email
                <input
                  type="email"
                  value={editUserForm.email}
                  onChange={(e) => setEditUserForm({ ...editUserForm, email: e.target.value })}
                  placeholder="Email do usuário"
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
                />
              </label>
            </div>
            <div className="mt-6 flex gap-3">
              <button
                onClick={() => {
                  setShowEditUserModal(false);
                  setEditingUser(null);
                }}
                className="flex-1 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-300 hover:border-slate-400"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  updateUserInfo.mutate({
                    clientId: client.clientId,
                    userId: editingUser.id,
                    name: editUserForm.name,
                    email: editUserForm.email,
                  });
                }}
                disabled={updateUserInfo.isPending}
                className="flex-1 rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-cyan-700 disabled:opacity-50"
              >
                {updateUserInfo.isPending ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Aba: Permissões ──────────────────────────────────────────────────────────
const USER_PERMISSION_GROUPS: Array<{
  id: "operacao" | "delivery" | "crm" | "erp";
  title: string;
  titleColorClass: string;
  activeCardClass: string;
}> = [
  {
    id: "operacao",
    title: "Geral & Atendimento",
    titleColorClass: "text-cyan-400",
    activeCardClass: "border-cyan-500/40 bg-cyan-950/25 text-white",
  },
  {
    id: "delivery",
    title: "Delivery & Motoboy",
    titleColorClass: "text-amber-400",
    activeCardClass: "border-amber-500/40 bg-amber-950/25 text-white",
  },
  {
    id: "crm",
    title: "CRM — Sub-páginas",
    titleColorClass: "text-purple-400",
    activeCardClass: "border-purple-500/40 bg-purple-950/25 text-white",
  },
  {
    id: "erp",
    title: "ERP — Sub-páginas",
    titleColorClass: "text-emerald-400",
    activeCardClass: "border-emerald-500/40 bg-emerald-950/25 text-white",
  },
];

function getUserInitialModuleKeys(user: any): TenantModuleKey[] {
  if (Array.isArray(user?.userModules)) {
    return extractUserAllowedModules(user.userModules);
  }
  return extractUserAllowedModules(user?.permissions ?? []);
}

function PermissoesTab({ client, onRefresh }: { client: any; onRefresh: () => void }) {
  const users = client.users ?? [];
  const [selectedUserId, setSelectedUserId] = useState<string>(users?.[0]?.id ?? "");
  const [editingUserModules, setEditingUserModules] = useState<Record<string, TenantModuleKey[]>>({});
  const [nicheProfile, setNicheProfile] = useState<TenantNicheProfile>(
    (client.nicheProfile as TenantNicheProfile) || "personalizado",
  );
  const [enabledModules, setEnabledModules] = useState<TenantModuleKey[]>(
    resolveTenantEnabledModules(client.nicheProfile, client.enabledModules),
  );
  const [hasModuleChanges, setHasModuleChanges] = useState(false);

  useEffect(() => {
    if (!hasModuleChanges) {
      setNicheProfile((client.nicheProfile as TenantNicheProfile) || "personalizado");
      setEnabledModules(resolveTenantEnabledModules(client.nicheProfile, client.enabledModules));
    }
  }, [client.clientId, client.nicheProfile, client.enabledModules, hasModuleChanges]);

  useEffect(() => {
    if (users.length > 0 && !users.some((u: any) => u.id === selectedUserId)) {
      setSelectedUserId(users[0].id);
    }
  }, [users, selectedUserId]);

  const updateClientInfo = trpc.megaadmin.updateClientInfo.useMutation({
    onSuccess() {
      toast.success("Módulos da empresa salvos com sucesso!");
      setHasModuleChanges(false);
      onRefresh();
    },
    onError(err) {
      toast.error(err.message);
    },
  });

  const updatePermissions = trpc.megaadmin.updateUserPermissions.useMutation({
    onSuccess(_data, variables) {
      toast.success("Permissões individuais do usuário salvas com sucesso!");
      setEditingUserModules((prev) => {
        const next = { ...prev };
        delete next[variables.userId];
        return next;
      });
      onRefresh();
    },
    onError(err) {
      toast.error(err.message);
    },
  });

  const selectedUser = users.find((u: any) => u.id === selectedUserId) ?? null;

  const getDraftModulesForUser = (user: any): TenantModuleKey[] => {
    if (!user) return [];
    if (editingUserModules[user.id] !== undefined) {
      return editingUserModules[user.id];
    }
    return getUserInitialModuleKeys(user);
  };

  const selectedUserDraftModules = selectedUser ? getDraftModulesForUser(selectedUser) : [];
  const selectedUserEffectiveModules = resolveEffectiveUserModules(enabledModules, selectedUserDraftModules);
  const hasSelectedUserChanges = selectedUser ? editingUserModules[selectedUser.id] !== undefined : false;

  const toggleUserModule = (userId: string, key: TenantModuleKey) => {
    if (!enabledModules.includes(key)) return;
    const user = users.find((u: any) => u.id === userId);
    if (!user) return;
    const current = getDraftModulesForUser(user);
    const next = current.includes(key)
      ? current.filter((item) => item !== key)
      : [...current, key];
    setEditingUserModules((prev) => ({ ...prev, [userId]: next }));
  };

  const setUserGroupModules = (userId: string, groupKeys: TenantModuleKey[], enable: boolean) => {
    const user = users.find((u: any) => u.id === userId);
    if (!user) return;
    const allowedInCompany = groupKeys.filter((k) => enabledModules.includes(k));
    const current = getDraftModulesForUser(user);
    const allowedSet = new Set(allowedInCompany);
    const next = enable
      ? Array.from(new Set([...current, ...allowedInCompany]))
      : current.filter((k) => !allowedSet.has(k));
    setEditingUserModules((prev) => ({ ...prev, [userId]: next }));
  };

  return (
    <div className="space-y-8 pb-10">
      {/* BLOCO 1: Módulos da Empresa (Teto do Tenant) */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-6">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300 mb-2">
              <Building2 className="h-3.5 w-3.5" />
              Nível 1 • Teto da Empresa
            </div>
            <h4 className="text-lg font-bold text-white">Módulos & Sub-páginas Contratados pela Empresa</h4>
            <p className="text-sm text-slate-400 mt-1">
              Define quais recursos ficam disponíveis para esta empresa. O acesso individual de cada usuário é configurado abaixo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              updateClientInfo.mutate({
                clientId: client.clientId,
                nicheProfile,
                enabledModules,
              });
            }}
            disabled={!hasModuleChanges || updateClientInfo.isPending}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Save className="h-4 w-4" />
            {updateClientInfo.isPending ? "Salvando..." : "Salvar Módulos da Empresa"}
          </button>
        </div>

        <TenantNicheModuleMatrix
          nicheProfile={nicheProfile}
          enabledModules={enabledModules}
          onChangeNiche={(n) => {
            setNicheProfile(n);
            setHasModuleChanges(true);
          }}
          onChangeModules={(m) => {
            setEnabledModules(m);
            setHasModuleChanges(true);
          }}
          disabled={updateClientInfo.isPending}
        />
      </div>

      {/* BLOCO 2: Permissões Individuais por Usuário (Subconjunto da Empresa) */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-6">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-cyan-300 mb-2">
            <Shield className="h-3.5 w-3.5" />
            Nível 2 • Subconjunto Individual
          </div>
          <h4 className="text-lg font-bold text-white">Permissões Individuais por Usuário (Subconjunto da Empresa)</h4>
          <p className="text-sm text-slate-400 mt-1">
            Cada usuário acessa exclusivamente a interseção entre os módulos ativos da empresa acima e as permissões liberadas abaixo — inclusive usuários com papel Administrador.
          </p>
        </div>

        {users.length === 0 ? (
          <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 text-center">
            <p className="text-sm text-slate-400">
              Nenhum usuário cadastrado. Adicione usuários na aba &quot;Usuários&quot; para configurar permissões individuais.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Seletor de Usuário */}
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {users.map((user: any) => {
                const isSelected = selectedUserId === user.id;
                const userEffectiveCount = resolveEffectiveUserModules(
                  enabledModules,
                  getDraftModulesForUser(user),
                ).length;
                const hasPendingDraft = editingUserModules[user.id] !== undefined;

                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => setSelectedUserId(user.id)}
                    className={cn(
                      "rounded-xl border p-4 text-left transition flex items-start justify-between gap-3",
                      isSelected
                        ? "border-cyan-400/70 bg-cyan-950/30 ring-1 ring-cyan-400/40"
                        : "border-white/10 bg-slate-950/40 hover:border-white/25 hover:bg-slate-900/70",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-white truncate">{user.name}</p>
                        {hasPendingDraft && (
                          <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" title="Alterações não salvas" />
                        )}
                      </div>
                      <p className="text-xs text-slate-400 truncate mt-0.5">{user.email}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                          {ROLE_LABELS[user.role] ?? user.role}
                        </span>
                        <span className="rounded-md border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                          {userEffectiveCount} de {enabledModules.length} liberados
                        </span>
                      </div>
                    </div>
                    <Settings className={cn("h-4 w-4 shrink-0 mt-0.5", isSelected ? "text-cyan-300" : "text-slate-500")} />
                  </button>
                );
              })}
            </div>

            {/* Matriz Granular do Usuário Selecionado */}
            {selectedUser && (
              <div className="rounded-2xl border border-white/10 bg-slate-950/50 p-5 space-y-6">
                {/* Cabeçalho + Contador + Ações Rápidas */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                  <div>
                    <p className="text-base font-semibold text-white">
                      {selectedUserEffectiveModules.length} de {enabledModules.length} módulos da empresa liberados para{" "}
                      <span className="text-cyan-300">{selectedUser.name}</span>
                    </p>
                    <p className="text-xs text-slate-400 mt-1">
                      {selectedUser.email} • {ROLE_LABELS[selectedUser.role] ?? selectedUser.role}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={updatePermissions.isPending || enabledModules.length === 0}
                      onClick={() =>
                        setEditingUserModules((prev) => ({
                          ...prev,
                          [selectedUser.id]: [...enabledModules],
                        }))
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900/40 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Liberar Tudo da Empresa para este Usuário
                    </button>
                    <button
                      type="button"
                      disabled={updatePermissions.isPending}
                      onClick={() =>
                        setEditingUserModules((prev) => ({
                          ...prev,
                          [selectedUser.id]: [],
                        }))
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-red-300 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Desmarcar Tudo
                    </button>
                  </div>
                </div>

                {/* 4 Grupos de Módulos & Sub-páginas */}
                <div className="space-y-6">
                  {USER_PERMISSION_GROUPS.map((group) => {
                    const groupItems = MODULE_CATALOG.filter((m) => m.group === group.id);
                    const groupKeys = groupItems.map((m) => m.key);
                    const companyEnabledInGroup = groupKeys.filter((k) => enabledModules.includes(k));
                    const userActiveInGroup = companyEnabledInGroup.filter((k) =>
                      selectedUserEffectiveModules.includes(k),
                    );
                    const allGroupChecked =
                      companyEnabledInGroup.length > 0 &&
                      userActiveInGroup.length === companyEnabledInGroup.length;

                    return (
                      <div key={group.id}>
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                          <h5 className={`text-xs font-semibold uppercase tracking-wider ${group.titleColorClass}`}>
                            {group.title} ({userActiveInGroup.length}/{companyEnabledInGroup.length} da empresa)
                          </h5>
                          {companyEnabledInGroup.length > 0 && (
                            <button
                              type="button"
                              disabled={updatePermissions.isPending}
                              onClick={() =>
                                setUserGroupModules(selectedUser.id, groupKeys, !allGroupChecked)
                              }
                              className="text-[11px] font-medium text-slate-400 hover:text-white transition"
                            >
                              {allGroupChecked ? "Desmarcar grupo" : "Liberar grupo inteiro"}
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {groupItems.map((mod) => {
                            const isActiveInCompany = enabledModules.includes(mod.key);
                            const isChecked = isActiveInCompany && selectedUserEffectiveModules.includes(mod.key);

                            return (
                              <label
                                key={mod.key}
                                title={
                                  !isActiveInCompany
                                    ? "Inativo na empresa: habilite este módulo no Bloco 1 para liberá-lo aos usuários."
                                    : mod.description
                                }
                                className={cn(
                                  "flex items-start gap-3 rounded-xl border p-3 transition",
                                  !isActiveInCompany
                                    ? "border-white/5 bg-slate-900/30 text-slate-500 opacity-60 cursor-not-allowed"
                                    : isChecked
                                      ? `${group.activeCardClass} cursor-pointer`
                                      : "border-white/10 bg-slate-900/60 text-slate-300 hover:border-white/20 cursor-pointer",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={!isActiveInCompany || updatePermissions.isPending}
                                  onChange={() => toggleUserModule(selectedUser.id, mod.key)}
                                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/40 disabled:opacity-40"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold truncate">{mod.label}</span>
                                    {!isActiveInCompany && (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-600/60 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-400 shrink-0">
                                        <Lock className="h-2.5 w-2.5" />
                                        Inativo na empresa
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">{mod.description}</p>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="text-xs text-slate-400">
                  Home, Configurações, Ajuda e Notificações permanecem acessíveis por padrão para todos os usuários ativos.
                </p>

                {/* Rodapé de Ação do Usuário */}
                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 pt-4">
                  {hasSelectedUserChanges && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingUserModules((prev) => {
                          const next = { ...prev };
                          delete next[selectedUser.id];
                          return next;
                        })
                      }
                      className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5"
                    >
                      Descartar Alterações
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      updatePermissions.mutate({
                        clientId: client.clientId,
                        userId: selectedUser.id,
                        permissions: selectedUserEffectiveModules,
                      });
                    }}
                    disabled={updatePermissions.isPending}
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 transition disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {updatePermissions.isPending ? "Salvando..." : "Salvar Permissões do Usuário"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Aba: APIs / Integrações ──────────────────────────────────────────────────
// ─── Painel de Uso de Tokens Gemini ─────────────────────────────────────────
function GeminiTokenUsagePanel({ clientId }: { clientId: string }) {
  return <AdminTokenUsagePanel clientId={clientId} />;
}

function ApisTab({ client, onRefresh }: { client: any; onRefresh: () => void }) {
  const intg = client.integrations ?? {};
  const iaStatus = client.iaStatus ?? null; // vem do tenantObservability
  const [form, setForm] = useState({
    geminiKey: intg.geminiKey ?? "",
    geminiQuotaMensal: String(intg.geminiQuotaMensal ?? 0),
    trackingToken: intg.trackingToken ?? "",
    trackingUser: intg.trackingUser ?? "",
    trackingPassword: intg.trackingPassword ?? "",
    trackingContract: intg.trackingContract ?? "",
    n8nUrl: intg.n8nUrl ?? "",
    n8nToken: intg.n8nToken ?? "",
    erpNotes: intg.erpNotes ?? "",
  });
  const [dirty, setDirty] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string } | null>>({});
  const [showPwd, setShowPwd] = useState(false);

  function setNumericField(key: keyof typeof form, value: string) {
    // Aceita apenas números inteiros positivos
    if (value === "" || /^\d+$/.test(value)) {
      setForm((prev) => ({ ...prev, [key]: value }));
      setDirty(true);
    }
  }

  function setField(key: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  const save = trpc.megaadmin.saveClientIntegrations.useMutation({
    onSuccess() {
      toast.success("Integrações salvas com sucesso.");
      setDirty(false);
      onRefresh();
    },
    onError(err) { toast.error(err.message); },
  });

  const test = trpc.megaadmin.testIntegration.useMutation({
    onSuccess(data, vars) {
      setTestResults((prev) => ({ ...prev, [vars.type]: data }));
      if (data.ok) {
        toast.success(data.message);
        onRefresh();
      } else {
        toast.error(data.message);
      }
    },
    onError(err) { toast.error(err.message); },
  });

  function TestBadge({ type }: { type: "gemini" | "tracking" | "n8n" }) {
    const result = testResults[type];
    return (
      <button
        onClick={() => test.mutate({
          clientId: client.clientId,
          type,
          // Passa o valor atual do formulário para o Gemini, sem precisar salvar antes
          ...(type === "gemini" && form.geminiKey ? { geminiKeyOverride: form.geminiKey } : {}),
        })}
        disabled={test.isPending}
        className={cn(
          "flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition",
          result === null ? "border-white/10 text-slate-400" :
          result?.ok ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" :
          "border-red-400/30 bg-red-400/10 text-red-300",
        )}
      >
        <RefreshCw className={cn("h-3 w-3", test.isPending && "animate-spin")} />
        {result === undefined ? "Testar conexão" : result?.ok ? "Conexão OK" : "Falhou"}
      </button>
    );
  }

  return (
    <div className="space-y-6 min-h-0 w-full pb-16">
      {/* Gemini IA */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-purple-400" />
            <h4 className="text-sm font-semibold text-white">Inteligência Artificial (IA)</h4>
          </div>
          <TestBadge type="gemini" />
        </div>
        <label className="block text-xs text-slate-400">
          Token API
          <input
            value={form.geminiKey}
            onChange={(e) => setField("geminiKey", e.target.value)}
            placeholder="AIza..."
            className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-purple-400"
          />
        </label>
        <label className="block text-xs text-slate-400">
          Quota mensal de tokens
          <span className="ml-1 text-slate-500">(0 = ilimitado)</span>
          <input
            value={form.geminiQuotaMensal}
            onChange={(e) => setNumericField("geminiQuotaMensal", e.target.value)}
            placeholder="Ex: 100000"
            className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-purple-400"
          />
        </label>
        {/* Barra de progresso de uso vs quota */}
        {iaStatus && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Uso este mês</span>
              <span className={cn(
                "font-medium",
                iaStatus.status === "quota_atingida" ? "text-red-400" :
                iaStatus.percentualUso >= 80 ? "text-amber-400" : "text-emerald-400"
              )}>
                {(iaStatus.tokensUsadosMes ?? 0).toLocaleString("pt-BR")} tokens
                {iaStatus.geminiQuotaMensal > 0 && ` / ${iaStatus.geminiQuotaMensal.toLocaleString("pt-BR")}`}
              </span>
            </div>
            {iaStatus.geminiQuotaMensal > 0 && (
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    iaStatus.status === "quota_atingida" ? "bg-red-400" :
                    iaStatus.percentualUso >= 80 ? "bg-amber-400" : "bg-emerald-400"
                  )}
                  style={{ width: `${Math.min(iaStatus.percentualUso ?? 0, 100)}%` }}
                />
              </div>
            )}
            {iaStatus.status === "quota_atingida" && (
              <p className="text-xs text-red-400 flex items-center gap-1">
                <Lock className="h-3 w-3" /> Assistente IA bloqueado — quota mensal atingida
              </p>
            )}
          </div>
        )}
      </div>

      {/* Painel de uso de tokens */}
      <GeminiTokenUsagePanel clientId={client.clientId} />

      {/* Rastreio */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wifi className="h-5 w-5 text-cyan-400" />
            <h4 className="text-sm font-semibold text-white">Rastreio</h4>
          </div>
          <TestBadge type="tracking" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-xs text-slate-400">
            Token API
            <input
              value={form.trackingToken}
              onChange={(e) => setField("trackingToken", e.target.value)}
              placeholder="Token de rastreio"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
            />
          </label>
          <label className="block text-xs text-slate-400">
            Usuário (Correios)
            <input
              disabled
              placeholder="Campo removido por segurança"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-800 px-4 py-2.5 text-sm text-slate-500 outline-none cursor-not-allowed"
            />
          </label>
          <label className="block text-xs text-slate-400">
            Senha (Correios)
            <div className="relative mt-1.5">
              <input
                disabled
                type="password"
                placeholder="Campo removido por segurança"
                className="w-full rounded-xl border border-white/10 bg-slate-800 px-4 py-2.5 pr-10 text-sm text-slate-500 outline-none cursor-not-allowed"
              />
            </div>
          </label>
          <label className="block text-xs text-slate-400">
            N° do Contrato
            <input
              value={form.trackingContract}
              onChange={(e) => setField("trackingContract", e.target.value)}
              placeholder="Número do contrato"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
            />
          </label>
        </div>
      </div>

      {/* n8n */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-yellow-400" />
            <h4 className="text-sm font-semibold text-white">n8n</h4>
          </div>
          <TestBadge type="n8n" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-xs text-slate-400">
            URL do servidor
            <input
              value={form.n8nUrl}
              onChange={(e) => setField("n8nUrl", e.target.value)}
              placeholder="https://n8n.suaempresa.com"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-yellow-400"
            />
          </label>
          <label className="block text-xs text-slate-400">
            Token API
            <input
              value={form.n8nToken}
              onChange={(e) => setField("n8nToken", e.target.value)}
              placeholder="Token de autenticação"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-yellow-400"
            />
          </label>
        </div>
      </div>

      {/* ERP */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-orange-400" />
          <h4 className="text-sm font-semibold text-white">ERP</h4>
          <span className="rounded-full bg-orange-400/10 border border-orange-400/20 px-2 py-0.5 text-xs text-orange-300">Em breve</span>
        </div>
        <label className="block text-xs text-slate-400">
          Observações / Configurações
          <textarea
            value={form.erpNotes}
            onChange={(e) => setField("erpNotes", e.target.value)}
            placeholder="Anote aqui informações sobre o ERP do cliente (sistema, versão, contato técnico...)"
            rows={3}
            className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-orange-400 resize-none"
          />
        </label>
      </div>

      <div className="flex justify-end gap-3 border-t border-white/10 pt-4">
        <button
          onClick={() => {
            setForm({
              geminiKey: intg.geminiKey ?? "",
              geminiQuotaMensal: String(intg.geminiQuotaMensal ?? 0),
              trackingToken: intg.trackingToken ?? "",
              trackingUser: intg.trackingUser ?? "",
              trackingPassword: intg.trackingPassword ?? "",
              trackingContract: intg.trackingContract ?? "",
              n8nUrl: intg.n8nUrl ?? "",
              n8nToken: intg.n8nToken ?? "",
              erpNotes: intg.erpNotes ?? "",
            });
            setDirty(false);
          }}
          disabled={!dirty}
          className="rounded-2xl border border-white/10 px-5 py-2.5 text-sm text-slate-300 disabled:opacity-40"
        >
          Sair sem salvar
        </button>
        <button
          onClick={() => save.mutate({ clientId: client.clientId, integrations: { ...form, geminiQuotaMensal: parseInt(form.geminiQuotaMensal || "0", 10) } })}
          disabled={!dirty || save.isPending}
          className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {save.isPending ? "Salvando..." : "Salvar integrações"}
        </button>
      </div>
    </div>
  );
}

// ─── Aba: Acesso ──────────────────────────────────────────────────────────────
function AcessoTab({ client, onRefresh, onBack }: { client: any; onRefresh: () => void; onBack: () => void }) {
  const isActive = client.status === "active" && client.accessReleased;

  const reactivate = trpc.megaadmin.reactivateClient.useMutation({
    onSuccess() { toast.success("Tenant reativado; liberação operacional continua pendente."); onRefresh(); },
    onError(err) { toast.error(err.message); },
  });
  const releaseAccess = trpc.megaadmin.releaseClientAccess.useMutation({
    onSuccess() { toast.success("Acesso operacional liberado."); onRefresh(); },
    onError(err) { toast.error(err.message); },
  });
  const quarantine = trpc.megaadmin.deleteClient.useMutation({
    onSuccess() { toast.success("Tenant colocado em quarentena."); onRefresh(); },
    onError(err) { toast.error(err.message); },
  });
  const purge = trpc.megaadmin.purgeClient.useMutation({
    onSuccess(data) {
      toast.success(data?.message || "Cliente excluído definitivamente.");
      onRefresh();
      onBack();
    },
    onError(err) { toast.error(err.message); },
  });
  const rotateToken = trpc.megaadmin.rotateToken.useMutation({
    onSuccess() { toast.success("Token rotacionado com sucesso."); onRefresh(); },
    onError(err) { toast.error(err.message); },
  });

  return (
    <div className="space-y-5">
      {/* Status atual */}
      <div className={cn(
        "rounded-2xl border p-5",
        isActive ? "border-emerald-400/30 bg-emerald-400/5" : "border-red-400/20 bg-red-400/5",
      )}>
        <div className="flex items-center gap-3">
          <div className={cn("h-3 w-3 rounded-full", isActive ? "bg-emerald-400" : "bg-red-400")} />
          <div>
            <p className="text-sm font-semibold text-white">
              {isActive ? "Acesso ativo e liberado" : "Acesso bloqueado ou em configuração"}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              Status: <span className="text-slate-200">{client.status}</span> &bull;
              Liberado: <span className="text-slate-200">{client.accessReleased ? "Sim" : "Não"}</span> &bull;
              Tipo: <span className="text-slate-200">{client.statusType === "active" ? "Ativo" : "Teste"}</span>
            </p>
          </div>
        </div>
      </div>

      {/* Ações de acesso */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5">
          <h4 className="text-sm font-semibold text-white mb-1">Reativar tenant</h4>
          <p className="text-xs text-slate-400 mb-4">Reativa o cadastro sem desbloquear usuários nem liberar acesso automaticamente.</p>
          <button
            onClick={() => reactivate.mutate({ clientId: client.clientId })}
            disabled={client.status === "active" || reactivate.isPending}
            className="w-full rounded-2xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
          >
            {reactivate.isPending ? "Atualizando..." : "Reativar tenant"}
          </button>
          <button
            onClick={() => releaseAccess.mutate({ clientId: client.clientId })}
            disabled={client.status !== "active" || client.accessReleased || releaseAccess.isPending}
            className="mt-2 w-full rounded-2xl border border-emerald-400/30 px-4 py-2.5 text-sm font-semibold text-emerald-300 disabled:opacity-50"
          >
            {releaseAccess.isPending ? "Atualizando..." : "Liberar acesso operacional"}
          </button>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5">
          <h4 className="text-sm font-semibold text-white mb-1">Colocar em quarentena</h4>
          <p className="text-xs text-slate-400 mb-4">Bloqueia o tenant e seus usuários, preservando todos os dados e o banco físico.</p>
          <button
            onClick={() => quarantine.mutate({ clientId: client.clientId, reason: "controlled_other" })}
            disabled={client.status !== "active" || quarantine.isPending}
            className="w-full rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-sm font-semibold text-red-300 disabled:opacity-50"
          >
            {quarantine.isPending ? "Atualizando..." : "Colocar em quarentena"}
          </button>
          <button
            type="button"
            onClick={() => {
              const typed = window.prompt(
                `EXCLUSÃO DEFINITIVA: todos os usuários, conversas, tickets, CRM, ERP, templates e arquivos de "${client.company}" serão apagados.\n\nDigite exatamente o nome da empresa (${client.company}) para confirmar:`
              );
              if (typed && typed.trim().toLowerCase() === String(client.company || "").trim().toLowerCase()) {
                purge.mutate({ clientId: client.clientId, confirmCompanyName: typed.trim() });
              } else if (typed !== null) {
                toast.error("Nome da empresa incorreto. Exclusão cancelada.");
              }
            }}
            disabled={purge.isPending}
            className="mt-2 w-full rounded-2xl border border-rose-500/50 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
          >
            {purge.isPending ? "Excluindo definitivamente..." : "Excluir cliente definitivamente"}
          </button>
        </div>
      </div>

      {/* Token de integração */}
      <div className="rounded-2xl border border-white/10 bg-white/[.02] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-cyan-400" />
          <h4 className="text-sm font-semibold text-white">Token de integração MegaDesk</h4>
        </div>
        <p className="text-xs text-slate-400">Token usado para autenticar esta conta na plataforma MegaDesk.</p>
        <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-slate-900 px-4 py-3">
          <code className="flex-1 text-xs text-cyan-300 font-mono truncate">{client.tokenHint ?? "••••••••••••"}</code>
          <button
            onClick={() => rotateToken.mutate({ clientId: client.clientId })}
            disabled={rotateToken.isPending}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/40"
          >
            <RefreshCw className={cn("h-3 w-3", rotateToken.isPending && "animate-spin")} />
            Rotacionar
          </button>
        </div>
        <p className="text-xs text-slate-500">⚠ Rotacionar o token invalida o acesso atual até que o novo token seja configurado.</p>
      </div>
    </div>
  );
}

// ─── Página Principal de Edição ───────────────────────────────────────────────
const TABS: { key: ClientTab; label: string; icon: React.ElementType }[] = [
  { key: "dados", label: "Dados", icon: Building2 },
  { key: "usuarios", label: "Usuários", icon: Users },
  { key: "permissoes", label: "Permissões", icon: Shield },
  { key: "prospeccao", label: "Prospecção B2B", icon: Sparkles },
  { key: "apis", label: "APIs", icon: Zap },
  { key: "acesso", label: "Acesso", icon: Settings },
];

export function ClientEditPage({
  client,
  onBack,
  onRefresh,
}: {
  client: any;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const [activeTab, setActiveTab] = useState<ClientTab>("dados");
  const utils = trpc.useUtils();

  function refresh() {
    utils.megaadmin.summary.invalidate();
    onRefresh();
  }

  return (
    <div className="space-y-6 min-h-0 w-full pb-16">
      {/* Header */}
      <div className="flex items-start gap-4">
        <button
          onClick={onBack}
          className="flex items-center gap-2 rounded-2xl border border-white/10 px-4 py-2.5 text-sm text-slate-300 hover:border-cyan-400/40 transition"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </button>
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl font-bold text-white">{client.company}</h2>
            <span className={cn(
              "rounded-full px-3 py-0.5 text-xs font-medium",
              client.statusType === "active" ? "bg-emerald-400/10 text-emerald-300 border border-emerald-400/20" : "bg-yellow-400/10 text-yellow-300 border border-yellow-400/20",
            )}>
              {client.statusType === "active" ? "Ativo" : "Teste"}
            </span>
            <span className={cn(
              "rounded-full px-3 py-0.5 text-xs font-medium",
              client.accessReleased && client.status === "active" ? "bg-emerald-400/10 text-emerald-300 border border-emerald-400/20" : "bg-red-400/10 text-red-300 border border-red-400/20",
            )}>
              {client.accessReleased && client.status === "active" ? "Acesso liberado" : "Bloqueado"}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">{client.plan} &bull; {client.contact} &bull; {client.phone}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto rounded-2xl border border-white/10 bg-slate-950/50 p-1">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={cn(
              "flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition whitespace-nowrap",
              activeTab === key
                ? "bg-gradient-to-r from-emerald-400/20 to-cyan-400/20 text-white border border-white/10"
                : "text-slate-400 hover:text-slate-200",
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="rounded-[2rem] border border-white/10 bg-slate-950/70 p-6">
        {activeTab === "dados" && <DadosTab client={client} onSaved={refresh} />}
        {activeTab === "usuarios" && <UsuariosTab client={client} onRefresh={refresh} />}
        {activeTab === "permissoes" && <PermissoesTab client={client} onRefresh={refresh} />}
        {activeTab === "prospeccao" && (
          <AdminProspectingQuotaPanel
            clientId={client.clientId}
            initialMonthlyLimit={client.monthlyProspectingLimit ?? 100}
            onQuotaSaved={refresh}
          />
        )}
        {activeTab === "apis" && <ApisTab client={client} onRefresh={refresh} />}
        {activeTab === "acesso" && <AcessoTab client={client} onRefresh={refresh} onBack={onBack} />}
      </div>
    </div>
  );
}
