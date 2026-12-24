import React, { useEffect, useMemo, useState } from "react";
import {
  Bike,
  Check,
  Edit2,
  Eye,
  EyeOff,
  Key,
  Loader2,
  Save,
  Shield,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import {
  ALL_MODULE_KEYS,
  CRM_SECTION_MODULES,
  MODULE_CATALOG,
  extractUserAllowedModules,
  resolveEffectiveUserModules,
  serializeUserPermissionsFromModules,
  type TenantModuleKey,
} from "@shared/tenant-modules";
import { cn } from "@/lib/utils";

export type TeamMemberRoleOption = "admin" | "manager" | "agent" | "viewer" | "motoboy";
export type TeamMemberStatusOption = "active" | "blocked";

export interface TeamMemberInitialData {
  userId?: string;
  name: string;
  email: string;
  phone?: string;
  role: TeamMemberRoleOption;
  status: TeamMemberStatusOption;
  permissions?: string[];
}

export interface TeamMemberSubmitPayload {
  userId?: string;
  name: string;
  email: string;
  phone?: string;
  role: TeamMemberRoleOption;
  status: TeamMemberStatusOption;
  password?: string;
  permissions: string[];
  selectedModules: TenantModuleKey[];
}

interface TeamMemberFormModalProps {
  open: boolean;
  mode: "create" | "edit";
  initialData?: TeamMemberInitialData | null;
  companyModules: TenantModuleKey[];
  showPhoneField?: boolean;
  showMotoboyOption?: boolean;
  isSubmitting?: boolean;
  isDeleting?: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: TeamMemberSubmitPayload) => void | Promise<void>;
  onDelete?: () => void;
}

const ROLE_OPTIONS: Array<{ value: TeamMemberRoleOption; label: string; description: string }> = [
  { value: "admin", label: "Administrador Completo", description: "Libera todos os módulos contratados pela empresa" },
  { value: "manager", label: "Gerente / Supervisor", description: "Atendimento, Chamados, CRM e Relatórios" },
  { value: "agent", label: "Atendente", description: "Atendimento e Chamados" },
  { value: "viewer", label: "Visualizador", description: "Chamados e Relatórios (somente consulta)" },
  { value: "motoboy", label: "Motoboy (Entregador)", description: "Portal do Motoboy e Rastreamento" },
];

const PERMISSION_GROUPS: Array<{
  id: "operacao" | "delivery" | "crm" | "erp";
  title: string;
  titleColorClass: string;
  activeCardClass: string;
}> = [
  {
    id: "operacao",
    title: "Geral & Atendimento",
    titleColorClass: "text-cyan-700 dark:text-cyan-400",
    activeCardClass: "border-cyan-300 dark:border-cyan-500/50 bg-cyan-50 dark:bg-cyan-950/35 text-slate-900 dark:text-slate-100",
  },
  {
    id: "delivery",
    title: "Delivery & Motoboy",
    titleColorClass: "text-amber-700 dark:text-amber-400",
    activeCardClass: "border-amber-300 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-950/35 text-slate-900 dark:text-slate-100",
  },
  {
    id: "crm",
    title: "CRM",
    titleColorClass: "text-purple-700 dark:text-purple-400",
    activeCardClass: "border-purple-300 dark:border-purple-500/50 bg-purple-50 dark:bg-purple-950/35 text-slate-900 dark:text-slate-100",
  },
  {
    id: "erp",
    title: "ERP",
    titleColorClass: "text-emerald-700 dark:text-emerald-400",
    activeCardClass: "border-emerald-300 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/35 text-slate-900 dark:text-slate-100",
  },
];

