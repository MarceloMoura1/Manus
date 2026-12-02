import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  Users,
  SlidersHorizontal,
  Smartphone,
  Cpu,
  Plus,
  CheckCircle2,
  RefreshCw,
  QrCode,
  Bot,
  ClipboardList,
  ExternalLink,
  Loader2,
  BookOpen,
  Bike,
  Pencil,
  Clock,
  AlertTriangle,
  Power,
  Trash2,
  Zap,
} from "lucide-react";
import { CompanyKnowledgeCard } from "@/components/CompanyKnowledgeCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AITokenUsagePage } from "@/pages/AITokenUsagePage";
import { cn } from "@/lib/utils";
import { hasDeliveryFeature } from "@shared/tenant-modules";

export type AdminHubSubTab = "equipe" | "fluxos" | "whatsapp" | "ia_knowledge" | "ia_audit";

interface AdminUnifiedHubProps {
  tenantKey: string;
  userName: string;
  nicheProfile?: string | null;
  enabledModules?: unknown;
  initialSubTab?: AdminHubSubTab;
  intentToken?: number;
}

export function AdminUnifiedHub({ tenantKey, userName, nicheProfile, enabledModules, initialSubTab, intentToken }: AdminUnifiedHubProps) {
  const isRestaurantNiche = hasDeliveryFeature(nicheProfile, enabledModules);
  const [subTab, setSubTab] = useState<AdminHubSubTab>(initialSubTab || "equipe");

  React.useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, intentToken]);

  // ──────────────────────────────────────────────────────────────────────────
  // SUB-ABA 1: EQUIPE & OPERADORES
  // ──────────────────────────────────────────────────────────────────────────
  const teamUsersQuery = trpc.megadeskSettings.listTeamUsers.useQuery(
    { clientId: tenantKey, userRole: "admin" },
    { staleTime: 10_000 }
  );

  const addTeamUserMutation = trpc.megadeskSettings.addTeamUser.useMutation({
    onSuccess: () => {
      void teamUsersQuery.refetch();
      setIsAddUserOpen(false);
      setNewUserForm({ name: "", email: "", phone: "", password: "", role: "agent" });
    },
  });

  const updateTeamUserMutation = trpc.megadeskSettings.updateTeamUser.useMutation({
    onSuccess: () => {
      void teamUsersQuery.refetch();
      setEditingUser(null);
    },
  });

  type TeamRoleOption = "admin" | "manager" | "agent" | "viewer" | "motoboy";
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [newUserForm, setNewUserForm] = useState<{
    name: string;
    email: string;
    phone: string;
    password: string;
    role: TeamRoleOption;
  }>({
    name: "",
    email: "",
    phone: "",
    password: "",
    role: "agent",
  });
  const [editingUser, setEditingUser] = useState<{
    userId: string;
    name: string;
    email: string;
    role: TeamRoleOption;
    password: string;
  } | null>(null);

  const openAddUserModal = (defaultRole: TeamRoleOption = "agent") => {
    setNewUserForm({ name: "", email: "", phone: "", password: "", role: defaultRole });
    setIsAddUserOpen(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserForm.name || !newUserForm.email || !newUserForm.password) return;
    try {
      await addTeamUserMutation.mutateAsync({
        clientId: tenantKey,
        userRole: "admin",
        name: newUserForm.name.trim(),
        email: newUserForm.email.trim(),
        phone: newUserForm.phone.trim() || undefined,
        password: newUserForm.password,
        role: newUserForm.role,
      });
    } catch (err) {
      console.error("[AdminUnifiedHub] Falha ao criar operador:", err);
    }
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !editingUser.name.trim() || !editingUser.email.trim()) return;
    try {
      await updateTeamUserMutation.mutateAsync({
        clientId: tenantKey,
        userRole: "admin",
        targetUserId: editingUser.userId,
        name: editingUser.name.trim(),
        email: editingUser.email.trim(),
        role: editingUser.role,
        ...(editingUser.password.trim().length >= 6 ? { password: editingUser.password.trim() } : {}),
      });
    } catch (err) {
      console.error("[AdminUnifiedHub] Falha ao atualizar operador:", err);
    }
  };

  const handleToggleUserActive = async (user: any) => {
    try {
      await updateTeamUserMutation.mutateAsync({
        clientId: tenantKey,
        userRole: "admin",
        targetUserId: user.userId,
        status: user.status === "active" ? "blocked" : "active",
      });
    } catch (err) {
      console.error("[AdminUnifiedHub] Falha ao alterar status:", err);
    }
  };

  const roleLabels: Record<string, string> = {
    admin: "Administrador",
    manager: "Gerente",
    agent: "Atendente",
    viewer: "Visualizador",
    motoboy: "🛵 Motoboy (Entregador)",
  };

  // ──────────────────────────────────────────────────────────────────────────
  // SUB-ABA 2: ATENDIMENTO & FLUXOS (STATUS DE CHAMADOS + BOT SCRIPTS)
  // ──────────────────────────────────────────────────────────────────────────
  const ticketStatusesQuery = trpc.megadeskSettings.listTicketStatuses.useQuery(
    { clientId: tenantKey, userRole: "admin" },
    { staleTime: 30_000 }
  );

  const botScriptsQuery = trpc.botScripts.list.useQuery(
    { clientId: tenantKey },
    { staleTime: 15_000 }
  );

  const botWorkspaceQuery = trpc.bot.getClientWorkspaceUrl.useQuery(
    { clientId: tenantKey, userRole: "admin" },
    { staleTime: 60_000 }
  );

  const botSettingsQuery = trpc.bot.getBotSettings.useQuery(
    { clientId: tenantKey },
    { staleTime: 15_000 }
  );

  const keywordScriptsQuery = trpc.bot.listKeywordScripts.useQuery(
    { clientId: tenantKey },
    { staleTime: 15_000 }
  );

  const [botEnabled, setBotEnabled] = useState<boolean>(true);
  const [botDelaySeconds, setBotDelaySeconds] = useState<number>(4);
  const [botStrictLiteralMode, setBotStrictLiteralMode] = useState<boolean>(false);
  const [botKeepTypebotPriority, setBotKeepTypebotPriority] = useState<boolean>(true);
  const [botOperationMode, setBotOperationMode] = useState<"typebot_only" | "hybrid" | "ai">("hybrid");
  const [activeTypebotId, setActiveTypebotId] = useState<string>("");
  const [botHumanPauseHours, setBotHumanPauseHours] = useState<number>(24);

  useEffect(() => {
    if (!botSettingsQuery.data) return;
    setBotEnabled(
      botSettingsQuery.data.botEnabled === undefined ? true : Boolean(botSettingsQuery.data.botEnabled)
    );
    setBotDelaySeconds(botSettingsQuery.data.botResponseDelaySeconds ?? 4);
    setBotStrictLiteralMode(Boolean(botSettingsQuery.data.botStrictLiteralMode));
    setBotKeepTypebotPriority(
      botSettingsQuery.data.botKeepTypebotPriority === undefined
        ? true
        : Boolean(botSettingsQuery.data.botKeepTypebotPriority)
    );
    setBotOperationMode(botSettingsQuery.data.botOperationMode ?? "hybrid");
    setActiveTypebotId(botSettingsQuery.data.activeTypebotId ?? "");
    setBotHumanPauseHours(botSettingsQuery.data.botHumanPauseHours ?? 24);
  }, [botSettingsQuery.data]);

  const saveBotSettingsMut = trpc.bot.saveBotSettings.useMutation({
    onSuccess: (saved) => {
      setBotEnabled(saved.botEnabled);
      setBotDelaySeconds(saved.botResponseDelaySeconds);
      setBotStrictLiteralMode(saved.botStrictLiteralMode);
      setBotKeepTypebotPriority(saved.botKeepTypebotPriority);
      setBotOperationMode(saved.botOperationMode);
      setActiveTypebotId(saved.activeTypebotId ?? "");
      setBotHumanPauseHours(saved.botHumanPauseHours);
      void botSettingsQuery.refetch();
      toast.success("Configurações do bot salvas com sucesso!");
    },
    onError: (err) => {
      toast.error(err.message || "Não foi possível salvar as configurações do bot.");
    },
  });

  const syncTypebotFlowsMut = trpc.bot.syncTypebotFlows.useMutation({
    onSuccess: (res) => {
      void botSettingsQuery.refetch();
      const count = res.typebotFlows?.length ?? 0;
      toast.success(
        count > 0
          ? `Sincronização concluída: ${count} fluxo(s) encontrado(s) no Typebot.`
          : "Workspace vinculado! Crie e publique seu primeiro fluxo no Construtor de Fluxos."
      );
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao sincronizar fluxos do Typebot.");
    },
  });

  const handleSaveBotSettings = (overrides?: Partial<{
    botEnabled: boolean;
    botResponseDelaySeconds: number;
    botStrictLiteralMode: boolean;
    botKeepTypebotPriority: boolean;
    botOperationMode: "typebot_only" | "hybrid" | "ai";
    activeTypebotId: string | null;
    botHumanPauseHours: number;
  }>) => {
    const mode = overrides?.botOperationMode ?? botOperationMode;
    const clampedDelay = Math.max(
      0,
      Math.min(60, Math.round(Number(overrides?.botResponseDelaySeconds ?? botDelaySeconds) || 0))
    );
    const chosenTypebotId =
      overrides?.activeTypebotId !== undefined ? overrides.activeTypebotId : activeTypebotId || null;
    saveBotSettingsMut.mutate({
      clientId: tenantKey,
      botEnabled: overrides?.botEnabled ?? botEnabled,
      botResponseDelaySeconds: clampedDelay,
      botStrictLiteralMode: overrides?.botStrictLiteralMode ?? botStrictLiteralMode,
      botKeepTypebotPriority: overrides?.botKeepTypebotPriority ?? botKeepTypebotPriority,
      botOperationMode: mode,
      botFallbackToAi: mode !== "typebot_only",
      activeTypebotId: chosenTypebotId,
      botHumanPauseHours: overrides?.botHumanPauseHours ?? botHumanPauseHours,
    });
  };

  const [isScriptModalOpen, setIsScriptModalOpen] = useState(false);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [scriptForm, setScriptForm] = useState({
    name: "",
    description: "",
    triggerKeywords: "",
    responseText: "",
    active: true,
  });

  const openCreateScriptModal = () => {
    setEditingScriptId(null);
    setScriptForm({
      name: "",
      description: "",
      triggerKeywords: "",
      responseText: "",
      active: true,
    });
    setIsScriptModalOpen(true);
  };

  const openEditScriptModal = (script: any) => {
    setEditingScriptId(script.scriptId);
    setScriptForm({
      name: script.name || "",
      description: script.description || "",
      triggerKeywords: Array.isArray(script.triggerKeywords) ? script.triggerKeywords.join(", ") : "",
      responseText: script.responseText || "",
      active: Boolean(script.active),
    });
    setIsScriptModalOpen(true);
  };

  const saveKeywordScriptMut = trpc.bot.saveKeywordScript.useMutation({
    onSuccess: () => {
      void keywordScriptsQuery.refetch();
      void botScriptsQuery.refetch();
      setIsScriptModalOpen(false);
      toast.success(editingScriptId ? "Roteiro atualizado com sucesso!" : "Roteiro criado com sucesso!");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao salvar roteiro.");
    },
  });

  const toggleKeywordScriptMut = trpc.bot.toggleKeywordScript.useMutation({
    onSuccess: () => {
      void keywordScriptsQuery.refetch();
      void botScriptsQuery.refetch();
    },
    onError: (err) => toast.error(err.message || "Falha ao alterar status do roteiro."),
  });

  const deleteKeywordScriptMut = trpc.bot.deleteKeywordScript.useMutation({
    onSuccess: () => {
      void keywordScriptsQuery.refetch();
      void botScriptsQuery.refetch();
      toast.success("Roteiro excluído.");
    },
    onError: (err) => toast.error(err.message || "Falha ao excluir roteiro."),
  });

  const handleSaveKeywordScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptForm.name.trim() || !scriptForm.responseText.trim()) return;
    const keywords = scriptForm.triggerKeywords
      .split(/[,;\n]/)
      .map((k) => k.trim())
      .filter(Boolean);
    await saveKeywordScriptMut.mutateAsync({
      clientId: tenantKey,
      ...(editingScriptId ? { scriptId: editingScriptId } : {}),
      name: scriptForm.name.trim(),
      description: scriptForm.description.trim(),
      triggerKeywords: keywords,
      responseText: scriptForm.responseText.trim(),
      active: scriptForm.active,
    });
  };

  const activateBotScriptMut = trpc.botScripts.activate.useMutation({
    onSuccess: () => {
      void botScriptsQuery.refetch();
    },
  });

  const deactivateBotScriptMut = trpc.botScripts.deactivate.useMutation({
    onSuccess: () => {
      void botScriptsQuery.refetch();
    },
  });

  const [isAddScriptOpen, setIsAddScriptOpen] = useState(false);
  const [newScriptForm, setNewScriptForm] = useState({
    name: "",
    description: "",
    systemPrompt: "Você é um assistente virtual prestativo que atende clientes com cordialidade.",
    initialMessage: "Olá! Como posso ajudar você hoje?",
  });

  const createBotScriptMut = trpc.botScripts.create.useMutation({
    onSuccess: () => {
      void botScriptsQuery.refetch();
      setIsAddScriptOpen(false);
      setNewScriptForm({
        name: "",
        description: "",
        systemPrompt: "Você é um assistente virtual prestativo que atende clientes com cordialidade.",
        initialMessage: "Olá! Como posso ajudar você hoje?",
      });
    },
  });

  const handleCreateScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newScriptForm.name || !newScriptForm.systemPrompt) return;
    try {
      await createBotScriptMut.mutateAsync({
        clientId: tenantKey,
        name: newScriptForm.name.trim(),
        description: newScriptForm.description.trim(),
        systemPrompt: newScriptForm.systemPrompt.trim(),
        initialMessage: newScriptForm.initialMessage.trim(),
      });
    } catch (err) {
      console.error("[AdminUnifiedHub] Falha ao criar roteiro:", err);
    }
  };

  // ──────────────────────────────────────────────────────────────────────────
  // SUB-ABA 3: CONEXÃO WHATSAPP (100% WHITE-LABEL)
  // ──────────────────────────────────────────────────────────────────────────
  const whatsappStatusQuery = trpc.evolution.getStatus.useQuery(
    { clientId: tenantKey },
    { refetchInterval: 5000 }
  );

  const [qrCodeData, setQrCodeData] = useState<{ base64: string } | null>(null);

  const connectWhatsAppMutation = trpc.evolution.connect.useMutation({
    onSuccess: (data: any) => {
      if (data?.qrCode) {
        setQrCodeData({ base64: data.qrCode });
      }
      void whatsappStatusQuery.refetch();
    },
  });

  const disconnectWhatsAppMutation = trpc.evolution.disconnect.useMutation({
    onSuccess: () => {
      setQrCodeData(null);
      void whatsappStatusQuery.refetch();
    },
  });

  const isWhatsAppConnected =
    whatsappStatusQuery.data?.status === "connected" ||
    (whatsappStatusQuery.data as any)?.status === "open";

  const connectedPhone = whatsappStatusQuery.data?.phoneNumber || null;

  return (
    <div className="space-y-6">
      {/* Navegação por Sub-Abas do Hub Administrativo */}
      <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-muted/60 border border-border w-fit max-w-full overflow-x-auto no-scrollbar">
        {[
          { id: "equipe" as const, label: "Equipe & Operadores", icon: Users },
          { id: "fluxos" as const, label: "Atendimento & Fluxos", icon: SlidersHorizontal },
          { id: "whatsapp" as const, label: "Conexão WhatsApp", icon: Smartphone },
          { id: "ia_knowledge" as const, label: "Base de Conhecimento da IA", icon: BookOpen },
          { id: "ia_audit" as const, label: "Consumo & Auditoria de IA", icon: Cpu },
        ].map((tab) => {
          const isActive = subTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={cn(
                "flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                isActive
                  ? "bg-card text-blue-600 dark:text-blue-400 shadow-xs font-bold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Conteúdo da Sub-Aba 1: Equipe & Operadores */}
      {subTab === "equipe" && (
        <div className="space-y-6 animate-fade-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-card border border-border shadow-xs">
            <div>
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <Users className="w-4 h-4 text-indigo-500" />
                Equipe & Operadores
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Controle de acessos, atendentes e membros da sua empresa.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isRestaurantNiche && (
                <Button
                  type="button"
                  data-testid="admin-quick-new-motoboy-btn"
                  onClick={() => openAddUserModal("motoboy")}
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
                >
                  <Bike className="w-3.5 h-3.5" />
                  <span>+ Novo Motoboy</span>
                </Button>
              )}
              <Button
                type="button"
                onClick={() => openAddUserModal("agent")}
                size="sm"
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Novo Operador</span>
              </Button>
            </div>
          </div>

          {/* Lista de Membros */}
          <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <div className="p-4 border-b border-border bg-muted/30 flex items-center justify-between">
              <span className="text-xs font-bold text-foreground">
                Operadores Cadastrados ({teamUsersQuery.data?.length ?? 0})
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => teamUsersQuery.refetch()}
                className="h-7 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <RefreshCw className={cn("w-3 h-3 mr-1", teamUsersQuery.isFetching && "animate-spin")} />
                Atualizar
              </Button>
            </div>

            <div className="divide-y divide-border">
              {teamUsersQuery.isLoading ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-500" />
                  Carregando operadores...
                </div>
              ) : (teamUsersQuery.data?.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  Nenhum usuário adicional cadastrado. Cadastre atendentes para sua equipe.
                </div>
              ) : (
                teamUsersQuery.data?.map((user: any) => {
                  const isActive = user.status === "active";
                  return (
                    <div key={user.userId} className="p-4 flex items-center justify-between gap-4 hover:bg-muted/40 transition-colors">
                      <div className="min-w-0 flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 flex items-center justify-center font-bold text-xs uppercase flex-shrink-0">
                          {user.name ? user.name.slice(0, 2) : "OP"}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-foreground truncate">{user.name}</p>
                          <p className="text-[11px] text-muted-foreground truncate font-mono">{user.email}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] uppercase font-bold py-0.5",
                            (user.isMotoboy || user.permissions?.includes("motoboy")) &&
                              "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          )}
                        >
                          {roleLabels[user.isMotoboy || user.permissions?.includes("motoboy") ? "motoboy" : user.role] || user.role}
                        </Badge>

                        <button
                          type="button"
                          onClick={() =>
                            setEditingUser({
                              userId: user.userId,
                              name: user.name || "",
                              email: user.email || "",
                              role: (user.isMotoboy || user.permissions?.includes("motoboy")
                                ? "motoboy"
                                : user.role) as TeamRoleOption,
                              password: "",
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-background hover:bg-muted text-foreground transition-colors cursor-pointer"
                          title="Editar operador"
                        >
                          <Pencil className="w-3 h-3" />
                          Editar
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleUserActive(user)}
                          disabled={updateTeamUserMutation.isPending}
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer",
                            isActive
                              ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700"
                          )}
                          title={isActive ? "Desativar operador" : "Ativar operador"}
                        >
                          {isActive ? "Ativo" : "Bloqueado"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Modal de Criação de Operador */}
          <Dialog open={isAddUserOpen} onOpenChange={setIsAddUserOpen}>
            <DialogContent className="sm:max-w-md bg-card border-border">
              <DialogHeader>
                <DialogTitle className="text-base font-bold text-foreground flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600" />
                  Cadastrar Novo Operador
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Adicione um novo membro à equipe com acesso à plataforma.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleCreateUser} className="space-y-4 py-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Nome Completo</Label>
                  <Input
                    required
                    value={newUserForm.name}
                    onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                    placeholder="Ex: Carlos Silva"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">E-mail de Acesso</Label>
                  <Input
                    type="email"
                    required
                    value={newUserForm.email}
                    onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                    placeholder="carlos@empresa.com.br"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Telefone (Opcional)</Label>
                  <Input
                    type="tel"
                    value={newUserForm.phone}
                    onChange={(e) => setNewUserForm({ ...newUserForm, phone: e.target.value })}
                    placeholder="(41) 99999-0000"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Senha Provisória</Label>
                  <Input
                    type="password"
                    required
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    placeholder="••••••••"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Perfil de Acesso</Label>
                  <Select
                    value={newUserForm.role}
                    onValueChange={(val: TeamRoleOption) =>
                      setNewUserForm({ ...newUserForm, role: val })
                    }
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue placeholder="Selecione o perfil" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="agent">Atendente (Conversas &amp; Tickets)</SelectItem>
                      <SelectItem value="manager">Gerente / Supervisor</SelectItem>
                      <SelectItem value="admin">Administrador Completo</SelectItem>
                      <SelectItem value="viewer">Visualizador (Somente Leitura)</SelectItem>
                      {isRestaurantNiche && (
                        <SelectItem value="motoboy">🛵 Motoboy (Entregador)</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  {newUserForm.role === "motoboy" && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      Acesso mobile exclusivo: Minhas Entregas (GPS + Waze/Maps + Código 4D) e Extrato de Ganhos.
                    </p>
                  )}
                </div>

                <DialogFooter className="pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsAddUserOpen(false)}
                    className="text-xs cursor-pointer"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    disabled={addTeamUserMutation.isPending}
                    className={cn(
                      "text-white text-xs font-semibold cursor-pointer",
                      newUserForm.role === "motoboy"
                        ? "bg-emerald-600 hover:bg-emerald-700"
                        : "bg-blue-600 hover:bg-blue-700"
                    )}
                  >
                    {addTeamUserMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                    {newUserForm.role === "motoboy" ? "Criar Login de Motoboy" : "Criar Operador"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          {/* Modal de Edição de Operador / Motoboy */}
          <Dialog open={Boolean(editingUser)} onOpenChange={(open) => { if (!open) setEditingUser(null); }}>
            <DialogContent className="sm:max-w-md bg-card border-border">
              <DialogHeader>
                <DialogTitle className="text-base font-bold text-foreground flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-blue-600" />
                  Editar Usuário da Equipe
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Altere os dados, o cargo (inclusive Motoboy) ou redefina a senha de acesso.
                </DialogDescription>
              </DialogHeader>

              {editingUser && (
                <form onSubmit={handleUpdateUser} className="space-y-4 py-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">Nome Completo</Label>
                    <Input
                      required
                      value={editingUser.name}
                      onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">E-mail de Acesso</Label>
                    <Input
                      type="email"
                      required
                      value={editingUser.email}
                      onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">Cargo / Perfil</Label>
                    <Select
                      value={editingUser.role}
                      onValueChange={(val: TeamRoleOption) =>
                        setEditingUser({ ...editingUser, role: val })
                      }
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="agent">Atendente</SelectItem>
                        <SelectItem value="manager">Gerente / Supervisor</SelectItem>
                        <SelectItem value="admin">Administrador Completo</SelectItem>
                        <SelectItem value="viewer">Visualizador</SelectItem>
                        {isRestaurantNiche && (
                          <SelectItem value="motoboy">🛵 Motoboy (Entregador)</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">Nova Senha (Opcional)</Label>
                    <Input
                      type="password"
                      value={editingUser.password}
                      onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                      placeholder="Deixe vazio para manter a senha atual"
                      className="text-xs"
                    />
                  </div>
                  <DialogFooter className="pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingUser(null)}
                      className="text-xs cursor-pointer"
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="submit"
                      disabled={updateTeamUserMutation.isPending}
                      className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      {updateTeamUserMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                      Salvar Alterações
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </DialogContent>
          </Dialog>
        </div>
      )}

      {/* Conteúdo da Sub-Aba 2: Atendimento & Fluxos */}
      {subTab === "fluxos" && (
        <div className="space-y-6 animate-fade-in">
          {/* Card 1: Status & Controle Geral do Bot WhatsApp */}
          <div
            data-testid="bot-master-control-card"
            className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    "p-2.5 rounded-xl border",
                    botEnabled
                      ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                      : "bg-muted text-muted-foreground border-border"
                  )}
                >
                  <Power className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-foreground">Status &amp; Controle Geral do Bot WhatsApp</h3>
                    <Badge
                      className={
                        botEnabled
                          ? "bg-emerald-500 text-white text-[10px]"
                          : "bg-amber-500 text-white text-[10px]"
                      }
                    >
                      {botEnabled ? "Bot Ativo" : "Bot Pausado"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Chave mestre de automação e vínculo em tempo real com o Construtor de Fluxos (Typebot).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={botEnabled ? "outline" : "default"}
                  data-testid="bot-master-toggle-btn"
                  disabled={saveBotSettingsMut.isPending}
                  onClick={() => {
                    const next = !botEnabled;
                    setBotEnabled(next);
                    handleSaveBotSettings({ botEnabled: next });
                  }}
                  className={cn(
                    "text-xs font-semibold rounded-xl cursor-pointer gap-1.5",
                    botEnabled
                      ? "text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                      : "bg-emerald-600 hover:bg-emerald-500 text-white"
                  )}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{botEnabled ? "Pausar Bot" : "Ativar Bot"}</span>
                </Button>

                {botWorkspaceQuery.data?.url && (
                  <Button variant="outline" size="sm" asChild className="text-xs rounded-xl gap-1.5 cursor-pointer">
                    <a href={botWorkspaceQuery.data.url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir Construtor de Fluxos</span>
                    </a>
                  </Button>
                )}
              </div>
            </div>

            {botSettingsQuery.data?.typebotStatus?.hasUnpublishedDraft && (
              <div
                data-testid="typebot-unpublished-draft-warning"
                className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <strong className="font-bold">Rascunho pendente de publicação no Typebot:</strong>{" "}
                  o fluxo ({botSettingsQuery.data.typebotStatus.draftName || "Fluxo"}) possui alterações não publicadas. Clique em <b>Publish</b> dentro do Construtor de Fluxos para ativá-lo no WhatsApp.
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground">Conexão com Typebot</span>
                  <Badge
                    className={
                      botSettingsQuery.data?.typebotStatus?.hasPublished
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px]"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px]"
                    }
                  >
                    {botSettingsQuery.data?.typebotStatus?.hasPublished
                      ? "Fluxo Publicado Ativo"
                      : "Nenhum Fluxo Publicado"}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {botSettingsQuery.data?.typebotFlows?.length
                    ? `${botSettingsQuery.data.typebotFlows.length} fluxo(s) encontrado(s) no workspace desta empresa.`
                    : "Nenhum fluxo localizado ainda. Abra o Construtor de Fluxos ou clique em Sincronizar."}
                </p>
                <div className="pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="sync-typebot-flows-btn"
                    disabled={syncTypebotFlowsMut.isPending}
                    onClick={() => syncTypebotFlowsMut.mutate({ clientId: tenantKey })}
                    className="text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={cn("w-3.5 h-3.5", syncTypebotFlowsMut.isPending && "animate-spin")} />
                    <span>Sincronizar Fluxos do Typebot</span>
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-2">
                <Label htmlFor="active-typebot-select" className="text-xs font-bold text-foreground">
                  Fluxo Principal Ativo (WhatsApp)
                </Label>
                <select
                  id="active-typebot-select"
                  data-testid="active-typebot-select"
                  value={activeTypebotId}
                  onChange={(e) => setActiveTypebotId(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground"
                >
                  <option value="">Automático (fluxo publicado mais recente)</option>
                  {(botSettingsQuery.data?.typebotFlows ?? []).map((flow) => (
                    <option key={flow.typebotId} value={flow.typebotId} disabled={flow.status !== "published"}>
                      {flow.name} —{" "}
                      {flow.status === "published"
                        ? flow.hasUnpublishedChanges
                          ? "Publicado (rascunho pendente)"
                          : "Publicado"
                        : "Rascunho — clique em Publish no Typebot"}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-muted-foreground">
                  Selecione qual fluxo publicado do Typebot conduzirá o atendimento no WhatsApp.
                </p>
              </div>
            </div>
          </div>

          {/* Card 2: Comportamento, Tempo de Resposta & Regras de Execução */}
          <div
            data-testid="bot-behavior-settings-card"
            className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    Comportamento, Tempo de Resposta &amp; Regras de Execução
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Configure debounce de mensagens, modo Typebot/IA, fidelidade literal e pausa após humano.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                data-testid="save-bot-settings-btn"
                disabled={saveBotSettingsMut.isPending}
                onClick={() => handleSaveBotSettings()}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
              >
                {saveBotSettingsMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Salvar Configurações do Bot</span>
              </Button>
            </div>

            <div className="space-y-4">
              {/* Modo de Operação */}
              <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-3">
                <Label className="text-xs font-bold text-foreground">Modo de Operação do Atendimento</Label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {[
                    {
                      id: "typebot_only" as const,
                      title: "100% Typebot",
                      desc: "Roteiro estrito — executa apenas os balões literais do Typebot sem interferência da IA.",
                    },
                    {
                      id: "hybrid" as const,
                      title: "Híbrido (Recomendado)",
                      desc: "Typebot primeiro + IA responde apenas dúvidas abertas fora do fluxo.",
                    },
                    {
                      id: "ai" as const,
                      title: "IA Cognitiva",
                      desc: "Gemini conduz o atendimento utilizando a Base de Conhecimento e roteiros.",
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`bot-mode-${opt.id}`}
                      onClick={() => setBotOperationMode(opt.id)}
                      className={cn(
                        "text-left rounded-xl border p-3 transition cursor-pointer space-y-1",
                        botOperationMode === opt.id
                          ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40"
                          : "border-border bg-card hover:bg-muted/40"
                      )}
                    >
                      <span className="block text-xs font-bold text-foreground">{opt.title}</span>
                      <span className="block text-[11px] text-muted-foreground leading-snug">{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Tempo de espera + Pausa após intervenção humana */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <Label htmlFor="bot-delay-input" className="text-xs font-bold text-foreground">
                        Tempo de espera antes de responder (segundos)
                      </Label>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Aguarda o cliente terminar de digitar mensagens seguidas antes de responder
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Input
                        id="bot-delay-input"
                        data-testid="bot-delay-seconds-input"
                        type="number"
                        min={0}
                        max={60}
                        value={botDelaySeconds}
                        onChange={(e) => setBotDelaySeconds(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                        className="w-16 h-9 text-center font-bold text-xs"
                      />
                      <span className="text-xs text-muted-foreground font-medium">s</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: "0s (Imediato)", value: 0 },
                      { label: "3s", value: 3 },
                      { label: "5s", value: 5 },
                      { label: "8s", value: 8 },
                      { label: "15s", value: 15 },
                    ].map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setBotDelaySeconds(preset.value)}
                        className={cn(
                          "rounded-lg px-2.5 py-1 text-[11px] font-bold border transition cursor-pointer",
                          botDelaySeconds === preset.value
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-card text-muted-foreground border-border hover:text-foreground"
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-3">
                  <div>
                    <Label className="text-xs font-bold text-foreground">
                      Tempo de pausa do bot após intervenção humana
                    </Label>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Quando um atendente assumir o chat manualmente, o bot aguarda esse período antes de voltar.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[1, 4, 12, 24].map((hours) => (
                      <button
                        key={hours}
                        type="button"
                        data-testid={`bot-pause-hours-${hours}`}
                        onClick={() => setBotHumanPauseHours(hours)}
                        className={cn(
                          "rounded-lg px-3 py-1.5 text-xs font-bold border transition cursor-pointer",
                          botHumanPauseHours === hours
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-card text-muted-foreground border-border hover:text-foreground"
                        )}
                      >
                        {hours}h
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Toggles de comportamento */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/15 p-4 cursor-pointer hover:bg-muted/25 transition">
                  <div className="space-y-0.5">
                    <span className="block text-xs font-bold text-foreground">
                      Seguir roteiro à risca (proibir emojis e alterações no texto)
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      Impede o Gemini de adicionar emojis ou parafrasear textos prontos e roteiros ativos.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="bot-strict-literal-toggle"
                    checked={botStrictLiteralMode}
                    onChange={(e) => setBotStrictLiteralMode(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/15 p-4 cursor-pointer hover:bg-muted/25 transition">
                  <div className="space-y-0.5">
                    <span className="block text-xs font-bold text-foreground">
                      Priorizar fluxo do Typebot (não travar conversa no Gemini após finalizar bloco)
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      Mantém os balões literais do Typebot ativos na conversa em vez de fixar 24h na IA.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="bot-keep-typebot-priority-toggle"
                    checked={botKeepTypebotPriority}
                    onChange={(e) => setBotKeepTypebotPriority(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Card 3: Roteiros & Respostas Rápidas / Gatilhos por Palavra-Chave */}
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 mb-5 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400">
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    Roteiros &amp; Respostas Rápidas / Gatilhos por Palavra-Chave
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Respostas literais disparadas automaticamente ao detectar palavras-chave ou usadas como roteiro do bot.
                  </p>
                </div>
              </div>

              <Button
                type="button"
                data-testid="new-keyword-script-btn"
                onClick={openCreateScriptModal}
                size="sm"
                className="bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Novo Roteiro</span>
              </Button>
            </div>

            <div className="space-y-3">
              {keywordScriptsQuery.isLoading ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-purple-500" />
                  Carregando roteiros...
                </div>
              ) : (keywordScriptsQuery.data?.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground bg-muted/20 rounded-xl">
                  Nenhum roteiro ou gatilho por palavra-chave cadastrado ainda. Clique em <b>+ Novo Roteiro</b> para criar.
                </div>
              ) : (
                keywordScriptsQuery.data?.map((script) => (
                  <div
                    key={script.scriptId}
                    className="p-4 rounded-xl border border-border bg-muted/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-bold text-foreground truncate">{script.name}</h4>
                        <Badge
                          className={
                            script.active
                              ? "bg-emerald-500 text-white text-[9px]"
                              : "bg-muted text-muted-foreground text-[9px]"
                          }
                        >
                          {script.active ? "Ativo" : "Pausado"}
                        </Badge>
                        {script.triggerKeywords.map((kw) => (
                          <Badge
                            key={kw}
                            variant="outline"
                            className="text-[10px] border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300"
                          >
                            #{kw}
                          </Badge>
                        ))}
                      </div>
                      {script.description && (
                        <p className="text-[11px] text-muted-foreground truncate">{script.description}</p>
                      )}
                      {script.responseText && (
                        <p className="text-[11px] text-foreground/85 whitespace-pre-wrap line-clamp-2 italic">
                          &quot;{script.responseText}&quot;
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEditScriptModal(script)}
                        className="text-xs h-8 px-2.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 mr-1" />
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={toggleKeywordScriptMut.isPending}
                        onClick={() =>
                          toggleKeywordScriptMut.mutate({
                            clientId: tenantKey,
                            scriptId: script.scriptId,
                            active: !script.active,
                          })
                        }
                        className={cn(
                          "text-xs h-8 px-2.5 cursor-pointer",
                          script.active
                            ? "text-amber-600 border-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                            : "text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                        )}
                      >
                        {script.active ? "Pausar" : "Ativar"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={deleteKeywordScriptMut.isPending}
                        onClick={() =>
                          deleteKeywordScriptMut.mutate({
                            clientId: tenantKey,
                            scriptId: script.scriptId,
                          })
                        }
                        className="text-xs h-8 px-2 text-rose-600 border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        title="Excluir roteiro"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Card 4: Ciclo de Vida & Status de Chamados */}
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">Ciclo de Vida &amp; Status de Chamados</h3>
                  <p className="text-[11px] text-muted-foreground">Status cadastrados para o fluxo de atendimento técnico.</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(ticketStatusesQuery.data || [
                { id: "1", name: "Aberto", color: "#3B82F6", is_initial: true },
                { id: "2", name: "Em Andamento", color: "#F59E0B" },
                { id: "3", name: "Aguardando Cliente", color: "#8B5CF6" },
                { id: "4", name: "Fechado / Resolvido", color: "#10B981", is_final: true },
              ]).map((st: any) => (
                <div key={st.id} className="p-3.5 rounded-xl border border-border bg-muted/20 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: st.color || "#3B82F6" }} />
                    <span className="text-xs font-bold text-foreground">{st.name}</span>
                  </div>
                  {st.is_initial && <Badge variant="secondary" className="text-[9px]">Inicial</Badge>}
                  {st.is_final && <Badge variant="secondary" className="text-[9px]">Final</Badge>}
                </div>
              ))}
            </div>
          </div>

          {/* Modal Criar / Editar Roteiro com Palavra-Chave */}
          <Dialog open={isScriptModalOpen} onOpenChange={setIsScriptModalOpen}>
            <DialogContent className="sm:max-w-lg bg-card border-border">
              <DialogHeader>
                <DialogTitle className="text-base font-bold text-foreground flex items-center gap-2">
                  <Bot className="w-4 h-4 text-purple-600" />
                  {editingScriptId ? "Editar Roteiro / Gatilho" : "Novo Roteiro / Resposta Rápida"}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Defina palavras-chave de gatilho (separadas por vírgula) e o texto exato que o bot deve responder.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveKeywordScript} className="space-y-4 py-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Nome do Roteiro</Label>
                  <Input
                    required
                    value={scriptForm.name}
                    onChange={(e) => setScriptForm({ ...scriptForm, name: e.target.value })}
                    placeholder="Ex: Triagem de Orçamento de Frete"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">
                    Palavras-Chave / Gatilhos (separadas por vírgula)
                  </Label>
                  <Input
                    value={scriptForm.triggerKeywords}
                    onChange={(e) => setScriptForm({ ...scriptForm, triggerKeywords: e.target.value })}
                    placeholder="Ex: frete, orçamento, cotação, horário"
                    className="text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Quando a mensagem do cliente contiver uma dessas palavras, o bot envia imediatamente o texto abaixo.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Descrição (Opcional)</Label>
                  <Input
                    value={scriptForm.description}
                    onChange={(e) => setScriptForm({ ...scriptForm, description: e.target.value })}
                    placeholder="Ex: Pergunta coleta, destino e carga antes de transferir"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">Texto Exato de Resposta</Label>
                  <Textarea
                    required
                    rows={5}
                    value={scriptForm.responseText}
                    onChange={(e) => setScriptForm({ ...scriptForm, responseText: e.target.value })}
                    placeholder="Digite o texto exato que o bot deve enviar no WhatsApp..."
                    className="text-xs resize-none"
                  />
                </div>

                <DialogFooter className="pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsScriptModalOpen(false)}
                    className="text-xs cursor-pointer"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    disabled={saveKeywordScriptMut.isPending}
                    className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    {saveKeywordScriptMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                    {editingScriptId ? "Salvar Alterações" : "Criar Roteiro"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {/* Conteúdo da Sub-Aba 3: Conexão WhatsApp (100% White-Label) */}
      {subTab === "whatsapp" && (
        <div className="space-y-6 animate-fade-in">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-5 border-b border-border">
              <div className="flex items-center gap-3">
                <div className={cn(
                  "w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 border",
                  isWhatsAppConnected
                    ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                    : "bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800"
                )}>
                  <Smartphone className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                    Conexão WhatsApp da Empresa
                    <Badge className={isWhatsAppConnected ? "bg-emerald-500 text-white" : "bg-amber-500 text-white"}>
                      {isWhatsAppConnected ? "Conectado" : "Desconectado"}
                    </Badge>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Canal oficial para atendimento de clientes e envio de mensagens operacionais.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => whatsappStatusQuery.refetch()}
                  className="text-xs cursor-pointer"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", whatsappStatusQuery.isFetching && "animate-spin")} />
                  Atualizar Status
                </Button>

                {isWhatsAppConnected && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => disconnectWhatsAppMutation.mutate({ clientId: tenantKey, confirmation: "DESCONECTAR" })}
                    disabled={disconnectWhatsAppMutation.isPending}
                    className="text-xs text-rose-600 border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    Desconectar WhatsApp
                  </Button>
                )}
              </div>
            </div>

            {/* Painel de Status / Leitura de QR Code */}
            {isWhatsAppConnected ? (
              <div className="p-6 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                  <div>
                    <h4 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">WhatsApp Conectado e Operacional</h4>
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {connectedPhone ? `Número ativo: ${connectedPhone}` : "Instância pronta para enviar e receber mensagens."}
                    </p>
                  </div>
                </div>

                <Badge variant="outline" className="border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 bg-white dark:bg-emerald-950">
                  Pronto para Atendimento
                </Badge>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="p-6 rounded-2xl bg-muted/20 border border-border flex flex-col items-center justify-center text-center">
                  {qrCodeData?.base64 ? (
                    <div className="flex flex-col items-center gap-4 py-2">
                      <div className="p-4 bg-white rounded-2xl shadow-md border border-slate-200">
                        <img
                          src={qrCodeData.base64.startsWith("data:") ? qrCodeData.base64 : `data:image/png;base64,${qrCodeData.base64}`}
                          alt="QR Code WhatsApp"
                          className="w-56 h-56 object-contain"
                        />
                      </div>

                      <div className="space-y-1 max-w-sm">
                        <h4 className="text-sm font-bold text-foreground">Escaneie o QR Code com seu WhatsApp</h4>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          1. Abra o WhatsApp no celular &gt; Menu &gt; <strong>Aparelhos Conectados</strong><br />
                          2. Toque em <strong>Conectar um aparelho</strong> e aponte para a tela.
                        </p>
                      </div>

                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => connectWhatsAppMutation.mutate({ clientId: tenantKey })}
                        disabled={connectWhatsAppMutation.isPending}
                        className="text-xs mt-2 cursor-pointer"
                      >
                        <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", connectWhatsAppMutation.isPending && "animate-spin")} />
                        Gerar Novo QR Code
                      </Button>
                    </div>
                  ) : (
                    <div className="py-6 flex flex-col items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-muted flex items-center justify-center text-muted-foreground">
                        <QrCode className="w-6 h-6" />
                      </div>
                      <h4 className="text-sm font-bold text-foreground">WhatsApp Desconectado</h4>
                      <p className="text-xs text-muted-foreground max-w-md">
                        Clique abaixo para gerar o QR Code de autenticação e conectar seu número empresarial à plataforma.
                      </p>
                      <Button
                        onClick={() => connectWhatsAppMutation.mutate({ clientId: tenantKey })}
                        disabled={connectWhatsAppMutation.isPending}
                        className="mt-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
                      >
                        {connectWhatsAppMutation.isPending ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Smartphone className="w-4 h-4" />
                        )}
                        <span>Conectar WhatsApp</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Conteúdo da Sub-Aba: Base de Conhecimento da IA */}
      {subTab === "ia_knowledge" && (
        <div data-testid="admin-knowledge-view" className="animate-fade-in">
          <CompanyKnowledgeCard />
        </div>
      )}

      {/* Conteúdo da Sub-Aba 4: Consumo & Auditoria de IA */}
      {subTab === "ia_audit" && (
        <div className="animate-fade-in min-h-[580px]">
          <AITokenUsagePage embedded={true} />
        </div>
      )}
    </div>
  );
}

export default AdminUnifiedHub;