export function getPresetModulesForRole(
  role: TeamMemberRoleOption,
  companyModules: readonly TenantModuleKey[],
): TenantModuleKey[] {
  const companySet = new Set<TenantModuleKey>(companyModules);
  const pick = (keys: readonly TenantModuleKey[]) =>
    ALL_MODULE_KEYS.filter((k) => companySet.has(k) && keys.includes(k));

  switch (role) {
    case "admin":
      return ALL_MODULE_KEYS.filter((k) => companySet.has(k));
    case "manager": {
      const crmKeys = CRM_SECTION_MODULES.map((m) => m.key);
      return pick([
        "atendimento",
        "chamados",
        "chamados_restaurante",
        "assistente_ia",
        ...crmKeys,
        "erp.resumo",
        "erp.relatorios",
      ]);
    }
    case "agent":
      return pick(["atendimento", "chamados", "chamados_restaurante"]);
    case "viewer":
      return pick(["chamados", "chamados_restaurante", "crm.relatorios", "erp.relatorios"]);
    case "motoboy": {
      const motoboyPicked = pick(["motoboy", "rastreamento", "delivery"]);
      return motoboyPicked.length > 0 ? motoboyPicked : ["motoboy"];
    }
  }
}

export function buildExclusiveMotoboyPermissions(
  companyModules: readonly TenantModuleKey[],
): { selectedModules: TenantModuleKey[]; permissions: string[] } {
  const motoboyModules = getPresetModulesForRole("motoboy", companyModules);
  const permissions = serializeUserPermissionsFromModules(motoboyModules, ["motoboy"]);
  return { selectedModules: motoboyModules, permissions };
}

export function TeamMemberFormModal({
  open,
  mode,
  initialData,
  companyModules,
  showPhoneField = false,
  showMotoboyOption = false,
  isSubmitting = false,
  isDeleting = false,
  onOpenChange,
  onSubmit,
  onDelete,
}: TeamMemberFormModalProps) {
  const normalizedCompanyModules = useMemo<TenantModuleKey[]>(() => {
    const valid = ALL_MODULE_KEYS.filter((k) => companyModules.includes(k));
    return valid;
  }, [companyModules]);

  const visibleGroups = useMemo(() => {
    return PERMISSION_GROUPS.map((group) => {
      const items = MODULE_CATALOG.filter(
        (m) => m.group === group.id && normalizedCompanyModules.includes(m.key),
      );
      return { ...group, items };
    }).filter((g) => g.items.length > 0);
  }, [normalizedCompanyModules]);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<TeamMemberRoleOption>("agent");
  const [status, setStatus] = useState<TeamMemberStatusOption>("active");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [selectedModules, setSelectedModules] = useState<TenantModuleKey[]>([]);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && initialData) {
      setName(initialData.name ?? "");
      setEmail(initialData.email ?? "");
      setPhone(initialData.phone ?? "");
      const initialRole: TeamMemberRoleOption = initialData.role ?? "agent";
      setRole(initialRole);
      setStatus(initialData.status ?? "active");
      setPassword("");
      setShowPassword(false);

      const extracted = Array.isArray(initialData.permissions)
        ? resolveEffectiveUserModules(normalizedCompanyModules, extractUserAllowedModules(initialData.permissions))
        : getPresetModulesForRole(initialRole, normalizedCompanyModules);
      setSelectedModules(extracted);
    } else {
      const defaultRole: TeamMemberRoleOption = initialData?.role ?? "agent";
      setName("");
      setEmail("");
      setPhone("");
      setRole(defaultRole);
      setStatus("active");
      setPassword("");
      setShowPassword(false);
      setSelectedModules(getPresetModulesForRole(defaultRole, normalizedCompanyModules));
    }
  }, [open, mode, initialData, normalizedCompanyModules]);

  const effectiveSelected = useMemo(
    () => ALL_MODULE_KEYS.filter((k) => normalizedCompanyModules.includes(k) && selectedModules.includes(k)),
    [normalizedCompanyModules, selectedModules],
  );

  const handleRoleChange = (nextRole: TeamMemberRoleOption) => {
    setRole(nextRole);
    setSelectedModules(getPresetModulesForRole(nextRole, normalizedCompanyModules));
  };

  const toggleModule = (key: TenantModuleKey) => {
    if (!normalizedCompanyModules.includes(key)) return;
    setSelectedModules((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const toggleGroup = (keys: TenantModuleKey[], enable: boolean) => {
    const keySet = new Set(keys);
    setSelectedModules((prev) =>
      enable
        ? Array.from(new Set([...prev, ...keys]))
        : prev.filter((k) => !keySet.has(k)),
    );
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (cleanName.length < 2) {
      toast.error("Informe o nome completo (mínimo 2 caracteres).");
      return;
    }
    if (!cleanEmail || !cleanEmail.includes("@")) {
      toast.error("Informe um e-mail válido.");
      return;
    }
    if (mode === "create" && cleanPassword.length < 6) {
      toast.error("A senha deve ter no mínimo 6 caracteres.");
      return;
    }
    if (mode === "edit" && cleanPassword.length > 0 && cleanPassword.length < 6) {
      toast.error("A nova senha deve ter no mínimo 6 caracteres.");
      return;
    }

    if (role === "motoboy") {
      const { selectedModules: motoboyModules, permissions: motoboyPermissions } =
        buildExclusiveMotoboyPermissions(normalizedCompanyModules);
      await onSubmit({
        userId: initialData?.userId,
        name: cleanName,
        email: cleanEmail,
        phone: phone.trim() || undefined,
        role: "motoboy",
        status,
        password: cleanPassword || undefined,
        permissions: motoboyPermissions,
        selectedModules: motoboyModules,
      });
      return;
    }

    const serializedPermissions = serializeUserPermissionsFromModules(effectiveSelected);

    await onSubmit({
      userId: initialData?.userId,
      name: cleanName,
      email: cleanEmail,
      phone: phone.trim() || undefined,
      role,
      status,
      password: cleanPassword || undefined,
      permissions: serializedPermissions,
      selectedModules: effectiveSelected,
    });
  };

  const availableRoleOptions = useMemo(() => {
    const canShowMotoboy = showMotoboyOption || role === "motoboy";
    return ROLE_OPTIONS.filter((opt) => opt.value !== "motoboy" || canShowMotoboy);
  }, [showMotoboyOption, role]);

  const isMotoboyMode = role === "motoboy";
  const isDedicatedMotoboyCreate = mode === "create" && isMotoboyMode;

  if (isDedicatedMotoboyCreate) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          data-testid="motoboy-create-modal"
          className="sm:max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-2xl p-0 overflow-hidden"
        >
          <form autoComplete="off" onSubmit={handleFormSubmit} className="flex flex-col max-h-[90vh]">
            <input type="text" name="fake_motoboy_email" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="off" />
            <input type="password" name="fake_motoboy_pass" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="off" />

            <DialogHeader className="px-6 pt-6 pb-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <DialogTitle className="flex items-center gap-2.5 text-base font-bold text-slate-900 dark:text-slate-100">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Bike className="w-4 h-4" />
                </span>
                Cadastrar Novo Motoboy
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
                Crie o acesso exclusivo do entregador para o Portal Mobile do Motoboy.
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Nome completo *
                </label>
                <Input
                  name="motoboy_name"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus-visible:ring-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  E-mail de acesso *
                </label>
                <Input
                  type="email"
                  name="motoboy_email"
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus-visible:ring-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Telefone (opcional)
                </label>
                <Input
                  type="tel"
                  name="motoboy_phone"
                  autoComplete="off"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus-visible:ring-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  <Key className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                  Senha provisória *
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    name="motoboy_new_password"
                    autoComplete="new-password"
                    data-lpignore="true"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pr-10 bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus-visible:ring-emerald-500"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div
                data-testid="motoboy-exclusive-access-summary"
                className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1"
              >
                <p className="font-bold text-emerald-800 dark:text-emerald-300">
                  Acesso exclusivo do Portal do Motoboy
                </p>
                <p className="leading-relaxed text-emerald-800/90 dark:text-emerald-200/85">
                  Este perfil libera automaticamente apenas rotas, entregas e pedidos atribuídos, navegação, confirmação por código 4D e extrato de ganhos — sem acesso ao atendimento, CRM ou ERP.
                </p>
              </div>
            </div>

            <DialogFooter className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex items-center justify-end gap-2.5 shrink-0">
              <Button
                type="button"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={isSubmitting}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold gap-1.5 cursor-pointer"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bike className="w-4 h-4" />}
                Criar Motoboy
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-2xl p-0 overflow-hidden">
        <form autoComplete="off" onSubmit={handleFormSubmit} className="flex flex-col max-h-[90vh]">
          {/* Anti-autofill traps for Chromium */}
          <input type="text" name="fake_admin_email" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="off" />
          <input type="password" name="fake_admin_pass" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="off" />

          {/* Header */}
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <DialogTitle className="flex items-center gap-2.5 text-base font-bold text-slate-900 dark:text-slate-100">
              {mode === "create" ? (
                role === "motoboy" ? (
                  <Bike className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <UserPlus className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                )
              ) : (
                <Edit2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              )}
              {mode === "create"
                ? role === "motoboy"
                  ? "Cadastrar Novo Motoboy"
                  : "Cadastrar Novo Operador"
                : `Editar Operador — ${initialData?.name ?? ""}`}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
              {mode === "create"
                ? "Configure os dados de acesso e escolha exatamente quais módulos contratados pela empresa este membro poderá usar."
                : "Atualize dados, cargo, status, senha opcional e permissões individuais sincronizadas com os módulos da empresa."}
            </DialogDescription>
          </DialogHeader>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {/* Nome + E-mail */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Nome Completo *
                </label>
                <Input
                  name="team_member_name"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Carlos Silva"
                  className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  E-mail de Acesso *
                </label>
                <Input
                  type="email"
                  name="team_member_email"
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operador@empresa.com.br"
                  className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:ring-blue-500"
                />
              </div>
            </div>

            {/* Cargo / Perfil de Acesso + Status (ou Telefone) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Cargo / Perfil de Acesso
                </label>
                <Select value={role} onValueChange={(v) => handleRoleChange(v as TeamMemberRoleOption)}>
                  <SelectTrigger className="w-full bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-600 focus:ring-blue-500">
                    <SelectValue placeholder="Selecione o perfil" />
                  </SelectTrigger>
                  <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-2xl z-[100]">
                    {availableRoleOptions.map((opt) => (
                      <SelectItem
                        key={opt.value}
                        value={opt.value}
                        className="text-slate-900 dark:text-slate-100 focus:bg-slate-100 dark:focus:bg-slate-800 focus:text-slate-950 dark:focus:text-white cursor-pointer"
                      >
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {mode === "edit" ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Status
                  </label>
                  <Select value={status} onValueChange={(v) => setStatus(v as TeamMemberStatusOption)}>
                    <SelectTrigger className="w-full bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-600 focus:ring-blue-500">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-2xl z-[100]">
                      <SelectItem
                        value="active"
                        className="text-slate-900 dark:text-slate-100 focus:bg-slate-100 dark:focus:bg-slate-800 focus:text-slate-950 dark:focus:text-white cursor-pointer"
                      >
                        Ativo
                      </SelectItem>
                      <SelectItem
                        value="blocked"
                        className="text-slate-900 dark:text-slate-100 focus:bg-slate-100 dark:focus:bg-slate-800 focus:text-slate-950 dark:focus:text-white cursor-pointer"
                      >
                        Inativo / Bloqueado
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : showPhoneField ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Telefone (Opcional)
                  </label>
                  <Input
                    type="tel"
                    name="team_member_phone"
                    autoComplete="off"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(41) 99999-0000"
                    className="bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:ring-blue-500"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Status Inicial
                  </label>
                  <Select value={status} onValueChange={(v) => setStatus(v as TeamMemberStatusOption)}>
                    <SelectTrigger className="w-full bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-600 focus:ring-blue-500">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-2xl z-[100]">
                      <SelectItem
                        value="active"
                        className="text-slate-900 dark:text-slate-100 focus:bg-slate-100 dark:focus:bg-slate-800 focus:text-slate-950 dark:focus:text-white cursor-pointer"
                      >
                        Ativo
                      </SelectItem>
                      <SelectItem
                        value="blocked"
                        className="text-slate-900 dark:text-slate-100 focus:bg-slate-100 dark:focus:bg-slate-800 focus:text-slate-950 dark:focus:text-white cursor-pointer"
                      >
                        Inativo / Bloqueado
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {role === "motoboy" && (
              <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                Acesso mobile exclusivo de entregador: Minhas Entregas (GPS + Waze/Maps + Código 4D) e Extrato de Ganhos.
              </div>
            )}

            {/* Senha */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  <Key className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                  {mode === "create" ? "Senha Provisória *" : "Redefinir Senha (Opcional)"}
                </label>
                {mode === "edit" && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Deixe em branco para manter a atual</span>
                )}
              </div>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  name={mode === "create" ? "team_new_password" : "team_edit_password"}
                  autoComplete="new-password"
                  data-lpignore="true"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "create" ? "Mínimo 6 caracteres" : "Digite a nova senha (mínimo 6 caracteres)"}
                  className="pr-10 bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Matriz Granular de Permissões (oculta para Motoboy, que possui acesso exclusivo do Portal do Motoboy) */}
            {!isMotoboyMode && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                      Permissões de Acesso
                    </span>
                    <span className="rounded-full border border-cyan-300 dark:border-cyan-500/30 bg-cyan-50 dark:bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                      {effectiveSelected.length} de {normalizedCompanyModules.length} módulos liberados
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Exibindo apenas os módulos contratados pela empresa. Ajuste livremente antes de salvar.
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedModules([...normalizedCompanyModules])}
                    disabled={normalizedCompanyModules.length === 0 || isSubmitting}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-40 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    Marcar Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedModules([])}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-red-600 dark:hover:text-red-300 disabled:opacity-40 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Desmarcar Tudo
                  </button>
                </div>
              </div>

              {visibleGroups.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">
                  Nenhum módulo contratado encontrado para esta empresa.
                </p>
              ) : (
                <div className="space-y-4">
                  {visibleGroups.map((group) => {
                    const groupKeys = group.items.map((item) => item.key);
                    const checkedCount = groupKeys.filter((k) => effectiveSelected.includes(k)).length;
                    const allChecked = checkedCount === groupKeys.length;

                    return (
                      <div key={group.id} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className={cn("text-[11px] font-bold uppercase tracking-wider", group.titleColorClass)}>
                            {group.title} ({checkedCount}/{groupKeys.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleGroup(groupKeys, !allChecked)}
                            disabled={isSubmitting}
                            className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition cursor-pointer"
                          >
                            {allChecked ? "Desmarcar grupo" : "Marcar grupo"}
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {group.items.map((mod) => {
                            const checked = effectiveSelected.includes(mod.key);
                            return (
                              <label
                                key={mod.key}
                                className={cn(
                                  "flex items-start gap-2.5 rounded-lg border p-2.5 text-xs transition cursor-pointer",
                                  checked
                                    ? group.activeCardClass
                                    : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={isSubmitting}
                                  onChange={() => toggleModule(mod.key)}
                                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500/40"
                                />
                                <div className="min-w-0 flex-1">
                                  <span className="block font-semibold truncate">{mod.label}</span>
                                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    {mod.description}
                                  </span>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                Home, Configurações, Ajuda e Notificações permanecem acessíveis por padrão para todos os usuários ativos.
              </p>
            </div>
            )}
          </div>

          {/* Footer */}
          <DialogFooter className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex flex-col sm:flex-row items-center justify-between gap-2 shrink-0">
            <div className="w-full sm:w-auto">
              {mode === "edit" && onDelete && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={onDelete}
                  disabled={isDeleting || isSubmitting}
                  className="w-full sm:w-auto gap-1.5 bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                >
                  {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  Excluir Usuário
                </Button>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 w-full sm:w-auto">
              <Button
                type="button"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={isSubmitting}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting}
                className={cn(
                  "text-white font-semibold gap-1.5 cursor-pointer",
                  mode === "create" && role === "motoboy"
                    ? "bg-emerald-600 hover:bg-emerald-500"
                    : "bg-blue-600 hover:bg-blue-500",
                )}
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === "create" ? (
                  <UserPlus className="w-4 h-4" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {mode === "create"
                  ? role === "motoboy"
                    ? "Criar Motoboy"
                    : "Criar Operador"
                  : "Salvar Alterações"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

