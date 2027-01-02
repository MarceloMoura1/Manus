import React, { useState, useEffect } from "react";
import { io } from "socket.io-client";
import { navigateToPlatform } from "@/lib/platformRouting";
import { trpc } from "@/lib/trpc";
import { socketOrigin } from "@/lib/trpc-url";
import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "@/contexts/ThemeContext";
import ErrorBoundary from "@/components/ErrorBoundary";
import { ModuleTopbar } from "@/components/ModuleTopbar";
import { validateNewChamado, ValidationError, validations } from "@/lib/validations";
import { ActiveAttendancePage } from "./ActiveAttendance";
import { WhatsAppConfigPage } from "./WhatsAppConfigPage";
import { SettingsPage as SettingsPageComponent } from "./SettingsPage";
import { AdminSettingsPage } from "./AdminSettingsPage";
import { BotConfigPage } from "./BotConfigPage";
import { AIAssistant } from "./AIAssistant";
import { AITokenUsagePage } from "./AITokenUsagePage";
import { AdminUnifiedHub, type AdminHubSubTab } from "@/components/AdminUnifiedHub";
import { DeliveryTicketCard } from "@/components/DeliveryTicketCard";
import {
  DeliveryMenuItemsPicker,
  RESTAURANT_PAYMENT_OPTIONS,
  buildRestaurantOrderTitle,
  computeDeliveryTotals,
  formatCustomerDeliveryAddress,
  formatRestaurantOrderDisplayTitle,
  formatTicketStatusBadgeLabel,
  resolveTicketCompanySubtitle,
  type SelectedDeliveryItem,
} from "@/components/DeliveryMenuItemsPicker";
import { MotoboyWorkspace } from "./MotoboyWorkspace";
import { RestaurantTrackingWorkspace } from "./RestaurantTrackingWorkspace";
import { ERPWorkspace, getErpTopbarItems, type ErpSection } from "./erp/ERPWorkspace";
import { CRMWorkspace, getCrmTopbarItems, type CrmSection } from "./crm/CRMWorkspace";
import { Users } from "lucide-react";
import { buildSalesPath, readSalesRoute } from "./erp/sales-navigation";
import { salesPaginationItems } from "./erp/sales-ux";
import { NotificationsModernPage } from "./NotificationsModernPage";
import { hasDeliveryFeature, hasAnyTicketsEnabled, hasRestaurantTicketsFeature, isModuleEnabled, isMotoboyAccount, hasAnyCrmEnabled, hasAnyErpEnabled, isCrmSectionEnabled, isErpSectionEnabled, getFirstEnabledCrmSection, getFirstEnabledErpSection, resolveEffectiveUserModules, type TenantNicheProfile, type TenantModuleKey, type TicketMode } from "@shared/tenant-modules";
import type { CrmWhatsAppIntent } from "../../../shared/crm";
import { normalizeContactPhone } from "../../../shared/contact-phone";
import { ConversationMedia } from "@/components/ConversationMedia";
import { ConversationBackground } from "@/components/ConversationBackground";
import {
  conversationMessageBubbleStyle,
  resolveConversationBubbleTextColors,
} from "@/components/ConversationMessageBubble";
import { ConversationDetailsPanel } from "@/components/ConversationDetailsPanel";
import { ConversationListItem } from "@/components/ConversationListItem";
import { ContactAvatar } from "@/components/ContactAvatar";
import { IntegrationPlatformIcon } from "@/components/IntegrationPlatformIcon";
import { getConversationChannelPresentation } from "@/lib/conversation-list-presentation";
import { applyLocallyReadConversations, clearConversationUnreadInList } from "@/lib/conversation-unread";
import { ConversationActivityEvent } from "@/components/ConversationActivityEvent";
import { formatConversationTime, formatDate, formatDateTime, formatTime } from "@/lib/conversationDateTime";
import {
  appendSocketMessageToTimelineCache,
  buildConversationPreviewFingerprint,
  composeConversationTimeline,
  isTimelineBehindConversationPreview,
  reconcileConversationMessages,
} from "@/lib/conversationTimeline";
import { messageReplyPreview, replyAuthor, replyPreview, type ConversationReplyPreview } from "@/lib/conversationQuote";
import { useDebounce } from "@/hooks/useDebounce";
import {
  consumeAttendanceLaunchIntent,
  createAttendanceLaunchIntent,
  queueAttendanceLaunchIntent,
} from "@/lib/attendance-launch-intent";
import { useUserPersonalization } from "@/hooks/useUserPersonalization";
import {
  ATTENDANCE_SHORTCUTS_EVENT,
  applyAttendanceShortcut,
  detectActiveSlashShortcutQuery,
  filterAttendanceShortcuts,
  normalizeAttendanceShortcutsList,
  readLocalAttendanceShortcuts,
  writeLocalAttendanceShortcuts,
  type AttendanceShortcut,
} from "@/lib/attendance-shortcuts";
import {
  insertComposerLineBreak,
  resolveComposerKeyAction,
} from "@/lib/composer-keyboard";
import { useRealtimeNotificationsMonitor } from "@/hooks/useRealtimeNotificationsMonitor";
import {
  NOTIFICATION_CAMPAIGN_INTENT_KEY,
  NOTIFICATION_CONVERSATION_INTENT_KEY,
  NOTIFICATION_TICKET_INTENT_KEY,
  markConversationNotificationsReadInState,
  parseConversationNavigationIntent,
  readNotificationCenterState,
  setOpenConversationId,
  writeNotificationCenterState,
} from "@/lib/notification-center";
import { resolveNotificationBadgeStyle } from "@shared/user-personalization";
import {
  getConversationDraft,
  setConversationDraft,
} from '@/lib/conversationDrafts';
import {
  conversationFilterStorageKey,
  readConversationFilters,
  writeConversationFilters,
} from "@/lib/conversationFilterPersistence";
import { TimelineActivity } from "@/components/TimelineActivity";
import {
  AudioRecordingController,
  browserAudioRecordingDependencies,
  type AudioRecordingPhase,
  type PreparedRecordedAudio,
} from "@/lib/audioRecordingController";
import { outboundAttachmentAccept, prepareOutboundAttachment, type PreparedOutboundAttachment } from "@/lib/outboundAttachment";
import { isDefinitiveOutboundClientFailure, outboundAttemptLedger } from "@/lib/outbound-attempt-identity";
import { operatorDisplayName } from "@/lib/conversation-operator-name";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  ArrowRight,
  ArrowLeft,
  ArrowRightLeft,
  ArrowDownUp,
  ArrowUpRight,
  Bell,
  Bike,
  Bot,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ClipboardList,
  Cog,
  Cpu,
  Eye,
  EyeOff,
  Home as HomeIcon,
  Hourglass,
  Layers,
  LayoutDashboard,
  Lock,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquare,
  PackageSearch,
  PhoneCall,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Ticket,
  TrendingUp,
  Trash2,
  User,
  UserCheck,
  Wallet,
  Zap,
  AlertCircle,
  X,
  Smartphone,
  Tag,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Calendar,
  Filter,
  Wifi,
  WifiOff,
  Image,
  Video,
  Mic,
  FileText,
  Smile,
  MapPin as MapPinIcon,
  Phone as PhoneIcon,
  Paperclip,
  Pencil,
  Reply,
  LogOut,
  RotateCcw,
  SlidersHorizontal,
  Loader2,
} from "lucide-react";

const MEGADESK_SESSION_KEY = "megadesk_session_v1";
const MEGADESK_ACTIVE_PAGE_KEY = "megadesk_active_page_v1";

function loadSession(): MegaDeskSession | null {
  try {
    const raw = localStorage.getItem(MEGADESK_SESSION_KEY) ?? sessionStorage.getItem(MEGADESK_SESSION_KEY);
    if (!raw) return null;

    const session = JSON.parse(raw) as MegaDeskSession;

    // Se a sessão expirou, limpar e retornar null
    if (isSessionExpired(session)) {
      clearSession();
      return null;
    }

    return session;
  } catch {
    clearSession();
    return null;
  }
}

function saveSession(session: MegaDeskSession, rememberMe?: boolean) {
  // Adicionar timestamps de expiração se não existirem
  const now = Date.now();
  // rememberMe controla apenas a duração: 30 dias vs 24 horas
  // Sempre salvar no localStorage para persistir após F5
  const duration = rememberMe ? SESSION_DURATION_LONG : SESSION_DURATION;
  const sessionWithTimestamps: MegaDeskSession = {
    ...session,
    expiresAt: session.expiresAt || now + duration,
    refreshedAt: session.refreshedAt || now,
  };
  localStorage.setItem(MEGADESK_SESSION_KEY, JSON.stringify(sessionWithTimestamps));
  return sessionWithTimestamps;
}

function isSessionExpired(session: MegaDeskSession | null): boolean {
  if (!session || !session.expiresAt) return false;
  return Date.now() > session.expiresAt;
}

function shouldRefreshSession(session: MegaDeskSession | null): boolean {
  if (!session || !session.expiresAt) return false;
  const timeUntilExpiry = session.expiresAt - Date.now();
  return timeUntilExpiry < REFRESH_THRESHOLD;
}

function clearSession() {
  localStorage.removeItem(MEGADESK_SESSION_KEY);
  sessionStorage.removeItem(MEGADESK_SESSION_KEY);
}

type MegaDeskSession = {
  clientId: string;
  company: string;
  permissions: string[];
  userName: string;
  userEmail: string;
  userRole: 'admin' | 'manager' | 'agent' | 'viewer';
  role?: 'admin' | 'user'; // Compatibilidade com sistema de roles
  plan: string;
  modules: string[];
  nicheProfile?: TenantNicheProfile | string;
  companyModules?: string[];
  userPermissions?: string[];
  effectiveModules?: string[];
  enabledModules?: string[];
  // Token refresh management
  expiresAt?: number; // timestamp em ms quando a sessão expira
  refreshedAt?: number; // timestamp em ms da última renovação
};

/** Fonte única de verdade no frontend: Empresa ∩ Usuário (sem bypass para admin). */
export function getEffectiveSessionModules(session: MegaDeskSession): TenantModuleKey[] {
  if (Array.isArray(session.effectiveModules)) {
    return session.effectiveModules as TenantModuleKey[];
  }
  const companyCeiling = session.companyModules ?? session.enabledModules;
  if (Array.isArray(companyCeiling)) {
    return resolveEffectiveUserModules(companyCeiling, session.permissions);
  }
  return [];
}

export function canAccessCrmClients(session: MegaDeskSession): boolean {
  const effective = getEffectiveSessionModules(session);
  return isModuleEnabled(effective, "crm.clientes");
}

function canAccessErpClients(session: MegaDeskSession): boolean {
  const effective = getEffectiveSessionModules(session);
  return isModuleEnabled(effective, "crm.clientes") || hasAnyErpEnabled(effective);
}

// Constantes para renovação de token
const SESSION_DURATION = 24 * 60 * 60 * 1000; // 24 horas em ms (padrão sem "lembrar")
const SESSION_DURATION_LONG = 30 * 24 * 60 * 60 * 1000; // 30 dias ("lembrar meu acesso")
const REFRESH_THRESHOLD = 5 * 60 * 1000; // Renovar 5 minutos antes de expirar
const REFRESH_INTERVAL = 10 * 60 * 1000; // Verificar renovação a cada 10 minutos

export function isRestaurantMotoboySession(session: MegaDeskSession | null | undefined): boolean {
  if (!session || !hasDeliveryFeature(session.nicheProfile, session.enabledModules)) return false;
  const effectiveRole = session.role || session.userRole;
  return (
    isMotoboyAccount(effectiveRole, session.permissions) ||
    isMotoboyAccount(session.userRole, session.permissions)
  );
}

export type RouteId = "home" | "active-attendance" | "conversations" | "tickets" | "tickets-restaurant" | "tracking" | "motoboy-deliveries" | "motoboy-earnings" | "erp-summary" | "erp-clients" | "erp-products" | "erp-services" | "erp-stock" | "erp-suppliers" | "erp-purchases" | "erp-sales" | "erp-finance" | "erp-fiscal" | "erp-reports" | "crm-summary" | "crm-pipeline" | "crm-leads" | "crm-prospecting" | "crm-campaigns" | "crm-clients" | "crm-activities" | "crm-proposals" | "crm-automations" | "crm-reports" | "settings" | "bot-config" | "ai-assistant" | "ai-token-usage" | "notifications" | "whatsapp-config" | "admin-settings";

export function getTicketsSidebarItems(enabledModules: unknown): Array<{ id: "tickets" | "tickets-restaurant"; label: "Tickets"; path: "/tickets" | "/tickets-restaurante"; ticketMode: TicketMode }> {
  const items: Array<{ id: "tickets" | "tickets-restaurant"; label: "Tickets"; path: "/tickets" | "/tickets-restaurante"; ticketMode: TicketMode }> = [];
  if (isModuleEnabled(enabledModules, "chamados")) {
    items.push({ id: "tickets", label: "Tickets", path: "/tickets", ticketMode: "standard" });
  }
  if (isModuleEnabled(enabledModules, "chamados_restaurante")) {
    items.push({ id: "tickets-restaurant", label: "Tickets", path: "/tickets-restaurante", ticketMode: "restaurant" });
  }
  return items;
}

export function getShellWorkspaceLayout(active: RouteId, options?: { restaurantTracking?: boolean }) {
  if (active === "conversations") {
    return {
      moduleTopbar: "none" as const,
      mainContentClassName: "overflow-hidden",
      settingsPageLayout: "standalone" as const,
    };
  }

  if (active === "ai-assistant" || active === "ai-token-usage") {
    return {
      moduleTopbar: "none" as const,
      mainContentClassName: "h-full w-full overflow-hidden p-0",
      settingsPageLayout: "standalone" as const,
    };
  }

  if (active === "settings") {
    return {
      moduleTopbar: "mobile-only" as const,
      mainContentClassName: "overflow-auto p-0",
      settingsPageLayout: "workspace" as const,
    };
  }

  // Torre de Controle do Restaurante: o próprio workspace controla cabeçalho e espaçamento,
  // evitando a faixa/linha residual da topbar padrão vazia no topo da página.
  if (active === "tracking" && options?.restaurantTracking) {
    return {
      moduleTopbar: "mobile-only" as const,
      mainContentClassName: "overflow-auto p-0",
      settingsPageLayout: "standalone" as const,
    };
  }

  // Chamados owns its mobile menu trigger so the shared topbar is not mounted.
  // This removes its 56px structural height on every desktop viewport.
  if (active === "tickets" || active === "tickets-restaurant") {
    return {
      moduleTopbar: "none" as const,
      mainContentClassName: "overflow-auto p-4 sm:px-8 sm:pb-8 sm:pt-6",
      settingsPageLayout: "standalone" as const,
    };
  }

  return {
    moduleTopbar: "standard" as const,
    mainContentClassName: "overflow-auto p-4 sm:p-8",
    settingsPageLayout: "standalone" as const,
  };
}

type ShellTopbarBoundaryProps = {
  active: RouteId;
  mode: ReturnType<typeof getShellWorkspaceLayout>["moduleTopbar"];
  children: React.ReactNode;
};

export function ShellTopbarBoundary({ active, mode, children }: ShellTopbarBoundaryProps) {
  if (active === "tickets" || active === "tickets-restaurant" || mode === "none") return null;

  return (
    <div className={`w-full ${mode === "mobile-only" ? "lg:hidden" : ""} ${active === "home" ? "hidden" : ""}`} data-testid="module-topbar-shell">
      {children}
    </div>
  );
}

type Ticket = {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  customerName?: string;
  company?: string;
  assignedTo?: string;
  assignedToUserId?: string;
  collaborators?: TicketCollaborator[];
  activities: Array<{
    id: string;
    description: string;
    attendant: string;
    actorUserId?: string | null;
    date: number; // timestamp em millisegundos
    actionType?: string;
    metadata?: unknown;
  }>;
};

export type TicketCollaborator = {
  userId: string;
  userName: string;
};

type TicketAssigneeSource = {
  assignedTo?: string | null;
  assignedToUserId?: string | null;
  collaborators?: TicketCollaborator[] | null;
};

export function getTicketAssignees(ticket: TicketAssigneeSource): TicketCollaborator[] {
  const assignees: TicketCollaborator[] = [];
  const seenNames = new Set<string>();
  const add = (userName?: string | null, userId = '') => {
    const normalizedName = userName?.trim() ?? '';
    const key = normalizedName.toLocaleLowerCase();
    if (!normalizedName || seenNames.has(key)) return;
    seenNames.add(key);
    assignees.push({ userId, userName: normalizedName });
  };

  add(ticket.assignedTo, ticket.assignedToUserId ?? '');
  ticket.collaborators?.forEach(collaborator => add(collaborator.userName, collaborator.userId));
  return assignees;
}

export function filterTicketsByScope<T extends TicketAssigneeSource>(
  tickets: T[],
  scope: 'all' | 'mine',
  operationalUserId?: string | null,
): T[] {
  if (scope === 'all') return tickets;
  const userId = operationalUserId?.trim() ?? '';
  if (!userId) return [];

  return tickets.filter(ticket => getTicketAssignees(ticket).some(assignee =>
    assignee.userId === userId,
  ));
}

export type TicketSortKey = 'number' | 'createdAt' | 'customer' | 'title' | 'assignee' | 'priority' | 'status';
export type TicketSortDirection = 'asc' | 'desc';

export function nextTicketSort(
  current: { key: TicketSortKey; direction: TicketSortDirection },
  key: TicketSortKey,
): { key: TicketSortKey; direction: TicketSortDirection } {
  if (current.key === key) return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  return { key, direction: key === 'number' || key === 'createdAt' || key === 'priority' ? 'desc' : 'asc' };
}

type ClientUser = {
  userId: string;
  name: string;
  email: string;
  role: 'admin' | 'manager' | 'agent' | 'viewer';
  status: 'active' | 'blocked';
};

const cn = (...classes: any[]) => classes.filter(Boolean).join(" ");

function outboundReceipt(status: unknown, pending: boolean): { status: "pending" | "sent" | "delivered" | "read" | "played" | "failed"; label: string; tone: string; icon: "clock" | "check" | "double-check" | "alert" } | null {
  if (pending || String(status ?? "").trim().toLowerCase() === "pending") {
    return { status: "pending", label: "Pendente", tone: "text-slate-400", icon: "check" };
  }
  switch (String(status ?? "").trim().toLowerCase()) {
    case "sent":
    case "server_ack":
    case "1":
    case "2":
      return { status: "sent", label: "Enviada", tone: "text-slate-400", icon: "check" };
    case "delivered":
    case "delivery_ack":
    case "3":
      return { status: "delivered", label: "Entregue", tone: "text-slate-400", icon: "double-check" };
    case "read":
    case "played":
    case "4":
    case "5":
      return { status: "read", label: "Lida", tone: "text-sky-500", icon: "double-check" };
    case "failed":
    case "error":
    case "0":
      return { status: "failed", label: "Falha no envio", tone: "text-rose-500", icon: "alert" };
    default:
      return null;
  }
}

function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center min-h-screen bg-white text-slate-900" style={{ colorScheme: "light" }}>
      <div className="space-y-4 text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-blue-100 animate-pulse">
          <Zap className="w-8 h-8 text-blue-600" />
        </div>
        <p className="text-slate-600 font-medium">Carregando dados operacionais do servidor...</p>
      </div>
    </div>
  );
}

function LoginPage({ onLoginSuccess }: { onLoginSuccess: (session: MegaDeskSession) => void }) {
  // Renderiza a função MegaDeskLoginGate definida mais abaixo
  return <MegaDeskLoginGate onLogin={onLoginSuccess} />;
}

export type CockpitPeriod = "today" | "7d" | "30d" | "month";

export type CockpitWidgetVisibility = {
  heroBanner: boolean;
  cardAtendimento: boolean;
  cardChamados: boolean;
  cardCrm: boolean;
  cardIaTokens: boolean;
  tarefasDoDia: boolean;
  atividadesRecentes: boolean;
};

export const DEFAULT_COCKPIT_WIDGETS: CockpitWidgetVisibility = {
  heroBanner: true,
  cardAtendimento: true,
  cardChamados: true,
  cardCrm: true,
  cardIaTokens: true,
  tarefasDoDia: true,
  atividadesRecentes: true,
};

function DashboardPage({
  setActive,
  indicadores,
  session,
  homeNavigationIntent,
}: {
  setActive: (route: RouteId) => void;
  indicadores?: { conversasAbertas: number; chamadosAbertos: number; tempoMedio: string; resolucaoBot: string };
  session?: MegaDeskSession | null;
  homeNavigationIntent?: { tab: "overview" | "admin"; subTab?: AdminHubSubTab; token: number } | null;
}) {
  const [homeTab, setHomeTab] = useState<"overview" | "admin">(homeNavigationIntent?.tab ?? "overview");
  const [isAiAuditOpen, setIsAiAuditOpen] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<CockpitPeriod>("today");
  const [isCustomizeModalOpen, setIsCustomizeModalOpen] = useState(false);
  const isAdmin = session?.role === "admin" || session?.userRole === "admin";

  React.useEffect(() => {
    if (homeNavigationIntent?.tab === "admin" && isAdmin) {
      setHomeTab("admin");
    } else if (homeNavigationIntent?.tab === "overview") {
      setHomeTab("overview");
    }
  }, [homeNavigationIntent, isAdmin]);

  // Chaves de escopo para preferências do usuário e tenant
  const userKey = (session as any)?.userId || session?.userEmail || "user";
  const tenantKey = (session as any)?.tenantId || session?.clientId || "main";
  const widgetsStorageKey = `megadesk:cockpit:widgets:${tenantKey}:${userKey}`;

  // Estado das preferências de visibilidade dos widgets
  const [widgets, setWidgets] = useState<CockpitWidgetVisibility>(() => {
    try {
      const saved = localStorage.getItem(widgetsStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        return { ...DEFAULT_COCKPIT_WIDGETS, ...parsed };
      }
    } catch { }
    return DEFAULT_COCKPIT_WIDGETS;
  });

  const updateWidgetVisibility = (key: keyof CockpitWidgetVisibility, visible: boolean) => {
    setWidgets((prev) => {
      const next = { ...prev, [key]: visible };
      try {
        localStorage.setItem(widgetsStorageKey, JSON.stringify(next));
      } catch { }
      return next;
    });
  };

  const resetWidgetsToDefault = () => {
    setWidgets(DEFAULT_COCKPIT_WIDGETS);
    try {
      localStorage.setItem(widgetsStorageKey, JSON.stringify(DEFAULT_COCKPIT_WIDGETS));
    } catch { }
  };

  // Consulta do Cockpit Operacional em Tempo Real com Período Unificado
  const { data: cockpitData, isLoading: isCockpitLoading } =
    trpc.megadeskSettings.getOperationalCockpit.useQuery(
      { period: selectedPeriod },
      {
        refetchInterval: 60_000,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      }
    );

  // Nome do usuário para a saudação personalizada
  const userName =
    session?.userName ||
    (session?.userEmail ? session.userEmail.split("@")[0] : "Operador");

  // Métricas extraídas do cockpit
  const filaEspera = cockpitData?.atendimento?.filaEspera ?? 0;
  const conversasAbertas = cockpitData?.atendimento?.totalAbertas ?? (indicadores?.conversasAbertas ?? 0);
  const emTriagemBot = cockpitData?.atendimento?.emTriagemBot ?? 0;
  const emAtendimentoHumano = cockpitData?.atendimento?.emAtendimentoHumano ?? 0;
  const cargaOperadores = cockpitData?.atendimento?.cargaPorAtendente ?? [];

  const chamadosAtivos = cockpitData?.chamados?.totalAtivos ?? (indicadores?.chamadosAbertos ?? 0);
  const criticosUrgentes = cockpitData?.chamados?.criticosUrgentes ?? 0;
  const novosAbertos = cockpitData?.chamados?.novosAbertos ?? 0;
  const emAndamento = cockpitData?.chamados?.emAndamento ?? 0;
  const aguardandoCliente = cockpitData?.chamados?.aguardandoCliente ?? 0;

  const rastreamentosAtivos = cockpitData?.rastreamentos?.ativos ?? 0;

  const leadsAtivos = cockpitData?.crm?.leadsAtivos ?? 0;
  const oportunidadesAbertas = cockpitData?.crm?.oportunidadesAbertas ?? 0;
  const valorPipeline = cockpitData?.crm?.valorPipelineEstimado ?? 0;

  // Métricas temporais vinculadas ao período
  const atendimentosNoPeriodo = cockpitData?.atendimento?.totalNoPeriodo ?? 0;
  const criadosNoPeriodo = cockpitData?.chamados?.criadosNoPeriodo ?? 0;
  const fechadosNoPeriodo = cockpitData?.chamados?.fechadosNoPeriodo ?? 0;
  const rastreamentosNoPeriodo = cockpitData?.rastreamentos?.atualizadosNoPeriodo ?? 0;
  const leadsNoPeriodo = cockpitData?.crm?.leadsNoPeriodo ?? 0;
  const oportunidadesNoPeriodo = cockpitData?.crm?.oportunidadesNoPeriodo ?? 0;
  const valorNoPeriodo = cockpitData?.crm?.valorNoPeriodo ?? 0;

  const periodShortBadge =
    selectedPeriod === "today"
      ? "Hoje"
      : selectedPeriod === "7d"
        ? "7 dias"
        : selectedPeriod === "30d"
          ? "30 dias"
          : "Mês";

  const formatCurrency = (val?: number) => {
    return (val || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      maximumFractionDigits: 0,
    });
  };

  const formatTokens = (val?: number) => {
    const num = val || 0;
    if (num >= 1_000_000) {
      return `${(num / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
    }
    if (num >= 1_000) {
      return `${(num / 1_000).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 1 })}k`;
    }
    return num.toLocaleString("pt-BR");
  };

  // Briefing inteligente gerado pelo assistente
  const briefingSummary = React.useMemo(() => {
    if (isCockpitLoading) {
      return "Sincronizando indicadores operacionais em tempo real...";
    }
    const alerts: string[] = [];
    if (filaEspera > 0) {
      alerts.push(`${filaEspera} ${filaEspera === 1 ? "conversa aguardando" : "conversas aguardando"} na fila`);
    }
    if (criticosUrgentes > 0) {
      alerts.push(`${criticosUrgentes} ${criticosUrgentes === 1 ? "chamado crítico" : "chamados críticos"} demandando ação`);
    }
    if (oportunidadesAbertas > 0) {
      alerts.push(`${oportunidadesAbertas} orçamentos ativos no funil (${formatCurrency(valorPipeline)})`);
    }

    if (alerts.length > 0) {
      return `Alerta de operação: ${alerts.join(", ")}. Equipe conta com ${cargaOperadores.length} operadores com atendimentos no momento.`;
    }
    if (conversasAbertas > 0 || chamadosAtivos > 0) {
      return `Fluxo de atendimento regular e sem gargalos críticos. ${conversasAbertas} conversas em andamento e ${chamadosAtivos} chamados sob gestão da equipe.`;
    }
    return "Operação 100% em dia. Nenhuma fila de espera ou chamado urgente pendente. O Assistente IA está pronto para apoiar suas rotinas.";
  }, [
    isCockpitLoading,
    filaEspera,
    criticosUrgentes,
    oportunidadesAbertas,
    valorPipeline,
    cargaOperadores.length,
    conversasAbertas,
    chamadosAtivos,
  ]);

  // Ação primária contextualizada pela maior pendência
  const primaryPendencyAction = React.useMemo(() => {
    if (filaEspera > 0) {
      return {
        label: `Ver Fila (${filaEspera})`,
        route: "conversations" as RouteId,
        className: "bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/30",
        icon: MessageCircle,
      };
    }
    if (criticosUrgentes > 0) {
      return {
        label: `Ver Críticos (${criticosUrgentes})`,
        route: "tickets" as RouteId,
        className: "bg-red-500 hover:bg-red-600 text-white shadow-red-500/30",
        icon: AlertCircle,
      };
    }
    if (conversasAbertas > 0) {
      return {
        label: "Ver Atendimentos",
        route: "conversations" as RouteId,
        className: "bg-blue-500 hover:bg-blue-600 text-white shadow-blue-500/30",
        icon: MessageCircle,
      };
    }
    if (chamadosAtivos > 0) {
      return {
        label: "Ver Tickets",
        route: "tickets" as RouteId,
        className: "bg-indigo-500 hover:bg-indigo-600 text-white shadow-indigo-500/30",
        icon: ClipboardList,
      };
    }
    return {
      label: "Central de Atendimento",
      route: "conversations" as RouteId,
      className: "bg-blue-500 hover:bg-blue-600 text-white shadow-blue-500/30",
      icon: MessageCircle,
    };
  }, [filaEspera, criticosUrgentes, conversasAbertas, chamadosAtivos]);

  // Handoff contextualizado para o Assistente IA
  const triggerAssistantWithContext = (prompt: string, autoSend = true) => {
    try {
      sessionStorage.setItem(
        "megadesk:assistant:prefill-context",
        JSON.stringify({ prompt, autoSend, timestamp: Date.now() })
      );
    } catch { }
    setActive("ai-assistant");
  };

  // Consulta e mutação de tarefas do dia sugeridas pelo Assistente IA
  const dailyTasksQuery = trpc.megadeskSettings.listDailyActionTasks.useQuery(undefined, {
    refetchOnWindowFocus: false,
    staleTime: 10_000,
  });

  const suggestDailyPlanMutation = trpc.megadeskSettings.suggestDailyPlan.useMutation({
    onSuccess: () => {
      void dailyTasksQuery.refetch();
    },
  });

  const hasActivePendencies =
    filaEspera > 0 || criticosUrgentes > 0 || novosAbertos > 0 || oportunidadesAbertas > 0;

  const handleHeroAssistantClick = () => {
    if (hasActivePendencies) {
      const pendenciasTxt: string[] = [];
      if (filaEspera > 0) pendenciasTxt.push(`${filaEspera} conversas na fila do WhatsApp aguardando retorno`);
      if (criticosUrgentes > 0) pendenciasTxt.push(`${criticosUrgentes} chamados técnicos críticos/urgentes`);
      if (novosAbertos > 0) pendenciasTxt.push(`${novosAbertos} novos chamados precisando de triagem`);
      if (oportunidadesAbertas > 0) pendenciasTxt.push(`${oportunidadesAbertas} propostas abertas no CRM (${formatCurrency(valorPipeline)})`);
      if (rastreamentosAtivos > 0) pendenciasTxt.push(`${rastreamentosAtivos} envios em rastreamento`);

      const prompt = `Olá! Analise as prioridades operacionais atuais da nossa operação:\n- ${pendenciasTxt.join("\n- ")}\n\nConsulte os detalhes com get_system_metrics_summary se necessário e trace um plano de ação imediato para resolver essas pendências com máxima agilidade, sugerindo ações prioritárias.`;
      triggerAssistantWithContext(prompt, true);
    } else {
      setActive("ai-assistant");
    }
  };

  // Controle de tarefas diárias salvas por dia e tenant
  const todayKey = React.useMemo(() => {
    const d = new Date();
    return `megadesk_daily_tasks_${tenantKey}_${d.getFullYear()}_${d.getMonth() + 1}_${d.getDate()}`;
  }, [tenantKey]);

  const [checkedTasks, setCheckedTasks] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(todayKey);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleTask = (taskId: string) => {
    setCheckedTasks((prev) => {
      const next = { ...prev, [taskId]: !prev[taskId] };
      try {
        localStorage.setItem(todayKey, JSON.stringify(next));
      } catch { }
      return next;
    });
  };

  const dailyTasks = React.useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      description: string;
      badge?: string;
      badgeColor?: string;
      urgent?: boolean;
      route?: RouteId;
      actionLabel?: string;
      suggestedByAi?: boolean;
    }> = [];

    // Tarefas geradas pelo Assistente IA persistidas no banco do tenant
    const suggested = dailyTasksQuery.data || [];
    for (const t of suggested) {
      list.push({
        id: t.id,
        title: t.title,
        description: "Ação estratégica gerada com base nas prioridades operacionais do dia.",
        badge: "Sugerido pelo Assistente",
        badgeColor: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
        urgent: t.priority === "alta",
        route: (t.targetRoute || "home") as RouteId,
        actionLabel: t.targetRoute === "conversations" ? "Atender" : t.targetRoute === "tickets" ? "Resolver" : t.targetRoute === "crm-proposals" ? "Ver propostas" : "Abrir",
        suggestedByAi: true,
      });
    }

    // Pendências reais
    if (filaEspera > 0) {
      list.push({
        id: "task-fila-espera",
        title: `Atender conversas na fila do WhatsApp (${filaEspera})`,
        description: `${filaEspera} ${filaEspera === 1 ? "cliente aguardando" : "clientes aguardando"} atendimento humano.`,
        badge: "Fila",
        badgeColor: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
        urgent: true,
        route: "conversations",
        actionLabel: "Atender",
      });
    }

    if (criticosUrgentes > 0) {
      list.push({
        id: "task-criticos",
        title: `Resolver chamados críticos/urgentes (${criticosUrgentes})`,
        description: `${criticosUrgentes} ${criticosUrgentes === 1 ? "ticket com alta prioridade exigindo" : "tickets com alta prioridade exigindo"} atenção.`,
        badge: "Crítico",
        badgeColor: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
        urgent: true,
        route: "tickets",
        actionLabel: "Resolver",
      });
    }

    if (novosAbertos > 0) {
      list.push({
        id: "task-novos-chamados",
        title: `Triar novos chamados abertos (${novosAbertos})`,
        description: "Definir prioridades e atribuir aos operadores responsáveis.",
        badge: "Triagem",
        badgeColor: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
        urgent: false,
        route: "tickets",
        actionLabel: "Triar",
      });
    }

    if (oportunidadesAbertas > 0) {
      list.push({
        id: "task-oportunidades-crm",
        title: `Acompanhar orçamentos abertos no CRM (${oportunidadesAbertas})`,
        description: `Propostas ativas totalizando ${formatCurrency(valorPipeline)}.`,
        badge: "CRM",
        badgeColor: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
        urgent: false,
        route: "crm-proposals",
        actionLabel: "Ver propostas",
      });
    }

    if (rastreamentosAtivos > 0) {
      list.push({
        id: "task-rastreamento-ativo",
        title: `Monitorar encomendas e envios (${rastreamentosAtivos})`,
        description: "Acompanhar atualizações de trânsito e status de entrega.",
        badge: "Envios",
        badgeColor: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
        urgent: false,
        route: "tracking",
        actionLabel: "Rastrear",
      });
    }

    // Rotinas do dia (itens padrão de excelência operacional)
    list.push({
      id: "task-rotina-conversas",
      title: "Revisar mensagens não lidas no WhatsApp",
      description: "Garantir que nenhum contato pendente fique sem retorno.",
      badge: "WhatsApp",
      badgeColor: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
      urgent: false,
      route: "conversations",
      actionLabel: "Abrir",
    });

    list.push({
      id: "task-rotina-tickets",
      title: "Conferir fechamento de chamados técnicos do dia",
      description: "Verificar tickets em andamento e atualizar resolução com clientes.",
      badge: "Chamados",
      badgeColor: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
      urgent: false,
      route: "tickets",
      actionLabel: "Abrir",
    });

    list.push({
      id: "task-rotina-propostas",
      title: "Realizar follow-up em propostas comerciais",
      description: "Contatar clientes com orçamentos aguardando aprovação.",
      badge: "Comercial",
      badgeColor: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
      urgent: false,
      route: "crm-pipeline",
      actionLabel: "Funil",
    });

    return list;
  }, [filaEspera, criticosUrgentes, novosAbertos, oportunidadesAbertas, valorPipeline, rastreamentosAtivos, dailyTasksQuery.data]);

  const totalTasks = dailyTasks.length;
  const completedTasks = dailyTasks.filter(t => checkedTasks[t.id]).length;
  const taskProgress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const formatRelativeTime = (timestamp?: number) => {
    if (!timestamp || isNaN(timestamp)) return "recentemente";
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 60) return "agora mesmo";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `há ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `há ${diffHours}h`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return "ontem";
    if (diffDays < 7) return `há ${diffDays} dias`;
    return new Date(timestamp).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  };

  const recentActivities = React.useMemo(() => {
    const raw = (cockpitData as any)?.atividadesRecentes;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw;
    }
    // Fallback gracioso com eventos contextuais estruturados
    return [
      {
        id: "act-init-1",
        tipo: "assistente" as const,
        titulo: "Assistente IA operacional",
        descricao: "Rotinas e ferramentas prontas para suporte executivo.",
        timestamp: Date.now() - 5 * 60 * 1000,
      },
      {
        id: "act-init-2",
        tipo: "chamado" as const,
        titulo: chamadosAtivos > 0 ? `${chamadosAtivos} chamados sob gestão` : "Central de chamados sincronizada",
        descricao: "Fila e histórico de atendimentos atualizados.",
        timestamp: Date.now() - 22 * 60 * 1000,
      },
      {
        id: "act-init-3",
        tipo: "conversa" as const,
        titulo: "Gateway WhatsApp pronto",
        descricao: "Monitoramento de conversas ativas e triagem bot.",
        timestamp: Date.now() - 45 * 60 * 1000,
      },
      {
        id: "act-init-4",
        tipo: "crm" as const,
        titulo: "Pipeline comercial integrado",
        descricao: "Acompanhamento de leads e orçamentos conectado ao ERP.",
        timestamp: Date.now() - 90 * 60 * 1000,
      },
    ];
  }, [cockpitData, chamadosAtivos]);

  const getActivityIconAndColor = (tipo: string) => {
    switch (tipo) {
      case "chamado":
        return {
          icon: ClipboardList,
          bg: "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border-blue-200 dark:border-blue-800",
        };
      case "conversa":
        return {
          icon: MessageCircle,
          bg: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
        };
      case "crm":
        return {
          icon: TrendingUp,
          bg: "bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400 border-purple-200 dark:border-purple-800",
        };
      case "assistente":
      default:
        return {
          icon: Sparkles,
          bg: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800",
        };
    }
  };

  const visibleCardsCount =
    (widgets.cardAtendimento ? 1 : 0) +
    (widgets.cardChamados ? 1 : 0) +
    (widgets.cardCrm ? 1 : 0) +
    (isAdmin && widgets.cardIaTokens ? 1 : 0);

  const cardsGridColsClass =
    visibleCardsCount === 4
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
      : visibleCardsCount === 3
        ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        : visibleCardsCount === 2
          ? "grid-cols-1 sm:grid-cols-2"
          : "grid-cols-1 max-w-xl";

  const allWidgetsHidden =
    !widgets.heroBanner &&
    visibleCardsCount === 0 &&
    !widgets.tarefasDoDia &&
    !widgets.atividadesRecentes;

  return (
    <div className="space-y-6">
      {/* Cabeçalho Enxuto: Centro de Comando com Abas, Filtro de Período e Personalização */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-md shadow-blue-500/20">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
              Centro de Comando
              <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                {session?.company || "MegaDesk"}
              </span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Visão operacional em tempo real e controle executivo da plataforma.
            </p>
          </div>
        </div>

        {/* Controles do Cabeçalho: Abas + Seletor de Período + Personalizar */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Abas Superiores do Centro de Comando */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setHomeTab("overview")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer",
                homeTab === "overview"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <LayoutDashboard className="w-3.5 h-3.5 text-blue-500" />
              <span>Visão Geral</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setHomeTab("admin")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer",
                  homeTab === "admin"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
                <span>Administração</span>
              </button>
            )}
          </div>

          {/* Seletor de Período Unificado (visível na aba Visão Geral) */}
          {homeTab === "overview" && (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800">
              {(
                [
                  { id: "today", label: "Hoje" },
                  { id: "7d", label: "7 dias" },
                  { id: "30d", label: "30 dias" },
                  { id: "month", label: "Mês atual" },
                ] as const
              ).map((p) => {
                const isSelected = selectedPeriod === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPeriod(p.id)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer",
                      isSelected
                        ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 font-bold shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Botão Personalizar Painel */}
          {homeTab === "overview" && (
            <button
              type="button"
              onClick={() => setIsCustomizeModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold shadow-xs transition-all cursor-pointer"
              title="Personalizar Widgets da Visão Geral"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Personalizar</span>
            </button>
          )}
        </div>
      </div>

      {/* Aba 1: Visão Geral */}
      {homeTab === "overview" && (
        <div className="space-y-6 animate-fade-in">
          {/* Empty State caso todos os widgets sejam desativados */}
          {allWidgetsHidden && (
            <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-800 bg-white/50 dark:bg-slate-900/50 p-12 text-center animate-fade-in flex flex-col items-center justify-center">
              <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 mb-4">
                <LayoutDashboard className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Nenhum widget visível no momento</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mt-1 mb-5">
                Você personalizou o painel ocultando todos os blocos. Reative os widgets desejados para acompanhar seus indicadores operacionais.
              </p>
              <button
                type="button"
                onClick={resetWidgetsToDefault}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-xs transition-all flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar Widgets Padrão</span>
              </button>
            </div>
          )}

          {/* Hero Section Inteligente (Degradê Azul Preservado + Briefing com IA) */}
          {widgets.heroBanner && (
            <section className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 p-6 sm:p-8 lg:p-10 shadow-xs border border-blue-800/40">
              <div className="absolute inset-0 opacity-20 pointer-events-none">
                <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500 rounded-full blur-3xl" />
                <div className="absolute bottom-0 left-0 w-96 h-96 bg-slate-500 rounded-full blur-3xl" />
              </div>
              <div className="relative z-10 grid gap-6 lg:grid-cols-2 lg:items-center">
                <div className="space-y-4 sm:space-y-5 animate-fade-in">
                  <div className="space-y-2.5">
                    <div className="inline-flex items-center gap-2 rounded-full bg-blue-500/20 backdrop-blur px-3 py-1 border border-blue-400/30">
                      <Sparkles className="h-3.5 w-3.5 text-cyan-300 animate-pulse" />
                      <span className="text-xs font-semibold uppercase tracking-wider text-blue-200">
                        Briefing do Assistente IA • Tempo Real
                      </span>
                    </div>
                    <h2 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white leading-tight">
                      Olá, <span className="bg-gradient-to-r from-blue-400 to-cyan-300 bg-clip-text text-transparent">{userName}</span>!
                    </h2>
                    <p className="text-sm sm:text-base text-blue-100 font-medium">
                      Gestão Integrada & Cockpit Operacional
                    </p>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">
                    {briefingSummary}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handleHeroAssistantClick}
                      className="px-5 py-2.5 bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 text-white font-bold text-xs sm:text-sm rounded-xl transition-all duration-200 shadow-lg shadow-blue-500/30 hover:-translate-y-0.5 active:scale-95 cursor-pointer flex items-center gap-2"
                      title={hasActivePendencies ? "Abrir plano de ação imediato no Assistente IA com as pendências atuais" : "Abrir conversa com o Assistente IA"}
                    >
                      <Sparkles className="w-4 h-4 text-cyan-200" />
                      <span>{hasActivePendencies ? "Resolver Prioridades com IA" : "Abrir Assistente IA"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActive(primaryPendencyAction.route)}
                      className={cn(
                        "px-5 py-2.5 font-bold text-xs sm:text-sm rounded-xl transition-all duration-200 shadow-lg hover:-translate-y-0.5 active:scale-95 cursor-pointer flex items-center gap-2",
                        primaryPendencyAction.className
                      )}
                    >
                      <primaryPendencyAction.icon className="w-4 h-4" />
                      <span>{primaryPendencyAction.label}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActive("tickets")}
                      className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white font-medium text-xs sm:text-sm rounded-xl border border-white/20 transition-all duration-200 backdrop-blur hover:shadow-lg cursor-pointer"
                    >
                      Chamados
                    </button>
                  </div>
                </div>

                {/* Ícone Lateral Animado (Preservado fielmente com degrade e bounce) */}
                <div className="hidden lg:flex items-center justify-center animate-float">
                  <div className="relative">
                    <div className="absolute inset-0 bg-gradient-to-br from-blue-400 to-cyan-300 rounded-3xl blur-2xl opacity-40 animate-pulse" />
                    <div className="relative bg-gradient-to-br from-blue-400 to-cyan-300 rounded-3xl p-8 lg:p-10 shadow-2xl flex items-center justify-center">
                      <Zap className="w-20 h-20 lg:w-24 lg:h-24 text-white opacity-90 animate-bounce" style={{ animationDuration: "2s" }} />
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Cockpit Operacional Compacto com Grid Responsivo */}
          {visibleCardsCount > 0 && (
            <section className={cn("grid gap-4", cardsGridColsClass)}>
              {/* Card 1: Atendimento & Carga da Equipe */}
              {widgets.cardAtendimento && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                        <MessageCircle className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        WhatsApp
                      </span>
                    </div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Atendimento & Equipe
                    </h4>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-3xl font-black text-slate-900 dark:text-white">
                        {conversasAbertas}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">conversas ativas</span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[11px] font-semibold",
                          filaEspera > 0
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 animate-pulse font-bold"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        )}
                      >
                        Fila: {filaEspera}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                        Bot: {emTriagemBot}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Humano: {emAtendimentoHumano}
                      </span>
                    </div>

                    {atendimentosNoPeriodo > 0 && (
                      <div className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">+{atendimentosNoPeriodo}</span> contatos no período ({periodShortBadge})
                      </div>
                    )}

                    {/* Carga por Atendente */}
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Carga por Atendente
                      </p>
                      {cargaOperadores.length > 0 ? (
                        cargaOperadores.slice(0, 3).map((op) => (
                          <div key={op.operador} className="flex items-center justify-between text-xs">
                            <span className="truncate max-w-[140px] text-slate-700 dark:text-slate-300 font-medium">
                              {op.operador}
                            </span>
                            <span className="font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px]">
                              {op.conversas} {op.conversas === 1 ? "chat" : "chats"}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-slate-400 italic">Nenhum operador com conversa</p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActive("conversations")}
                    className="mt-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center justify-between cursor-pointer group"
                  >
                    <span>Acessar Atendimento</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                </div>
              )}

              {/* Card 2: Chamados & Rastreamento */}
              {widgets.cardChamados && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
                        <ClipboardList className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        Tickets
                      </span>
                    </div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Tickets & Rastreio
                    </h4>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-3xl font-black text-slate-900 dark:text-white">
                        {chamadosAtivos}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">tickets abertos</span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[11px] font-semibold",
                          criticosUrgentes > 0
                            ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 font-bold"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        )}
                      >
                        Urgentes: {criticosUrgentes}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                        Andamento: {emAndamento}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                        Aguardando: {aguardandoCliente}
                      </span>
                    </div>

                    <div className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">+{criadosNoPeriodo}</span> abertos • <span className="font-semibold text-blue-600 dark:text-blue-400">{fechadosNoPeriodo}</span> resolvidos ({periodShortBadge})
                    </div>

                    {/* Rastreamentos Ativos */}
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-medium">
                        <PackageSearch className="w-3.5 h-3.5 text-slate-400" />
                        Rastreios ativos:
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]">
                        {rastreamentosAtivos}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActive("tickets")}
                    className="mt-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center justify-between cursor-pointer group"
                  >
                    <span>Acessar Tickets</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                </div>
              )}

              {/* Card 3: Comercial (CRM & Orçamentos) */}
              {widgets.cardCrm && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
                        <TrendingUp className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        Funil
                      </span>
                    </div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Comercial & CRM
                    </h4>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-2xl font-black text-slate-900 dark:text-white truncate">
                        {formatCurrency(valorPipeline)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">pipeline em aberto</p>

                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                        Leads: {leadsAtivos}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Orçamentos: {oportunidadesAbertas}
                      </span>
                    </div>

                    <div className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-purple-600 dark:text-purple-400">+{leadsNoPeriodo}</span> leads • <span className="font-semibold text-emerald-600 dark:text-emerald-400">+{oportunidadesNoPeriodo}</span> orçamentos ({periodShortBadge})
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                      <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                        <span>Propostas ativas:</span>
                        <span className="font-bold text-slate-900 dark:text-white">{oportunidadesAbertas}</span>
                      </div>
                      <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                        <span>Base de leads:</span>
                        <span className="font-bold text-slate-900 dark:text-white">{leadsAtivos}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActive("crm-pipeline")}
                    className="mt-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center justify-between cursor-pointer group"
                  >
                    <span>Acessar CRM</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                </div>
              )}

              {/* Card 4: Saúde & Consumo de IA (Visível para Admin) */}
              {isAdmin && widgets.cardIaTokens && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 rounded-xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400">
                        <Cpu className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        Cota IA
                      </span>
                    </div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Consumo de IA
                    </h4>

                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-between items-baseline text-xs">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {formatTokens(cockpitData?.iaTokens?.total_used)} / {formatTokens(cockpitData?.iaTokens?.total_limit)}
                        </span>
                        <span className="font-bold text-indigo-600 dark:text-indigo-400 text-xs">
                          {cockpitData?.iaTokens?.percent_used ?? 0}%
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-500",
                            (cockpitData?.iaTokens?.percent_used ?? 0) > 85
                              ? "bg-red-500"
                              : (cockpitData?.iaTokens?.percent_used ?? 0) > 60
                                ? "bg-amber-500"
                                : "bg-indigo-600"
                          )}
                          style={{ width: `${Math.min(100, Math.max(3, cockpitData?.iaTokens?.percent_used ?? 0))}%` }}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between pt-1">
                        <span>Renovação:</span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {cockpitData?.iaTokens?.days_remaining !== undefined
                            ? `em ${cockpitData.iaTokens.days_remaining} dias`
                            : "Ciclo mensal"}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsAiAuditOpen(true)}
                      className="mt-4 w-full py-2 px-3 rounded-xl bg-gradient-to-r from-indigo-500 to-blue-600 hover:from-indigo-600 hover:to-blue-700 text-white font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm hover:shadow-md cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Abrir Detalhes de Consumo</span>
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Tarefas do Dia & Atividades Recentes */}
          {(widgets.tarefasDoDia || widgets.atividadesRecentes) && (
            <section
              className={cn(
                "grid gap-6",
                widgets.tarefasDoDia && widgets.atividadesRecentes ? "lg:grid-cols-2" : "grid-cols-1"
              )}
            >
              {/* Coluna 1: Tarefas do Dia */}
              {widgets.tarefasDoDia && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                          <CheckCircle2 className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            Tarefas do Dia
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {completedTasks}/{totalTasks}
                            </span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Pendências críticas e rotinas do expediente operacional
                          </p>
                        </div>
                      </div>

                      {/* Ações e Progresso do Checklist */}
                      <div className="flex items-center gap-2.5 sm:gap-3">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await suggestDailyPlanMutation.mutateAsync();
                            } catch { }
                          }}
                          disabled={suggestDailyPlanMutation.isPending}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
                          title="Sugerir 3 prioridades operacionais personalizadas com o Assistente IA"
                        >
                          {suggestDailyPlanMutation.isPending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                          )}
                          <span>Sugerir Prioridades</span>
                        </button>

                        <div className="hidden sm:flex flex-col items-end gap-1">
                          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">{taskProgress}%</span>
                          <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-all duration-300"
                              style={{ width: `${taskProgress}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Lista de Tarefas */}
                    <div className="space-y-2.5">
                      {dailyTasks.map((task) => {
                        const isChecked = !!checkedTasks[task.id];
                        return (
                          <div
                            key={task.id}
                            className={cn(
                              "group flex items-start justify-between gap-3 p-3 rounded-xl border transition-all duration-200",
                              isChecked
                                ? "bg-slate-50/70 dark:bg-slate-800/30 border-slate-200/60 dark:border-slate-800/60 opacity-70"
                                : task.urgent
                                  ? "bg-red-50/40 dark:bg-red-950/20 border-red-200/60 dark:border-red-900/40 hover:border-red-300"
                                  : "bg-slate-50/50 dark:bg-slate-800/50 border-slate-100 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
                            )}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              {/* Checkbox interativo */}
                              <button
                                type="button"
                                onClick={() => toggleTask(task.id)}
                                className={cn(
                                  "mt-0.5 w-4 h-4 rounded flex items-center justify-center transition-all cursor-pointer flex-shrink-0 border",
                                  isChecked
                                    ? "bg-emerald-600 border-emerald-600 text-white"
                                    : "border-slate-300 dark:border-slate-600 hover:border-blue-500 bg-white dark:bg-slate-800"
                                )}
                                title={isChecked ? "Marcar como pendente" : "Marcar como concluída"}
                                aria-label={isChecked ? "Marcar como pendente" : "Marcar como concluída"}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                              </button>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p
                                    className={cn(
                                      "text-xs font-semibold leading-tight",
                                      isChecked
                                        ? "line-through text-slate-400 dark:text-slate-500"
                                        : "text-slate-900 dark:text-slate-100"
                                    )}
                                  >
                                    {task.title}
                                  </p>
                                  {task.badge && (
                                    <span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded-md", task.badgeColor)}>
                                      {task.badge}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                                  {task.description}
                                </p>
                              </div>
                            </div>

                            {/* Botões de Ação: Auxiliar com IA + Atalho da Rota */}
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const prompt = `Preciso de auxílio operacional para a seguinte pendência:\n"${task.title}" (${task.description}).\nPor favor, analise a situação e recomende o melhor procedimento ou próximas respostas.`;
                                  triggerAssistantWithContext(prompt, true);
                                }}
                                className="px-2 py-1 text-[11px] font-semibold rounded-lg text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors flex items-center gap-1 cursor-pointer"
                                title="Auxiliar na resolução desta pendência com o Assistente IA"
                              >
                                <Sparkles className="w-3 h-3 text-indigo-500" />
                                <span className="hidden sm:inline">Auxiliar IA</span>
                              </button>

                              {task.route && (
                                <button
                                  type="button"
                                  onClick={() => setActive(task.route!)}
                                  className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shadow-2xs cursor-pointer"
                                >
                                  {task.actionLabel || "Abrir"}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Dica inferior da coluna de tarefas */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                    <span>Clique no checklist para registrar o progresso diário.</span>
                    <span className="font-medium text-slate-500 dark:text-slate-400">{new Date().toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" })}</span>
                  </div>
                </div>
              )}

              {/* Coluna 2: Atividades Recentes */}
              {widgets.atividadesRecentes && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
                          <Clock className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            Atividades Recentes
                            <span className="flex h-2 w-2 relative">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                            </span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Histórico operacional e eventos recentes do tenant
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                        {periodShortBadge}
                      </span>
                    </div>

                    {/* Timeline de Eventos */}
                    <div className="relative pl-6 space-y-3.5 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
                      {recentActivities.map((act) => {
                        const { icon: ActIcon, bg: actBg } = getActivityIconAndColor(act.tipo);
                        return (
                          <div key={act.id} className="relative group">
                            {/* Marcador na Timeline */}
                            <div className={cn("absolute -left-6 top-1 w-5 h-5 rounded-full border flex items-center justify-center bg-white dark:bg-slate-900 shadow-2xs", actBg)}>
                              <ActIcon className="w-2.5 h-2.5" />
                            </div>

                            {/* Conteúdo do Evento */}
                            <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800/80 hover:border-slate-200 dark:hover:border-slate-700 transition-all">
                              <div className="flex items-baseline justify-between gap-2">
                                <p className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                  {act.titulo}
                                </p>
                                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap flex-shrink-0">
                                  {formatRelativeTime(act.timestamp)}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                {act.descricao}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rodapé da Coluna de Atividades */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                    <span>Eventos sincronizados automaticamente com o banco de dados.</span>
                    <span className="flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Operacional
                    </span>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Drawer / Sheet Lateral de Auditoria de Consumo de IA */}
          <Sheet open={isAiAuditOpen} onOpenChange={setIsAiAuditOpen}>
            <SheetContent side="right" className="w-full sm:max-w-2xl md:max-w-3xl lg:max-w-4xl p-0 overflow-y-auto">
              <SheetHeader className="p-4 sm:p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
                <SheetTitle className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                  <Cpu className="w-5 h-5 text-indigo-500" />
                  Auditoria de Consumo de IA
                </SheetTitle>
                <SheetDescription className="text-xs text-slate-500 dark:text-slate-400">
                  Detalhamento em tempo real do uso de inteligência artificial por ferramenta, módulo e operador.
                </SheetDescription>
              </SheetHeader>
              <div className="p-4 sm:p-6">
                <AITokenUsagePage embedded={true} isDrawer={true} />
              </div>
            </SheetContent>
          </Sheet>

          {/* Modal / Dialog de Personalização de Widgets */}
          <Dialog open={isCustomizeModalOpen} onOpenChange={setIsCustomizeModalOpen}>
            <DialogContent className="sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-0 overflow-hidden">
              <DialogHeader className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                    <SlidersHorizontal className="w-4 h-4" />
                  </div>
                  <div>
                    <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
                      Personalizar Painel
                    </DialogTitle>
                    <DialogDescription className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Ative ou oculte os blocos da tela inicial. As preferências são salvas para seu usuário.
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="p-5 space-y-3.5 max-h-[60vh] overflow-y-auto">
                {[
                  {
                    key: "heroBanner" as const,
                    title: "Briefing Inteligente",
                    desc: "Hero Banner com saudação e resumo em tempo real da IA.",
                    icon: Sparkles,
                    color: "text-blue-500",
                    show: true,
                  },
                  {
                    key: "cardAtendimento" as const,
                    title: "Atendimento & Equipe",
                    desc: "Métricas de conversas WhatsApp, fila de espera e atendentes.",
                    icon: MessageCircle,
                    color: "text-emerald-500",
                    show: true,
                  },
                  {
                    key: "cardChamados" as const,
                    title: "Tickets & Rastreamento",
                    desc: "Tickets em aberto, prioridades urgentes e rastreios.",
                    icon: ClipboardList,
                    color: "text-blue-500",
                    show: true,
                  },
                  {
                    key: "cardCrm" as const,
                    title: "Comercial & CRM",
                    desc: "Leads ativos, orçamentos e valor do pipeline.",
                    icon: TrendingUp,
                    color: "text-purple-500",
                    show: true,
                  },
                  {
                    key: "cardIaTokens" as const,
                    title: "Saúde & Consumo de IA",
                    desc: "Cota contratual de tokens e auditoria executiva.",
                    icon: Cpu,
                    color: "text-indigo-500",
                    show: isAdmin,
                  },
                  {
                    key: "tarefasDoDia" as const,
                    title: "Tarefas do Dia",
                    desc: "Pendências críticas imediatas e checklist operacional.",
                    icon: CheckCircle2,
                    color: "text-emerald-500",
                    show: true,
                  },
                  {
                    key: "atividadesRecentes" as const,
                    title: "Atividades Recentes",
                    desc: "Linha do tempo com os últimos eventos do tenant.",
                    icon: Clock,
                    color: "text-indigo-500",
                    show: true,
                  },
                ]
                  .filter((w) => w.show)
                  .map((w) => {
                    const Icon = w.icon;
                    const isChecked = widgets[w.key];
                    return (
                      <div
                        key={w.key}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/30 hover:border-slate-200 dark:hover:border-slate-700 transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700 flex-shrink-0 mt-0.5">
                            <Icon className={cn("w-4 h-4", w.color)} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{w.title}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{w.desc}</p>
                          </div>
                        </div>

                        <Switch
                          checked={isChecked}
                          onCheckedChange={(checked) => updateWidgetVisibility(w.key, checked)}
                          aria-label={`Alternar visibilidade de ${w.title}`}
                        />
                      </div>
                    );
                  })}
              </div>

              <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 flex items-center justify-between">
                <button
                  type="button"
                  onClick={resetWidgetsToDefault}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurar Padrão</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsCustomizeModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-xs transition-colors cursor-pointer"
                >
                  Concluir
                </button>
              </div>
            </DialogContent>
          </Dialog>

          {/* Drawer / Sheet Lateral de Auditoria de Consumo de IA */}
          <Sheet open={isAiAuditOpen} onOpenChange={setIsAiAuditOpen}>
            <SheetContent side="right" className="w-full sm:max-w-2xl md:max-w-3xl lg:max-w-4xl p-0 overflow-y-auto">
              <SheetHeader className="p-4 sm:p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
                <SheetTitle className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                  <Cpu className="w-5 h-5 text-indigo-500" />
                  Auditoria de Consumo de IA
                </SheetTitle>
                <SheetDescription className="text-xs text-slate-500 dark:text-slate-400">
                  Detalhamento em tempo real do uso de inteligência artificial por ferramenta, módulo e operador.
                </SheetDescription>
              </SheetHeader>
              <div className="p-4 sm:p-6">
                <AITokenUsagePage embedded={true} isDrawer={true} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      )}

      {/* Aba 2: Administração (Restrito a Perfil Admin) */}
      {homeTab === "admin" && isAdmin && (
        <div className="space-y-6 animate-fade-in">
          <AdminUnifiedHub tenantKey={tenantKey} userName={userName} nicheProfile={session?.nicheProfile} enabledModules={session?.enabledModules} initialSubTab={homeNavigationIntent?.subTab} intentToken={homeNavigationIntent?.token} />
        </div>
      )}
    </div>
  );
}

const WHATSAPP_EDIT_WINDOW_MS = 15 * 60 * 1000;
const LEADING_OPERATOR_HEADER_RE = /^\*([^*\r\n]{1,120})\*(\r?\n){1,2}/;

function stripOperatorHeaderForEdit(text: string): string {
  const raw = String(text ?? "");
  const match = raw.match(LEADING_OPERATOR_HEADER_RE);
  return match ? raw.slice(match[0].length) : raw;
}

function canEditConversationMessage(msg: any, isAgent: boolean): boolean {
  if (!isAgent) return false;
  if (msg?.pending || msg?.optimistic) return false;
  if (msg?.direction && msg.direction !== "outbound") return false;
  const type = String(msg?.type || "text").toLowerCase();
  if (type !== "text") return false;
  if (!msg?.id || !msg?.externalMessageId) return false;
  const ts = msg?.timestamp ? new Date(msg.timestamp).getTime() : Number.NaN;
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= WHATSAPP_EDIT_WINDOW_MS;
}

type ConversationMessageItemProps = {
  msg: any;
  idx: number;
  isAgent?: boolean;
  highlightedMessageId: string | null;
  messageElementRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  jumpToQuotedMessage: (messageId: string) => void;
  conversationBackground: any;
  style?: React.CSSProperties;
  selectedConvId: string;
  selectReplyTarget: (msg: any) => void;
  selectEditTarget?: (msg: any) => void;
};

function ConversationMessageItem({
  msg,
  idx,
  isAgent: isAgentProp,
  highlightedMessageId,
  messageElementRefs,
  jumpToQuotedMessage,
  conversationBackground,
  style,
  selectedConvId,
  selectReplyTarget,
  selectEditTarget,
}: ConversationMessageItemProps) {
  const [hovered, setHovered] = React.useState(false);

  const isInternalNote =
    msg.isInternalNote === true ||
    msg.type === 'internal_note' ||
    msg.sender === 'internal_note';
  const isAgent = !isInternalNote && (isAgentProp ?? (msg.sender === 'agent' || msg.from === 'agent' || msg.direction === 'outbound' || msg.sender === 'operator' || msg.from === 'operator'));
  const msgText = msg.text || msg.message || '';
  const msgTime = formatConversationTime(msg.timestamp);
  const msgType = msg.type || 'text';
  const receipt = isAgent ? outboundReceipt(msg.status, msg.pending === true) : null;
  const isShortText = msgType === 'text' && msgText.trim().length <= 72;
  const messageId = typeof msg.id === 'string' ? msg.id : '';
  const canReply = !isInternalNote && Boolean(messageId) && !msg.pending;
  const canEdit = !isInternalNote && Boolean(selectEditTarget) && canEditConversationMessage(msg, isAgent);
  const resolvedBubbleStyle =
    style || conversationMessageBubbleStyle(isAgent ? "outgoing" : "incoming", conversationBackground);
  const bubbleTextColors = resolveConversationBubbleTextColors(
    isAgent ? "outgoing" : "incoming",
    conversationBackground,
    resolvedBubbleStyle
  );

  if (isInternalNote) {
    return (
      <div
        key={msg.id ?? `internal-note-${idx}`}
        data-message-id={messageId || undefined}
        data-testid="conversation-internal-note"
        className="flex justify-center"
      >
        <div className="min-w-0 w-full max-w-[92%] md:max-w-lg rounded-2xl border border-slate-200/90 border-l-[3px] border-l-slate-400 bg-slate-50/95 px-4 py-3 text-slate-800 shadow-xs backdrop-blur-[2px] dark:border-slate-700/80 dark:border-l-slate-500 dark:bg-slate-800/90 dark:text-slate-100 group-data-[theme=dark]:border-slate-700/80 group-data-[theme=dark]:border-l-slate-500 group-data-[theme=dark]:bg-slate-800/90 group-data-[theme=dark]:text-slate-100">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 group-data-[theme=dark]:text-slate-200">
              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400" aria-hidden="true" />
              <span>{operatorDisplayName(msg)}</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white/85 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-600/70 dark:bg-slate-900/70 dark:text-slate-300 group-data-[theme=dark]:border-slate-600/70 group-data-[theme=dark]:bg-slate-900/70 group-data-[theme=dark]:text-slate-300">
              Nota interna · Apenas equipe
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-slate-700 dark:text-slate-200 group-data-[theme=dark]:text-slate-200">
            {msgText}
          </p>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-medium text-slate-400 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">
            <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500 group-data-[theme=dark]:text-slate-500">
              Não enviada ao WhatsApp
            </span>
            <time>{formatDateTime(msg.timestamp) || msgTime}</time>
          </div>
        </div>
      </div>
    );
  }

  const renderContent = () => {
    if (msgType === 'image') {
      return (
        <div className="space-y-2">
          <ConversationMedia conversationId={selectedConvId} message={msg} caption={msgText} fallback={<Image className="w-5 h-5" />} />
          {msgText && !/^\[imagem\]$/i.test(msgText) && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{msgText}</p>}
        </div>
      );
    }
    if (msgType === 'audio') {
      return (
        <ConversationMedia conversationId={selectedConvId} message={msg} fallback={<div className="flex items-center gap-2"><Mic className="w-4 h-4" /><span className="text-sm">Mensagem de áudio indisponível</span></div>} />
      );
    }
    if (msgType === 'video') {
      return (
        <div className="space-y-2">
          <ConversationMedia conversationId={selectedConvId} message={msg} fallback={<Video className="w-5 h-5" />} />
          {msgText && !/^\[vídeo\]$/i.test(msgText) && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{msgText}</p>}
        </div>
      );
    }
    if (msgType === 'document') {
      return (
        <div className="space-y-2">
          <ConversationMedia conversationId={selectedConvId} message={msg} caption={msgText} fallback={<div className="flex items-center gap-2"><FileText className="w-4 h-4 flex-shrink-0" /><span className="text-sm">Documento indisponível</span></div>} />
          {msgText && !/^\[documento\]$/i.test(msgText) && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{msgText}</p>}
        </div>
      );
    }
    if (msgType === 'sticker') {
      return (
        <ConversationMedia conversationId={selectedConvId} message={msg} fallback={<div className="flex items-center gap-2"><Smile className="w-4 h-4" /><span className="text-sm">Figurinha indisponível</span></div>} />
      );
    }
    if (msgType === 'location') {
      return (
        <div className="flex items-center gap-2">
          <MapPinIcon className="w-4 h-4 flex-shrink-0" />
          <span className="text-sm">Localização</span>
        </div>
      );
    }
    if (msgType === 'contact') {
      const contactPhone = String(msg.contact?.vcard || '').match(/TEL[^:]*:([^\r\n]+)/i)?.[1]?.replace(/\D/g, '') || '';
      return (
        <div className="min-w-64 space-y-3">
          <div className="flex items-center gap-3"><div className="rounded-full bg-emerald-100 p-2"><User className="h-5 w-5 text-emerald-700" /></div><div><p className="font-semibold">{msg.contact?.name || 'Contato compartilhado'}</p>{contactPhone && <p className="text-xs opacity-70">+{contactPhone}</p>}</div></div>
          {contactPhone && <button type="button" onClick={() => {
            localStorage.setItem('MEGADESK_ACTIVE_ATTENDANCE_PHONE', contactPhone);
            window.dispatchEvent(new CustomEvent('megadesk-navigate', { detail: { route: 'active-attendance', phone: contactPhone } }));
          }} className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700">Iniciar conversa</button>}
        </div>
      );
    }
    return <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{msgText}</p>;
  };

  return (
    <div
      key={msg.id ?? msg.clientAttemptId ?? `message-${idx}`}
      data-message-id={messageId || undefined}
      ref={node => {
        if (!messageId) return;
        if (node) messageElementRefs.current.set(messageId, node);
        else messageElementRefs.current.delete(messageId);
      }}
      data-testid="conversation-message"
      className={cn("flex", isAgent ? 'justify-end' : 'justify-start')}
    >
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={cn(
          "group/bubble relative min-w-0 max-w-[85%]",
          isAgent ? "md:max-w-sm lg:max-w-lg" : "md:max-w-xs lg:max-w-md",
          isShortText && "min-w-[9rem] sm:min-w-[10rem]"
        )}
      >
        <div
          data-testid="conversation-message-bubble"
          data-bubble-surface={bubbleTextColors.isLightSurface ? "light" : "dark"}
          style={resolvedBubbleStyle}
          className={`max-w-full overflow-hidden break-words [overflow-wrap:anywhere] rounded-2xl px-4 transition-shadow ${isAgent ? 'py-2.5' : 'py-3'} ${highlightedMessageId === messageId ? 'ring-2 ring-inset ring-violet-400' : ''} ${isAgent
            ? 'rounded-tr-sm bg-gradient-to-br from-blue-500 to-violet-600 text-white shadow-[0_1px_2px_rgba(15,23,42,0.14)]'
            : 'rounded-tl-sm border border-slate-100 bg-white text-slate-800 shadow-sm'
            }`}
        >
          {msg.replyTo && (
            <button
              type="button"
              data-testid="conversation-message-quote"
              disabled={!msg.replyTo.available}
              onClick={() => {
                if (msg.replyTo?.available) jumpToQuotedMessage(msg.replyTo.messageId);
              }}
              className={cn(
                'mb-2 block w-full rounded-lg border-l-2 px-2.5 py-2 text-left text-xs transition focus-visible:outline-none focus-visible:ring-2 disabled:cursor-default disabled:opacity-70',
                bubbleTextColors.quoteClass
              )}
            >
              <span className="block truncate font-bold">{replyAuthor(msg.replyTo)}</span>
              <span className="block truncate opacity-90">{replyPreview(msg.replyTo)}</span>
            </button>
          )}
          {isAgent && (
            <p
              data-testid="conversation-message-sender"
              className={cn("mb-1.5 text-xs font-bold", bubbleTextColors.senderNameClass)}
            >
              {operatorDisplayName(msg)}
            </p>
          )}
          {renderContent()}
          <div
            data-testid="conversation-message-metadata"
            className={cn("mt-2 flex items-center justify-end gap-1.5 text-xs", bubbleTextColors.metadataClass)}
          >
            {msg.editedAt && (
              <span
                data-testid="conversation-message-edited-badge"
                className={cn("italic text-[11px] opacity-90", bubbleTextColors.editedBadgeClass)}
                title={`Editada às ${formatConversationTime(msg.editedAt)}`}
              >
                Editada
              </span>
            )}
            <span>{msgTime}</span>
            {receipt && (
              <span
                data-testid="conversation-message-receipt"
                data-status={receipt.status}
                data-icon={receipt.icon}
                aria-label={receipt.label}
                title={receipt.label}
                className={cn("inline-flex items-center", bubbleTextColors.getReceiptTone(receipt.status))}
              >
                {receipt.icon === 'clock' && <Clock className="h-3.5 w-3.5" aria-hidden="true" />}
                {receipt.icon === 'check' && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                {receipt.icon === 'double-check' && <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                {receipt.icon === 'alert' && <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />}
              </span>
            )}
          </div>
        </div>
        {(canReply || canEdit) && (
          <div
            className={cn(
              'mt-1 flex items-center gap-3 transition-opacity duration-150',
              isAgent ? 'justify-end' : 'justify-start',
              hovered
                ? 'opacity-100 pointer-events-auto visible'
                : 'opacity-0 pointer-events-none invisible group-hover/bubble:visible group-hover/bubble:opacity-100 group-hover/bubble:pointer-events-auto'
            )}
          >
            {canEdit && selectEditTarget && (
              <button
                type="button"
                data-testid="conversation-edit-action"
                onClick={() => selectEditTarget(msg)}
                className="cursor-pointer select-none text-xs text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />Editar
              </button>
            )}
            {canReply && (
              <button
                type="button"
                data-testid="conversation-reply-action"
                onClick={() => selectReplyTarget(msg)}
                className="cursor-pointer select-none text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded px-1"
              >
                <Reply className="h-3.5 w-3.5" aria-hidden="true" />Responder
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConversationsPage({ attendanceLaunch, attendancePhone, onAttendanceLaunchConsumed }: {
  attendanceLaunch: number;
  attendancePhone: string;
  onAttendanceLaunchConsumed?: (launch: number) => void;
}) {
  const utils = trpc.useUtils();
  const { theme } = useTheme();
  const { preference: conversationBackground } = useUserPersonalization();
  // Obter dados da sessão
  const sessionData = React.useMemo(() => {
    try { return JSON.parse(localStorage.getItem(MEGADESK_SESSION_KEY) || 'null'); } catch { return null; }
  }, []);
  const clientId: string = sessionData?.clientId ?? '';
  const userName: string = sessionData?.userName ?? 'Atendente';
  const conversationFiltersStorageKey = React.useMemo(() => conversationFilterStorageKey(
    clientId,
    sessionData?.userId ?? sessionData?.userEmail ?? '',
  ), [clientId, sessionData?.userEmail, sessionData?.userId]);
  const initialConversationFilters = React.useMemo(() => readConversationFilters(
    window.location.search,
    sessionStorage,
    conversationFiltersStorageKey,
  ), [conversationFiltersStorageKey]);

  const [searchTerm, setSearchTerm] = React.useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);
  const [crmIntent, setCrmIntent] = React.useState<CrmWhatsAppIntent | null>(() => {
    try {
      const raw = sessionStorage.getItem("megadesk-crm-whatsapp-intent");
      sessionStorage.removeItem("megadesk-crm-whatsapp-intent");
      return raw ? JSON.parse(raw) as CrmWhatsAppIntent : null;
    } catch { return null; }
  });
  const [attendantScope, setAttendantScope] = React.useState<'all' | 'mine'>(initialConversationFilters.attendantScope);
  const [inboxView, setInboxView] = React.useState<'open' | 'bot' | 'closed'>(initialConversationFilters.inboxView);
  const selectedFilter: 'active' | 'closed' = inboxView === 'closed' ? 'closed' : 'active';
  const ownerFilter: 'all' | 'mine' | 'waiting' | 'bot' | 'history' = inboxView === 'bot'
    ? 'bot'
    : inboxView === 'closed'
      ? 'all'
      : attendantScope;
  // Filtro por data
  const [dateFilterOpen, setDateFilterOpen] = React.useState(false);
  const [dateFrom, setDateFrom] = React.useState<string>('');
  const [dateTo, setDateTo] = React.useState<string>('');
  const [conversationSortOrder, setConversationSortOrder] = React.useState<'recent' | 'oldest'>('recent');
  const [selectedConversation, setSelectedConversation] = React.useState<string | null>(null);
  const [newAttendanceOpen, setNewAttendanceOpen] = React.useState(false);
  const [newAttendancePhone, setNewAttendancePhone] = React.useState('');
  const handledAttendanceLaunch = React.useRef(0);
  const [crmHandoffState, setCrmHandoffState] = React.useState<'idle' | 'resolving' | 'composer' | 'error'>(() => crmIntent ? 'resolving' : 'idle');
  const [conversations, setConversations] = React.useState<any[]>([]);
  const [draftsByConversation, setDraftsByConversation] = React.useState<Record<string, string>>({});
  const messageInput = getConversationDraft(draftsByConversation, selectedConversation);
  const setMessageInputForConversation = React.useCallback(
    (conversationId: string | null | undefined, nextValue: string) => {
      setDraftsByConversation(prev => setConversationDraft(prev, conversationId, nextValue));
    },
    [],
  );
  const setMessageInput = React.useCallback(
    (nextValue: string) => {
      setMessageInputForConversation(selectedConversation, nextValue);
    },
    [selectedConversation, setMessageInputForConversation],
  );
  const [attachment, setAttachment] = React.useState<PreparedOutboundAttachment | null>(null);
  const [isSendingMessage, setIsSendingMessage] = React.useState(false);
  const [optimisticMessages, setOptimisticMessages] = React.useState<any[]>([]);
  const [replyTarget, setReplyTarget] = React.useState<ConversationReplyPreview | null>(null);
  const [audioRecordingPhase, setAudioRecordingPhase] = React.useState<AudioRecordingPhase>('idle');
  const [recordingSeconds, setRecordingSeconds] = React.useState(0);
  const attachmentInputRef = React.useRef<HTMLInputElement>(null);
  const audioControllerRef = React.useRef<AudioRecordingController | null>(null);
  const sendRecordedAudioRef = React.useRef<(audio: PreparedRecordedAudio) => Promise<void>>(async () => undefined);
  const [closeConfirmOpen, setCloseConfirmOpen] = React.useState(false);
  const [reopenConfirmOpen, setReopenConfirmOpen] = React.useState(false);
  const [transferOpen, setTransferOpen] = React.useState(false);
  const [conversationDetailsOpen, setConversationDetailsOpen] = React.useState(false);
  const [toastMessage, setToastMessage] = React.useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const whatsappStatusQuery = trpc.evolution.getStatus.useQuery(
    { clientId },
    {
      enabled: !!clientId,
      staleTime: 60_000,
      refetchInterval: 60_000,
      refetchOnWindowFocus: false,
    },
  );
  const waConnected: boolean | null = whatsappStatusQuery.data
    ? whatsappStatusQuery.data.status === 'connected' && whatsappStatusQuery.data.providerReachable !== false
    : whatsappStatusQuery.isError
      ? false
      : null;
  const messageScrollRef = React.useRef<HTMLDivElement>(null);
  const isNearMessageBottomRef = React.useRef(true);
  const initialMessageScrollConversationRef = React.useRef<string | null>(null);
  const messageElementRefs = React.useRef(new Map<string, HTMLDivElement>());
  const [highlightedMessageId, setHighlightedMessageId] = React.useState<string | null>(null);
  const replyTargetRef = React.useRef<ConversationReplyPreview | null>(null);
  const [editTarget, setEditTarget] = React.useState<{
    messageId: string;
    originalText: string;
    previewText: string;
  } | null>(null);
  const [isSavingEdit, setIsSavingEdit] = React.useState(false);
  const [composerMode, setComposerMode] = React.useState<'message' | 'internal_note'>('message');
  const [isSavingInternalNote, setIsSavingInternalNote] = React.useState(false);
  const [attendanceShortcuts, setAttendanceShortcuts] = React.useState<AttendanceShortcut[]>(() =>
    readLocalAttendanceShortcuts()
  );
  const [shortcutHighlightIndex, setShortcutHighlightIndex] = React.useState(0);
  const [dismissedShortcutToken, setDismissedShortcutToken] = React.useState<string | null>(null);
  const messageInputRef = React.useRef<HTMLTextAreaElement>(null);

  const attendanceSettingsQuery = trpc.megadeskSettings?.getAttendanceSettings?.useQuery?.(
    undefined,
    { enabled: Boolean(clientId), staleTime: 30_000, refetchOnWindowFocus: false }
  );

  React.useEffect(() => {
    if (!attendanceSettingsQuery?.data?.shortcuts) return;
    const normalized = normalizeAttendanceShortcutsList(attendanceSettingsQuery.data.shortcuts);
    writeLocalAttendanceShortcuts(normalized);
    setAttendanceShortcuts(normalized);
  }, [attendanceSettingsQuery?.data?.shortcuts]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncLocalShortcuts = () => setAttendanceShortcuts(readLocalAttendanceShortcuts());
    window.addEventListener(ATTENDANCE_SHORTCUTS_EVENT, syncLocalShortcuts);
    window.addEventListener('storage', syncLocalShortcuts);
    return () => {
      window.removeEventListener(ATTENDANCE_SHORTCUTS_EVENT, syncLocalShortcuts);
      window.removeEventListener('storage', syncLocalShortcuts);
    };
  }, []);

  const activeSlashMatch = React.useMemo(
    () => (editTarget ? null : detectActiveSlashShortcutQuery(messageInput)),
    [editTarget, messageInput]
  );
  const matchingShortcuts = React.useMemo(
    () => (activeSlashMatch ? filterAttendanceShortcuts(attendanceShortcuts, activeSlashMatch.query) : []),
    [activeSlashMatch, attendanceShortcuts]
  );
  const activeSlashToken = activeSlashMatch ? `${activeSlashMatch.startIndex}:${activeSlashMatch.query}` : null;
  const shortcutsPopoverOpen = Boolean(
    activeSlashMatch &&
    attendanceShortcuts.length > 0 &&
    activeSlashToken !== dismissedShortcutToken
  );

  React.useEffect(() => {
    setShortcutHighlightIndex(0);
    if (!activeSlashToken) setDismissedShortcutToken(null);
  }, [activeSlashToken]);

  const insertSelectedShortcut = React.useCallback((shortcut: AttendanceShortcut) => {
    if (!activeSlashMatch) return;
    const { nextText, nextCursorPosition } = applyAttendanceShortcut(
      messageInput,
      activeSlashMatch,
      shortcut
    );
    setMessageInput(nextText);
    setDismissedShortcutToken(null);
    window.setTimeout(() => {
      const input = messageInputRef.current;
      if (input) {
        input.focus();
        input.setSelectionRange?.(nextCursorPosition, nextCursorPosition);
      }
    }, 0);
  }, [activeSlashMatch, messageInput, setMessageInput]);

  React.useEffect(() => { replyTargetRef.current = replyTarget; }, [replyTarget]);
  React.useEffect(() => { setReplyTarget(null); setEditTarget(null); setAttachment(null); setComposerMode('message'); }, [selectedConversation]);
  React.useEffect(() => {
    const el = messageInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxHeight = 144;
    const nextHeight = Math.min(Math.max(el.scrollHeight, 44), maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [messageInput, selectedConversation, composerMode]);

  // Query para notas internas (exclusivo para equipe interna; nunca enviado ao WhatsApp)
  const internalNotesQuery = trpc.conversations.listInternalNotes?.useQuery?.(
    { conversationId: selectedConversation ?? '', limit: 200 },
    {
      enabled: !!selectedConversation && !!clientId,
      refetchInterval: 15_000,
      staleTime: 0,
    }
  );
  const internalNotes = Array.isArray(internalNotesQuery?.data) ? internalNotesQuery.data : [];

  React.useEffect(() => {
    if (!attendanceLaunch || attendanceLaunch === handledAttendanceLaunch.current) return;
    handledAttendanceLaunch.current = attendanceLaunch;
    setNewAttendancePhone(attendancePhone);
    setNewAttendanceOpen(true);
    onAttendanceLaunchConsumed?.(attendanceLaunch);
  }, [attendanceLaunch, attendancePhone, onAttendanceLaunchConsumed]);

  // Query para mensagens da conversa selecionada (lazy - só busca quando conversa é aberta)
  const { data: conversationMessageResult, refetch: refetchMessages } = trpc.conversations.messages.useQuery(
    { conversationId: selectedConversation ?? '', limit: 200 },
    {
      enabled: !!selectedConversation && !!clientId,
      refetchInterval: 8000,
      staleTime: 0,
      refetchOnMount: 'always',
    }
  );
  const conversationMessages = conversationMessageResult?.messages ?? [];
  const conversationEvents = conversationMessageResult?.events ?? [];
  const conversationTimeline = React.useMemo(() => {
    const persisted = Array.isArray(conversationMessages) ? conversationMessages : [];
    const reconciled = reconcileConversationMessages(persisted, optimisticMessages);
    return composeConversationTimeline(
      [...reconciled, ...(internalNotes as any[])],
      Array.isArray(conversationEvents) ? conversationEvents : [],
    );
  }, [conversationEvents, conversationMessages, internalNotes, optimisticMessages]);
  const timelineMessages = conversationTimeline.timeline;
  const serverIndeterminateHistory = conversationMessageResult?.indeterminateHistory ?? [];
  const indeterminateConversationHistory = [
    ...(Array.isArray(serverIndeterminateHistory) ? serverIndeterminateHistory : []),
    ...conversationTimeline.indeterminateHistory,
  ];

  // Mutations tRPC
  const closeConversationMutation = trpc.conversations.close.useMutation();
  const reopenConversationMutation = trpc.conversations.reopen.useMutation();
  const claimConversationMutation = trpc.conversations.claim.useMutation();
  const transferConversationMutation = trpc.conversations.transfer.useMutation();
  const sendMessageMutation = trpc.megadesk.sendMessage.useMutation();
  const sendAttachmentMutation = trpc.megadesk.sendAttachment.useMutation();
  const editMessageMutation = trpc.conversations.editMessage.useMutation();
  const addInternalNoteMutation = trpc.conversations.addInternalNote?.useMutation?.();
  const markAsReadMutation = trpc.conversations.markAsRead.useMutation();
  const markAsReadMutateRef = React.useRef(markAsReadMutation.mutate);
  markAsReadMutateRef.current = markAsReadMutation.mutate;
  const recentlyReadAtRef = React.useRef<Record<string, number>>({});
  const lastMarkAsReadRpcAtRef = React.useRef<Record<string, number>>({});
  const lastAutoMarkedConvRef = React.useRef<string | null>(null);
  const selectedConversationRef = React.useRef<string | null>(selectedConversation);
  const refetchMessagesRef = React.useRef(refetchMessages);
  refetchMessagesRef.current = refetchMessages;
  React.useEffect(() => {
    selectedConversationRef.current = selectedConversation;
  }, [selectedConversation]);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ message, type });
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleCloseConversation = async () => {
    if (!selectedConversation) return;
    setCloseConfirmOpen(false);
    setConversations(prev => prev.map(conv =>
      conv.id === selectedConversation ? { ...conv, status: 'closed' } : conv
    ));
    showToast('Conversa encerrada!', 'success');
    try {
      await closeConversationMutation.mutateAsync({ conversationId: selectedConversation });
      await Promise.all([utils.conversations.list.invalidate(), utils.conversations.counts.invalidate()]);
    } catch {
      setConversations(prev => prev.map(conv =>
        conv.id === selectedConversation ? { ...conv, status: 'open' } : conv
      ));
      showToast('Erro ao encerrar conversa', 'error');
    }
  };

  const handleReopenConversation = async () => {
    if (!selectedConversation) return;
    setReopenConfirmOpen(false);
    try {
      await reopenConversationMutation.mutateAsync({ conversationId: selectedConversation });
      await Promise.all([utils.conversations.list.invalidate(), utils.conversations.counts.invalidate()]);
      showToast('Conversa reaberta com sucesso!', 'success');
    } catch {
      showToast('Erro ao reabrir conversa', 'error');
    }
  };

  React.useEffect(() => {
    const readSelectedConversation = () => new URLSearchParams(window.location.search).get('conversationId')
      ?? localStorage.getItem('MEGADESK_SELECTED_CONVERSATION_ID');
    const selected = readSelectedConversation();
    if (selected) setSelectedConversation(selected);
    const onPopState = () => {
      const filters = readConversationFilters(window.location.search, sessionStorage, conversationFiltersStorageKey);
      setSelectedConversation(readSelectedConversation());
      setAttendantScope(filters.attendantScope);
      setInboxView(filters.inboxView);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [conversationFiltersStorageKey]);

  React.useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('conversationScope', attendantScope);
    url.searchParams.set('conversationInbox', inboxView);
    window.history.replaceState({ ...window.history.state, megadeskRoute: 'conversations' }, '', url);
    writeConversationFilters(sessionStorage, conversationFiltersStorageKey, { attendantScope, inboxView });
  }, [attendantScope, conversationFiltersStorageKey, inboxView]);

  const selectAttendantScope = React.useCallback((scope: 'all' | 'mine') => {
    const nextInbox = 'open';
    const url = new URL(window.location.href);
    url.searchParams.set('conversationScope', scope);
    url.searchParams.set('conversationInbox', nextInbox);
    window.history.pushState({ ...window.history.state, megadeskRoute: 'conversations' }, '', url);
    setAttendantScope(scope);
    setInboxView(nextInbox);
  }, []);

  const selectInboxView = React.useCallback((inbox: 'open' | 'bot' | 'closed') => {
    const url = new URL(window.location.href);
    url.searchParams.set('conversationScope', attendantScope);
    url.searchParams.set('conversationInbox', inbox);
    window.history.pushState({ ...window.history.state, megadeskRoute: 'conversations' }, '', url);
    setInboxView(inbox);
  }, [attendantScope]);

  React.useEffect(() => {
    if (!selectedConversation) return;
    localStorage.setItem('MEGADESK_SELECTED_CONVERSATION_ID', selectedConversation);
    const url = new URL(window.location.href);
    if (url.searchParams.get('conversationId') !== selectedConversation) {
      url.searchParams.set('conversationId', selectedConversation);
      window.history.replaceState(window.history.state, '', url);
    }
  }, [selectedConversation]);

  React.useEffect(() => {
    const newConvId = localStorage.getItem('MEGADESK_NEW_CONVERSATION_ID');
    const newConvPhone = localStorage.getItem('MEGADESK_NEW_CONVERSATION_PHONE');
    if (newConvId && newConvPhone) {
      setSelectedConversation(newConvId);
      setInboxView('open');
      localStorage.removeItem('MEGADESK_NEW_CONVERSATION_ID');
      localStorage.removeItem('MEGADESK_NEW_CONVERSATION_PHONE');
    } else {
      const hash = window.location.hash;
      const queryStart = hash.indexOf('?');
      if (queryStart !== -1) {
        const params = new URLSearchParams(hash.substring(queryStart + 1));
        const cId = params.get('clientId');
        const phone = params.get('phone');
        if (cId && phone) {
          setSelectedConversation(cId);
          window.history.replaceState({}, document.title, window.location.pathname + window.location.search + '#/conversas');
        }
      }
    }
  }, []);

  const privacySettingsQuery = trpc.megadeskSettings.getPrivacySettings.useQuery(undefined, {
    enabled: !!clientId,
    staleTime: 60_000,
    retry: false,
  });
  const showContactAvatars = privacySettingsQuery.data?.showContactAvatars ?? true;

  const { data: conversationRows, isLoading: conversationsLoading } = trpc.conversations.list.useQuery(
    {
      viewMode: ((ownerFilter as string) === 'mine' ? 'mine' : (ownerFilter as string) === 'bot' ? 'bot' : (ownerFilter as string) === 'waiting' ? 'waiting' : 'all') as any,
      status: selectedFilter,
      search: debouncedSearchTerm,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      limit: 100,
      offset: 0,
    },
    { enabled: !!clientId, refetchInterval: 15000, refetchOnWindowFocus: true }
  );
  const shouldSearchClosedConversations = Boolean(debouncedSearchTerm) && selectedFilter !== 'closed';
  const { data: closedSearchRows } = trpc.conversations.list.useQuery(
    {
      viewMode: 'all',
      status: 'closed',
      search: debouncedSearchTerm,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      limit: 100,
      offset: 0,
    },
    {
      enabled: !!clientId && shouldSearchClosedConversations,
      refetchInterval: 15000,
      refetchOnWindowFocus: false,
    }
  );
  const conversationsData = React.useMemo(() => {
    const rowsById = new Map<string, any>();
    for (const conversation of [
      ...(conversationRows ?? []),
      ...(shouldSearchClosedConversations ? (closedSearchRows ?? []) : []),
    ]) {
      rowsById.set(conversation.id, conversation);
    }
    const mapped = [...rowsById.values()].map((conversation: any) => ({
      ...conversation,
      name: conversation.customerName,
      phone: conversation.customerPhone,
      company: conversation.companyName,
      companyText: conversation.companyText,
      companyName: conversation.companyName,
      timestamp: conversation.lastMessageAt,
      createdAt: conversation.attendanceStartedAt ?? conversation.openedAt ?? conversation.createdAt,
      status: conversation.status === 'pending' ? 'bot' : conversation.status,
      assignedTo: conversation.assignedUserName,
      isUnread: Number(conversation.unreadCount ?? 0) > 0,
    }));
    return applyLocallyReadConversations(mapped, recentlyReadAtRef.current, selectedConversation);
  }, [closedSearchRows, conversationRows, selectedConversation, shouldSearchClosedConversations]);

  const markConversationRead = React.useCallback((conversationId: string | null | undefined, options?: { forceRpc?: boolean }) => {
    if (!conversationId) return;
    const now = Date.now();
    recentlyReadAtRef.current[conversationId] = now;

    let hadUnread = Boolean(options?.forceRpc);
    setConversations(prev => {
      const target = prev.find(c => c.id === conversationId);
      if (target && Number(target.unreadCount ?? 0) > 0) hadUnread = true;
      return clearConversationUnreadInList(prev, conversationId);
    });
    utils.conversations.list.setData(
      {
        viewMode: ((ownerFilter as string) === 'mine' ? 'mine' : (ownerFilter as string) === 'bot' ? 'bot' : (ownerFilter as string) === 'waiting' ? 'waiting' : 'all') as any,
        status: selectedFilter,
        search: debouncedSearchTerm,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        limit: 100,
        offset: 0,
      },
      (old: any) => {
        if (!Array.isArray(old)) return old;
        const target = old.find((c: any) => c.id === conversationId);
        if (target && Number(target.unreadCount ?? 0) > 0) hadUnread = true;
        return clearConversationUnreadInList(old, conversationId);
      },
    );

    // Sincronizar leitura também na Central de Notificações e no badge lateral
    const currentNotifState = readNotificationCenterState();
    writeNotificationCenterState(
      markConversationNotificationsReadInState(currentNotifState, conversationId, now)
    );
    void utils.notifications?.feedV2?.invalidate?.();

    // Cooldown anti-loop: nunca dispara mais de 1 RPC markAsRead a cada 3s para a mesma conversa
    const lastRpc = lastMarkAsReadRpcAtRef.current[conversationId] ?? 0;
    if (hadUnread && now - lastRpc >= 3000) {
      lastMarkAsReadRpcAtRef.current[conversationId] = now;
      markAsReadMutateRef.current({ conversationId });
    }
  }, [dateFrom, dateTo, debouncedSearchTerm, ownerFilter, selectedFilter, utils.conversations.list]);

  const markConversationReadRef = React.useRef(markConversationRead);
  markConversationReadRef.current = markConversationRead;

  React.useEffect(() => {
    setOpenConversationId(selectedConversation);
    return () => {
      setOpenConversationId(null);
    };
  }, [selectedConversation]);

  // Abrir exatamente a conversa de origem clicada na Central de Notificações (ajustando aba/filtros)
  const pendingNotifConvRef = React.useRef<{ conversationId: string; inbox?: "open" | "bot" | "closed"; retriedOpen?: boolean } | null>(null);
  React.useEffect(() => {
    let rawIntent: string | null = null;
    try {
      rawIntent = sessionStorage.getItem(NOTIFICATION_CONVERSATION_INTENT_KEY);
    } catch {
      rawIntent = null;
    }
    const parsedIntent = parseConversationNavigationIntent(rawIntent);
    if (parsedIntent) {
      try {
        sessionStorage.removeItem(NOTIFICATION_CONVERSATION_INTENT_KEY);
      } catch {}
      pendingNotifConvRef.current = { ...parsedIntent, retriedOpen: false };
      setSearchTerm('');
      setDateFrom('');
      setDateTo('');
      setAttendantScope('all');
      if (parsedIntent.inbox) {
        setInboxView(parsedIntent.inbox);
      }
      setSelectedConversation(parsedIntent.conversationId);
      return;
    }

    const pending = pendingNotifConvRef.current;
    if (!pending || !conversationsData) return;
    const found = conversationsData.find((c: any) => c.id === pending.conversationId);
    if (found) {
      pendingNotifConvRef.current = null;
      setSelectedConversation(found.id);
      if (found.status === 'closed') setInboxView('closed');
      else if (found.status === 'bot') setInboxView('bot');
      else setInboxView('open');
    } else if (!pending.retriedOpen) {
      pending.retriedOpen = true;
      // Tenta alternar para a outra aba ativa caso o status tenha mudado desde a notificação
      if (inboxView === 'open') setInboxView('bot');
      else if (inboxView === 'bot') setInboxView('open');
      else setInboxView('open');
    } else {
      pendingNotifConvRef.current = null;
      setSelectedConversation(pending.conversationId);
    }
  }, [conversationsData, inboxView]);

  React.useEffect(() => {
    if (!selectedConversation) {
      lastAutoMarkedConvRef.current = null;
      return;
    }
    if (lastAutoMarkedConvRef.current === selectedConversation) return;
    lastAutoMarkedConvRef.current = selectedConversation;
    markConversationRead(selectedConversation, { forceRpc: true });
  }, [selectedConversation, markConversationRead]);
  const crmCustomerQuery = trpc.crm.getById.useQuery(
    { crmClientId: crmIntent?.crmClientId ?? '' },
    { enabled: crmHandoffState === 'resolving' && !!crmIntent && !!conversationsData },
  );

  const lastSyncedConvFingerprintRef = React.useRef<string | null>(null);
  const lastPreviewBehindRefetchKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!selectedConversation) {
      lastSyncedConvFingerprintRef.current = null;
      lastPreviewBehindRefetchKeyRef.current = null;
      return;
    }
    const currentRow = conversationsData?.find((c: any) => c.id === selectedConversation);
    lastSyncedConvFingerprintRef.current = buildConversationPreviewFingerprint(currentRow);
    lastPreviewBehindRefetchKeyRef.current = null;
    // Ao abrir ou voltar para uma conversa, garante refetch fresco mesmo que o cache tenha sido preenchido antes de sair.
    void utils.conversations.messages.invalidate({ conversationId: selectedConversation, limit: 200 });
  }, [selectedConversation, utils.conversations.messages]);

  React.useEffect(() => {
    if (conversationsData) {
      setConversations(conversationsData);
      if (selectedConversation) {
        const currentRow = conversationsData.find((c: any) => c.id === selectedConversation);
        const nextFingerprint = buildConversationPreviewFingerprint(currentRow);
        if (nextFingerprint) {
          if (lastSyncedConvFingerprintRef.current && lastSyncedConvFingerprintRef.current !== nextFingerprint) {
            lastSyncedConvFingerprintRef.current = nextFingerprint;
            void refetchMessagesRef.current();
          } else if (!lastSyncedConvFingerprintRef.current) {
            lastSyncedConvFingerprintRef.current = nextFingerprint;
          }
          if (
            conversationMessageResult
            && isTimelineBehindConversationPreview(currentRow, conversationMessageResult.messages)
            && lastPreviewBehindRefetchKeyRef.current !== nextFingerprint
          ) {
            lastPreviewBehindRefetchKeyRef.current = nextFingerprint;
            void refetchMessagesRef.current();
          }
        }
      }
    }
  }, [conversationMessageResult, conversationsData, selectedConversation]);

  React.useEffect(() => {
    if (!crmIntent || !conversationsData) return;
    const requested = normalizeContactPhone(crmIntent.phone);
    const existing = conversationsData.find((conversation: { id: string; crmClientId?: string | null; phone?: string | null }) => {
      if (conversation.crmClientId === crmIntent.crmClientId) return true;
      const candidate = normalizeContactPhone(conversation.phone);
      return requested.status === "valid" && candidate.status === "valid" && requested.value === candidate.value;
    });
    if (existing) {
      setSelectedConversation(existing.id);
      setInboxView(existing.status === "closed" ? "closed" : existing.status === "bot" ? "bot" : "open");
      setCrmIntent(null);
      setCrmHandoffState('idle');
    } else if (requested.status !== "valid") {
      setCrmIntent(null);
      setCrmHandoffState('error');
    }
  }, [crmIntent, conversationsData]);

  React.useEffect(() => {
    if (crmHandoffState !== 'resolving' || !crmIntent || !crmCustomerQuery.data) return;
    setCrmHandoffState('composer');
  }, [crmCustomerQuery.data, crmHandoffState, crmIntent]);

  React.useEffect(() => {
    if (crmHandoffState !== 'resolving' || !crmCustomerQuery.isError || !crmIntent) return;
    const phoneToPreFill = crmIntent.phone;
    setCrmIntent(null);
    setCrmHandoffState('idle');
    setNewAttendancePhone(phoneToPreFill);
    setNewAttendanceOpen(true);
  }, [crmCustomerQuery.isError, crmHandoffState, crmIntent]);

  React.useEffect(() => {
    if (waConnected !== false || crmHandoffState === 'idle') return;
    setCrmIntent(null);
    setCrmHandoffState('error');
  }, [crmHandoffState, waConnected]);

  const cancelCrmHandoff = React.useCallback(() => {
    setCrmIntent(null);
    setCrmHandoffState('idle');
  }, []);

  // Socket.IO para atualizações em tempo real de conversas
  React.useEffect(() => {
    if (!clientId) return;
    const socket = io(socketOrigin(), {
      path: '/api/ws/whatsapp',
      withCredentials: true,
      auth: { clientId },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
    });
    const applyIncomingSocketMessage = (targetConvId: string | undefined, rawMessage: any) => {
      const currentSelected = selectedConversationRef.current;
      if (targetConvId && rawMessage && typeof rawMessage === 'object') {
        const previewText = String(rawMessage.text ?? rawMessage.message ?? '').trim();
        const previewTs = rawMessage.timestamp ?? rawMessage.createdAt ?? new Date().toISOString();
        const previewSender = String(rawMessage.sender ?? rawMessage.from ?? 'customer');
        setConversations(prev => prev.map(conv => {
          if (conv.id !== targetConvId) return conv;
          const isCurrentlyOpen = targetConvId === currentSelected;
          return {
            ...conv,
            ...(previewText ? { lastMessage: previewText } : {}),
            lastMessageAt: previewTs,
            timestamp: previewTs,
            lastMessageFrom: previewSender,
            ...(isCurrentlyOpen ? { unreadCount: 0, isUnread: false } : {}),
          };
        }));
      }
      if (targetConvId) {
        if (rawMessage && typeof rawMessage === 'object') {
          utils.conversations.messages.setData(
            { conversationId: targetConvId, limit: 200 },
            (old: any) => appendSocketMessageToTimelineCache(old, rawMessage),
          );
        }
        if (targetConvId === currentSelected) {
          markConversationReadRef.current(targetConvId, { forceRpc: true });
        }
        void utils.conversations.messages.invalidate({ conversationId: targetConvId, limit: 200 });
      }
      void utils.conversations.list.invalidate();
      void utils.conversations.counts.invalidate();
    };
    socket.on('connect', () => {
      socket.emit('wa:join_client', clientId);
    });
    // Nova conversa criada pelo Baileys
    // Usa os mesmos campos que a API getConversations retorna (id, name, etc.)
    socket.on('conversation:new', () => {
      void utils.conversations.list.invalidate();
      void utils.conversations.counts.invalidate();
    });
    // Conversa atualizada (nova mensagem)
    socket.on('conversation:updated', (data?: { conversationId?: string; conversation?: { id?: string } }) => {
      const targetConvId = data?.conversationId || data?.conversation?.id;
      const currentSelected = selectedConversationRef.current;
      if (targetConvId) {
        if (targetConvId === currentSelected) {
          markConversationReadRef.current(targetConvId, { forceRpc: true });
        }
        void utils.conversations.messages.invalidate({ conversationId: targetConvId, limit: 200 });
      }
      void utils.conversations.list.invalidate();
      void utils.conversations.counts.invalidate();
    });
    socket.on('wa:conversation_updated', (data?: { conversationId?: string; conversation?: { id?: string } }) => {
      const targetConvId = data?.conversationId || data?.conversation?.id;
      const currentSelected = selectedConversationRef.current;
      if (targetConvId) {
        if (targetConvId === currentSelected) {
          markConversationReadRef.current(targetConvId, { forceRpc: true });
        }
        void utils.conversations.messages.invalidate({ conversationId: targetConvId, limit: 200 });
      }
      void utils.conversations.list.invalidate();
      void utils.conversations.counts.invalidate();
    });
    socket.on('conversation:message', (data?: { conversationId?: string; conversation?: { id?: string }; message?: any }) => {
      const targetConvId = data?.conversationId || data?.conversation?.id;
      applyIncomingSocketMessage(targetConvId, data?.message);
    });
    socket.on('wa:new_message', (data?: { conversationId?: string; conversation?: { id?: string }; message?: any }) => {
      const targetConvId = data?.conversationId || data?.conversation?.id;
      applyIncomingSocketMessage(targetConvId, data?.message);
    });
    socket.on('conversation:internal_note', (data?: { clientId?: string; conversationId?: string; note?: any }) => {
      if (data?.clientId && data.clientId !== clientId) return;
      const targetConvId = data?.conversationId;
      if (!targetConvId) return;
      if (data?.note && utils.conversations.listInternalNotes?.setData) {
        utils.conversations.listInternalNotes.setData(
          { conversationId: targetConvId, limit: 200 },
          (old: any) => {
            const list = Array.isArray(old) ? old : [];
            if (list.some((item: any) => item.id === data.note.id)) return list;
            return [...list, data.note];
          }
        );
      }
      void utils.conversations.listInternalNotes?.invalidate?.({ conversationId: targetConvId, limit: 200 });
    });
    socket.on('conversation:message_edited', (data: { clientId?: string; conversationId?: string; messageId?: string; externalMessageId?: string; text?: string; message?: string; editedAt?: string }) => {
      if (data?.clientId && data.clientId !== clientId) return;
      const targetConvId = data?.conversationId || selectedConversationRef.current || '';
      if (targetConvId && (data?.messageId || data?.externalMessageId)) {
        utils.conversations.messages.setData(
          { conversationId: targetConvId, limit: 200 },
          (old: any) => {
            if (!old?.messages) return old;
            return {
              ...old,
              messages: old.messages.map((m: any) => {
                const match = (data.messageId && m.id === data.messageId)
                  || (data.externalMessageId && (m.externalMessageId === data.externalMessageId || m.id === data.externalMessageId));
                if (match) {
                  const updatedText = data.text ?? data.message ?? m.text;
                  return { ...m, text: updatedText, message: updatedText, editedAt: data.editedAt ?? new Date().toISOString() };
                }
                return m;
              }),
            };
          }
        );
      }
      void utils.conversations.messages.invalidate();
      void utils.conversations.list.invalidate();
    });
    socket.on('conversation:receipt', (data: { clientId?: string; conversationId?: string; messageId?: string; externalMessageId?: string; status?: string }) => {
      if (data?.clientId && data.clientId !== clientId) return;
      const targetConvId = data?.conversationId || selectedConversationRef.current || '';
      if (targetConvId && (data?.externalMessageId || data?.messageId)) {
        utils.conversations.messages.setData(
          { conversationId: targetConvId, limit: 200 },
          (old: any) => {
            if (!old?.messages) return old;
            return {
              ...old,
              messages: old.messages.map((m: any) => {
                const match = (data.messageId && m.id === data.messageId)
                  || (data.externalMessageId && (m.externalMessageId === data.externalMessageId || m.id === data.externalMessageId));
                if (match && data.status) {
                  return { ...m, status: data.status };
                }
                return m;
              }),
            };
          }
        );
      }
      void utils.conversations.messages.invalidate();
      void utils.conversations.list.invalidate();
    });
    socket.on('message:status_updated', (data: { clientId?: string; conversationId?: string; messageId?: string; externalMessageId?: string; status?: string }) => {
      if (data?.clientId && data.clientId !== clientId) return;
      const targetConvId = data?.conversationId || selectedConversationRef.current || '';
      if (targetConvId && (data?.externalMessageId || data?.messageId)) {
        utils.conversations.messages.setData(
          { conversationId: targetConvId, limit: 200 },
          (old: any) => {
            if (!old?.messages) return old;
            return {
              ...old,
              messages: old.messages.map((m: any) => {
                const match = (data.messageId && m.id === data.messageId)
                  || (data.externalMessageId && (m.externalMessageId === data.externalMessageId || m.id === data.externalMessageId));
                if (match && data.status) {
                  return { ...m, status: data.status };
                }
                return m;
              }),
            };
          }
        );
      }
      void utils.conversations.messages.invalidate();
      void utils.conversations.list.invalidate();
    });
    // LID foi resolvido para numero real
    socket.on('lid-resolved', (data: { oldPhone: string; newPhone: string; lidId: string }) => {
      console.log(`[Socket.IO] LID resolvido: ${data.oldPhone} -> ${data.newPhone}`);
      setConversations(prev => prev.map(conv => {
        if (conv.phone === data.oldPhone) {
          return { ...conv, phone: data.newPhone };
        }
        return conv;
      }));
    });
    return () => {
      socket.emit('wa:leave_client', clientId);
      socket.disconnect();
    };
  }, [clientId, utils]);

  const updateMessageFollowState = React.useCallback((element: HTMLDivElement) => {
    isNearMessageBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
  }, []);

  const handleMessageScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    updateMessageFollowState(event.currentTarget);
  }, [updateMessageFollowState]);

  React.useLayoutEffect(() => {
    const element = messageScrollRef.current;
    if (!element || !selectedConversation) {
      initialMessageScrollConversationRef.current = null;
      return;
    }
    if (initialMessageScrollConversationRef.current !== selectedConversation) {
      element.scrollTop = element.scrollHeight;
      initialMessageScrollConversationRef.current = selectedConversation;
      isNearMessageBottomRef.current = true;
      return;
    }
    if (isNearMessageBottomRef.current) element.scrollTop = element.scrollHeight;
  }, [selectedConversation, timelineMessages]);

  // Usuários elegíveis também alimentam o diálogo de transferência.
  const { data: activeUsersData } = trpc.conversations.eligibleUsers.useQuery(undefined, { enabled: !!clientId });

  // Helper: converte timestamp de conversa para Date
  const convToDate = (conv: any): Date | null => {
    if (!conv.timestamp) return null;
    if (typeof conv.timestamp === 'number') return new Date(conv.timestamp);
    if (typeof conv.timestamp === 'string') {
      const d = new Date(conv.timestamp);
      if (!isNaN(d.getTime())) return d;
    }
    return null;
  };

  // Verifica se o filtro por data está ativo
  const hasDateFilter = dateFrom !== '' || dateTo !== '';

  // Escopo, busca e período são resolvidos pelo contrato conversations.list. A
  // interface só ordena as linhas que o backend já autorizou e filtrou.
  const filteredConversations = conversations;

  const orderedConversations = React.useMemo(() => [...filteredConversations].sort((left, right) => {
    const leftTimestamp = convToDate(left)?.getTime() ?? 0;
    const rightTimestamp = convToDate(right)?.getTime() ?? 0;
    return conversationSortOrder === 'recent'
      ? rightTimestamp - leftTimestamp
      : leftTimestamp - rightTimestamp;
  }), [conversationSortOrder, filteredConversations]);
  const hasListFilters = hasDateFilter || Boolean(searchTerm);
  const clearConversationFilters = () => {
    setDateFrom('');
    setDateTo('');
    setSearchTerm('');
  };

  const [activeConvCache, setActiveConvCache] = React.useState<any | null>(null);
  const rawSelectedConv = conversations.find(c => c.id === selectedConversation);
  React.useEffect(() => {
    if (rawSelectedConv) {
      setActiveConvCache(rawSelectedConv);
    }
  }, [rawSelectedConv]);
  const selectedConv = rawSelectedConv || (activeConvCache && activeConvCache.id === selectedConversation ? activeConvCache : null);
  const conversationSectionTitle = inboxView === 'closed' ? 'Conversas encerradas' : 'Conversas ativas';
  const isRecordingAudio = audioRecordingPhase === 'recording';
  const isAudioBusy = audioRecordingPhase === 'requesting_permission'
    || audioRecordingPhase === 'stopping'
    || audioRecordingPhase === 'processing'
    || audioRecordingPhase === 'sending';

  React.useEffect(() => {
    audioControllerRef.current?.invalidate('Gravação cancelada porque a conversa foi alterada.');
    setOptimisticMessages([]);
  }, [selectedConversation]);

  React.useEffect(() => {
    if (!isRecordingAudio) return;
    const timer = window.setInterval(() => setRecordingSeconds(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isRecordingAudio]);

  React.useEffect(() => () => audioControllerRef.current?.dispose(), []);

  const prepareAttachment = React.useCallback((file: File) => {
    void prepareOutboundAttachment(file).then(setAttachment).catch(error => {
      showToast(error instanceof Error ? error.message : 'Não foi possível ler o arquivo.', 'error');
    });
  }, []);

  const getAudioController = React.useCallback(() => {
    if (!audioControllerRef.current) {
      audioControllerRef.current = new AudioRecordingController(browserAudioRecordingDependencies(), {
        onPhaseChange: setAudioRecordingPhase,
        onNotice: showToast,
        onSend: audio => sendRecordedAudioRef.current(audio),
      });
    }
    return audioControllerRef.current;
  }, []);

  const startAudioRecording = React.useCallback(async () => {
    if (!selectedConversation || !clientId || isAudioBusy || isRecordingAudio) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Gravação de áudio não é suportada neste navegador.', 'error');
      return;
    }
    setAttachment(null);
    setRecordingSeconds(0);
    await getAudioController().start({
      tenantId: clientId,
      conversationId: selectedConversation,
      userEmail: sessionData?.userEmail ?? '',
    });
  }, [clientId, getAudioController, isAudioBusy, isRecordingAudio, selectedConversation, sessionData?.userEmail]);

  const finishAudioRecording = React.useCallback((action: 'send' | 'cancel') => {
    audioControllerRef.current?.decide(action);
  }, []);

  const returnToConversationList = React.useCallback(() => {
    audioControllerRef.current?.invalidate('Gravação cancelada ao voltar para a lista de conversas.');
    setSelectedConversation(null);
    localStorage.removeItem('MEGADESK_SELECTED_CONVERSATION_ID');
    const url = new URL(window.location.href);
    url.searchParams.delete('conversationId');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  sendRecordedAudioRef.current = async audio => {
    if (waConnected === false) throw new Error('WhatsApp disconnected');
    const replyTo = replyTargetRef.current;
    const attempt = await outboundAttemptLedger.claim({
      tenantId: clientId ?? audio.tenantId,
      conversationId: audio.conversationId,
      senderContext: audio.userEmail,
      text: "",
      attachment: { kind: "audio", mimeType: audio.mimeType, fileName: audio.fileName, dataUrl: audio.dataUrl },
      replyToMessageId: replyTo?.messageId ?? null,
    });
    const clientAttemptId = attempt.clientAttemptId;
    const optimisticId = `pending-${clientAttemptId}`;
    const lastExistingTimestamp = Math.max(0, ...((conversationMessages as any[]) || []).map((m: any) => {
      const t = new Date(m.timestamp || m.createdAt || 0).getTime();
      return Number.isNaN(t) ? 0 : t;
    }));
    const safeDate = new Date(Math.max(Date.now(), lastExistingTimestamp + 1000));
    setOptimisticMessages(previous => [...previous, {
      id: optimisticId,
      clientAttemptId,
      sender: 'agent',
      from: 'agent',
      agentName: sessionData?.userName || 'Operador',
      text: '[Áudio]',
      type: 'audio',
      mediaData: audio.dataUrl,
      mimeType: audio.mimeType,
      fileName: audio.fileName,
      replyTo,
      timestamp: safeDate.toISOString(),
      time: formatConversationTime(safeDate),
      pending: true,
      optimistic: true,
      status: 'sending',
    }]);
    try {
      await outboundAttemptLedger.transition(attempt, "submitted");
      await sendAttachmentMutation.mutateAsync({
        conversationId: audio.conversationId,
        kind: 'audio',
        dataUrl: audio.dataUrl,
        mimeType: audio.mimeType,
        fileName: audio.fileName,
        mediaSource: 'recording',
        userEmail: audio.userEmail,
        clientAttemptId,
        replyToMessageId: replyTo?.messageId,
      });
      await refetchMessages();
      setOptimisticMessages(previous => previous.filter(message => message.id !== optimisticId));
      setReplyTarget(null);
      await outboundAttemptLedger.complete(attempt);
      if (inboxView === 'bot' || selectedConv?.status === 'bot' || !selectedConv?.assignedUserId) {
        setActiveConvCache((prev: any) => prev && prev.id === audio.conversationId ? { ...prev, status: 'open' } : prev);
        selectAttendantScope('mine');
        setSelectedConversation(audio.conversationId);
        void utils.conversations.list.invalidate();
        void utils.conversations.counts.invalidate();
      }
    } catch (error) {
      setOptimisticMessages(previous => previous.filter(message => message.id !== optimisticId));
      if (isDefinitiveOutboundClientFailure(error)) await outboundAttemptLedger.release(attempt);
      else await outboundAttemptLedger.transition(attempt, "uncertain");
      throw error;
    }
  };

  const saveInternalNote = React.useCallback(async () => {
    if (!selectedConv || !messageInput.trim() || isSavingInternalNote || !addInternalNoteMutation) return;
    const targetConversationId = selectedConv.id;
    const contentToSave = messageInput.trim();
    setIsSavingInternalNote(true);
    try {
      const created = await addInternalNoteMutation.mutateAsync({
        conversationId: targetConversationId,
        content: contentToSave,
      });
      setMessageInputForConversation(targetConversationId, '');
      if (utils.conversations.listInternalNotes?.setData) {
        utils.conversations.listInternalNotes.setData(
          { conversationId: targetConversationId, limit: 200 },
          (old: any) => {
            const list = Array.isArray(old) ? old : [];
            if (list.some((item: any) => item.id === created.id)) return list;
            return [...list, created];
          }
        );
      }
      void utils.conversations.listInternalNotes?.invalidate?.({ conversationId: targetConversationId, limit: 200 });
      showToast('Nota interna registrada (visível apenas para a equipe).', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Não foi possível salvar a nota interna.', 'error');
    } finally {
      setIsSavingInternalNote(false);
    }
  }, [addInternalNoteMutation, isSavingInternalNote, messageInput, selectedConv, setMessageInputForConversation, utils.conversations.listInternalNotes]);

  const sendCurrentMessage = React.useCallback(async () => {
    if (!selectedConv || (!messageInput.trim() && !attachment) || isSendingMessage) return;
    if (waConnected === false) { showToast('WhatsApp desconectado. Reconecte em Configurações.', 'error'); return; }
    const targetConversationId = selectedConv.id;
    const textToSend = messageInput.trim();
    const attachmentToSend = attachment;
    const replyTo = replyTarget;
    let stableAttempt;
    try {
      stableAttempt = await outboundAttemptLedger.claim({
        tenantId: clientId ?? "unknown-tenant",
        conversationId: selectedConv.id,
        senderContext: sessionData?.userEmail ?? "",
        text: textToSend,
        attachment: attachmentToSend,
        replyToMessageId: replyTo?.messageId ?? null,
      });
    } catch {
      showToast('Este envio possui resultado incerto e requer revisão antes de uma nova tentativa.', 'error');
      return;
    }
    const clientAttemptId = stableAttempt.clientAttemptId;
    const optimisticId = `pending-${clientAttemptId}`;
    const lastExistingTimestamp = Math.max(0, ...((conversationMessages as any[]) || []).map((m: any) => {
      const t = new Date(m.timestamp || m.createdAt || 0).getTime();
      return Number.isNaN(t) ? 0 : t;
    }));
    const safeDate = new Date(Math.max(Date.now(), lastExistingTimestamp + 1000));
    setOptimisticMessages(previous => [...previous, {
      id: optimisticId,
      clientAttemptId,
      sender: 'agent',
      from: 'agent',
      agentName: sessionData?.userName || 'Operador',
      text: textToSend || (attachmentToSend?.kind === 'audio' ? '[Áudio]' : attachmentToSend?.kind === 'video' ? '[Vídeo]' : attachmentToSend?.kind === 'image' ? '[Imagem]' : attachmentToSend?.kind === 'sticker' ? '[Figurinha]' : '[Documento]'),
      type: attachmentToSend?.kind || 'text',
      mediaData: attachmentToSend?.dataUrl,
      mimeType: attachmentToSend?.mimeType,
      fileName: attachmentToSend?.fileName,
      replyTo,
      timestamp: safeDate.toISOString(),
      time: formatConversationTime(safeDate),
      pending: true,
      optimistic: true,
      status: 'sending',
    }]);
    setMessageInputForConversation(targetConversationId, '');
    setAttachment(null);
    setIsSendingMessage(true);
    try {
      await outboundAttemptLedger.transition(stableAttempt, "submitted");
      if (attachmentToSend) {
        await sendAttachmentMutation.mutateAsync({
          conversationId: selectedConv.id,
          kind: attachmentToSend.kind,
          dataUrl: attachmentToSend.dataUrl,
          mimeType: attachmentToSend.mimeType,
          fileName: attachmentToSend.fileName,
          mediaSource: attachmentToSend.kind === 'audio' ? 'attachment' : undefined,
          caption: textToSend || undefined,
          userEmail: sessionData?.userEmail ?? '',
          clientAttemptId,
          replyToMessageId: replyTo?.messageId,
        });
      } else {
        const sendResult = await sendMessageMutation.mutateAsync({
          conversationId: selectedConv.id,
          message: textToSend,
          userEmail: sessionData?.userEmail ?? '',
          clientAttemptId,
          replyToMessageId: replyTo?.messageId,
        });
        utils.conversations.messages.setData(
          { conversationId: targetConversationId, limit: 200 },
          (old: any) => appendSocketMessageToTimelineCache(old, {
            id: (sendResult as any)?.messageId || `sent-${clientAttemptId}`,
            externalMessageId: (sendResult as any)?.externalMessageId ?? undefined,
            clientAttemptId,
            sender: 'agent',
            from: 'agent',
            direction: 'outbound',
            agentName: sessionData?.userName || 'Operador',
            text: textToSend,
            message: textToSend,
            type: 'text',
            timestamp: (sendResult as any)?.sentAt || safeDate.toISOString(),
            status: 'sent',
            replyTo,
          }),
        );
      }
      setReplyTarget(null);
      await outboundAttemptLedger.complete(stableAttempt);
      void refetchMessages().finally(() => {
        setOptimisticMessages(previous => previous.filter(message => message.id !== optimisticId));
      });
      if (inboxView === 'bot' || selectedConv?.status === 'bot' || !selectedConv?.assignedUserId) {
        setActiveConvCache((prev: any) => prev && prev.id === selectedConv.id ? { ...prev, status: 'open' } : prev);
        selectAttendantScope('mine');
        setSelectedConversation(selectedConv.id);
        void utils.conversations.list.invalidate();
        void utils.conversations.counts.invalidate();
      }
    } catch (error) {
      setOptimisticMessages(previous => previous.filter(message => message.id !== optimisticId));
      setMessageInputForConversation(targetConversationId, textToSend);
      setAttachment(attachmentToSend);
      if (isDefinitiveOutboundClientFailure(error)) await outboundAttemptLedger.release(stableAttempt);
      else await outboundAttemptLedger.transition(stableAttempt, "uncertain");
      showToast(error instanceof Error ? error.message : (attachmentToSend ? 'Erro ao enviar anexo' : 'Erro ao enviar mensagem'), 'error');
    } finally {
      setIsSendingMessage(false);
    }
  }, [attachment, clientId, isSendingMessage, messageInput, refetchMessages, replyTarget, selectedConv, sendAttachmentMutation, sendMessageMutation, sessionData?.userEmail, sessionData?.userName, setMessageInputForConversation, waConnected]);

  const formatTime = (ts: any) => {
    if (!ts) return '';
    if (typeof ts === 'string' && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(ts)) return ts;
    return formatConversationTime(ts);
  };

  const getInitials = (name: string) => name?.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase() || '?';

  const selectReplyTarget = React.useCallback((message: Record<string, any>) => {
    const preview = messageReplyPreview(message);
    if (preview) {
      setEditTarget(null);
      setReplyTarget(preview);
    }
  }, []);

  const selectEditTarget = React.useCallback((message: Record<string, any>) => {
    if (!message?.id) return;
    const rawText = String(message.text ?? message.message ?? '');
    const editableText = stripOperatorHeaderForEdit(rawText);
    setReplyTarget(null);
    setAttachment(null);
    setEditTarget({
      messageId: String(message.id),
      originalText: rawText,
      previewText: editableText.slice(0, 140),
    });
    setMessageInput(editableText);
    window.setTimeout(() => messageInputRef.current?.focus(), 0);
  }, []);

  const cancelEditTarget = React.useCallback(() => {
    setEditTarget(null);
    setMessageInput('');
  }, []);

  const submitEditedMessage = React.useCallback(async () => {
    if (!selectedConv || !editTarget || isSavingEdit) return;
    const trimmed = messageInput.trim();
    if (!trimmed) {
      showToast('A mensagem não pode ficar vazia.', 'error');
      return;
    }
    setIsSavingEdit(true);
    try {
      const result = await editMessageMutation.mutateAsync({
        conversationId: selectedConv.id,
        messageId: editTarget.messageId,
        text: trimmed,
      });
      utils.conversations.messages.setData(
        { conversationId: selectedConv.id, limit: 200 },
        (old: any) => {
          if (!old?.messages) return old;
          return {
            ...old,
            messages: old.messages.map((m: any) =>
              m.id === result.messageId
                ? { ...m, text: result.text, message: result.message, editedAt: result.editedAt }
                : m
            ),
          };
        }
      );
      setEditTarget(null);
      setMessageInputForConversation(selectedConv.id, '');
      await refetchMessages();
      void utils.conversations.list.invalidate();
      showToast('Mensagem editada com sucesso!', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Erro ao editar mensagem.', 'error');
    } finally {
      setIsSavingEdit(false);
    }
  }, [editMessageMutation, editTarget, isSavingEdit, messageInput, refetchMessages, selectedConv, setMessageInputForConversation, utils.conversations.list, utils.conversations.messages]);

  const jumpToQuotedMessage = React.useCallback((messageId: string) => {
    const element = messageElementRefs.current.get(messageId);
    if (!element) return;
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMessageId(messageId);
    window.setTimeout(() => setHighlightedMessageId(current => current === messageId ? null : current), 1800);
  }, []);

  const avatarColors = ['bg-violet-500', 'bg-blue-500', 'bg-emerald-500', 'bg-orange-500', 'bg-pink-500', 'bg-teal-500'];
  const getAvatarColor = (id: string) => avatarColors[id?.charCodeAt(0) % avatarColors.length] || 'bg-slate-500';

  return (
    <div data-testid="attendance-workspace" data-theme={theme} className="group relative flex h-full min-h-0 w-full min-w-0 max-w-full overflow-hidden bg-white data-[theme=dark]:border-slate-800 data-[theme=dark]:bg-slate-950 data-[theme=dark]:shadow-black/30 md:rounded-2xl md:border md:border-slate-200 md:shadow-xl">

      {/* ─── Coluna Esquerda: Lista de Conversas ─── */}
      <div className={cn(
        'min-h-0 min-w-0 w-full max-w-full flex-col bg-slate-50 group-data-[theme=dark]:bg-slate-900 md:flex md:w-[380px] lg:w-[420px] md:flex-shrink-0 md:border-r md:border-slate-100 group-data-[theme=dark]:md:border-slate-800',
        selectedConv || newAttendanceOpen || crmHandoffState === 'composer' ? 'hidden' : 'flex',
      )} data-testid="conversation-list-panel">

        {/* Header */}
        <div className="border-b border-slate-100 bg-white px-4 py-3 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-950">
          <div className="flex items-center gap-2.5" data-testid="attendance-header">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 group-data-[theme=dark]:bg-violet-500/20 group-data-[theme=dark]:text-violet-300" aria-hidden="true">
              <MessageCircle className="h-4 w-4" />
            </span>
            <h2 className="truncate text-base font-bold tracking-tight text-slate-900 group-data-[theme=dark]:text-slate-100">Atendimento</h2>
          </div>
          <div className="mt-3" data-testid="attendance-primary-controls">
            <button
              type="button"
              aria-expanded={dateFilterOpen}
              onClick={() => setDateFilterOpen(o => !o)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500',
                (dateFilterOpen || hasListFilters)
                  ? 'border-violet-200 bg-violet-50 text-violet-700 group-data-[theme=dark]:border-violet-500/40 group-data-[theme=dark]:bg-violet-500/20 group-data-[theme=dark]:text-violet-200'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-200 group-data-[theme=dark]:hover:bg-slate-800'
              )}
            >
              <Filter className="h-4 w-4" />
              <span>Filtro</span>
              <ChevronDown className={cn('ml-auto h-4 w-4 transition-transform', dateFilterOpen && 'rotate-180')} />
            </button>
          </div>

          {/* Painel de filtros unificado */}
          {dateFilterOpen && (
            <div className="mt-2 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800">

              {/* Busca por nome/empresa/telefone */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 group-data-[theme=dark]:text-slate-300">Buscar</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 group-data-[theme=dark]:text-slate-500" />
                  <input
                    type="text"
                    placeholder="Nome, empresa ou telefone..."
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-8 text-xs text-slate-700 transition-all placeholder:text-slate-400 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-indigo-400 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:placeholder:text-slate-500"
                  />
                  {searchTerm && (
                    <button
                      onClick={() => setSearchTerm('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 group-data-[theme=dark]:text-slate-500 group-data-[theme=dark]:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Filtro por período */}
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1.5 block">Período</label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="text-xs text-slate-500 mb-1 block">De</label>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={e => setDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-100"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="text-xs text-slate-500 mb-1 block">Até</label>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={e => setDateTo(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    />
                  </div>
                </div>
              </div>

              {/* Limpar filtros */}
              {hasListFilters && (
                <button
                  onClick={clearConversationFilters}
                  className="w-full py-1 text-center text-xs font-medium text-indigo-600 underline hover:text-indigo-800 group-data-[theme=dark]:text-indigo-300 group-data-[theme=dark]:hover:text-indigo-200"
                >Limpar todos os filtros</button>
              )}

              {(hasDateFilter || searchTerm) && (
                <p className="text-center text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">
                  {orderedConversations.length} resultado{orderedConversations.length !== 1 ? 's' : ''}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Segunda linha: iniciar ou consultar atendimentos encerrados */}
        <div className="border-b border-slate-100 bg-white px-3 py-2 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-950">
          <div className="flex overflow-hidden rounded-lg border border-slate-200 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900" data-testid="attendance-action-controls">
            <button
              type="button"
              aria-pressed={newAttendanceOpen}
              disabled={crmHandoffState !== 'idle'}
              title={crmHandoffState !== 'idle' ? 'Conclua ou cancele o atendimento iniciado pelo CRM primeiro' : undefined}
              onClick={() => {
                setNewAttendancePhone('');
                setNewAttendanceOpen(true);
              }}
              className={cn(
                'min-w-0 flex-1 flex items-center justify-center gap-1 px-2 py-2 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 sm:gap-1.5 sm:px-3',
                newAttendanceOpen ? 'bg-blue-800 text-white hover:bg-blue-900' : 'bg-white text-slate-600 hover:bg-slate-50 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800'
              )}
            >
              <PhoneCall className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">Novo atendimento</span>
            </button>
            <button
              type="button"
              aria-pressed={inboxView === 'closed'}
              onClick={() => selectInboxView('closed')}
              className={cn(
                'min-w-0 flex-1 flex items-center justify-center gap-1 border-l border-slate-200 px-2 py-2 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 group-data-[theme=dark]:border-slate-700 sm:gap-1.5 sm:px-3',
                inboxView === 'closed' ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-white text-slate-600 hover:bg-slate-50 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800'
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Encerradas</span>
            </button>
          </div>
        </div>

        {/* Terceira linha: escopo das conversas ativas */}
        <div className="border-b border-slate-100 bg-white px-3 py-2 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-950">
          <div className="flex overflow-hidden rounded-lg border border-slate-200 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900" data-testid="attendance-scope-controls">
            {(['all', 'mine'] as const).map((scope, index) => (
              <button
                type="button"
                key={scope}
                aria-pressed={inboxView === 'open' && attendantScope === scope}
                onClick={() => selectAttendantScope(scope)}
                className={cn(
                  'min-w-0 flex-1 flex items-center justify-center gap-1 px-2 py-2 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:gap-1.5 sm:px-3',
                  index > 0 && 'border-l border-slate-200 group-data-[theme=dark]:border-slate-700',
                  inboxView === 'open' && attendantScope === scope ? 'bg-sky-500 text-white hover:bg-sky-600' : 'bg-white text-slate-600 hover:bg-slate-50 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800'
                )}
              >
                {scope === 'all' ? <MessageCircle className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
                <span>{scope === 'all' ? 'Todos' : 'Meus'}</span>
              </button>
            ))}
            <button
              type="button"
              aria-label="BOT/Aguardando"
              aria-pressed={inboxView === 'bot'}
              onClick={() => selectInboxView('bot')}
              className={cn(
                'min-w-0 flex-1 flex items-center justify-center gap-1 border-l border-slate-200 px-2 py-2 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 group-data-[theme=dark]:border-slate-700 sm:gap-1.5 sm:px-3',
                inboxView === 'bot' ? 'bg-sky-500 text-white hover:bg-sky-600' : 'bg-white text-slate-600 hover:bg-slate-50 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800'
              )}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>BOT</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-950" data-testid="conversation-list-heading">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-bold text-slate-900 group-data-[theme=dark]:text-slate-100">{conversationSectionTitle}</h3>
            <span data-testid="conversation-list-count" className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-violet-100 px-1.5 text-[11px] font-semibold tabular-nums text-violet-700 group-data-[theme=dark]:bg-violet-500/20 group-data-[theme=dark]:text-violet-200">{orderedConversations.length}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="conversation-sort-button"
              data-order={conversationSortOrder}
              aria-label={`Ordenação: ${conversationSortOrder === 'recent' ? 'mais recentes primeiro' : 'mais antigas primeiro'}`}
              title={`Ordenação: ${conversationSortOrder === 'recent' ? 'mais recentes primeiro' : 'mais antigas primeiro'}`}
              onClick={() => setConversationSortOrder(order => order === 'recent' ? 'oldest' : 'recent')}
              className="flex h-8 items-center gap-1 rounded-md px-1.5 text-slate-600 transition-colors hover:bg-violet-50 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-violet-500/20 group-data-[theme=dark]:hover:text-violet-200"
            >
              <ArrowDownUp className={cn('h-4 w-4 transition-transform', conversationSortOrder === 'oldest' && 'rotate-180')} />
              <span className="text-[11px] font-semibold">{conversationSortOrder === 'recent' ? 'Recentes' : 'Antigas'}</span>
            </button>
          </div>
        </div>

        {/* Lista */}
        <div className="flex-1 overflow-y-auto">
          {conversationsLoading ? (
            <div className="flex h-48 items-center justify-center text-sm text-slate-500 group-data-[theme=dark]:text-slate-400" role="status">Carregando conversas...</div>
          ) : orderedConversations.length > 0 ? (
            orderedConversations.map(conv => <ConversationListItem
              key={conv.id}
              name={conv.name}
              lastMessage={conv.lastMessage}
              timestamp={conv.timestamp}
              unreadCount={conv.unreadCount}
              provider={conv.provider}
              channel={conv.channel}
              selected={selectedConversation === conv.id}
              closed={conv.status === 'closed'}
              avatarColor={getAvatarColor(conv.id)}
              initials={getInitials(conv.name)}
              avatarUrl={conv.avatarUrl}
              showAvatar={showContactAvatars}
              notificationBadgeColor={conversationBackground.notificationBadgeColor}
              selectedItemColor={conversationBackground.selectedItemColor}
              onSelect={() => {
                audioControllerRef.current?.invalidate('Gravação cancelada porque a conversa foi alterada.');
                markConversationRead(conv.id, { forceRpc: Number(conv.unreadCount ?? 0) > 0 });
                setSelectedConversation(conv.id);
              }}
            />)
          ) : (
            <div className="flex flex-col items-center justify-center h-48 text-center px-6">
              <MessageCircle className="mb-3 h-10 w-10 text-slate-200 group-data-[theme=dark]:text-slate-700" />
              <p className="text-sm font-medium text-slate-500 group-data-[theme=dark]:text-slate-300">Nenhuma conversa</p>
              <p className="mt-1 text-xs text-slate-400 group-data-[theme=dark]:text-slate-500">Tente outro filtro ou busca</p>
            </div>
          )}
        </div>
      </div>

      {/* ─── Coluna Direita: Chat ─── */}
      <div className={cn(
        'min-h-0 min-w-0 w-full max-w-full flex-col overflow-hidden md:flex md:w-auto md:flex-1',
        selectedConv || newAttendanceOpen || crmHandoffState === 'composer' ? 'flex' : 'hidden',
      )} data-testid="conversation-chat-panel">
        {crmHandoffState === 'composer' && crmIntent && crmCustomerQuery.data?.client ? (
          <div className="flex-1 overflow-auto" data-testid="crm-new-attendance-composer">
            <ActiveAttendancePage
              embedded
              initialPhone={crmIntent.phone}
              initialCrmCustomer={{
                ...crmIntent,
                name: String(crmCustomerQuery.data.client.responsibleName || crmCustomerQuery.data.client.companyName || ''),
                company: String(crmCustomerQuery.data.client.companyName || ''),
                email: String(crmCustomerQuery.data.client.email || ''),
                customerType: crmCustomerQuery.data.client.customerType === 'person' || crmCustomerQuery.data.client.customerType === 'company'
                  ? crmCustomerQuery.data.client.customerType
                  : null,
              }}
              onCancel={cancelCrmHandoff}
              onNavigate={(navigation) => {
                if (navigation?.conversationId) setSelectedConversation(navigation.conversationId);
                setCrmIntent(null);
                setCrmHandoffState('idle');
              }}
            />
          </div>
        ) : newAttendanceOpen ? (
          <div className="flex-1 overflow-auto" data-testid="new-attendance-composer">
            <ActiveAttendancePage
              embedded
              initialPhone={newAttendancePhone}
              onCancel={() => {
                setNewAttendancePhone('');
                setNewAttendanceOpen(false);
              }}
              onNavigate={(navigation) => {
                if (navigation?.conversationId) setSelectedConversation(navigation.conversationId);
                setNewAttendancePhone('');
                setNewAttendanceOpen(false);
                if (navigation?.route === 'erp-clients') {
                  window.dispatchEvent(new CustomEvent('megadesk-navigate', { detail: navigation }));
                }
              }}
            />
          </div>
        ) : selectedConv ? (
          <>
            {/* Header do Chat */}
            <div data-testid="active-conversation-header" className="flex min-w-0 flex-shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b border-slate-200/80 bg-white px-2 py-2 sm:px-4 md:px-6 md:py-3 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-900">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 md:gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSelectedConversation(null);
                    returnToConversationList();
                  }}
                  data-testid="mobile-back-to-conversations"
                  aria-label="Voltar para atendimentos"
                  className="md:hidden flex h-8 w-8 p-0 items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <ChevronLeft className="h-5 w-5" />
                </Button>
                <ContactAvatar
                  avatarUrl={selectedConv.avatarUrl}
                  showAvatar={showContactAvatars}
                  clickable
                  contactName={selectedConv.name}
                  contactSubtitle={selectedConv.company ? `${selectedConv.phone} • ${selectedConv.company}` : selectedConv.phone}
                  initials={getInitials(selectedConv.name)}
                  avatarColor={getAvatarColor(selectedConv.id)}
                  alt={selectedConv.name}
                  className="hidden sm:flex"
                />
                <div className="min-w-0 max-w-[140px] sm:max-w-[200px] md:max-w-none">
                  <div className="flex min-w-0 items-center gap-1.5 md:gap-2">
                    <h3 className="truncate text-sm font-bold text-slate-900 group-data-[theme=dark]:text-slate-100 md:text-base">{selectedConv.name}</h3>
                    {(() => {
                      const channelInfo = getConversationChannelPresentation(selectedConv.provider, selectedConv.channel);
                      if (!channelInfo || channelInfo.tone === "whatsapp") return null;
                      return (
                        <span
                          data-testid="active-conversation-channel-badge"
                          data-channel-tone={channelInfo.tone}
                          className={cn(
                            "hidden flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white sm:inline-flex",
                            channelInfo.tone === "facebook"
                              ? "bg-[#1877F2]"
                              : channelInfo.tone === "instagram"
                                ? "bg-gradient-to-tr from-amber-500 via-pink-600 to-violet-600"
                                : "bg-[#6E0AD6]"
                          )}
                        >
                          <IntegrationPlatformIcon platformId={channelInfo.tone} className="h-3 w-3" />
                          <span>{channelInfo.label}</span>
                        </span>
                      );
                    })()}
                    <span className={cn(
                      'hidden flex-shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium sm:inline',
                      selectedConv.status === 'open' ? 'bg-emerald-100 text-emerald-700 group-data-[theme=dark]:bg-emerald-500/20 group-data-[theme=dark]:text-emerald-300' :
                        selectedConv.status === 'bot' ? 'bg-purple-100 text-purple-700 font-semibold border border-purple-200 group-data-[theme=dark]:bg-purple-500/20 group-data-[theme=dark]:text-purple-200' :
                          'bg-slate-100 text-slate-600 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-300'
                    )}>
                      {selectedConv.status === 'open' ? 'Aberta' : selectedConv.status === 'bot' ? 'Em Atendimento pelo Bot' : 'Fechada'}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">
                    {selectedConv.company ? `${selectedConv.phone} • ${selectedConv.company}` : selectedConv.phone}
                  </p>
                </div>
              </div>
              <div className="flex flex-shrink-0 items-center gap-1 sm:gap-1.5 md:gap-2">
                {(selectedConv.status === 'bot' || selectedConv.status === 'waiting_human' || !selectedConv.assignedUserId) && selectedConv.status !== 'closed' && (
                  <button type="button" onClick={() => claimConversationMutation.mutate({ conversationId: selectedConv.id }, {
                    onSuccess: async (data: any) => {
                      setActiveConvCache((prev: any) => prev && prev.id === selectedConv.id ? {
                        ...prev,
                        status: 'open',
                        assignedUserId: data?.assignedUserId,
                        assignedUserName: data?.assignedUserName,
                      } : prev);
                      selectAttendantScope('mine');
                      setSelectedConversation(selectedConv.id);
                      await Promise.all([
                        utils.conversations.list.invalidate(),
                        utils.conversations.counts.invalidate(),
                        utils.conversations.messages.invalidate(),
                      ]);
                      showToast('Conversa assumida com sucesso!', 'success');
                    },
                    onError: () => showToast('Não foi possível assumir a conversa', 'error'),
                  })} className="inline-flex items-center gap-1 rounded-lg sm:rounded-xl bg-blue-600 px-2 py-1.5 sm:px-3 sm:py-2 text-xs sm:text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shadow-sm shrink-0">
                    <UserCheck className="h-4 w-4" />
                    <span className="hidden sm:inline">Assumir Conversa</span>
                    <span className="sm:hidden">Assumir</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="transfer-conversation-button"
                  onClick={() => setTransferOpen(true)}
                  aria-label="Transferir atendimento"
                  title="Transferir atendimento"
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm transition-colors hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:border-violet-500/40 group-data-[theme=dark]:hover:bg-violet-500/20 group-data-[theme=dark]:hover:text-violet-200 shrink-0"
                >
                  <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => selectedConv.status === 'closed' ? setReopenConfirmOpen(true) : setCloseConfirmOpen(true)}
                  aria-label={selectedConv.status === 'closed' ? 'Reabrir atendimento' : 'Encerrar atendimento'}
                  title={selectedConv.status === 'closed' ? 'Reabrir atendimento' : 'Encerrar atendimento'}
                  className={cn(
                    'inline-flex h-8 w-8 sm:h-9 sm:w-auto items-center justify-center gap-1.5 rounded-lg border p-0 sm:px-3 text-xs font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 sm:text-sm shrink-0',
                    selectedConv.status === 'closed'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-500'
                      : 'border-rose-200 bg-rose-50 text-rose-700 hover:border-rose-300 hover:bg-rose-100 focus-visible:ring-rose-500'
                  )}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{selectedConv.status === 'closed' ? 'Reabrir' : 'Encerrar atendimento'}</span>
                </button>
                <button type="button" aria-expanded={conversationDetailsOpen} aria-controls="conversation-details-panel"
                  aria-label={conversationDetailsOpen ? "Fechar detalhes da conversa" : "Abrir detalhes da conversa"}
                  title={conversationDetailsOpen ? "Fechar detalhes da conversa" : "Abrir detalhes da conversa"}
                  onClick={() => setConversationDetailsOpen(value => !value)}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg sm:rounded-xl text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800 shrink-0">
                  {conversationDetailsOpen ? <ArrowRight className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" /> : <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />}
                </button>
              </div>
            </div>

            {/* Área de Mensagens */}
            <ConversationBackground preference={conversationBackground} className="min-h-0 flex-1 overflow-hidden">
              <div ref={messageScrollRef} onScroll={handleMessageScroll} data-testid="conversation-message-scroll-region" aria-label="Mensagens da conversa" className="h-full space-y-3 overflow-y-auto px-3 py-4 md:px-6">
                {(() => {
                  const msgs: any[] = timelineMessages;
                  const indeterminate: any[] = indeterminateConversationHistory;
                  if (msgs.length === 0 && indeterminate.length === 0) {
                    return (
                      <div className="flex justify-start">
                        <div className="min-w-0 max-w-[85%] md:max-w-xs lg:max-w-md">
                          <div className="bg-white rounded-2xl rounded-tl-sm px-4 py-2.5 shadow-sm border border-slate-100">
                            <p className="text-sm text-slate-800">{selectedConv.lastMessage || 'Conversa iniciada'}</p>
                            <p className="text-xs text-slate-400 mt-1 text-right">{formatTime(selectedConv.timestamp)}</p>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  return <>
                    {msgs.map((msg: any, idx: number) => {
                      if (msg.kind === 'activity') {
                        return <ConversationActivityEvent key={msg.id ?? `activity-${idx}`} event={msg} />;
                      }
                      const isAgent = msg.sender === 'agent' || msg.from === 'agent' || msg.direction === 'outbound' || msg.sender === 'operator' || msg.from === 'operator';
                      return (
                        <ConversationMessageItem
                          key={msg.id ?? msg.clientAttemptId ?? `message-${idx}`}
                          msg={msg}
                          idx={idx}
                          isAgent={isAgent}
                          highlightedMessageId={highlightedMessageId}
                          messageElementRefs={messageElementRefs}
                          jumpToQuotedMessage={jumpToQuotedMessage}
                          conversationBackground={conversationBackground}
                          style={conversationMessageBubbleStyle(isAgent ? "outgoing" : "incoming", conversationBackground)}
                          selectedConvId={selectedConv.id}
                          selectReplyTarget={selectReplyTarget}
                          selectEditTarget={selectEditTarget}
                        />
                      );
                    })}
                    {indeterminate.length > 0 && <section data-testid="conversation-indeterminate-history" aria-label="Histórico anterior sem horário confirmado" className="space-y-3 border-t border-dashed border-slate-300 pt-4">
                      <h3 className="text-center text-xs font-semibold text-slate-500">Histórico anterior sem horário confirmado</h3>
                      {indeterminate.map((item: any, idx: number) => {
                        if (item.kind === 'activity') return <ConversationActivityEvent key={item.id ?? `indeterminate-activity-${idx}`} event={item} />;
                        const isAgent = item.sender === 'agent' || item.from === 'agent' || item.direction === 'outbound';
                        const text = item.text || item.message || '';
                        const type = item.type || 'text';
                        return <div key={item.id ?? `indeterminate-${idx}`} className={`flex ${isAgent ? 'justify-end' : 'justify-start'}`}>
                          <div className={cn("min-w-0 max-w-[85%] rounded-2xl px-4 py-3", isAgent ? "rounded-tr-sm bg-slate-600 text-white" : "rounded-tl-sm border border-slate-200 bg-white text-slate-800")}>
                            {type === 'text' ? <p className="text-sm">{text}</p> : <ConversationMedia conversationId={selectedConv.id} message={item} caption={text} fallback={<span className="text-sm">{text || 'Mídia indisponível'}</span>} />}
                          </div>
                        </div>;
                      })}
                    </section>}
                  </>;
                })()}
              </div>
            </ConversationBackground>

            {/* Input de Mensagem */}
            <div data-testid="conversation-composer" className="max-w-full flex-shrink-0 border-t border-slate-100 bg-white px-3 pt-3 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-900 md:px-6 md:pt-3.5" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
              {composerMode === 'internal_note' && !editTarget && (
                <div
                  data-testid="internal-note-mode-hint"
                  className="mb-2 flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400"
                >
                  <span className="min-w-0 truncate">
                    <strong className="font-medium text-slate-700 dark:text-slate-200 group-data-[theme=dark]:text-slate-200">Nota interna · Apenas equipe</strong>
                    <span className="text-slate-400 dark:text-slate-500 group-data-[theme=dark]:text-slate-500"> · não enviada ao WhatsApp</span>
                  </span>
                  <button
                    type="button"
                    data-testid="composer-mode-message"
                    onClick={() => setComposerMode('message')}
                    className="shrink-0 font-medium text-slate-500 underline-offset-2 transition hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200 group-data-[theme=dark]:text-slate-400 group-data-[theme=dark]:hover:text-slate-200"
                  >
                    Responder cliente
                  </button>
                </div>
              )}
              {/* Indicador de status do WhatsApp */}
              {waConnected === false && composerMode !== 'internal_note' && (
                <div className="mb-3 px-3 py-2 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-xs text-red-700">
                  <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0"></span>
                  <span>WhatsApp desconectado. Vá em <strong>Configurações → WhatsApp</strong> para reconectar.</span>
                </div>
              )}
              {editTarget && (
                <div data-testid="conversation-composer-edit" className="mb-3 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-slate-700 group-data-[theme=dark]:border-blue-500/40 group-data-[theme=dark]:bg-blue-500/15 group-data-[theme=dark]:text-slate-200">
                  <Pencil className="h-4 w-4 shrink-0 text-blue-600 group-data-[theme=dark]:text-blue-300" aria-hidden="true" />
                  <div className="min-w-0 flex-1 border-l-2 border-blue-400 pl-2.5">
                    <p className="truncate text-xs font-bold text-blue-800 group-data-[theme=dark]:text-blue-200">Editando mensagem</p>
                    <p className="truncate text-xs text-slate-600 group-data-[theme=dark]:text-slate-300">{editTarget.previewText}</p>
                  </div>
                  <button
                    type="button"
                    onClick={cancelEditTarget}
                    aria-label="Cancelar edição"
                    title="Cancelar edição (Esc)"
                    className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800 group-data-[theme=dark]:hover:text-slate-100"
                  >
                    Cancelar
                  </button>
                </div>
              )}
              {replyTarget && (
                <div data-testid="conversation-composer-quote" className="mb-3 flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-slate-700 group-data-[theme=dark]:border-violet-500/40 group-data-[theme=dark]:bg-violet-500/15 group-data-[theme=dark]:text-slate-200">
                  <Reply className="h-4 w-4 shrink-0 text-violet-700 group-data-[theme=dark]:text-violet-300" aria-hidden="true" />
                  <div className="min-w-0 flex-1 border-l-2 border-violet-400 pl-2.5">
                    <p className="truncate text-xs font-bold text-violet-800 group-data-[theme=dark]:text-violet-200">Respondendo a {replyAuthor(replyTarget)}</p>
                    <p className="truncate text-xs text-slate-600 group-data-[theme=dark]:text-slate-300">{replyPreview(replyTarget)}</p>
                  </div>
                  <button type="button" onClick={() => setReplyTarget(null)} aria-label="Cancelar resposta" title="Cancelar resposta" className="rounded-full p-1 text-slate-500 hover:bg-white hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 group-data-[theme=dark]:text-slate-400 group-data-[theme=dark]:hover:bg-slate-800 group-data-[theme=dark]:hover:text-slate-100"><X className="h-4 w-4" /></button>
                </div>
              )}
              {attachment && (
                <div
                  data-testid="conversation-composer-attachment"
                  className="mb-3 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 dark:border-slate-700 dark:bg-slate-800/90 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800/90"
                >
                  {attachment.kind === 'image' || attachment.kind === 'sticker' ? <img src={attachment.dataUrl} alt="Prévia" className="h-16 w-16 rounded-lg object-contain" /> : attachment.kind === 'video' ? <Video className="h-8 w-8 text-blue-600 dark:text-blue-400 group-data-[theme=dark]:text-blue-400" /> : attachment.kind === 'audio' ? <Mic className="h-8 w-8 text-blue-600 dark:text-blue-400 group-data-[theme=dark]:text-blue-400" /> : <FileText className="h-8 w-8 text-blue-600 dark:text-blue-400 group-data-[theme=dark]:text-blue-400" />}
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-slate-700 dark:text-slate-100 group-data-[theme=dark]:text-slate-100">{attachment.fileName}</p><p className="text-xs text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">Adicione uma legenda e pressione Enter para enviar</p></div>
                  <button type="button" onClick={() => setAttachment(null)} className="rounded-full p-1 text-slate-500 hover:bg-white dark:text-slate-400 dark:hover:bg-slate-700 group-data-[theme=dark]:text-slate-400 group-data-[theme=dark]:hover:bg-slate-800"><X className="h-4 w-4" /></button>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2 sm:flex-nowrap sm:gap-2.5">
                {composerMode !== 'internal_note' && (
                  <>
                    <input ref={attachmentInputRef} type="file" className="hidden" accept={outboundAttachmentAccept} onChange={(e) => { const file = e.target.files?.[0]; if (file) prepareAttachment(file); e.currentTarget.value = ''; }} />
                    <button type="button" title="Adicionar anexo" disabled={waConnected === false || isSendingMessage || isSavingEdit || Boolean(editTarget) || isAudioBusy || isRecordingAudio} onClick={() => attachmentInputRef.current?.click()} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-slate-200 text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 disabled:opacity-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:border-blue-500/50 group-data-[theme=dark]:hover:bg-blue-500/15 group-data-[theme=dark]:hover:text-blue-300"><Paperclip className="h-5 w-5" /></button>
                    {isRecordingAudio ? (
                      <div className="order-first flex w-full items-center gap-2 sm:order-none sm:w-auto" role="group" aria-label="Controles da gravação de áudio">
                        <button type="button" title="Cancelar gravação" aria-label="Cancelar gravação" onClick={() => finishAudioRecording('cancel')} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-red-200 bg-red-50 text-red-600 transition hover:border-red-300 hover:bg-red-100"><X className="h-5 w-5" /></button>
                        <div className="flex h-11 min-w-20 items-center justify-center gap-2 rounded-2xl border border-red-300 bg-red-50 px-3 text-red-600" role="status" aria-label={`Gravando áudio há ${recordingSeconds} segundos`}><Mic className="h-5 w-5 animate-pulse" /><span className="text-xs font-semibold">{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}</span></div>
                        <button type="button" title="Enviar áudio" aria-label="Enviar áudio" onClick={() => finishAudioRecording('send')} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:opacity-50"><Send className="h-5 w-5" /></button>
                      </div>
                    ) : isAudioBusy ? (
                      <div className="order-first flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-3 text-sm font-medium text-blue-700 sm:order-none sm:w-auto" role="status">
                        <Mic className="h-5 w-5" />
                        {audioRecordingPhase === 'requesting_permission' ? 'Aguardando microfone…' : audioRecordingPhase === 'sending' ? 'Enviando áudio…' : 'Finalizando áudio…'}
                      </div>
                    ) : (
                      <button type="button" title="Gravar áudio" aria-label="Gravar áudio" disabled={waConnected === false || isSendingMessage || isSavingEdit || Boolean(editTarget) || !selectedConversation} onClick={startAudioRecording} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-slate-200 text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 disabled:opacity-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:border-blue-500/50 group-data-[theme=dark]:hover:bg-blue-500/15 group-data-[theme=dark]:hover:text-blue-300"><Mic className="h-5 w-5" /></button>
                    )}
                  </>
                )}
                {!editTarget && !isRecordingAudio && !isAudioBusy && (
                  <button
                    type="button"
                    data-testid="composer-mode-internal-note"
                    aria-pressed={composerMode === 'internal_note'}
                    aria-label={
                      composerMode === 'internal_note'
                        ? 'Desativar nota interna e responder cliente'
                        : 'Alternar para nota interna (apenas equipe)'
                    }
                    title={
                      composerMode === 'internal_note'
                        ? 'Voltar para resposta ao cliente'
                        : 'Nota interna · Apenas equipe (não vai para o WhatsApp)'
                    }
                    onClick={() => {
                      if (composerMode === 'internal_note') {
                        setComposerMode('message');
                      } else {
                        setComposerMode('internal_note');
                        setReplyTarget(null);
                        setAttachment(null);
                      }
                      window.setTimeout(() => messageInputRef.current?.focus(), 0);
                    }}
                    className={cn(
                      'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border transition-colors',
                      composerMode === 'internal_note'
                        ? 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200/80 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 group-data-[theme=dark]:border-slate-600 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:hover:bg-slate-700'
                        : 'border-slate-200 bg-transparent text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-100 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:border-slate-600 group-data-[theme=dark]:hover:bg-slate-800 group-data-[theme=dark]:hover:text-slate-100'
                    )}
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                <div className="relative min-w-0 flex-[1_1_10rem]">
                  {shortcutsPopoverOpen && (
                    <div
                      data-testid="conversation-shortcuts-popover"
                      role="listbox"
                      aria-label="Atalhos de mensagem"
                      className="absolute bottom-full left-0 right-0 z-30 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900"
                    >
                      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-500 group-data-[theme=dark]:text-slate-400">
                        <span>Atalhos de mensagem</span>
                        <span>Enter ou Tab para inserir</span>
                      </div>
                      {matchingShortcuts.length > 0 ? (
                        matchingShortcuts.map((shortcut, index) => {
                          const isHighlighted = index === shortcutHighlightIndex;
                          return (
                            <button
                              key={shortcut.key}
                              type="button"
                              role="option"
                              aria-selected={isHighlighted}
                              data-testid={`shortcut-option-${shortcut.key}`}
                              onMouseDown={(event) => {
                                event.preventDefault();
                                insertSelectedShortcut(shortcut);
                              }}
                              onMouseEnter={() => setShortcutHighlightIndex(index)}
                              className={cn(
                                'flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors',
                                isHighlighted
                                  ? 'bg-blue-50 text-blue-900 dark:bg-blue-950/70 dark:text-blue-100 group-data-[theme=dark]:bg-blue-950/70 group-data-[theme=dark]:text-blue-100'
                                  : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800 group-data-[theme=dark]:text-slate-200 group-data-[theme=dark]:hover:bg-slate-800'
                              )}
                            >
                              <span className="shrink-0 rounded-md bg-blue-100 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 group-data-[theme=dark]:bg-blue-500/20 group-data-[theme=dark]:text-blue-300">
                                /{shortcut.key}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs text-slate-600 dark:text-slate-300 group-data-[theme=dark]:text-slate-300">
                                {shortcut.message}
                              </span>
                            </button>
                          );
                        })
                      ) : (
                        <p className="px-3 py-2 text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">
                          Nenhum atalho encontrado para <code className="font-mono font-semibold">/{activeSlashMatch?.query}</code>.
                        </p>
                      )}
                    </div>
                  )}
                  <textarea
                    ref={messageInputRef}
                    rows={1}
                    data-testid="conversation-message-input"
                    placeholder={
                      composerMode === 'internal_note'
                        ? 'Nota interna para a equipe (não vai para o WhatsApp)...'
                        : waConnected === false
                          ? 'WhatsApp desconectado...'
                          : editTarget
                            ? 'Edite sua mensagem e pressione Enter para salvar...'
                            : 'Digite sua mensagem (Shift+Enter quebra linha) ou / para atalhos...'
                    }
                    value={messageInput}
                    disabled={(composerMode !== 'internal_note' && waConnected === false) || isAudioBusy || isRecordingAudio || isSavingEdit || isSavingInternalNote}
                    onChange={(e) => setMessageInput(e.target.value)}
                    onPaste={(e) => { if (editTarget || composerMode === 'internal_note') return; const file = Array.from(e.clipboardData.files).find(item => item.type.startsWith('image/')); if (file) { e.preventDefault(); prepareAttachment(file); } }}
                    onKeyDown={async (e) => {
                      const action = resolveComposerKeyAction({
                        key: e.key,
                        shiftKey: e.shiftKey,
                        isComposing: e.nativeEvent.isComposing,
                        shortcutsPopoverOpen,
                        hasMatchingShortcuts: matchingShortcuts.length > 0,
                        isEditing: Boolean(editTarget),
                      });

                      if (action === 'insert_newline') {
                        e.preventDefault();
                        e.stopPropagation();
                        const target = e.currentTarget;
                        const { nextText, nextCursorPosition } = insertComposerLineBreak(
                          messageInput,
                          target.selectionStart,
                          target.selectionEnd
                        );
                        setMessageInput(nextText);
                        window.requestAnimationFrame(() => {
                          const el = messageInputRef.current;
                          if (el) {
                            el.setSelectionRange(nextCursorPosition, nextCursorPosition);
                            el.scrollTop = el.scrollHeight;
                          }
                        });
                        return;
                      }

                      if (action === 'shortcut_next') {
                        e.preventDefault();
                        setShortcutHighlightIndex((prev) => (prev + 1) % matchingShortcuts.length);
                        return;
                      }
                      if (action === 'shortcut_prev') {
                        e.preventDefault();
                        setShortcutHighlightIndex((prev) => (prev - 1 + matchingShortcuts.length) % matchingShortcuts.length);
                        return;
                      }
                      if (action === 'shortcut_apply') {
                        e.preventDefault();
                        const chosen = matchingShortcuts[shortcutHighlightIndex] ?? matchingShortcuts[0];
                        if (chosen) insertSelectedShortcut(chosen);
                        return;
                      }
                      if (action === 'shortcut_dismiss') {
                        e.preventDefault();
                        setDismissedShortcutToken(activeSlashToken);
                        return;
                      }
                      if (action === 'cancel_edit') {
                        e.preventDefault();
                        cancelEditTarget();
                        return;
                      }
                      if (action === 'submit') {
                        e.preventDefault();
                        if (editTarget) {
                          await submitEditedMessage();
                        } else if (composerMode === 'internal_note') {
                          await saveInternalNote();
                        } else {
                          await sendCurrentMessage();
                        }
                      }
                    }}
                    className={cn(
                      'block min-h-[44px] max-h-36 w-full resize-none rounded-2xl border bg-slate-50 px-4 py-[11px] text-sm leading-5 transition-colors placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:placeholder:text-slate-500 group-data-[theme=dark]:focus:bg-slate-800',
                      composerMode === 'internal_note'
                        ? 'border-slate-300 bg-slate-100/75 text-slate-800 focus:border-slate-400 focus:bg-white focus:ring-slate-400/60 dark:border-slate-600 dark:bg-slate-800/90 dark:text-slate-100 dark:focus:bg-slate-800 dark:focus:ring-slate-500/60 group-data-[theme=dark]:border-slate-600 group-data-[theme=dark]:bg-slate-800/90 group-data-[theme=dark]:focus:bg-slate-800 group-data-[theme=dark]:focus:ring-slate-500/60'
                        : waConnected === false
                          ? 'border-red-200 bg-red-50 cursor-not-allowed opacity-60 focus:ring-blue-500 group-data-[theme=dark]:border-red-500/40 group-data-[theme=dark]:bg-red-500/15'
                          : editTarget
                            ? 'border-blue-400 ring-1 ring-blue-300 focus:ring-blue-500 group-data-[theme=dark]:border-blue-500 group-data-[theme=dark]:ring-blue-500/40'
                            : 'border-slate-200 focus:ring-blue-500 group-data-[theme=dark]:border-slate-700'
                    )}
                  />
                </div>
                <button
                  data-testid={composerMode === 'internal_note' ? 'save-internal-note-button' : 'send-message-button'}
                  disabled={
                    composerMode === 'internal_note'
                      ? isSavingInternalNote || !messageInput.trim()
                      : waConnected === false || isSendingMessage || isSavingEdit || isAudioBusy || isRecordingAudio || (!messageInput.trim() && !attachment)
                  }
                  onClick={() => {
                    if (editTarget) {
                      void submitEditedMessage();
                    } else if (composerMode === 'internal_note') {
                      void saveInternalNote();
                    } else {
                      void sendCurrentMessage();
                    }
                  }}
                  aria-label={editTarget ? "Salvar edição" : composerMode === 'internal_note' ? "Salvar nota interna" : "Enviar mensagem"}
                  title={editTarget ? "Salvar edição" : composerMode === 'internal_note' ? "Salvar nota interna (somente equipe)" : "Enviar mensagem"}
                  className={cn(
                    'w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-200 flex-shrink-0 disabled:opacity-50',
                    composerMode === 'internal_note'
                      ? 'bg-slate-800 text-white hover:bg-slate-700 hover:shadow-md dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white group-data-[theme=dark]:bg-slate-200 group-data-[theme=dark]:text-slate-900 group-data-[theme=dark]:hover:bg-white'
                      : waConnected === false
                        ? 'bg-slate-300 text-white cursor-not-allowed'
                        : editTarget
                          ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white hover:shadow-lg hover:scale-105'
                          : 'bg-gradient-to-br from-blue-500 to-violet-600 text-white hover:shadow-lg hover:scale-105'
                  )}
                >
                  {isSavingEdit || isSavingInternalNote ? <Loader2 className="w-4 h-4 animate-spin" /> : editTarget || composerMode === 'internal_note' ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex items-center justify-between mt-2 ml-1">
                <p className="text-xs text-slate-400 group-data-[theme=dark]:text-slate-500">
                  {composerMode === 'internal_note' ? 'Registrando nota interna como ' : 'Enviando como '}
                  <span className="font-medium text-slate-600 group-data-[theme=dark]:text-slate-300">{userName}</span>
                </p>
                <div className="flex items-center gap-1.5">
                  <span className={cn('w-2 h-2 rounded-full', waConnected === null ? 'bg-yellow-400' : waConnected ? 'bg-green-400' : 'bg-red-500')}></span>
                  <span className="text-xs text-slate-400 group-data-[theme=dark]:text-slate-500">{waConnected === null ? 'Verificando...' : waConnected ? 'WhatsApp conectado' : 'WhatsApp desconectado'}</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div data-testid="attendance-empty-state" className="flex flex-1 flex-col items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 group-data-[theme=dark]:from-slate-950 group-data-[theme=dark]:to-slate-900">
            <div className="text-center">
              <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-blue-100 to-violet-100 group-data-[theme=dark]:from-blue-500/20 group-data-[theme=dark]:to-violet-500/20">
                <MessageCircle className="w-10 h-10 text-blue-400" />
              </div>
              <h3 className="mb-2 text-xl font-bold text-slate-700 group-data-[theme=dark]:text-slate-100">Selecione uma conversa</h3>
              <p className="max-w-xs text-sm text-slate-400 group-data-[theme=dark]:text-slate-500">Escolha uma conversa da lista à esquerda para começar a atender</p>
            </div>
          </div>
        )}
      </div>

      {selectedConv && <ConversationDetailsPanel
        conversation={selectedConv}
        open={conversationDetailsOpen}
        canManageClients={!!sessionData && canAccessErpClients(sessionData)}
        showContactAvatars={showContactAvatars}
        onClose={() => setConversationDetailsOpen(false)}
        onContactUpdated={({ displayName, companyText }) => setConversations(current => current.map(item => item.contactId === selectedConv.contactId ? { ...item, name: displayName, companyText } : item))}
        onCrmLinked={({ crmClientId, companyName, crmClientStatus }) => setConversations(current => current.map(item => item.contactId === selectedConv.contactId ? { ...item, crmClientId, companyName: companyName ?? null, ...(crmClientStatus !== undefined ? { crmClientStatus } : {}) } : item))}
        onToast={showToast}
        onAssumeConversation={convId => {
          selectInboxView('open');
          selectAttendantScope('all');
          setSelectedConversation(convId);
        }}
        onOpenConversation={(convId, status) => {
          const norm = String(status || '').trim().toLowerCase();
          selectInboxView(norm === 'closed' ? 'closed' : norm === 'bot' || norm === 'waiting_human' ? 'bot' : 'open');
          selectAttendantScope('all');
          setSearchTerm('');
          setSelectedConversation(convId);
        }}
        onNavigate={(route, detail) => window.dispatchEvent(new CustomEvent('megadesk-navigate', { detail: { route, ...detail } }))}
      />}

      {transferOpen && selectedConv && (
        <div data-testid="transfer-conversation-dialog" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 p-4" role="dialog" aria-modal="true" aria-labelledby="transfer-conversation-title" onMouseDown={(event) => {
          if (event.currentTarget === event.target) setTransferOpen(false);
        }}>
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-xl group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:shadow-black/40 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="min-w-0"><h3 id="transfer-conversation-title" className="font-semibold text-slate-900 group-data-[theme=dark]:text-slate-100">Transferir conversa</h3>{transferConversationMutation.isPending && <span role="status" className="mt-0.5 block text-xs text-violet-700 group-data-[theme=dark]:text-violet-300">Transferindo atendimento…</span>}</div>
              <button type="button" onClick={() => setTransferOpen(false)} disabled={transferConversationMutation.isPending} aria-label="Fechar transferência" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:cursor-not-allowed disabled:opacity-50 group-data-[theme=dark]:text-slate-400 group-data-[theme=dark]:hover:bg-slate-800"><X className="h-4 w-4" /></button>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
              {(activeUsersData ?? []).map((user) => (
                <button key={user.id} type="button" data-testid="transfer-user-option" data-current={user.id === selectedConv.assignedUserId ? 'true' : 'false'} disabled={transferConversationMutation.isPending} onClick={() => transferConversationMutation.mutate({
                  conversationId: selectedConv.id,
                  targetUserId: user.id,
                  expectedAssignedUserId: selectedConv.assignedUserId ?? null,
                }, {
                  onSuccess: async () => {
                    setTransferOpen(false);
                    await Promise.all([utils.conversations.list.invalidate(), utils.conversations.counts.invalidate()]);
                    showToast('Conversa transferida com sucesso!', 'success');
                  },
                  onError: () => showToast('Não foi possível transferir a conversa', 'error'),
                })} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:cursor-not-allowed disabled:opacity-50 group-data-[theme=dark]:hover:bg-violet-500/20">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 group-data-[theme=dark]:bg-violet-500/20 group-data-[theme=dark]:text-violet-200">{getInitials(user.name)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 group-data-[theme=dark]:text-slate-200">{user.name}</span>
                  {user.id === selectedConv.assignedUserId && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-300">Atual</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação - Encerrar Conversa - Simplificado */}
      {closeConfirmOpen && (
        <div className="fixed inset-0 flex items-center justify-center z-50 pointer-events-none">
          <div className="w-80 rounded-lg bg-white p-4 shadow-lg pointer-events-auto group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:shadow-black/40">
            <p className="mb-4 text-center font-semibold text-slate-900 group-data-[theme=dark]:text-slate-100">Encerrar conversa?</p>
            <div className="flex gap-2">
              <button
                onClick={() => setCloseConfirmOpen(false)}
                className="flex-1 rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-200 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:hover:bg-slate-700"
              >
                Não
              </button>
              <button
                onClick={handleCloseConversation}
                className="flex-1 px-3 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors font-medium text-sm"
              >
                Sim
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação - Reabrir Conversa - Simplificado */}
      {reopenConfirmOpen && (
        <div className="fixed inset-0 flex items-center justify-center z-50 pointer-events-none">
          <div className="w-80 rounded-lg bg-white p-4 shadow-lg pointer-events-auto group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:shadow-black/40">
            <p className="mb-4 text-center font-semibold text-slate-900 group-data-[theme=dark]:text-slate-100">Reabrir conversa?</p>
            <div className="flex gap-2">
              <button
                onClick={() => setReopenConfirmOpen(false)}
                className="flex-1 rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-200 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:hover:bg-slate-700"
              >
                Não
              </button>
              <button
                onClick={handleReopenConversation}
                className="flex-1 px-3 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors font-medium text-sm"
              >
                Sim
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className={cn(
          'fixed bottom-4 right-4 px-4 py-3 rounded-lg shadow-lg text-white font-medium transition-all duration-300 z-50',
          toastMessage.type === 'success' ? 'bg-green-500' : 'bg-red-500'
        )}>
          {toastMessage.message}
        </div>
      )}
    </div>
  );
}

type TicketActivity = {
  id: string;
  date: number; // timestamp em millisegundos
  description: string;
  attendant: string;
  actionType?: string;
};

// Tipo Ticket já definido acima

const DEFAULT_RESTAURANT_STAGES = [
  { name: "Novo Pedido", color: "#3b82f6" },
  { name: "Em Preparo", color: "#f59e0b" },
  { name: "Pronto p/ Motoboy", color: "#8b5cf6" },
  { name: "Em Rota com Motoboy", color: "#0ea5e9" },
  { name: "Entregue", color: "#10b981" },
] as const;

const RESTAURANT_STAGE_NAME_SET = new Set(
  DEFAULT_RESTAURANT_STAGES.map((stage) => stage.name.toLowerCase()),
);

const STANDARD_STATUS_NAME_SET = new Set([
  "aberto",
  "abertos",
  "em progresso",
  "aguardando",
  "fechado",
  "fechados",
]);

export function TicketsPage({
  onOpenMobileMenu,
  onNavigateToClient,
  nicheProfile,
  enabledModules,
  ticketMode,
}: {
  onOpenMobileMenu?: () => void;
  onNavigateToClient?: (crmClientId: string) => void;
  nicheProfile?: string;
  enabledModules?: unknown;
  ticketMode?: TicketMode;
}) {
  // Sessão MegaDesk para obter clientId
  const sessionData = React.useMemo(() => {
    try { return JSON.parse(localStorage.getItem(MEGADESK_SESSION_KEY) || 'null'); } catch { return null; }
  }, []);
  const clientId: string = sessionData?.clientId ?? '';
  const resolvedNiche = nicheProfile ?? sessionData?.nicheProfile ?? 'personalizado';
  const resolvedModules = enabledModules ?? sessionData?.enabledModules;
  const activeTicketMode: TicketMode = ticketMode
    ? ticketMode
    : hasRestaurantTicketsFeature(resolvedNiche, resolvedModules) &&
        !(resolvedModules != null && isModuleEnabled(resolvedModules, 'chamados'))
      ? 'restaurant'
      : 'standard';
  const isRestaurantNiche = activeTicketMode === 'restaurant';
  const isAdminUser = sessionData?.role === 'admin' || sessionData?.userRole === 'admin';
  const [searchTerm, setSearchTerm] = React.useState('');
  const [selectedFilter, setSelectedFilter] = React.useState<string>('total');
  const [chamadoFilter, setChamadoFilter] = React.useState<'all' | 'mine'>('all');
  const [ticketSort, setTicketSort] = React.useState<{ key: TicketSortKey; direction: TicketSortDirection }>({ key: 'createdAt', direction: 'desc' });
  const [selectedChamado, setSelectedChamado] = React.useState<any | null>(null);
  const [showForwardCard, setShowForwardCard] = React.useState(false);
  const [forwardAttendant, setForwardAttendant] = React.useState<string>('');
  const [forwardObservations, setForwardObservations] = React.useState<string>('');
  const [clientUsers, setClientUsers] = React.useState<ClientUser[]>([]);
  const [showManageCollaboratorsCard, setShowManageCollaboratorsCard] = React.useState(false);
  const [selectedCollaborators, setSelectedCollaborators] = React.useState<Array<{ userId: string; userName: string }>>([]);
  const [isEditingCollaborators, setIsEditingCollaborators] = React.useState(false);
  const [showRegisterActivityModal, setShowRegisterActivityModal] = React.useState(false);
  const [activityDescription, setActivityDescription] = React.useState('');
  const [showAttachmentsModal, setShowAttachmentsModal] = React.useState(false);
  const [ticketAttachmentFile, setTicketAttachmentFile] = React.useState<File | null>(null);
  const ticketAttachmentAttemptIdRef = React.useRef<string | null>(null);
  const [showCloseModal, setShowCloseModal] = React.useState(false);
  const [closeResolution, setCloseResolution] = React.useState('');
  const [pendingStatusChange, setPendingStatusChange] = React.useState<{
    nextStatus?: 'open' | 'in_progress' | 'waiting' | 'closed';
    nextStageLabel?: string;
    fromLabel: string;
    toLabel: string;
  } | null>(null);
  const [editDeliveryItems, setEditDeliveryItems] = React.useState<SelectedDeliveryItem[]>([]);
  const [editDeliveryFee, setEditDeliveryFee] = React.useState<string>('0');
  const [editDeliveryPayment, setEditDeliveryPayment] = React.useState<string>('Pix');
  const [showEditCard, setShowEditCard] = React.useState(false);
  const [editForm, setEditForm] = React.useState<{
    customerId: string;
    title: string;
    observations: string;
    priority: 'media' | 'baixa' | 'alta' | 'critica';
  }>({
    customerId: '',
    title: '',
    observations: '',
    priority: 'media',
  });

  const [toastMessage, setToastMessage] = React.useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [showNewChamadoModal, setShowNewChamadoModal] = React.useState(false);
  const [newChamadoForm, setNewChamadoForm] = React.useState<{
    customerId: string;
    title: string;
    observations: string;
    priority: 'media' | 'baixa' | 'alta' | 'critica';
  }>({
    customerId: '',
    title: '',
    observations: '',
    priority: 'media',
  });
  const [newDeliveryItems, setNewDeliveryItems] = React.useState<SelectedDeliveryItem[]>([]);
  const [newDeliveryForm, setNewDeliveryForm] = React.useState<{
    orderSource: 'site' | 'whatsapp' | 'manual';
    deliveryFee: string;
    paymentMethod: string;
    customPaymentMethod: string;
    deliveryAddress: string;
    addressType: 'pessoalmente' | 'casa' | 'apartamento' | 'comercial' | 'outro';
    addressComplement: string;
  }>({
    orderSource: 'manual',
    deliveryFee: '0',
    paymentMethod: 'Pix',
    customPaymentMethod: '',
    deliveryAddress: '',
    addressType: 'casa',
    addressComplement: '',
  });
  const [showQuickCustomerForm, setShowQuickCustomerForm] = React.useState(false);
  const [quickCustomerName, setQuickCustomerName] = React.useState('');
  const [quickCustomerPhone, setQuickCustomerPhone] = React.useState('');
  const [quickCustomerError, setQuickCustomerError] = React.useState('');
  const [validationErrors, setValidationErrors] = React.useState<ValidationError[]>([]);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  // Estado do autocomplete canônico de clientes do ERP.
  const [customerSearch, setCustomerSearch] = React.useState('');
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = React.useState('');
  const [selectedCrmCustomer, setSelectedCrmCustomer] = React.useState<any | null>(null);
  const [showCustomerDropdown, setShowCustomerDropdown] = React.useState(false);
  const [editCustomerSearch, setEditCustomerSearch] = React.useState('');
  const [debouncedEditCustomerSearch, setDebouncedEditCustomerSearch] = React.useState('');
  const [selectedEditCrmCustomer, setSelectedEditCrmCustomer] = React.useState<any | null>(null);
  const [showEditCustomerDropdown, setShowEditCustomerDropdown] = React.useState(false);
  const [editCustomerError, setEditCustomerError] = React.useState('');

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedCustomerSearch(customerSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [customerSearch]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedEditCustomerSearch(editCustomerSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [editCustomerSearch]);

  React.useEffect(() => {
    const raw = sessionStorage.getItem("MEGADESK_TICKET_INTENT");
    if (!raw) return;
    sessionStorage.removeItem("MEGADESK_TICKET_INTENT");
    try {
      const intent = JSON.parse(raw);
      if (intent.mode !== "create" || !intent.crmClientId) return;
      setSelectedCrmCustomer({ id: intent.crmClientId, name: intent.companyName || intent.contactName || "" });
      setCustomerSearch(intent.companyName || intent.contactName || "");
      setNewChamadoForm(current => ({ ...current, customerId: intent.crmClientId }));
      setShowNewChamadoModal(true);
    } catch { /* intenção inválida é ignorada */ }
  }, []);

  const selectedStageFilter = selectedFilter.startsWith('stage:') ? selectedFilter.slice(6) : undefined;
  const selectedCanonicalStatus = selectedStageFilter
    ? undefined
    : (selectedFilter as 'total' | 'open' | 'in_progress' | 'waiting' | 'closed');

  // Queries tRPC
  const chamadosQuery = trpc.chamados.list.useQuery(
    {
      status: selectedCanonicalStatus,
      stageLabel: selectedStageFilter,
      ticketMode: activeTicketMode,
      limit: pageSize,
      offset: (currentPage - 1) * pageSize,
      scope: chamadoFilter,
      search: searchTerm || undefined,
      sortBy: ticketSort.key,
      sortDirection: ticketSort.direction,
    },
    { enabled: !!clientId }
  );
  const chamadoDetailQuery = trpc.chamados.getDetail.useQuery(
    { chamadoId: selectedChamado?.id || '' },
    { enabled: !!selectedChamado?.id },
  );
  // Calcular total de páginas
  const totalChamados = chamadosQuery.data?.total || 0;
  const totalPages = Math.ceil(totalChamados / pageSize);

  const utils = trpc.useUtils();

  // Abrir exatamente o ticket/pedido clicado na Central de Notificações (com fallback seguro)
  React.useEffect(() => {
    if (!clientId) return;
    let targetTicketId: string | null = null;
    try {
      targetTicketId =
        sessionStorage.getItem(NOTIFICATION_TICKET_INTENT_KEY) ||
        new URLSearchParams(window.location.search).get("ticketId");
      if (sessionStorage.getItem(NOTIFICATION_TICKET_INTENT_KEY)) {
        sessionStorage.removeItem(NOTIFICATION_TICKET_INTENT_KEY);
      }
    } catch {
      targetTicketId = null;
    }
    if (!targetTicketId) return;
    let cancelled = false;
    void utils.chamados.getDetail
      .fetch({ chamadoId: targetTicketId })
      .then((detail: any) => {
        if (cancelled) return;
        if (detail?.id) {
          setSelectedChamado(detail);
        } else {
          setToastMessage({ message: "Chamado de origem não encontrado ou já removido.", type: "error" });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setToastMessage({ message: "Chamado de origem não encontrado ou já removido.", type: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, utils.chamados.getDetail]);
  const updateChamadoMutation = trpc.chamados.update.useMutation();
  const updateDeliveryStageMutation = trpc.delivery.updateStage.useMutation();
  const updateDeliveryOrderDetailsMutation = trpc.delivery.updateOrderDetails.useMutation();
  const selectedTicketDeliveryQuery = trpc.delivery.getByTicket.useQuery(
    { ticketId: selectedChamado?.id || '' },
    { enabled: isRestaurantNiche && !!selectedChamado?.id && showEditCard, refetchOnWindowFocus: false }
  );
  const addActivityMutation = trpc.chamados.addActivity.useMutation();
  const editActivityMutation = trpc.chamados.editActivity.useMutation();
  const createChamadoMutation = trpc.chamados.create.useMutation();
  const createQuickCustomerMutation = trpc.crm.create.useMutation();
  const customerSearchQuery = trpc.chamados.searchCustomers.useQuery(
    { query: debouncedCustomerSearch.length >= 2 ? debouncedCustomerSearch : "__" },
    {
      enabled: showNewChamadoModal && !selectedCrmCustomer && debouncedCustomerSearch.length >= 2,
      refetchOnWindowFocus: false,
      staleTime: 0,
    },
  );
  const editCustomerSearchQuery = trpc.chamados.searchCustomers.useQuery(
    { query: debouncedEditCustomerSearch.length >= 2 ? debouncedEditCustomerSearch : "__" },
    {
      enabled: showEditCard && !selectedEditCrmCustomer && debouncedEditCustomerSearch.length >= 2,
      refetchOnWindowFocus: false,
      staleTime: 0,
    },
  );
  const updateCollaboratorsMutation = trpc.chamados.updateCollaborators.useMutation();
  const registerActivityMutation = trpc.chamados.registerActivity.useMutation();
  const uploadAttachmentMutation = trpc.chamados.uploadAttachment.useMutation();
  // Carregar usuários do cliente ao abrir o card de encaminhamento
  const getClientUsersQuery = trpc.megadesk.getClientUsers.useQuery(
    {},
    { enabled: (showForwardCard || showManageCollaboratorsCard) && !!selectedChamado }
  );

  // Carregar colaboradores do chamado
  const getCollaboratorsQuery = trpc.chamados.getCollaborators.useQuery(
    { chamadoId: selectedChamado?.id || '' },
    { enabled: !!selectedChamado }
  );

  // Carregar contadores de status
  const statusCountsQuery = trpc.chamados.getStatusCounts.useQuery(
    { scope: chamadoFilter, ticketMode: activeTicketMode },
    { enabled: !!clientId }
  );
  // Status personalizados do cliente
  const customStatusesQuery = trpc.megadeskSettings.listTicketStatuses.useQuery(
    { clientId, userRole: sessionData?.userRole ?? 'viewer' },
    { enabled: !!clientId }
  );
  const customStatuses = customStatusesQuery.data ?? [];

  // Sempre retornar à primeira página quando o conjunto consultado muda.
  React.useEffect(() => {
    setCurrentPage(1);
  }, [selectedFilter, chamadoFilter, searchTerm, ticketSort]);

  React.useEffect(() => {
    if ((showForwardCard || showManageCollaboratorsCard) && selectedChamado && getClientUsersQuery.data) {
      setClientUsers(getClientUsersQuery.data || []);
    }
  }, [showForwardCard, showManageCollaboratorsCard, selectedChamado, getClientUsersQuery.data]);

  React.useEffect(() => {
    if (getCollaboratorsQuery.data && !isEditingCollaborators) {
      setSelectedCollaborators(getCollaboratorsQuery.data.collaborators || []);
    }
  }, [getCollaboratorsQuery.data, isEditingCollaborators]);

  React.useEffect(() => {
    const detail = chamadoDetailQuery.data?.chamado;
    if (!detail) return;
    setSelectedChamado((current: any) => current?.id === detail.id ? { ...current, ...detail } : current);
  }, [chamadoDetailQuery.data]);

  React.useEffect(() => {
    if (showManageCollaboratorsCard && selectedChamado && getCollaboratorsQuery.data) {
      setSelectedCollaborators(getCollaboratorsQuery.data.collaborators || []);
      setIsEditingCollaborators(true);
    }
  }, [showManageCollaboratorsCard, selectedChamado, getCollaboratorsQuery.data]);

  React.useEffect(() => {
    if (showEditCard && selectedChamado) {
      const customer = selectedChamado.customer;
      const customerId = customer?.id || selectedChamado.customerId || '';
      const customerName = customer?.name || selectedChamado.customerName || selectedChamado.company || '';
      setEditForm({
        customerId,
        title: selectedChamado.title || '',
        observations: selectedChamado.observations || '',
        priority: selectedChamado.priority || 'media',
      });
      setSelectedEditCrmCustomer(customerId ? {
        id: customerId,
        name: customerName,
        document: customer?.document || selectedChamado.customerCNPJ || null,
        phone: customer?.phone || selectedChamado.customerPhone || null,
        email: customer?.email || selectedChamado.customerEmail || null,
        type: customer?.type || null,
      } : null);
      setEditCustomerSearch(customerName);
      setEditCustomerError('');
      setShowEditCustomerDropdown(false);
    }
  }, [showEditCard, selectedChamado]);

  React.useEffect(() => {
    const order = selectedTicketDeliveryQuery.data?.order;
    if (showEditCard && order) {
      setEditDeliveryItems(
        (order.items ?? []).map((it: any) => ({
          productPublicId: String(it.productPublicId || it.name),
          name: String(it.name),
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unitPrice || 0),
        }))
      );
      setEditDeliveryFee(String(order.deliveryFee ?? 0));
      setEditDeliveryPayment(String(order.paymentMethod || 'Pix'));
    } else if (showEditCard && !order) {
      setEditDeliveryItems([]);
      setEditDeliveryFee('0');
      setEditDeliveryPayment('Pix');
    }
  }, [showEditCard, selectedTicketDeliveryQuery.data]);

  const showToast = (message: string, type: 'success' | 'error') => {
    setToastMessage({ message, type });
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleUpdateCollaborators = async () => {
    if (!selectedChamado) {
      showToast('Nenhum chamado selecionado', 'error');
      return;
    }

    try {
      const result = await updateCollaboratorsMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        collaborators: selectedCollaborators,
      });
      const collaborators = result.chamado.collaborators || [];

      // The mutation returns the tenant-scoped canonical collaborators. Keep the
      // detail panel and toolbar in sync immediately, before any cache refetch.
      setSelectedCollaborators(collaborators);
      setSelectedChamado((current: any) => current?.id === selectedChamado.id
        ? { ...current, collaborators }
        : current,
      );

      showToast('Colaboradores atualizados com sucesso', 'success');
      setShowManageCollaboratorsCard(false);
      setIsEditingCollaborators(false);
      await Promise.all([
        utils.chamados.getCollaborators.invalidate({ chamadoId: selectedChamado.id }),
        utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id }),
        utils.chamados.list.invalidate(),
      ]);
    } catch (error) {
      showToast('Erro ao atualizar colaboradores', 'error');
      console.error('Error updating collaborators:', error);
    }
  };

  const toggleCollaborator = (userId: string, userName: string) => {
    setSelectedCollaborators(prev => {
      const isSelected = prev.some(c => c.userId === userId);
      if (isSelected) {
        return prev.filter(c => c.userId !== userId);
      } else {
        return [...prev, { userId, userName }];
      }
    });
  };

  const handleForwardChamado = async () => {
    if (!selectedChamado || !forwardAttendant) {
      showToast('Selecione um atendente', 'error');
      return;
    }

    // Obter o nome do atendente
    const attendantName = clientUsers.find(u => u.userId === forwardAttendant)?.name || forwardAttendant;
    const oldAssignedTo = selectedChamado.assignedTo;

    // Atualizacao otimista - fecha card e atualiza imediatamente
    setShowForwardCard(false);
    setForwardAttendant('');
    setForwardObservations('');
    showToast('Chamado encaminhado!', 'success');

    // Atualizar o chamado selecionado
    setSelectedChamado({
      ...selectedChamado,
      assignedTo: attendantName,
      assignedToUserId: forwardAttendant,
    });

    // Enviar para backend em background
    try {
      // Atualizar o chamado com o novo atendente
      const result = await updateChamadoMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        assignedToUserId: forwardAttendant,
        forwardObservation: forwardObservations.trim() || undefined,
      });
      setSelectedChamado(result.chamado);

      // Adicionar atividade se houver observações
      if (false && forwardObservations.trim()) {
        await addActivityMutation.mutateAsync({
          chamadoId: selectedChamado.id,
          description: `Encaminhado para ${attendantName}. Observação: ${forwardObservations}`,
          attendant: sessionData?.userName || 'Atendente',
        });
      }

      // Invalidar cache e refetch
      await utils.chamados.list.invalidate();
      await chamadosQuery.refetch();
    } catch (error) {
      console.error('Erro ao encaminhar chamado:', error);
      showToast('Erro ao sincronizar encaminhamento', 'error');
      // Reverter para atendente anterior se falhar
      setSelectedChamado({
        ...selectedChamado,
        assignedTo: oldAssignedTo,
        assignedToUserId: selectedChamado.assignedToUserId,
      });
    }
  };

  const handleRegisterActivity = async () => {
    if (!selectedChamado || !activityDescription.trim()) {
      showToast('Preencha a descricao da atividade', 'error');
      return;
    }

    // Atualizacao otimista - fecha modal e limpa estados imediatamente
    const newActivity = {
      id: `activity-${Date.now()}`,
      date: Date.now(),
      description: activityDescription.trim(),
      attendant: sessionData?.userName || 'Atendente',
      actionType: 'manual_activity',
    };

    setShowRegisterActivityModal(false);
    setActivityDescription('');
    showToast('Atividade registrada!', 'success');

    // Atualizar localmente a lista de atividades
    if (selectedChamado.activities) {
      setSelectedChamado({
        ...selectedChamado,
        activities: [...selectedChamado.activities, newActivity],
      });
    }

    // Enviar para backend em background
    try {
      const result = await registerActivityMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        description: activityDescription.trim(),
      });
      if (result.chamado) setSelectedChamado(result.chamado);

      // Recarregar para sincronizar com servidor
      const updatedChamado = await chamadosQuery.refetch();
      if (updatedChamado.data?.chamados) {
        const updated = updatedChamado.data.chamados.find((c: any) => c.id === selectedChamado.id);
        if (updated) {
          setSelectedChamado(updated);
        }
      }

      // Invalidar cache
      await utils.chamados.list.invalidate();
    } catch (error) {
      console.error('Erro ao registrar atividade:', error);
      showToast('Erro ao sincronizar atividade', 'error');
      // Recarregar para reverter mudanca
      const reloadChamado = await chamadosQuery.refetch();
      if (reloadChamado.data?.chamados) {
        const updated = reloadChamado.data.chamados.find((c: any) => c.id === selectedChamado.id);
        if (updated) {
          setSelectedChamado(updated);
        }
      }
    }
  };

  const requestStatusChange = (newStatus: 'open' | 'in_progress' | 'waiting' | 'closed') => {
    if (!selectedChamado || newStatus === selectedChamado.status) return;
    const fromLabel = resolveTicketDisplayStatus(selectedChamado).label;
    const toLabel = getStatusLabel(newStatus);
    setPendingStatusChange({ nextStatus: newStatus, fromLabel, toLabel });
  };

  const requestRestaurantStageChange = (stageLabel: string) => {
    if (!selectedChamado) return;
    const fromLabel = resolveTicketDisplayStatus(selectedChamado).label;
    if (fromLabel.toLowerCase() === stageLabel.trim().toLowerCase()) return;
    setPendingStatusChange({ nextStageLabel: stageLabel, fromLabel, toLabel: stageLabel });
  };

  const handleOpenCustomerProfile = () => {
    if (!detailCustomer.id) return;
    if (onNavigateToClient) {
      onNavigateToClient(detailCustomer.id);
      return;
    }
    window.dispatchEvent(
      new CustomEvent("megadesk:navigate", {
        detail: { route: "crm-clients", crmClientId: detailCustomer.id },
      })
    );
  };

  const handleUpdateStatus = async (newStatus: 'open' | 'in_progress' | 'waiting' | 'closed') => {
    if (!selectedChamado) return;

    // Atualizacao otimista - atualiza status imediatamente
    const previousChamado = selectedChamado;
    setSelectedChamado({
      ...selectedChamado,
      status: newStatus,
      ...(isRestaurantNiche && newStatus === 'closed'
        ? { deliveryStageLabel: 'Entregue', deliveryStatus: 'delivered' }
        : {}),
    });
    showToast('Status atualizado!', 'success');

    // Enviar para backend em background
    try {
      const result = await updateChamadoMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        status: newStatus,
      });
      if (result?.chamado) {
        setSelectedChamado(result.chamado);
      }

      // Recarregar a lista de chamados e atualizar contadores
      await Promise.all([
        utils.chamados.list.invalidate(),
        utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id }),
        utils.chamados.getStatusCounts.invalidate(),
        utils.delivery?.getByTicket?.invalidate?.({ ticketId: selectedChamado.id }),
      ]);
      await chamadosQuery.refetch();
    } catch (error) {
      console.error('Erro ao atualizar status:', error);
      // Reverter para status anterior se falhar
      setSelectedChamado(previousChamado);
      showToast('Erro ao atualizar status', 'error');
    }
  };

  const handleCloseChamado = async () => {
    if (!selectedChamado) return;

    const trimmedResolution = closeResolution.trim();
    const previousChamado = selectedChamado;

    // Atualizacao otimista - fecha modal e atualiza imediatamente
    const newActivity = {
      id: `activity-${Date.now()}`,
      date: Date.now(),
      description: trimmedResolution ? `Encerramento: ${trimmedResolution}` : 'Chamado encerrado.',
      attendant: sessionData?.userName || 'Atendente',
      actionType: 'close',
    };

    setShowCloseModal(false);
    setCloseResolution('');
    showToast(isRestaurantNiche ? 'Pedido encerrado!' : 'Chamado encerrado!', 'success');

    // Atualizar o chamado selecionado localmente (incluindo etapa de restaurante)
    const optimisticClosed = {
      ...selectedChamado,
      status: 'closed',
      ...(isRestaurantNiche ? { deliveryStageLabel: 'Entregue', deliveryStatus: 'delivered' } : {}),
      ...(trimmedResolution ? { observations: trimmedResolution } : {}),
      activities: selectedChamado.activities ? [...selectedChamado.activities, newActivity] : [newActivity],
    };
    setSelectedChamado(optimisticClosed);

    // Enviar para backend
    try {
      const result = await updateChamadoMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        status: 'closed',
        ...(trimmedResolution ? { observations: trimmedResolution } : {}),
      });
      if (result?.chamado) {
        setSelectedChamado(result.chamado);
      }

      // Invalidar caches e recarregar lista, detalhe, KPIs e card de delivery
      await Promise.all([
        utils.chamados.list.invalidate(),
        utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id }),
        utils.chamados.getStatusCounts.invalidate(),
        utils.delivery.getByTicket.invalidate({ ticketId: selectedChamado.id }),
      ]);
      const refetchedChamado = await chamadosQuery.refetch();
      if (refetchedChamado.data?.chamados) {
        const updated = refetchedChamado.data.chamados.find((c: any) => c.id === selectedChamado.id);
        if (updated) {
          setSelectedChamado((current: any) =>
            current?.id === updated.id ? { ...current, ...updated } : current
          );
        }
      }
    } catch (error) {
      console.error('Erro ao encerrar chamado:', error);
      setSelectedChamado(previousChamado);
      showToast('Erro ao encerrar chamado. Tente novamente.', 'error');
    }
  };

  const isPickupOrder = newDeliveryForm.addressType === 'pessoalmente';

  const handleOpenQuickCustomerForm = () => {
    const term = customerSearch.trim();
    const digitsOnly = term.replace(/\D/g, '');
    const looksLikePhone = digitsOnly.length >= 6 && digitsOnly.length >= term.replace(/\s+/g, '').length - 2;
    setQuickCustomerName(looksLikePhone ? '' : term);
    setQuickCustomerPhone(looksLikePhone ? term : '');
    setQuickCustomerError('');
    setShowCustomerDropdown(false);
    setShowQuickCustomerForm(true);
  };

  const handleSaveQuickCustomer = async () => {
    const cleanName = quickCustomerName.trim();
    const cleanPhone = quickCustomerPhone.trim();
    if (cleanName.length < 2) {
      setQuickCustomerError('Informe o nome do cliente.');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 8) {
      setQuickCustomerError('Informe um telefone válido com DDD.');
      return;
    }
    setQuickCustomerError('');
    try {
      const res = await createQuickCustomerMutation.mutateAsync({
        data: {
          customerType: 'person',
          companyName: cleanName,
          responsibleName: cleanName,
          phone: cleanPhone,
          whatsapp: cleanPhone,
          status: 'ativo',
          origin: 'outro',
        },
      });
      const createdCustomer = {
        id: res.crmClientId,
        name: res.client?.companyName ? String(res.client.companyName) : cleanName,
        phone: res.client?.phone ? String(res.client.phone) : cleanPhone,
      };
      handleSelectCustomer(createdCustomer);
      setShowQuickCustomerForm(false);
      setQuickCustomerName('');
      setQuickCustomerPhone('');
      showToast(`Cliente "${createdCustomer.name}" cadastrado e selecionado!`, 'success');
      await Promise.all([
        utils.crm.list.invalidate(),
        utils.crm.lifecycleCounts.invalidate(),
        utils.chamados.searchCustomers.invalidate(),
      ]);
    } catch (error: any) {
      setQuickCustomerError(error?.message || 'Não foi possível cadastrar o cliente.');
    }
  };

  const handleCreateChamado = async () => {
    const resolvedTitle = isRestaurantNiche
      ? (newChamadoForm.title.trim() || buildRestaurantOrderTitle(selectedCrmCustomer?.name || customerSearch, newDeliveryItems))
      : newChamadoForm.title;
    // Validar formulário
    const errors = validateNewChamado({ ...newChamadoForm, title: resolvedTitle });
    if (errors.length > 0) {
      setValidationErrors(errors);
      showToast(errors[0].message, 'error');
      return;
    }
    setValidationErrors([]);

    try {
      const effectiveFee = isPickupOrder ? 0 : Number(newDeliveryForm.deliveryFee || 0);
      const deliveryTotals = computeDeliveryTotals(newDeliveryItems, effectiveFee);
      const effectivePayment =
        newDeliveryForm.paymentMethod === 'Outro'
          ? (newDeliveryForm.customPaymentMethod.trim() || 'Outro')
          : (newDeliveryForm.paymentMethod.trim() || 'Pix');
      const shouldCreateDelivery =
        isRestaurantNiche &&
        (isPickupOrder
          ? newDeliveryItems.length > 0
          : newDeliveryForm.deliveryAddress.trim().length >= 3);

      const result = await createChamadoMutation.mutateAsync({
        customerId: newChamadoForm.customerId,
        title: resolvedTitle,
        observations: newChamadoForm.observations,
        priority: newChamadoForm.priority,
        ticketMode: activeTicketMode,
        ...(shouldCreateDelivery
          ? {
              delivery: {
                orderSource: newDeliveryForm.orderSource,
                items: newDeliveryItems,
                itemsSummary: deliveryTotals.summary,
                orderTotal: deliveryTotals.orderTotal,
                deliveryFee: deliveryTotals.deliveryFee,
                paymentMethod: effectivePayment,
                deliveryAddress: isPickupOrder
                  ? 'Retirada no local (Pessoalmente)'
                  : newDeliveryForm.deliveryAddress.trim(),
                addressType: (newDeliveryForm.addressType === 'pessoalmente'
                  ? 'outro'
                  : newDeliveryForm.addressType) as 'casa' | 'apartamento' | 'comercial' | 'outro',
                addressComplement: isPickupOrder
                  ? 'Retirada pessoalmente no balcão'
                  : (newDeliveryForm.addressComplement.trim() || null),
              },
            }
          : {}),
      });

      if (result.chamado) {
        showToast(`Ticket #${result.chamado.number} criado com sucesso!`, 'success');
        setShowNewChamadoModal(false);
        setNewChamadoForm({ customerId: '', title: '', observations: '', priority: 'media' });
        setNewDeliveryItems([]);
        setNewDeliveryForm({ orderSource: 'manual', deliveryFee: '0', paymentMethod: 'Pix', customPaymentMethod: '', deliveryAddress: '', addressType: 'casa', addressComplement: '' });
        setCustomerSearch('');
        setDebouncedCustomerSearch('');
        setSelectedCrmCustomer(null);
        setShowCustomerDropdown(false);
        setShowQuickCustomerForm(false);
        setQuickCustomerName('');
        setQuickCustomerPhone('');
        setQuickCustomerError('');
        // Invalidar cache e atualizar contadores
        await utils.chamados.list.invalidate();
        await utils.chamados.getStatusCounts.invalidate();
        await chamadosQuery.refetch();
      }
    } catch (error: any) {
      const msg = error?.message || 'Erro ao criar chamado';
      showToast(msg, 'error');
    }
  };

  const handleCustomerSearch = (value: string) => {
    setCustomerSearch(value);
    setSelectedCrmCustomer(null);
    setNewChamadoForm(prev => ({ ...prev, customerId: '' }));
    setValidationErrors(prev => prev.filter(error => error.field !== 'customerId'));
    setShowCustomerDropdown(value.trim().length >= 2);
  };

  const handleTicketAttachmentUpload = async () => {
    if (!selectedChamado || !ticketAttachmentFile) return;
    if (ticketAttachmentFile.size > 12 * 1024 * 1024) {
      showToast('O arquivo excede o limite de 12 MiB.', 'error');
      return;
    }
    try {
      const clientAttemptId = ticketAttachmentAttemptIdRef.current ?? crypto.randomUUID();
      ticketAttachmentAttemptIdRef.current = clientAttemptId;
      const bytes = new Uint8Array(await ticketAttachmentFile.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const result = await uploadAttachmentMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        fileName: ticketAttachmentFile.name,
        fileType: ticketAttachmentFile.type || 'application/octet-stream',
        fileBase64: btoa(binary),
        clientAttemptId,
      });
      if (result.chamado) setSelectedChamado(result.chamado);
      setTicketAttachmentFile(null);
      ticketAttachmentAttemptIdRef.current = null;
      setShowAttachmentsModal(false);
      showToast('Anexo enviado com sucesso.', 'success');
      await utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id });
    } catch (error) {
      console.error('Erro ao anexar arquivo:', error);
      showToast(error instanceof Error ? error.message : 'Não foi possível anexar o arquivo.', 'error');
    }
  };

  const handleSelectCustomer = (customer: any) => {
    setSelectedCrmCustomer(customer);
    setCustomerSearch(customer.name);
    setNewChamadoForm(prev => ({ ...prev, customerId: customer.id }));
    setValidationErrors(prev => prev.filter(error => error.field !== 'customerId'));
    setShowCustomerDropdown(false);
    if (isRestaurantNiche) {
      const autoAddress = formatCustomerDeliveryAddress(customer);
      setNewDeliveryForm(prev => ({
        ...prev,
        deliveryAddress: autoAddress,
      }));
    }
  };

  const handleEditCustomerSearch = (value: string) => {
    setEditCustomerSearch(value);
    setSelectedEditCrmCustomer(null);
    setEditForm(prev => ({ ...prev, customerId: '' }));
    setEditCustomerError('');
    setShowEditCustomerDropdown(value.trim().length >= 2);
  };

  const handleSelectEditCustomer = (customer: any) => {
    setSelectedEditCrmCustomer(customer);
    setEditCustomerSearch(customer.name);
    setEditForm(prev => ({ ...prev, customerId: customer.id }));
    setEditCustomerError('');
    setShowEditCustomerDropdown(false);
  };

  const handleToggleEditCard = () => {
    setShowManageCollaboratorsCard(false);
    setIsEditingCollaborators(false);
    setShowEditCard(current => !current);
  };

  const handleToggleCollaboratorsCard = () => {
    setShowEditCard(false);
    setShowManageCollaboratorsCard(current => !current);
  };

  const handleSaveEditedChamado = async () => {
    if (!selectedChamado || !editForm.customerId || !selectedEditCrmCustomer) {
      setEditCustomerError('Selecione um cliente cadastrado em ERP > Clientes.');
      return;
    }

    try {
      const linkedOrder = selectedTicketDeliveryQuery.data?.order;
      const effectiveTitle = isRestaurantNiche
        ? (editDeliveryItems.length > 0
            ? buildRestaurantOrderTitle(selectedEditCrmCustomer.name, editDeliveryItems)
            : (editForm.title.trim() || selectedChamado.title || 'Itens a definir'))
        : editForm.title;

      const result = await updateChamadoMutation.mutateAsync({
        chamadoId: selectedChamado.id,
        customerId: editForm.customerId,
        title: effectiveTitle,
        observations: editForm.observations,
        priority: editForm.priority,
      });

      if (isRestaurantNiche && linkedOrder) {
        await updateDeliveryOrderDetailsMutation.mutateAsync({
          ticketId: selectedChamado.id,
          customerName: selectedEditCrmCustomer.name,
          customerPhone: selectedEditCrmCustomer.phone || undefined,
          items: editDeliveryItems.length > 0 ? editDeliveryItems : undefined,
          deliveryFee: Math.max(0, Number(editDeliveryFee || 0)),
          paymentMethod: editDeliveryPayment,
        });
      }

      setSelectedChamado((current: any) => current?.id === selectedChamado.id
        ? { ...current, ...result.chamado }
        : current,
      );
      setShowEditCard(false);
      showToast(isRestaurantNiche ? 'Pedido atualizado com sucesso' : 'Chamado atualizado com sucesso', 'success');
      await Promise.all([
        utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id }),
        utils.chamados.list.invalidate(),
        ...(isRestaurantNiche
          ? [
              utils.delivery.getByTicket.invalidate({ ticketId: selectedChamado.id }),
              utils.delivery.liveOverview.invalidate(),
            ]
          : []),
      ]);
    } catch (error) {
      console.error('Erro ao atualizar chamado:', error);
      showToast('Erro ao atualizar chamado', 'error');
    }
  };

  const chamados = chamadosQuery.data?.chamados || [];
  console.log('[DEBUG] chamadosQuery.data:', chamadosQuery.data);
  console.log('[DEBUG] chamados:', chamados);
  console.log('[DEBUG] chamados.length:', chamados.length);

  const detailCustomer = selectedChamado?.customer ?? {
    id: selectedChamado?.customerId || null,
    name: selectedChamado?.customerName || selectedChamado?.company || null,
    document: selectedChamado?.customerCNPJ || null,
    phone: selectedChamado?.customerPhone || null,
    email: selectedChamado?.customerEmail || null,
    source: 'snapshot',
  };

  // Filtrar por usuário (todos vs somente seu)
  // Escopo, busca e ordenaÃ§Ã£o sÃ£o resolvidos pelo backend antes da paginaÃ§Ã£o.
  const filteredChamados = chamados;
  console.log('[DEBUG] filteredChamados:', filteredChamados);

  // Contar status (usando dados da query)
  const statusCounts: any = statusCountsQuery.data || {
    total: 0,
    open: 0,
    in_progress: 0,
    waiting: 0,
    closed: 0,
    byStageLabel: {},
  };
  const stageCountMap: Record<string, number> = statusCounts.byStageLabel || {};

  const restaurantStageList = React.useMemo(() => {
    const customRestaurantStatuses = customStatuses.filter(
      (cs) => !STANDARD_STATUS_NAME_SET.has(String(cs.name || '').trim().toLowerCase()),
    );
    const merged: Array<{ name: string; color: string }> = DEFAULT_RESTAURANT_STAGES.map((stage) => {
      const matched = customRestaurantStatuses.find(
        (cs) => String(cs.name || '').trim().toLowerCase() === stage.name.toLowerCase(),
      );
      return { name: matched?.name || stage.name, color: matched?.color || stage.color };
    });
    for (const cs of customRestaurantStatuses) {
      const lower = String(cs.name || '').trim().toLowerCase();
      if (lower && !RESTAURANT_STAGE_NAME_SET.has(lower)) {
        merged.push({ name: cs.name, color: cs.color });
      }
    }
    return merged;
  }, [customStatuses]);

  const resolveRestaurantStageIcon = (stageName: string) => {
    const normalized = stageName.trim().toLowerCase();
    if (normalized === 'novo pedido') return AlertCircle;
    if (normalized === 'em preparo') return Clock;
    if (normalized === 'pronto p/ motoboy') return PackageSearch;
    if (normalized === 'em rota com motoboy') return Bike;
    if (normalized === 'entregue') return CheckCircle2;
    return Tag;
  };

  const restaurantActiveTotal = Object.entries(stageCountMap).reduce(
    (sum, [stageName, count]) =>
      stageName.trim().toLowerCase() === 'entregue' ? sum : sum + Number(count || 0),
    0,
  );
  const hasStageCounts = Object.keys(stageCountMap).length > 0;

  const statusCards: Array<{ id: string; label: string; value: number; gradient: string; bgGradient: string; icon: any; iconColor: string; customColor?: string }> =
    isRestaurantNiche
      ? [
          {
            id: 'total',
            label: 'Total',
            value: hasStageCounts
              ? restaurantActiveTotal
              : Math.max(0, Number(statusCounts.total ?? 0) - Number(statusCounts.closed ?? 0)),
            gradient: 'from-slate-600 to-slate-900',
            bgGradient: 'from-slate-50 to-slate-100',
            icon: Ticket,
            iconColor: 'text-slate-700',
            customColor: '#475569',
          },
          ...restaurantStageList.map((cs) => ({
            id: `stage:${cs.name}`,
            label: cs.name,
            value: Number(stageCountMap[cs.name] ?? 0),
            gradient: 'from-slate-400 to-slate-600',
            bgGradient: 'from-slate-50 to-slate-100',
            icon: resolveRestaurantStageIcon(cs.name),
            iconColor: 'text-slate-600',
            customColor: cs.color,
          })),
        ]
      : [
          { id: 'total', label: 'Total', value: statusCounts.total, gradient: 'from-slate-600 to-slate-900', bgGradient: 'from-slate-50 to-slate-100', icon: Ticket, iconColor: 'text-slate-700' },
          { id: 'open', label: 'Abertos', value: statusCounts.open, gradient: 'from-blue-400 to-blue-600', bgGradient: 'from-blue-50 to-blue-100', icon: AlertCircle, iconColor: 'text-blue-600' },
          { id: 'in_progress', label: 'Em Progresso', value: statusCounts.in_progress, gradient: 'from-amber-400 to-amber-600', bgGradient: 'from-amber-50 to-amber-100', icon: Clock, iconColor: 'text-amber-600' },
          { id: 'waiting', label: 'Aguardando', value: statusCounts.waiting, gradient: 'from-orange-400 to-orange-600', bgGradient: 'from-orange-50 to-orange-100', icon: Hourglass, iconColor: 'text-orange-600' },
          { id: 'closed', label: 'Fechados', value: statusCounts.closed, gradient: 'from-emerald-400 to-emerald-600', bgGradient: 'from-emerald-50 to-emerald-100', icon: CheckCircle2, iconColor: 'text-emerald-600' },
        ];

  const resolveTicketDisplayStatus = (ticket: any): { label: string; color?: string } => {
    const stageName = ticket?.deliveryStageLabel
      ? String(ticket.deliveryStageLabel)
      : isRestaurantNiche
        ? ticket?.status === 'open'
          ? 'Novo Pedido'
          : ticket?.status === 'in_progress'
            ? 'Em Preparo'
            : ticket?.status === 'waiting'
              ? 'Pronto p/ Motoboy'
              : ticket?.status === 'closed'
                ? 'Entregue'
                : getStatusLabel(ticket?.status)
        : null;
    if (stageName) {
      const matched = customStatuses.find((cs) => cs.name.toLowerCase() === stageName.toLowerCase());
      return { label: matched?.name || stageName, color: matched?.color };
    }
    return { label: getStatusLabel(ticket?.status) };
  };

  const handleUpdateRestaurantStage = async (stageLabel: string) => {
    if (!selectedChamado) return;
    const validStages = ['Novo Pedido', 'Em Preparo', 'Pronto p/ Motoboy', 'Em Rota com Motoboy', 'Entregue'];
    if (selectedChamado.deliveryStageLabel && validStages.includes(stageLabel)) {
      try {
        await updateDeliveryStageMutation.mutateAsync({
          ticketId: selectedChamado.id,
          stageLabel: stageLabel as any,
        });
        showToast(`Status atualizado para ${stageLabel}!`, 'success');
        await Promise.all([
          utils.chamados.list.invalidate(),
          utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id }),
          utils.chamados.getStatusCounts.invalidate(),
          utils.delivery.getByTicket.invalidate({ ticketId: selectedChamado.id }),
        ]);
        return;
      } catch (err: any) {
        showToast(err?.message || 'Erro ao atualizar etapa do pedido', 'error');
        return;
      }
    }
    const mapToCanonical: Record<string, 'open' | 'in_progress' | 'waiting' | 'closed'> = {
      'Novo Pedido': 'open',
      'Em Preparo': 'in_progress',
      'Pronto p/ Motoboy': 'waiting',
      'Em Rota com Motoboy': 'in_progress',
      'Entregue': 'closed',
    };
    await handleUpdateStatus(mapToCanonical[stageLabel] ?? (stageLabel as any));
  };

  const ticketSortHeaders: Array<{ key: TicketSortKey; label: string }> = [
    { key: 'number', label: 'ID' },
    { key: 'createdAt', label: 'Abertura' },
    { key: 'customer', label: 'Nome e cliente' },
    { key: 'title', label: isRestaurantNiche ? 'Pedido' : 'Título' },
    { key: 'assignee', label: 'Atendente' },
    { key: 'priority', label: 'Prioridade' },
    { key: 'status', label: 'Status' },
  ];

  const requestTicketSort = (key: TicketSortKey) => setTicketSort(current => nextTicketSort(current, key));

  const getStatusBadgeColor = (status: string) => {
    switch (status) {
      case 'open':
        return 'border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-800/80 dark:bg-blue-950/50 dark:text-blue-300';
      case 'in_progress':
        return 'border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300';
      case 'waiting':
        return 'border-orange-200/80 bg-orange-50 text-orange-700 dark:border-orange-800/80 dark:bg-orange-950/50 dark:text-orange-300';
      case 'closed':
        return 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300';
      default:
        return 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'open':
        return 'Aberto';
      case 'in_progress':
        return 'Em Progresso';
      case 'waiting':
        return 'Aguardando';
      case 'closed':
        return 'Fechado';
      default:
        return status;
    }
  };

  const getPriorityColor = (priority?: string) => {
    switch (priority) {
      case 'baixa':
        return 'text-green-600 dark:text-emerald-400';
      case 'media':
        return 'text-amber-600 dark:text-amber-400';
      case 'alta':
        return 'text-red-600 dark:text-rose-400';
      case 'critica':
        return 'text-red-600 dark:text-rose-400';
      default:
        return 'text-gray-600 dark:text-slate-400';
    }
  };

  const getPriorityBadgeColor = (priority?: string) => {
    switch (priority) {
      case 'baixa':
        return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300';
      case 'media':
        return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300';
      case 'alta':
      case 'critica':
        return 'border-red-200 bg-red-50 text-red-700 dark:border-rose-800/80 dark:bg-rose-950/50 dark:text-rose-300';
      default:
        return 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
    }
  };

  const getPriorityLabel = (priority?: string) => {
    switch (priority) {
      case 'baixa':
        return 'Baixa';
      case 'media':
        return 'Média';
      case 'alta':
        return 'Alta';
      case 'critica':
        return 'Crítica';
      default:
        return priority || '—';
    }
  };

  const getInitials = (name?: string) => {
    const parts = name?.trim().split(/\s+/).filter(Boolean) ?? [];
    return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || '—';
  };

  if (chamadosQuery.isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <Ticket className="w-12 h-12 mx-auto mb-4 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="text-slate-600 dark:text-slate-300">Carregando chamados...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-full space-y-4">
      {/* Cards de Status - Estilizados com destaque, contraste e animação */}
      <div className={isRestaurantNiche ? "grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5" : "flex flex-wrap gap-4"}>
        {statusCards.map((card: any) => {
          const Icon = card.icon;
          const isSelected = selectedFilter === card.id;
          const accentColor = card.customColor as string | undefined;
          const cardStyle: React.CSSProperties | undefined = accentColor
            ? {
                borderColor: isSelected ? accentColor : `${accentColor}40`,
                boxShadow: isSelected
                  ? `0 12px 28px -12px ${accentColor}70, 0 0 0 2px ${accentColor}55`
                  : undefined,
              }
            : undefined;
          const darkAccentBorder =
            card.id === 'open'
              ? 'dark:border-blue-500/40'
              : card.id === 'in_progress'
                ? 'dark:border-amber-500/40'
                : card.id === 'waiting'
                  ? 'dark:border-orange-500/40'
                  : card.id === 'closed'
                    ? 'dark:border-emerald-500/40'
                    : 'dark:border-slate-700/80';
          return (
            <button
              key={card.id}
              type="button"
              data-testid={`ticket-status-card-${card.id}`}
              aria-pressed={isSelected}
              onClick={() => {
                setSelectedFilter(card.id);
                setCurrentPage(1);
              }}
              style={cardStyle}
              className={`group relative overflow-hidden rounded-2xl text-left ${
                accentColor
                  ? 'bg-white dark:bg-slate-900/95 border border-slate-200/90 dark:border-slate-700/80 shadow-sm shadow-slate-900/5 dark:shadow-black/40 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg'
                  : `bg-gradient-to-br ${card.bgGradient} dark:from-slate-900/95 dark:to-slate-900/85 border-2 min-w-[140px] flex-1 p-5 shadow-sm shadow-slate-900/5 dark:shadow-black/30 transition-all duration-200 hover:-translate-y-0.5`
              } ${
                isSelected
                  ? accentColor
                    ? 'ring-2 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 -translate-y-0.5'
                    : 'border-current dark:border-slate-400 shadow-xl scale-105'
                  : accentColor
                    ? ''
                    : `border-slate-200/80 ${darkAccentBorder} hover:shadow-lg hover:scale-102 hover:-translate-y-1`
              }`}
            >
              {/* Barra superior de cor para destaque imediato */}
              {accentColor ? (
                <div
                  className="absolute inset-x-0 top-0 h-1 transition-opacity duration-200"
                  style={{ backgroundColor: accentColor, opacity: isSelected ? 1 : 0.85 }}
                />
              ) : (
                <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${card.gradient} opacity-85`} />
              )}

              {/* Glow atmosférico sutil na cor do status */}
              {accentColor ? (
                <div
                  className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl opacity-15 transition-opacity duration-200 group-hover:opacity-30 dark:opacity-20 dark:group-hover:opacity-35"
                  style={{ backgroundColor: accentColor }}
                />
              ) : (
                <div className={`pointer-events-none absolute -top-8 -right-8 w-32 h-32 bg-gradient-to-br ${card.gradient} rounded-full blur-2xl opacity-15 group-hover:opacity-25 transition-all duration-300`} />
              )}

              <div className="relative z-10 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-sm transition-transform duration-200 group-hover:scale-105 ${
                      accentColor ? '' : `bg-gradient-to-br ${card.gradient}`
                    }`}
                    style={accentColor ? { backgroundColor: accentColor } : undefined}
                  >
                    <Icon className="w-5 h-5 text-white" />
                  </div>
                  <span
                    className={`h-2 w-2 rounded-full transition-transform duration-200 ${
                      accentColor ? '' : `bg-gradient-to-r ${card.gradient}`
                    } ${isSelected ? 'scale-125 animate-pulse' : 'opacity-65 group-hover:opacity-100'}`}
                    style={accentColor ? { backgroundColor: accentColor } : undefined}
                  />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1" title={card.label}>
                    {card.label}
                  </p>
                  <p
                    className={`text-3xl font-black tabular-nums tracking-tight group-hover:scale-110 transition-transform duration-200 origin-left ${
                      accentColor ? '' : `bg-gradient-to-r ${card.gradient} bg-clip-text text-transparent dark:text-slate-100`
                    }`}
                    style={accentColor ? { color: accentColor } : undefined}
                  >
                    {card.value}
                  </p>
                </div>
              </div>

              {!accentColor && (
                <div className={`absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r ${card.gradient} transform scale-x-0 group-hover:scale-x-100 transition-transform duration-300 origin-left`} />
              )}
              {accentColor && (
                <div
                  className={`absolute bottom-0 left-0 right-0 h-0.5 transform transition-transform duration-200 origin-left ${
                    isSelected ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100'
                  }`}
                  style={{ backgroundColor: accentColor }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Filtro de Pesquisa e Botao Novo Chamado */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {onOpenMobileMenu && <button type="button" onClick={onOpenMobileMenu} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 lg:hidden" title="Abrir menu" aria-label="Abrir menu principal"><Menu className="h-5 w-5" /></button>}
        <div className="inline-flex h-11 shrink-0 rounded-[10px] border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900" role="group" aria-label="Escopo dos tickets" data-testid="ticket-scope-control">
          <button
            type="button"
            onClick={() => {
              setChamadoFilter('all');
              setCurrentPage(1);
            }}
            aria-pressed={chamadoFilter === 'all'}
            className={`rounded-[7px] px-3 text-sm font-semibold transition-colors ${chamadoFilter === 'all' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-800 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'}`}
          >
            Todos
          </button>
          <button
            type="button"
            onClick={() => {
              setChamadoFilter('mine');
              setCurrentPage(1);
            }}
            aria-pressed={chamadoFilter === 'mine'}
            className={`rounded-[7px] px-3 text-sm font-semibold transition-colors ${chamadoFilter === 'mine' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-800 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'}`}
          >
            Meus
          </button>
        </div>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <Input
            placeholder={isRestaurantNiche ? "Buscar por cliente, nº ou pedido..." : "Buscar por nome, empresa, nº ou título..."}
            value={searchTerm}
            onChange={e => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="h-11 rounded-[10px] border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-700 shadow-none placeholder:text-slate-400 focus-visible:border-blue-400 focus-visible:ring-2 focus-visible:ring-blue-500/10 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400"
          />
        </div>
        <Button
          onClick={() => setShowNewChamadoModal(true)}
          className="h-11 rounded-[10px] bg-blue-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" />
          Novo Ticket
        </Button>
      </div>

      {/* Tabela de Chamados */}
      <div className="overflow-hidden rounded-[14px] border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900/90">
        <div className="overflow-x-auto w-full touch-pan-x">
          <table className="w-full min-w-[1080px] table-fixed">
            <colgroup>
              <col className="w-[6%]" />
              <col className="w-[10%]" />
              <col className="w-[21%]" />
              <col className="w-[27%]" />
              <col className="w-[16%]" />
              <col className="w-[8%]" />
              <col className="w-[12%]" />
            </colgroup>
            <thead className="border-b border-slate-200/80 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60">
              <tr>
                {ticketSortHeaders.map(header => {
                  const isActive = ticketSort.key === header.key;
                  const ariaSort = isActive ? (ticketSort.direction === 'asc' ? 'ascending' : 'descending') : 'none';
                  const SortIcon = ticketSort.direction === 'asc' ? ChevronUp : ChevronDown;
                  return (
                    <th key={header.key} aria-sort={ariaSort} className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => requestTicketSort(header.key)}
                        className={`inline-flex items-center gap-1 transition-colors hover:text-slate-700 focus-visible:outline-none focus-visible:text-slate-800 dark:hover:text-slate-200 dark:focus-visible:text-slate-100 ${isActive ? 'font-semibold text-slate-700 dark:text-slate-100' : ''}`}
                        aria-label={`Ordenar por ${header.label}`}
                      >
                        {header.label}
                        {isActive && <SortIcon className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filteredChamados.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Nenhum ticket encontrado
                  </td>
                </tr>
              ) : (
                filteredChamados.map(chamado => {
                  const assignees = getTicketAssignees(chamado);
                  const assigneeNames = assignees.map(assignee => assignee.userName);
                  return (
                    <tr
                      key={chamado.id}
                      onClick={() => setSelectedChamado(chamado)}
                      className="cursor-pointer border-b border-slate-100 transition-colors duration-150 last:border-b-0 hover:bg-slate-50/70 dark:border-slate-800 dark:hover:bg-slate-800/60"
                    >
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs font-mono font-medium text-slate-500 dark:text-slate-400">#{String(chamado.number).padStart(4, '0')}</td>
                      <td className="whitespace-nowrap px-5 py-3.5">
                        <div className="text-sm font-medium text-slate-700 dark:text-slate-200">{formatDate(chamado.createdAt) || '—'}</div>
                        {formatTime(chamado.createdAt) && <div className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{formatTime(chamado.createdAt)}</div>}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300" aria-hidden="true">{getInitials(chamado.customerName)}</span>
                          {(() => {
                            const companySubtitle = resolveTicketCompanySubtitle(chamado.customerName, chamado.company);
                            return (
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{chamado.customerName || companySubtitle || '—'}</div>
                                {companySubtitle && <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{companySubtitle}</div>}
                              </div>
                            );
                          })()}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        {(() => {
                          const displayOrderTitle = isRestaurantNiche
                            ? formatRestaurantOrderDisplayTitle(chamado.title, chamado.deliveryItemsSummary)
                            : chamado.title;
                          return (
                            <div className="max-w-sm truncate text-sm font-medium text-slate-800 dark:text-slate-100" title={displayOrderTitle}>{displayOrderTitle}</div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3.5">
                        {assignees.length > 0 ? (
                          <div className="flex min-w-0 items-center gap-2.5" title={assigneeNames.join(', ')}>
                            <div className="flex shrink-0 -space-x-1.5" aria-hidden="true">
                              {assignees.slice(0, 2).map(assignee => (
                                <span key={`${assignee.userId}-${assignee.userName}`} className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-100 text-[10px] font-semibold text-slate-600 dark:border-slate-900 dark:bg-slate-800 dark:text-slate-200">
                                  {getInitials(assignee.userName)}
                                </span>
                              ))}
                              {assignees.length > 2 && <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[10px] font-semibold text-slate-600 dark:border-slate-900 dark:bg-slate-700 dark:text-slate-200">+{assignees.length - 2}</span>}
                            </div>
                            <span className="truncate text-sm text-slate-700 dark:text-slate-200">{assignees[0].userName}{assignees.length > 1 ? ` +${assignees.length - 1}` : ''}</span>
                          </div>
                        ) : <span className="text-sm text-slate-400 dark:text-slate-500">—</span>}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`text-sm font-medium ${getPriorityColor(chamado.priority)}`}>{getPriorityLabel(chamado.priority)}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        {(() => {
                          const disp = resolveTicketDisplayStatus(chamado);
                          const badge = formatTicketStatusBadgeLabel(disp.label);
                          return (
                            <span
                              title={badge.fullTitle}
                              style={
                                disp.color
                                  ? {
                                      backgroundColor: `${disp.color}18`,
                                      borderColor: `${disp.color}55`,
                                      color: disp.color,
                                    }
                                  : undefined
                              }
                              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-tight ${
                                disp.color ? '' : getStatusBadgeColor(chamado.status)
                              }`}
                            >
                              {badge.text}
                            </span>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Rodapé de Paginação Padronizado (Padrão Vendas: faixa preta arredondada + texto branco + seletor branco) */}
      {chamadosQuery.data && (
        <div
          className="grid gap-3 rounded-2xl border border-slate-800 bg-[#020617] bg-gradient-to-br from-slate-950 via-[#070d1e] to-slate-900 px-4 py-3 text-xs text-white shadow-[0_18px_34px_-24px_rgba(2,6,23,0.95)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
          data-testid="tickets-premium-pagination"
        >
          <span className="min-w-0 tabular-nums font-medium text-white">
            {totalChamados === 0
              ? (isRestaurantNiche ? 'Nenhum pedido' : 'Nenhum chamado')
              : `Mostrando ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, totalChamados)} de ${totalChamados} ${isRestaurantNiche ? 'pedidos' : 'chamados'}`}
          </span>
          <div className="flex flex-wrap items-center gap-3 sm:justify-end">
            <label className="flex items-center gap-2 text-xs font-semibold text-white">
              Itens por página
              <select
                aria-label="Itens por página"
                className="h-8 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                value={pageSize}
                onChange={event => {
                  setPageSize(Number(event.target.value));
                  setCurrentPage(1);
                }}
              >
                {[6, 10, 20, 50].map(value => (
                  <option key={value} value={value} className="bg-white text-slate-900">
                    {value}
                  </option>
                ))}
              </select>
            </label>
            {totalPages > 1 && (
              <nav aria-label="Paginação dos chamados" className="flex flex-wrap items-center justify-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-xl border-slate-700 bg-slate-900 px-2.5 text-white hover:bg-slate-800 disabled:opacity-40"
                  aria-label="Página anterior"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(value => Math.max(1, value - 1))}
                >
                  Anterior
                </Button>
                {salesPaginationItems(currentPage, totalPages).map(item =>
                  typeof item === 'number' ? (
                    <Button
                      key={item}
                      variant={item === currentPage ? 'default' : 'outline'}
                      size="sm"
                      className={`h-8 min-w-8 rounded-xl px-2 font-bold ${
                        item === currentPage
                          ? 'bg-blue-600 text-white hover:bg-blue-700'
                          : 'border-slate-700 bg-slate-900 text-white hover:bg-slate-800'
                      }`}
                      aria-current={item === currentPage ? 'page' : undefined}
                      aria-label={`Página ${item}`}
                      onClick={() => setCurrentPage(item)}
                    >
                      {item}
                    </Button>
                  ) : (
                    <span key={item} className="px-1 text-slate-400" aria-hidden="true">
                      …
                    </span>
                  )
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-xl border-slate-700 bg-slate-900 px-2.5 text-white hover:bg-slate-800 disabled:opacity-40"
                  aria-label="Próxima página"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(value => Math.min(totalPages, value + 1))}
                >
                  Próximo
                </Button>
              </nav>
            )}
          </div>
        </div>
      )}

      {/* Modal de Novo Chamado / Novo Pedido (Horizontal no nicho Restaurante + Modo Escuro) */}
      <Dialog open={showNewChamadoModal} onOpenChange={setShowNewChamadoModal}>
        <DialogContent
          data-testid={isRestaurantNiche ? "restaurant-new-order-modal" : "standard-new-ticket-modal"}
          className={`${
            isRestaurantNiche ? "sm:max-w-4xl lg:max-w-5xl" : "max-w-md"
          } max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-2xl rounded-2xl p-0 overflow-hidden`}
        >
          <DialogTitle className="sr-only">
            {isRestaurantNiche ? "Novo Pedido" : "Novo Chamado"}
          </DialogTitle>
          <div className={`px-6 py-4 flex items-center justify-between gap-3 shrink-0 ${
            isRestaurantNiche
              ? "bg-emerald-600 dark:bg-emerald-700"
              : "bg-blue-600 dark:bg-blue-700"
          }`}>
            <h2 className="text-white text-base sm:text-lg font-bold flex items-center gap-2">
              <Plus className="w-5 h-5" />
              {isRestaurantNiche ? "Novo Pedido" : "Novo Chamado"}
            </h2>
            {isRestaurantNiche && (
              <span className="rounded-full bg-white/15 px-3 py-0.5 text-[11px] font-semibold text-white">
                Restaurante &amp; Delivery
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6">
            {isRestaurantNiche ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Coluna Esquerda: Dados do Cliente & Entrega */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      Dados do Cliente &amp; Entrega
                    </p>

                    {/* Cliente canônico do ERP */}
                    <div className="relative">
                      <label htmlFor="new-ticket-customer" className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                        Cliente <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <Input
                          id="new-ticket-customer"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-expanded={showCustomerDropdown}
                          aria-controls="new-ticket-customer-options"
                          placeholder="Buscar cliente por nome, CPF/CNPJ, telefone..."
                          value={customerSearch}
                          onChange={e => handleCustomerSearch(e.target.value)}
                          onFocus={() => customerSearch.trim().length >= 2 && !selectedCrmCustomer && setShowCustomerDropdown(true)}
                          onBlur={() => window.setTimeout(() => setShowCustomerDropdown(false), 200)}
                          autoComplete="off"
                          className={`bg-white dark:bg-slate-950 border transition-colors pr-8 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 ${validationErrors.find(e => e.field === 'customerId')
                            ? 'border-red-500'
                            : selectedCrmCustomer ? 'border-emerald-500' : 'border-slate-300 dark:border-slate-700 focus:border-emerald-500'
                            }`}
                        />
                        {(customerSearchQuery.isLoading || customerSearchQuery.isFetching || customerSearch.trim() !== debouncedCustomerSearch) && customerSearch.trim().length >= 2 && !selectedCrmCustomer && (
                          <div className="absolute right-3 top-1/2 -translate-y-1/2">
                            <div className="w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                          </div>
                        )}
                        {selectedCrmCustomer && (
                          <div className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-500 font-bold">✓</div>
                        )}
                      </div>
                      {showCustomerDropdown && (customerSearchQuery.data?.customers.length ?? 0) > 0 && (
                        <div id="new-ticket-customer-options" role="listbox" className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-56 overflow-y-auto">
                          {customerSearchQuery.data?.customers.map((customer: any) => (
                            <button
                              key={customer.id}
                              type="button"
                              role="option"
                              aria-selected={selectedCrmCustomer?.id === customer.id}
                              onMouseDown={() => handleSelectCustomer(customer)}
                              className="w-full text-left px-4 py-2.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors border-b border-slate-100 dark:border-slate-800 last:border-0 text-slate-900 dark:text-slate-100"
                            >
                              <div className="font-semibold text-sm">{customer.name}</div>
                              {(customer.document || customer.phone) && (
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {[customer.document, customer.phone].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                      {showCustomerDropdown && customerSearchQuery.data && customerSearchQuery.data.customers.length === 0 && !customerSearchQuery.isFetching && customerSearch.trim() === debouncedCustomerSearch && (
                        <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                          <p>Nenhum cliente encontrado para &ldquo;{customerSearch.trim()}&rdquo;.</p>
                          <button
                            type="button"
                            data-testid="quick-customer-open-btn"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleOpenQuickCustomerForm();
                            }}
                            className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-3 py-2 transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Cadastrar cliente rápido
                          </button>
                        </div>
                      )}
                      {showQuickCustomerForm && (
                        <div
                          data-testid="quick-customer-form"
                          className="mt-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              Cadastro rápido de cliente
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setShowQuickCustomerForm(false);
                                setQuickCustomerError('');
                              }}
                              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                              aria-label="Fechar cadastro rápido"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Nome completo <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="text"
                              data-testid="quick-customer-name"
                              placeholder="Ex.: João da Silva"
                              value={quickCustomerName}
                              onChange={(e) => setQuickCustomerName(e.target.value)}
                              className="w-full h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Telefone / WhatsApp <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="tel"
                              data-testid="quick-customer-phone"
                              placeholder="(41) 99999-9999"
                              value={quickCustomerPhone}
                              onChange={(e) => setQuickCustomerPhone(e.target.value)}
                              className="w-full h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                            />
                          </div>
                          {quickCustomerError && (
                            <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{quickCustomerError}</p>
                          )}
                          <div className="flex items-center justify-end gap-2 pt-0.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setShowQuickCustomerForm(false);
                                setQuickCustomerError('');
                              }}
                              className="h-7 px-2.5 text-[11px] border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              data-testid="quick-customer-save-btn"
                              disabled={createQuickCustomerMutation.isPending}
                              onClick={() => void handleSaveQuickCustomer()}
                              className="h-7 px-3 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              {createQuickCustomerMutation.isPending ? 'Salvando...' : 'Salvar e selecionar'}
                            </Button>
                          </div>
                        </div>
                      )}
                      {customerSearchQuery.isError && showCustomerDropdown && (
                        <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">Não foi possível buscar os clientes. Tente novamente.</p>
                      )}
                      {validationErrors.find(e => e.field === 'customerId') && (
                        <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">{validationErrors.find(e => e.field === 'customerId')?.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                        Tipo de entrega
                      </label>
                      <Select
                        value={newDeliveryForm.addressType}
                        onValueChange={(value) => {
                          const nextType = value as 'pessoalmente' | 'casa' | 'apartamento' | 'comercial' | 'outro';
                          setNewDeliveryForm((d) => ({
                            ...d,
                            addressType: nextType,
                            ...(nextType === 'pessoalmente' ? { deliveryFee: '0' } : {}),
                          }));
                        }}
                      >
                        <SelectTrigger
                          data-testid="new-order-delivery-type"
                          className="w-full h-9 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 cursor-pointer transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50/80 dark:hover:border-slate-600 dark:hover:bg-slate-800/80"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl shadow-xl">
                          <SelectItem value="pessoalmente" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">Pessoalmente (Retirada / Balcão)</SelectItem>
                          <SelectItem value="casa" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">Casa</SelectItem>
                          <SelectItem value="apartamento" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">Apartamento</SelectItem>
                          <SelectItem value="comercial" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">Comercial</SelectItem>
                          <SelectItem value="outro" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">Outro</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {isPickupOrder ? (
                      <div
                        data-testid="new-order-pickup-notice"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                      >
                        Retirada no balcão · sem taxa e sem endereço
                      </div>
                    ) : (
                      <>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                            Endereço completo
                          </label>
                          <input
                            type="text"
                            data-testid="new-order-address-input"
                            placeholder="Rua, número, bairro, cidade"
                            value={newDeliveryForm.deliveryAddress}
                            onChange={(e) => setNewDeliveryForm((d) => ({ ...d, deliveryAddress: e.target.value }))}
                            className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                            Complemento / Referência
                          </label>
                          <input
                            type="text"
                            data-testid="new-order-complement-input"
                            placeholder="Bloco, apto, portão ou ponto de referência"
                            value={newDeliveryForm.addressComplement}
                            onChange={(e) => setNewDeliveryForm((d) => ({ ...d, addressComplement: e.target.value }))}
                            className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </>
                    )}

                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                        Observações
                      </label>
                      <Input
                        placeholder="Sem cebola, ponto da carne, troco..."
                        value={newChamadoForm.observations}
                        onChange={e => setNewChamadoForm({ ...newChamadoForm, observations: e.target.value })}
                        className="bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Coluna Direita: Itens do Cardápio & Pagamento */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Itens do Cardápio &amp; Pagamento
                    </p>

                    <DeliveryMenuItemsPicker
                      compact
                      pickupMode={isPickupOrder}
                      items={newDeliveryItems}
                      onChange={setNewDeliveryItems}
                      deliveryFee={isPickupOrder ? '0' : newDeliveryForm.deliveryFee}
                      onDeliveryFeeChange={(nextFee) => setNewDeliveryForm((d) => ({ ...d, deliveryFee: nextFee }))}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                          Forma de pagamento
                        </label>
                        <Select
                          value={newDeliveryForm.paymentMethod}
                          onValueChange={(value) => setNewDeliveryForm((d) => ({ ...d, paymentMethod: value }))}
                        >
                          <SelectTrigger
                            data-testid="new-order-payment-method"
                            className="w-full h-9 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 cursor-pointer transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50/80 dark:hover:border-slate-600 dark:hover:bg-slate-800/80"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl shadow-xl">
                            {RESTAURANT_PAYMENT_OPTIONS.map((option) => (
                              <SelectItem
                                key={option}
                                value={option}
                                className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white"
                              >
                                {option}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {newDeliveryForm.paymentMethod === 'Outro' && (
                          <input
                            type="text"
                            data-testid="new-order-custom-payment-input"
                            placeholder="Especifique a forma de pagamento..."
                            value={newDeliveryForm.customPaymentMethod}
                            onChange={(e) => setNewDeliveryForm((d) => ({ ...d, customPaymentMethod: e.target.value }))}
                            className="mt-2 w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                          />
                        )}
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
                          Prioridade
                        </label>
                        <Select value={newChamadoForm.priority} onValueChange={priority => setNewChamadoForm({ ...newChamadoForm, priority: priority as 'media' | 'baixa' | 'alta' | 'critica' })}>
                          <SelectTrigger className="h-9 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 cursor-pointer transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50/80 dark:hover:border-slate-600 dark:hover:bg-slate-800/80">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl shadow-xl">
                            <SelectItem value="baixa" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">🟢 Baixa</SelectItem>
                            <SelectItem value="media" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">🟡 Média</SelectItem>
                            <SelectItem value="alta" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">🔴 Alta</SelectItem>
                            <SelectItem value="critica" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white">🔴 Crítica</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Cliente canônico do ERP */}
                <div className="relative">
                  <label htmlFor="new-ticket-customer" className="text-sm font-semibold text-slate-900 dark:text-slate-100 block mb-2">
                    Cliente <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Input
                      id="new-ticket-customer"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={showCustomerDropdown}
                      aria-controls="new-ticket-customer-options"
                      placeholder="Buscar cliente por nome, CPF/CNPJ, telefone..."
                      value={customerSearch}
                      onChange={e => handleCustomerSearch(e.target.value)}
                      onFocus={() => customerSearch.trim().length >= 2 && !selectedCrmCustomer && setShowCustomerDropdown(true)}
                      onBlur={() => window.setTimeout(() => setShowCustomerDropdown(false), 200)}
                      autoComplete="off"
                      className={`bg-white dark:bg-slate-950 border-2 transition-colors pr-8 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 ${validationErrors.find(e => e.field === 'customerId')
                        ? 'border-red-500'
                        : selectedCrmCustomer ? 'border-green-500' : 'border-slate-300 dark:border-slate-700 focus:border-blue-500'
                        }`}
                    />
                    {(customerSearchQuery.isLoading || customerSearchQuery.isFetching || customerSearch.trim() !== debouncedCustomerSearch) && customerSearch.trim().length >= 2 && !selectedCrmCustomer && (
                      <div className="absolute right-3 top-1/2 -translate-y-1/2">
                        <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                    {selectedCrmCustomer && (
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 text-green-500">✓</div>
                    )}
                  </div>
                  {showCustomerDropdown && (customerSearchQuery.data?.customers.length ?? 0) > 0 && (
                    <div id="new-ticket-customer-options" role="listbox" className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg max-h-56 overflow-y-auto">
                      {customerSearchQuery.data?.customers.map((customer: any) => (
                        <button
                          key={customer.id}
                          type="button"
                          role="option"
                          aria-selected={selectedCrmCustomer?.id === customer.id}
                          onMouseDown={() => handleSelectCustomer(customer)}
                          className="w-full text-left px-4 py-3 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors border-b border-slate-200 dark:border-slate-800 last:border-0 text-slate-900 dark:text-slate-100"
                        >
                          <div className="font-semibold text-sm">{customer.name}</div>
                          {(customer.document || customer.phone) && (
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {[customer.document, customer.phone].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  {showCustomerDropdown && customerSearchQuery.data && customerSearchQuery.data.customers.length === 0 && !customerSearchQuery.isFetching && customerSearch.trim() === debouncedCustomerSearch && (
                    <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
                      Nenhum cliente encontrado. Cadastre o cliente em ERP &gt; Clientes para abrir o chamado.
                    </div>
                  )}
                  {customerSearchQuery.isError && showCustomerDropdown && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">Não foi possível buscar os clientes. Tente novamente.</p>
                  )}
                  {validationErrors.find(e => e.field === 'customerId') && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">{validationErrors.find(e => e.field === 'customerId')?.message}</p>
                  )}
                </div>

                <div>
                  <label className="text-sm font-semibold text-slate-900 dark:text-slate-100 block mb-2">Título</label>
                  <Input
                    placeholder=""
                    value={newChamadoForm.title}
                    onChange={e => setNewChamadoForm({ ...newChamadoForm, title: e.target.value })}
                    className={`bg-white dark:bg-slate-950 border-2 transition-colors text-slate-900 dark:text-slate-100 ${validationErrors.find(e => e.field === 'title')
                      ? 'border-red-500'
                      : 'border-slate-300 dark:border-slate-700 focus:border-blue-500'
                      }`}
                  />
                  {validationErrors.find(e => e.field === 'title') && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">{validationErrors.find(e => e.field === 'title')?.message}</p>
                  )}
                </div>

                <div>
                  <label className="text-sm font-semibold text-slate-900 dark:text-slate-100 block mb-2">Observações</label>
                  <Input
                    placeholder="Detalhes adicionais..."
                    value={newChamadoForm.observations}
                    onChange={e => setNewChamadoForm({ ...newChamadoForm, observations: e.target.value })}
                    className="bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-700 focus:border-blue-500 transition-colors text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                  />
                </div>

                <div>
                  <label className="text-sm font-semibold text-slate-900 dark:text-slate-100 block mb-2">Prioridade</label>
                  <Select value={newChamadoForm.priority} onValueChange={priority => setNewChamadoForm({ ...newChamadoForm, priority: priority as 'media' | 'baixa' | 'alta' | 'critica' })}>
                    <SelectTrigger className="bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-700 focus:border-blue-500 transition-colors text-slate-900 dark:text-slate-100">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100">
                      <SelectItem value="baixa">🟢 Baixa</SelectItem>
                      <SelectItem value="media">🟡 Média</SelectItem>
                      <SelectItem value="alta">🔴 Alta</SelectItem>
                      <SelectItem value="critica">🔴 Crítica</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>

          <div className="px-5 sm:px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 flex items-center justify-end gap-3 shrink-0">
            <Button
              onClick={() => setShowNewChamadoModal(false)}
              variant="outline"
              className="border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold transition-colors cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleCreateChamado}
              disabled={createChamadoMutation.isPending || !newChamadoForm.customerId}
              className={`${
                isRestaurantNiche
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-blue-600 hover:bg-blue-700"
              } text-white font-semibold shadow-sm transition-all cursor-pointer`}
            >
              {createChamadoMutation.isPending
                ? 'Criando...'
                : isRestaurantNiche
                  ? 'Criar Pedido'
                  : 'Criar Ticket'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Toast */}
      {toastMessage && (
        <div
          className={`fixed bottom-4 right-4 px-6 py-3 rounded-lg text-white font-medium shadow-lg z-50 ${toastMessage.type === 'success' ? 'bg-green-500' : 'bg-red-500'
            }`}
        >
          {toastMessage.message}
        </div>
      )}

      {/* Tela de Detalhes do Chamado */}
      {selectedChamado && (
        <div data-testid="ticket-detail-shell" className="absolute inset-0 z-20 min-h-full overflow-y-auto bg-slate-50 pb-8 dark:bg-slate-950">
          {/* Header com Botao Voltar */}
          <div data-testid="ticket-detail-header" className="sticky top-0 z-10 flex flex-col gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900/90 sm:px-6 md:flex-row md:items-center md:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {onOpenMobileMenu && <button type="button" onClick={onOpenMobileMenu} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 lg:hidden" title="Abrir menu" aria-label="Abrir menu principal"><Menu className="h-5 w-5" /></button>}
              <Button
                onClick={() => setSelectedChamado(null)}
                variant="ghost"
                className="flex h-9 shrink-0 items-center gap-1.5 px-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </Button>
              <h1 className="truncate text-lg font-bold text-slate-900 dark:text-slate-100 sm:text-xl">
                #{String(selectedChamado.number).padStart(4, '0')} · {detailCustomer.name || 'Cliente não informado'}
              </h1>
            </div>

            {/* Status (oculto no topo para o nicho Restaurante) e Botao Encerrar */}
            <div className="flex flex-wrap items-center gap-2 md:justify-end">
              {!isRestaurantNiche && (
                <Select value={selectedChamado.status} onValueChange={(value) => requestStatusChange(value as 'open' | 'in_progress' | 'waiting' | 'closed')}>
                  <SelectTrigger data-testid="ticket-status-control" data-status={selectedChamado.status} className={`h-9 w-36 border ${getStatusBadgeColor(selectedChamado.status)} cursor-pointer focus:ring-2 focus:ring-blue-200 dark:focus:ring-blue-900`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white border-2 border-slate-200 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100">
                    <SelectItem value="open">Aberto</SelectItem>
                    <SelectItem value="in_progress">Em Progresso</SelectItem>
                    <SelectItem value="waiting">Aguardando</SelectItem>
                    <SelectItem value="closed">Encerrado</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <Button
                onClick={() => setShowCloseModal(true)}
                className="h-9 bg-red-500 px-4 font-semibold text-white hover:bg-red-600 cursor-pointer"
              >
                Encerrar Ticket
              </Button>
            </div>
          </div>

          {/* Cliente canonico do ERP, com fallback seguro para snapshots legados */}
          <section data-testid="ticket-customer-card" aria-labelledby="ticket-customer-heading" className="mx-4 mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900/90 sm:mx-6 sm:px-5 lg:mx-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
              <div className="flex min-w-0 items-center gap-3 md:min-w-[270px]">
                <span data-testid="ticket-customer-main-icon" className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 ring-4 ring-blue-50 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-950/30"><Building2 className="h-7 w-7" /></span>
                <div className="min-w-0">
                  <p id="ticket-customer-heading" className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Cliente</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {detailCustomer.id ? (
                      <button
                        type="button"
                        onClick={handleOpenCustomerProfile}
                        className="truncate text-left text-base font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400 sm:text-lg transition-colors cursor-pointer"
                        title="Abrir perfil do cliente"
                      >
                        {detailCustomer.name || 'N/A'}
                      </button>
                    ) : (
                      <p className="truncate text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">{detailCustomer.name || 'N/A'}</p>
                    )}
                    {detailCustomer.source === 'erp' && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">ERP</span>}
                    {detailCustomer.id && (
                      <button
                        type="button"
                        data-testid="ticket-customer-view-profile"
                        onClick={handleOpenCustomerProfile}
                        className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800/80 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-900/60 transition-colors cursor-pointer"
                      >
                        Ver perfil
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div data-testid="ticket-customer-data" className="grid min-w-0 flex-1 gap-3 border-t border-slate-100 pt-3 dark:border-slate-800 sm:grid-cols-3 md:border-l md:border-t-0 md:py-1 md:pl-6">
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">CPF/CNPJ</p>
                    <p className="mt-0.5 truncate text-sm font-medium text-slate-800 dark:text-slate-100">{detailCustomer.document || 'N/A'}</p>
                  </div>
                </div>
                <div className="flex min-w-0 items-center gap-2.5">
                  <PhoneIcon className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Telefone</p>
                    <p className="mt-0.5 truncate text-sm font-medium text-slate-800 dark:text-slate-100">{detailCustomer.phone || 'N/A'}</p>
                  </div>
                </div>
                <div className="flex min-w-0 items-center gap-2.5">
                  <Mail className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Email</p>
                    <p className="mt-0.5 truncate text-sm font-medium text-slate-800 dark:text-slate-100" title={detailCustomer.email || 'N/A'}>{detailCustomer.email || 'N/A'}</p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Dados da Entrega & Motoboy — estritamente isolado para o nicho Restaurante */}
          {isRestaurantNiche && (
            <DeliveryTicketCard
              ticketId={selectedChamado.id}
              customerName={detailCustomer.name || ""}
              customerPhone={detailCustomer.phone || ""}
              observations={selectedChamado.observations || ""}
              isAdmin={isAdminUser}
              onStatusChanged={() => {
                void utils.chamados.list.invalidate();
                void utils.chamados.getDetail.invalidate({ chamadoId: selectedChamado.id });
                void utils.chamados.getStatusCounts.invalidate();
                void chamadosQuery.refetch();
              }}
            />
          )}

          {/* Barra de ações do detalhe: mantém os handlers existentes na ordem canônica */}
          <div data-testid="ticket-action-bar" className="mx-4 mt-3 flex min-h-[72px] items-stretch justify-start overflow-x-auto rounded-xl border border-slate-200 bg-white px-2 py-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90 sm:mx-6 lg:mx-8 lg:justify-center">
            {isRestaurantNiche ? (
              <Select
                value={resolveTicketDisplayStatus(selectedChamado).label}
                onValueChange={(value) => requestRestaurantStageChange(value)}
              >
                <SelectTrigger data-testid="ticket-status-action" data-action="status" aria-label="Alterar status" className="group flex !h-[58px] min-w-[88px] cursor-pointer flex-col justify-center gap-1 rounded-lg border-0 bg-transparent px-3 py-1.5 text-slate-600 shadow-none transition-all duration-150 hover:bg-blue-50 hover:text-blue-700 focus:ring-2 focus:ring-blue-200 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300 dark:focus:ring-blue-900 [&>svg:last-child]:hidden">
                  <Clock className="h-5 w-5 transition-transform duration-150 group-hover:scale-105" />
                  <span className="text-[11px] font-medium">Status</span>
                </SelectTrigger>
                <SelectContent className="rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                  {restaurantStageList.map((stage) => (
                    <SelectItem
                      key={stage.name}
                      value={stage.name}
                      className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus:bg-slate-100 focus:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white dark:focus:bg-slate-800 dark:focus:text-white"
                    >
                      {stage.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select value={selectedChamado.status} onValueChange={(value) => requestStatusChange(value as 'open' | 'in_progress' | 'waiting' | 'closed')}>
                <SelectTrigger data-testid="ticket-status-action" data-action="status" aria-label="Alterar status" className="group flex !h-[58px] min-w-[88px] cursor-pointer flex-col justify-center gap-1 rounded-lg border-0 bg-transparent px-3 py-1.5 text-slate-600 shadow-none transition-all duration-150 hover:bg-blue-50 hover:text-blue-700 focus:ring-2 focus:ring-blue-200 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300 dark:focus:ring-blue-900 [&>svg:last-child]:hidden">
                  <Clock className="h-5 w-5 transition-transform duration-150 group-hover:scale-105" />
                  <span className="text-[11px] font-medium">Status</span>
                </SelectTrigger>
                <SelectContent className="rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                  <SelectItem value="open" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800">Aberto</SelectItem>
                  <SelectItem value="in_progress" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800">Em Progresso</SelectItem>
                  <SelectItem value="waiting" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800">Aguardando</SelectItem>
                  <SelectItem value="closed" className="cursor-pointer transition-colors duration-150 hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800">Encerrado</SelectItem>
                </SelectContent>
              </Select>
            )}
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <button type="button" data-testid="ticket-manage-collaborators" data-action="collaborators" className="group relative flex h-[58px] min-w-[104px] flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300" onClick={handleToggleCollaboratorsCard}>
              {/* Gerenciar colaboradores - mantém */}
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
              </svg>
              <span className="text-[11px] font-medium">Colaboradores</span>
            </button>
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <button type="button" data-testid="ticket-edit-action" data-action="edit" className="group relative flex h-[58px] min-w-[82px] flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300" onClick={handleToggleEditCard}>
              {/* Editar chamado - mantém */}
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25z" />
                <path d="M20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
              </svg>
              <span className="text-[11px] font-medium">Editar</span>
            </button>
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <button type="button" data-testid="ticket-register-action" data-action="register" className="group relative flex h-[58px] min-w-[88px] flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300" onClick={() => setShowRegisterActivityModal(true)}>
              {/* Balão retangular com 2 linhas - Atividade */}
              <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <rect x="3" y="5" width="14" height="10" rx="2" />
                <path d="M17 15l2 2" />
                <line x1="6" y1="8" x2="12" y2="8" />
                <line x1="6" y1="11" x2="12" y2="11" />
              </svg>
              <span className="text-[11px] font-medium">Registrar</span>
            </button>
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <button type="button" data-testid="ticket-forward-action" data-action="forward" className="group relative flex h-[58px] min-w-[92px] flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-blue-300" onClick={() => setShowForwardCard(!showForwardCard)}>
              {/* Círculo com seta - Encaminhar */}
              <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8l4 4m-4-4l-4 4" />
                <path d="M12 16v-4" />
              </svg>
              <span className="text-[11px] font-medium">Encaminhar</span>
            </button>
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <button type="button" data-testid="ticket-attachment-upload-action" data-action="attachment-upload" onClick={() => setShowAttachmentsModal(true)} title="Anexar arquivo" className="flex h-[58px] min-w-[92px] flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-slate-600 transition-colors hover:bg-emerald-50 hover:text-emerald-700 dark:text-slate-200 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300">
              <Paperclip className="h-5 w-5" />
              <span className="text-[11px] font-medium">Anexar arquivo</span>
            </button>
            <div role="separator" className="my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-800"></div>
            <div data-testid="ticket-detail-collaborators" className="flex h-[58px] min-w-max items-center gap-2 px-4 py-1.5">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Colabs:</span>
              <div className="flex -space-x-2">
                {(selectedChamado.collaborators ?? []).slice(0, 3).map((collab: { userId: string; userName: string }, index: number) => (
                  <div key={collab.userId} className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-sm dark:border-slate-900 ${index % 2 === 0 ? 'bg-blue-600' : 'bg-violet-600'}`} title={collab.userName}>
                    {getInitials(collab.userName)}
                  </div>
                ))}
                {(selectedChamado.collaborators?.length ?? 0) > 3 && (
                  <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[10px] font-bold text-slate-700 dark:border-slate-900 dark:bg-slate-700 dark:text-slate-200" title={`+${selectedChamado.collaborators.length - 3} mais`}>
                    +{selectedChamado.collaborators.length - 3}
                  </div>
                )}
                <button type="button" data-testid="ticket-add-collaborator" aria-label="Adicionar colaborador" onClick={() => { setShowEditCard(false); setShowManageCollaboratorsCard(true); }} className="relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-slate-100 text-slate-600 shadow-sm transition-colors hover:bg-blue-50 hover:text-blue-700 dark:border-slate-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-blue-300">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Primeira camada: historico principal e detalhes laterais */}
          <div className="mx-4 mt-6 grid gap-6 sm:mx-6 lg:mx-8 lg:grid-cols-[minmax(0,7fr)_minmax(280px,3fr)]">
            <section data-testid="ticket-history-panel" aria-labelledby="ticket-history-heading" className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
              <h2 id="ticket-history-heading" className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100"><span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400"><MessageSquare className="h-4 w-4" /></span>Histórico do Ticket</h2>
              <div className="mt-6">
                {selectedChamado.activities && selectedChamado.activities.length > 0 ? (
                  <TimelineActivity activities={selectedChamado.activities} chamadoId={selectedChamado.id} />
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    Nenhuma atividade registrada ainda.
                  </div>
                )}
              </div>
            </section>

            <aside data-testid="ticket-details-panel" aria-labelledby="ticket-details-heading" className="self-start rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90 min-w-0 w-full break-words">
              <h2 id="ticket-details-heading" className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100"><ClipboardList className="h-5 w-5 text-blue-600 dark:text-blue-400" />Detalhes do Chamado</h2>
              <dl className="mt-5 space-y-4">
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{isRestaurantNiche ? 'Pedido' : 'Título'}</dt>
                  <dd className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-100">
                    {isRestaurantNiche
                      ? formatRestaurantOrderDisplayTitle(selectedChamado.title, selectedChamado.deliveryItemsSummary)
                      : (selectedChamado.title || 'N/A')}
                  </dd>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Prioridade</dt>
                    <dd data-testid="ticket-detail-priority" className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${getPriorityBadgeColor(selectedChamado.priority)}`}>{getPriorityLabel(selectedChamado.priority)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Status</dt>
                    {(() => {
                      const disp = resolveTicketDisplayStatus(selectedChamado);
                      return (
                        <dd
                          data-testid="ticket-detail-status"
                          style={
                            disp.color
                              ? {
                                  backgroundColor: `${disp.color}18`,
                                  borderColor: `${disp.color}55`,
                                  color: disp.color,
                                }
                              : undefined
                          }
                          className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${
                            disp.color ? '' : getStatusBadgeColor(selectedChamado.status)
                          }`}
                        >
                          {disp.label}
                        </dd>
                      );
                    })()}
                  </div>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Atendente</dt>
                  <dd className="mt-1 flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
                    {selectedChamado.assignedTo && (
                      <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {selectedChamado.assignedTo.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span>{selectedChamado.assignedTo || 'N/A'}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Participantes</dt>
                  <dd data-testid="ticket-detail-participants" className="mt-1 flex flex-wrap gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                    {selectedChamado.collaborators?.length
                      ? selectedChamado.collaborators.map((collaborator: { userId: string; userName: string }) => (
                        <span key={collaborator.userId} className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {collaborator.userName}
                        </span>
                      ))
                      : <span>Nenhum</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Data de abertura</dt>
                  <dd className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-100">
                    {[formatDate(selectedChamado.createdAt), formatTime(selectedChamado.createdAt)].filter(Boolean).join(' · ') || 'N/A'}
                  </dd>
                </div>
                {selectedChamado.observations && (
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Mensagem inicial</dt>
                    <dd data-testid="ticket-initial-message" className="mt-1 whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200">{selectedChamado.observations}</dd>
                  </div>
                )}
              </dl>
            </aside>
          </div>

          {showAttachmentsModal && selectedChamado && (
            <div data-testid="ticket-attachments-backdrop" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div role="dialog" aria-modal="true" aria-labelledby="ticket-attachments-title" className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-4 flex items-center justify-between">
                  <h3 id="ticket-attachments-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">Anexar arquivo</h3>
                  <button type="button" aria-label="Fechar anexos" onClick={() => { setShowAttachmentsModal(false); setTicketAttachmentFile(null); ticketAttachmentAttemptIdRef.current = null; }} className="text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"><X className="h-5 w-5" /></button>
                </div>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="ticket-attachment-file" className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-300">Selecionar arquivo</label>
                    <input id="ticket-attachment-file" data-testid="ticket-attachment-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx" onChange={event => { const file = event.target.files?.[0] ?? null; setTicketAttachmentFile(file); ticketAttachmentAttemptIdRef.current = file ? crypto.randomUUID() : null; }} className="block w-full cursor-pointer rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-700 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:file:bg-emerald-950/60 dark:file:text-emerald-300" />
                  </div>
                  {ticketAttachmentFile ? <div data-testid="ticket-attachment-preview" className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800/70 dark:bg-emerald-950/30"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{ticketAttachmentFile.name}</p><p className="text-xs text-slate-500 dark:text-slate-400">{(ticketAttachmentFile.size / 1024).toFixed(1)} KB</p></div><button type="button" onClick={() => { setTicketAttachmentFile(null); ticketAttachmentAttemptIdRef.current = null; }} className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200" aria-label="Remover arquivo"><X className="h-4 w-4" /></button></div> : null}
                  <p className="text-xs text-slate-500 dark:text-slate-400">PDF, PNG, JPEG, WEBP, TXT, CSV, DOC, DOCX, XLS e XLSX até 12 MiB.</p>
                  <div className="flex gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <Button type="button" onClick={handleTicketAttachmentUpload} disabled={!ticketAttachmentFile || uploadAttachmentMutation.isPending} className="flex-1 bg-emerald-600 font-semibold text-white hover:bg-emerald-700 cursor-pointer">{uploadAttachmentMutation.isPending ? 'Anexando...' : 'Anexar'}</Button>
                    <Button type="button" variant="outline" onClick={() => { setShowAttachmentsModal(false); setTicketAttachmentFile(null); ticketAttachmentAttemptIdRef.current = null; }} className="flex-1 border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer">Cancelar</Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {showRegisterActivityModal && selectedChamado && (
            <div data-testid="register-activity-backdrop" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div data-testid="register-activity-modal" role="dialog" aria-modal="true" aria-labelledby="register-activity-title" className="w-full max-w-2xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between mb-4">
                  <h3 id="register-activity-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">Registrar Atividade</h3>
                  <button
                    type="button"
                    aria-label="Fechar registro de atividade"
                    onClick={() => setShowRegisterActivityModal(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Descricao */}
                  <div>
                    <label htmlFor="register-activity-description" className="text-sm font-semibold text-slate-700 dark:text-slate-300 block mb-2">Descrição</label>
                    <textarea
                      id="register-activity-description"
                      data-testid="register-activity-description"
                      placeholder="Descreva a atividade realizada..."
                      value={activityDescription}
                      onChange={(e) => setActivityDescription(e.target.value)}
                      className="h-32 w-full resize-none rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-blue-900/40"
                    />
                  </div>

                  {/* Botoes */}
                  <div className="flex gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <Button
                      type="button"
                      onClick={handleRegisterActivity}
                      disabled={registerActivityMutation.isPending}
                      className="flex-1 bg-blue-600 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 cursor-pointer"
                    >
                      {registerActivityMutation.isPending ? 'Registrando...' : 'Registrar'}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setShowRegisterActivityModal(false)}
                      variant="outline"
                      className="flex-1 border-slate-300 bg-white font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Modal de confirmação de mudança de status */}
          {pendingStatusChange && selectedChamado && (
            <div
              data-testid="ticket-status-confirm-modal"
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center z-50 p-4"
            >
              <div
                role="dialog"
                aria-modal="true"
                className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 w-full max-w-md space-y-4"
              >
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Confirmar alteração de status
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Tem certeza que deseja mudar o status de{' '}
                    <strong className="text-slate-900 dark:text-white">&ldquo;{pendingStatusChange.fromLabel}&rdquo;</strong>{' '}
                    para{' '}
                    <strong className="text-blue-600 dark:text-blue-400">&ldquo;{pendingStatusChange.toLabel}&rdquo;</strong>?
                  </p>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="ticket-status-confirm-cancel"
                    onClick={() => setPendingStatusChange(null)}
                    className="border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    data-testid="ticket-status-confirm-ok"
                    onClick={() => {
                      const nextStatus = pendingStatusChange.nextStatus;
                      const nextStage = pendingStatusChange.nextStageLabel;
                      setPendingStatusChange(null);
                      if (nextStage) {
                        void handleUpdateRestaurantStage(nextStage);
                      } else if (nextStatus) {
                        void handleUpdateStatus(nextStatus);
                      }
                    }}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    Confirmar
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Modal de Encerramento */}
          {showCloseModal && selectedChamado && (
            <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center z-50 p-4">
              <div
                role="dialog"
                aria-modal="true"
                data-testid="ticket-close-modal"
                className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 w-full max-w-2xl"
              >
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    {isRestaurantNiche ? 'Encerrar Pedido' : 'Encerrar Chamado'}
                  </h3>
                  <button
                    type="button"
                    aria-label="Fechar encerramento"
                    onClick={() => setShowCloseModal(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Resolucao */}
                  <div>
                    <label className="text-sm font-semibold text-slate-700 dark:text-slate-300 block mb-2">
                      Resolução {isRestaurantNiche ? 'do Pedido' : 'do Chamado'} <span className="text-xs font-normal text-slate-400">(opcional)</span>
                    </label>
                    <textarea
                      placeholder={isRestaurantNiche ? "Observação de encerramento ou confirmação de entrega (opcional)..." : "Descreva como o chamado foi resolvido (opcional)..."}
                      value={closeResolution}
                      onChange={(e) => setCloseResolution(e.target.value)}
                      className="w-full p-3 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none rounded-xl transition-colors resize-none h-32 text-sm"
                    />
                  </div>

                  {/* Botoes */}
                  <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <Button
                      type="button"
                      onClick={handleCloseChamado}
                      disabled={updateChamadoMutation.isPending}
                      className="flex-1 bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white font-semibold shadow-md hover:shadow-lg transition-all"
                    >
                      {updateChamadoMutation.isPending ? 'Encerrando...' : 'Encerrar'}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setShowCloseModal(false)}
                      className="flex-1 bg-slate-200 hover:bg-slate-300 text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 font-semibold transition-colors"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Card Suspenso de Encaminhamento */}
          {showForwardCard && selectedChamado && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div data-testid="ticket-forward-modal" role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Encaminhar Chamado</h3>
                  <button
                    type="button"
                    aria-label="Fechar encaminhamento"
                    onClick={() => setShowForwardCard(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Select de Atendentes */}
                  <div>
                    <label className="text-sm font-semibold text-slate-700 dark:text-slate-300 block mb-2">Atendente</label>
                    <Select value={forwardAttendant} onValueChange={setForwardAttendant}>
                      <SelectTrigger className="h-10 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 cursor-pointer transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800">
                        <SelectValue placeholder="Selecione um atendente" />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                        {clientUsers.map(user => (
                          <SelectItem key={user.userId} value={user.userId} className="cursor-pointer transition-colors hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800">
                            {user.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Campo de Observações */}
                  <div>
                    <label className="text-sm font-semibold text-slate-700 dark:text-slate-300 block mb-2">Observações</label>
                    <textarea
                      placeholder="Observação do encaminhamento (opcional)..."
                      value={forwardObservations}
                      onChange={e => setForwardObservations(e.target.value)}
                      className="w-full px-3 py-2.5 border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-blue-500 transition-colors resize-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                      rows={3}
                    />
                  </div>

                  {/* Botões */}
                  <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <Button
                      type="button"
                      onClick={handleForwardChamado}
                      disabled={!forwardAttendant}
                      className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                    >
                      Encaminhar
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setShowForwardCard(false)}
                      variant="outline"
                      className="flex-1 border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {showManageCollaboratorsCard && selectedChamado && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div data-testid="ticket-collaborators-modal" role="dialog" aria-modal="true" className="w-full max-w-md max-h-[80vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Gerenciar Colaboradores</h3>
                  <button
                    type="button"
                    aria-label="Fechar colaboradores"
                    onClick={() => setShowManageCollaboratorsCard(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Lista de Colaboradores com Checkboxes */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2">Selecione os colaboradores</label>
                    {clientUsers.length === 0 ? (
                      <p className="text-sm text-slate-500 dark:text-slate-400">Nenhum usuário disponível</p>
                    ) : (
                      clientUsers.map(user => {
                        const isChecked = selectedCollaborators.some(c => c.userId === user.userId);
                        return (
                          <label
                            key={user.userId}
                            htmlFor={`collab-${user.userId}`}
                            className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                              isChecked
                                ? 'border-blue-400 bg-blue-50/70 dark:border-blue-700 dark:bg-blue-950/40'
                                : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <input
                              type="checkbox"
                              id={`collab-${user.userId}`}
                              checked={isChecked}
                              onChange={() => toggleCollaborator(user.userId, user.name)}
                              className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                            />
                            <span className="flex-1 text-sm font-medium text-slate-800 dark:text-slate-100">
                              {user.name}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>

                  {/* Botões */}
                  <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <Button
                      type="button"
                      onClick={handleUpdateCollaborators}
                      className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                    >
                      Salvar
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        setShowManageCollaboratorsCard(false);
                        setIsEditingCollaborators(false);
                      }}
                      variant="outline"
                      className="flex-1 border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Card Suspenso de Editar Chamado */}
          {showEditCard && selectedChamado && (
            <div data-testid="ticket-edit-backdrop" className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div data-testid="ticket-edit-modal" role="dialog" aria-modal="true" aria-labelledby="ticket-edit-title" className={`w-full ${isRestaurantNiche ? 'max-w-2xl' : 'max-w-[600px]'} max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:p-8`}>
                <div className="flex items-center justify-between mb-4">
                  <h3 id="ticket-edit-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    {isRestaurantNiche ? 'Editar Pedido' : 'Editar Chamado'}
                  </h3>
                  <button
                    type="button"
                    aria-label="Fechar edição do chamado"
                    onClick={() => setShowEditCard(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Cliente */}
                  <div className="relative">
                    <label htmlFor="edit-ticket-customer" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Cliente</label>
                    <div className="relative">
                      <Input
                        id="edit-ticket-customer"
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={showEditCustomerDropdown}
                        aria-controls="edit-ticket-customer-options"
                        value={editCustomerSearch}
                        onChange={(e) => handleEditCustomerSearch(e.target.value)}
                        onFocus={() => editCustomerSearch.trim().length >= 2 && !selectedEditCrmCustomer && setShowEditCustomerDropdown(true)}
                        onBlur={() => window.setTimeout(() => setShowEditCustomerDropdown(false), 200)}
                        placeholder="Buscar cliente por nome, CPF/CNPJ, telefone..."
                        autoComplete="off"
                        className={`w-full bg-white dark:bg-slate-950 pr-8 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 ${editCustomerError ? 'border-red-500' : selectedEditCrmCustomer ? 'border-emerald-500' : 'border-slate-300 dark:border-slate-700 focus:border-blue-500'}`}
                      />
                      {(editCustomerSearchQuery.isLoading || editCustomerSearchQuery.isFetching || editCustomerSearch.trim() !== debouncedEditCustomerSearch) && editCustomerSearch.trim().length >= 2 && !selectedEditCrmCustomer && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                          <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
                        </div>
                      )}
                      {selectedEditCrmCustomer && <div className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-500 font-bold">✓</div>}
                    </div>
                    {showEditCustomerDropdown && (editCustomerSearchQuery.data?.customers.length ?? 0) > 0 && (
                      <div id="edit-ticket-customer-options" role="listbox" className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                        {editCustomerSearchQuery.data?.customers.map((customer: any) => (
                          <button
                            key={customer.id}
                            type="button"
                            role="option"
                            aria-selected={selectedEditCrmCustomer?.id === customer.id}
                            onMouseDown={() => handleSelectEditCustomer(customer)}
                            className="w-full border-b border-slate-100 px-4 py-3 text-left text-slate-900 transition-colors last:border-0 hover:bg-blue-50 dark:border-slate-800 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <div className="text-sm font-semibold">{customer.name}</div>
                            {(customer.document || customer.phone) && (
                              <div className="text-xs text-slate-500 dark:text-slate-400">{[customer.document, customer.phone].filter(Boolean).join(' · ')}</div>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {showEditCustomerDropdown && editCustomerSearchQuery.data?.customers.length === 0 && !editCustomerSearchQuery.isFetching && editCustomerSearch.trim() === debouncedEditCustomerSearch && (
                      <div className="absolute z-50 mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                        Nenhum cliente encontrado em ERP &gt; Clientes.
                      </div>
                    )}
                    {editCustomerSearchQuery.isError && showEditCustomerDropdown && (
                      <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">Não foi possível buscar os clientes. Tente novamente.</p>
                    )}
                    {editCustomerError && <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">{editCustomerError}</p>}
                  </div>

                  {isRestaurantNiche && selectedTicketDeliveryQuery.data?.order ? (
                    <>
                      <DeliveryMenuItemsPicker
                        compact
                        items={editDeliveryItems}
                        onChange={setEditDeliveryItems}
                        deliveryFee={editDeliveryFee}
                        onDeliveryFeeChange={setEditDeliveryFee}
                      />
                      <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Forma de pagamento</label>
                        <Select value={editDeliveryPayment} onValueChange={setEditDeliveryPayment}>
                          <SelectTrigger className="h-9 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                            {RESTAURANT_PAYMENT_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={opt} className="cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                                {opt}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  ) : !isRestaurantNiche ? (
                    <div>
                      <label htmlFor="edit-ticket-title" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Título</label>
                      <Input
                        id="edit-ticket-title"
                        type="text"
                        value={editForm.title}
                        onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                        placeholder="Título do chamado"
                        className="w-full bg-white text-slate-900 border-slate-300 dark:bg-slate-950 dark:text-slate-100 dark:border-slate-700"
                      />
                    </div>
                  ) : null}

                  {/* Observações */}
                  <div>
                    <label htmlFor="edit-ticket-observations" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Observações</label>
                    <textarea
                      id="edit-ticket-observations"
                      value={editForm.observations}
                      onChange={(e) => setEditForm({ ...editForm, observations: e.target.value })}
                      placeholder="Observações do pedido / chamado"
                      className="w-full px-3 py-2.5 border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                      rows={3}
                    />
                  </div>

                  {/* Prioridade */}
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Prioridade</label>
                    <Select value={editForm.priority} onValueChange={(value) => setEditForm({ ...editForm, priority: value as 'media' | 'baixa' | 'alta' | 'critica' })}>
                      <SelectTrigger className="h-9 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 cursor-pointer">
                        <SelectValue placeholder="Selecione a prioridade" />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-xl">
                        <SelectItem value="baixa" className="cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">🟢 Baixa</SelectItem>
                        <SelectItem value="media" className="cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">🟡 Média</SelectItem>
                        <SelectItem value="alta" className="cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">🔴 Alta</SelectItem>
                        <SelectItem value="critica" className="cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">🔴 Crítica</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Botões */}
                  <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <Button
                      type="button"
                      onClick={handleSaveEditedChamado}
                      disabled={updateChamadoMutation.isPending || updateDeliveryOrderDetailsMutation.isPending}
                      className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                    >
                      {(updateChamadoMutation.isPending || updateDeliveryOrderDetailsMutation.isPending) ? 'Salvando...' : 'Salvar'}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setShowEditCard(false)}
                      variant="outline"
                      className="flex-1 border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}


function TrackingPage() {
  const [searchTerm, setSearchTerm] = React.useState('');

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
        <h2 className="text-2xl font-bold text-slate-900 mb-6">Rastreamentos</h2>

        <div className="flex flex-col md:flex-row gap-4 mb-6">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-3 w-5 h-5 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar código..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <select className="px-4 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
            <option value="all">Todas</option>
          </select>
          <select className="px-4 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
            <option value="all">Todos</option>
          </select>
          <button className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white font-medium rounded-lg transition-colors flex items-center gap-2">
            <Plus className="w-5 h-5" />
            Novo
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 bg-white rounded-2xl shadow-lg p-6 border border-slate-100">
          <h3 className="text-lg font-bold text-slate-900 mb-4">Lista de Rastreamentos</h3>
          <div className="flex items-center justify-center h-40 text-center">
            <p className="text-slate-500">Carregando...</p>
          </div>
        </div>
        <div className="lg:col-span-2 bg-white rounded-2xl shadow-lg p-6 border border-slate-100 flex flex-col items-center justify-center h-80">
          <PackageSearch className="w-16 h-16 text-slate-300 mb-4" />
          <h3 className="text-lg font-bold text-slate-900 mb-2">Selecione um rastreamento para ver detalhes</h3>
          <p className="text-slate-600">Clique em um rastreamento da lista</p>
        </div>
      </div>
    </div>
  );
}

function SettingsPagePlaceholder() {
  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
        <h2 className="text-2xl font-bold text-slate-900 mb-4">Configurações</h2>
        <p className="text-slate-600">Personalize sua experiência no MegaDesk.</p>
      </div>
    </div>
  );
}

// BotConfigPage é importada de BotConfigPage.tsx

const HERMES_TYPING_CONTENT = "Assistente está digitando…";

type HermesChatMessage = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  timestamp?: number;
  functionCalls?: string[];
  pendingActionRequest?: {
    id: string;
    toolName: string;
    type: "MUTATION";
    actionType: "CREATE_TICKET" | "UPDATE_TICKET_STATUS" | "ASSIGN_TICKET" | "ADD_TICKET_ACTIVITY" | "CREATE_CLIENT" | "UPDATE_CLIENT" | "ADD_CLIENT_TIMELINE" | "CREATE_PROPOSAL" | "UPDATE_PROPOSAL_STATUS" | "SEND_PROPOSAL_WHATSAPP" | "SEND_WHATSAPP_MESSAGE" | "RESCHEDULE_PROSPECTING_QUEUE" | "CREATE_PRODUCT" | "UPDATE_PRODUCT" | "LINK_PRODUCT_SUPPLIER" | "UPDATE_SERVICE" | "CREATE_SERVICE" | "CREATE_SUPPLIER" | "UPDATE_SUPPLIER" | "REQUEST_PURCHASE" | "SEND_SUPPLIER_MESSAGE" | "SEND_WHATSAPP_OUTBOUND";
    args: Record<string, unknown>;
    status: "PENDING_APPROVAL";
    summary?: string;
  };
  actionState?: "EXECUTING" | "EXECUTED" | "CANCELLED" | "FAILED";
  actionMessage?: string;
  actionEntityId?: string;
};

function formatAssistantMessageContent(msg: { content?: string; pendingActionRequest?: unknown }): string {
  const content = msg.content?.trim() || "";
  const isToolLeak = /^[a-zA-Z0-9_]+\s*\(\{?[\s\S]*?\}?\);?$/i.test(content) ||
    /^(?:get_|create_|update_|delete_|add_|link_|send_|request_)[a-zA-Z0-9_]+\s*\(/i.test(content);
  if (isToolLeak || content === "Sem resposta do modelo." || !content) {
    if (msg.pendingActionRequest) {
      return "Preparei a solicitação abaixo para sua aprovação:";
    }
    if (isToolLeak) {
      return "Consultei os dados no sistema para você.";
    }
  }
  return msg.content || "";
}

function AIAssistantPage() {
  return <AIAssistant />;
}

function LegacyAIAssistantPage() {
  // IMPORTANTE: usar a mesma chave que o login salva a sessão
  const SESSION_KEY = "megadesk_session_v1";

  // Ler sessão de forma reativa — atualiza se o localStorage mudar
  const [session, setSession] = React.useState<any>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  // Ouvir mudanças no localStorage (ex: login em outra aba)
  React.useEffect(() => {
    const handler = () => {
      try {
        const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
        setSession(raw ? JSON.parse(raw) : null);
      } catch { setSession(null); }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  const clientId = session?.clientId ?? "";
  // Use email as userId for history (stable identifier)
  const userId = session?.userEmail ?? "";

  type ChatMessage = HermesChatMessage;

  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [geminiConfigured, setGeminiConfigured] = React.useState<boolean | null>(null);
  const [historyLoaded, setHistoryLoaded] = React.useState(false);
  const messagesEndRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const lastSentTextRef = React.useRef<string>("");
  const lastSentTimeRef = React.useRef<number>(0);
  const watchdogTimerRef = React.useRef<NodeJS.Timeout | null>(null);

  React.useEffect(() => {
    return () => {
      if (watchdogTimerRef.current) clearTimeout(watchdogTimerRef.current);
    };
  }, []);

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = "smooth") => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior, block: "end" });
    });
  }, []);

  // Scroll suave automático sempre que as mensagens mudarem ou status de envio alterar
  React.useEffect(() => {
    scrollToBottom(historyLoaded ? "smooth" : "auto");
  }, [messages.length, sending, historyLoaded, scrollToBottom]);

  // Verificar se Gemini está configurado
  const { data: geminiConfig } = trpc.assistant.checkGeminiConfig.useQuery(
    { clientId },
    { enabled: !!clientId, refetchOnWindowFocus: false }
  );

  React.useEffect(() => {
    if (geminiConfig !== undefined) {
      setGeminiConfigured(geminiConfig.configured);
    }
  }, [geminiConfig]);

  // Carregar histórico do banco
  const { data: historyData } = trpc.assistant.getHistory.useQuery(
    { clientId, userId },
    { enabled: !!clientId && !!userId, refetchOnWindowFocus: false, refetchOnMount: "always" }
  );

  const trpcUtils = trpc.useUtils?.() ?? (trpc as any).useContext?.();

  // Inicializa e hidrata o chat a partir do histórico do banco
  React.useEffect(() => {
    if (!historyData?.history) return;
    const rawHistory = historyData.history as Array<{
      role: "user" | "assistant";
      content: string;
      timestamp?: number;
      pendingActionRequest?: any;
    }>;

    let lastTs = 0;
    const initialList: ChatMessage[] = rawHistory.map((m, idx) => {
      let ts = typeof m.timestamp === "number" && Number.isFinite(m.timestamp) && m.timestamp > 0
        ? m.timestamp
        : 0;

      if (!ts) {
        const fallbackBase = Date.now() - (rawHistory.length - idx) * 2000;
        ts = lastTs > 0 ? Math.max(lastTs + 1, fallbackBase) : fallbackBase;
      }
      lastTs = ts;

      return {
        id: `hist-${idx}-${ts}`,
        role: m.role,
        content: m.content,
        timestamp: ts,
        pendingActionRequest: m.pendingActionRequest,
      };
    });

    initialList.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    setMessages(prev => {
      // Se estiver em processo de envio local, não descarta a mensagem do usuário que ainda não voltou do server
      if (prev.length > 0 && sending) {
        return prev;
      }
      return initialList;
    });
    setHistoryLoaded(true);
  }, [historyData, sending]);

  const chatMutation = trpc.assistant.clientChat.useMutation({
    onSuccess: () => {
      setSending(false);
      void trpcUtils.assistant.getHistory.invalidate();
    },
    onError: () => {
      setSending(false);
    },
    onSettled: () => {
      setSending(false);
      void trpcUtils.assistant.getHistory.invalidate();
    },
  });
  const clearHistoryMutation = trpc.assistant.clearHistory.useMutation();
  const executeActionMutation = trpc.assistant.executeAction.useMutation();
  const cancelActionMutation = trpc.assistant.cancelAction.useMutation();

  const updatePendingActionCard = (actionId: string, patch: Pick<ChatMessage, "actionState" | "actionMessage"> & Partial<Pick<ChatMessage, "actionEntityId">>) => {
    setMessages(previous => previous.map(message => message.pendingActionRequest?.id === actionId ? { ...message, ...patch } : message));
  };

  const confirmPendingAction = async (request: NonNullable<ChatMessage["pendingActionRequest"]>) => {
    if (executeActionMutation.isPending || cancelActionMutation.isPending) return;
    updatePendingActionCard(request.id, { actionState: "EXECUTING", actionMessage: "Executando a ação aprovada…" });
    try {
      const result = await executeActionMutation.mutateAsync({
        actionId: request.id,
        actionType: request.actionType,
        payload: request.args,
      });
      updatePendingActionCard(request.id, { actionState: "EXECUTED", actionMessage: result.message, actionEntityId: "entityId" in result ? String(result.entityId) : undefined });
      const entityIdPart = "entityId" in result && result.entityId ? ` (ID: #${result.entityId})` : "";
      setMessages(previous => [...previous, {
        id: "action-" + Date.now(),
        role: "assistant",
        content: `✓ [Ação Concluída] ${result.message}${entityIdPart}`,
        timestamp: Date.now(),
      }]);
      void trpcUtils.assistant.getHistory.invalidate();
      scrollToBottom("smooth");
    } catch (error: any) {
      updatePendingActionCard(request.id, { actionState: "FAILED", actionMessage: error?.message ?? "Não foi possível executar a ação." });
    }
  };

  const cancelPendingAction = async (request: NonNullable<ChatMessage["pendingActionRequest"]>) => {
    if (executeActionMutation.isPending || cancelActionMutation.isPending) return;
    try {
      await cancelActionMutation.mutateAsync({ actionId: request.id, actionType: request.actionType });
      updatePendingActionCard(request.id, { actionState: "CANCELLED", actionMessage: "Ação cancelada. Nenhuma alteração foi executada." });
      setMessages(previous => [...previous, {
        id: "cancel-" + Date.now(),
        role: "assistant",
        content: "❌ Ação cancelada pelo usuário.",
        timestamp: Date.now(),
      }]);
      void trpcUtils.assistant.getHistory.invalidate();
      scrollToBottom("smooth");
    } catch (error: any) {
      updatePendingActionCard(request.id, { actionState: "FAILED", actionMessage: error?.message ?? "Não foi possível cancelar a ação." });
    }
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || sending) return;

    // Previne disparos concorrentes ou duplicados da mesma mensagem em curto intervalo (< 2s)
    const now = Date.now();
    if (text === lastSentTextRef.current && now - lastSentTimeRef.current < 2000) {
      return;
    }
    lastSentTextRef.current = text;
    lastSentTimeRef.current = now;

    // Chat append-only: adiciona mensagem do usuário no final da lista
    const userMsg: ChatMessage = {
      id: "msg-" + Date.now(),
      role: "user",
      content: text,
      timestamp: Date.now(),
    };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setSending(true);
    scrollToBottom("smooth");

    // Watchdog de segurança no client: se o servidor não responder em 50 segundos, destrava a interface
    if (watchdogTimerRef.current) clearTimeout(watchdogTimerRef.current);
    watchdogTimerRef.current = setTimeout(() => {
      setSending(prev => {
        if (prev) {
          console.warn("[Home Chat] Watchdog timeout acionado após 50s de espera.");
          setMessages(m => [
            ...m,
            {
              id: "watchdog-" + Date.now(),
              role: "assistant",
              content: "⚠️ O assistente demorou para responder e a conexão expirou. A interface foi destravada para que você possa enviar novamente sem precisar atualizar a página.",
              timestamp: Date.now(),
            },
          ]);
          return false;
        }
        return false;
      });
      watchdogTimerRef.current = null;
    }, 50000);

    try {
      const result = await chatMutation.mutateAsync({ clientId, userId, message: text });
      const assistantMsg: ChatMessage = {
        id: "asst-" + Date.now(),
        role: "assistant",
        content: formatAssistantMessageContent({ content: result.response, pendingActionRequest: result.pendingActionRequest }),
        timestamp: Date.now(),
        functionCalls: result.functionCallsMade,
        pendingActionRequest: result.pendingActionRequest,
      };
      setMessages(prev => [...prev, assistantMsg]);
    } catch {
      // Mensagens de erro só aparecem se o watchdog ainda estiver ativo (não expirou)
      if (watchdogTimerRef.current) {
        setMessages(prev => [
          ...prev,
          {
            id: "err-" + Date.now(),
            role: "assistant",
            content: "⚠️ Tive uma instabilidade ao processar seu pedido. Por favor, tente novamente.",
            timestamp: Date.now(),
          },
        ]);
      }
    } finally {
      if (watchdogTimerRef.current) {
        clearTimeout(watchdogTimerRef.current);
        watchdogTimerRef.current = null;
      }
      setSending(false);
      textareaRef.current?.focus();
      scrollToBottom("smooth");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleClearHistory = async () => {
    if (!confirm("Limpar todo o histórico de conversa com o Assistente IA?")) return;
    await clearHistoryMutation.mutateAsync({ clientId, userId });
    trpcUtils.assistant.getHistory.setData({ clientId, userId }, { ok: true, history: [] });
    setMessages([]);
    setHistoryLoaded(false);
  };

  // Sugestões rápidas
  const suggestions = [
    "Quantas vendas tivemos hoje?",
    "Quantos chamados estão abertos?",
    "Resumo das conversas desta semana",
    "Quais produtos temos em estoque?",
  ];

  // Sem token configurado
  if (geminiConfigured === false) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[400px] gap-6">
        <div className="w-16 h-16 rounded-2xl bg-amber-100 flex items-center justify-center">
          <Sparkles className="w-8 h-8 text-amber-500" />
        </div>
        <div className="text-center max-w-md">
          <h2 className="text-xl font-bold text-slate-900 mb-2">Token de IA não configurado</h2>
          <p className="text-slate-500 text-sm">
            O Assistente IA precisa de um token de IA configurado pelo administrador.
            Entre em contato com o suporte para ativar esta funcionalidade.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-140px)] bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-900 to-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Assistente IA</h2>
            <p className="text-xs text-slate-400">Tecnologia de IA • {session?.company}</p>
          </div>
        </div>
        <button
          onClick={handleClearHistory}
          className="text-xs text-slate-400 hover:text-red-400 transition-colors px-3 py-1.5 rounded-lg hover:bg-red-900/20"
          title="Limpar histórico"
        >
          Limpar histórico
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 bg-slate-50">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-6 py-12">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 flex items-center justify-center">
              <Sparkles className="w-7 h-7 text-emerald-500" />
            </div>
            <div className="text-center">
              <h3 className="text-lg font-semibold text-slate-800 mb-1">Como posso ajudar?</h3>
              <p className="text-sm text-slate-500">Faça perguntas sobre vendas, chamados, conversas ou qualquer dado do sistema.</p>
            </div>
            <div className="grid grid-cols-2 gap-3 w-full max-w-lg">
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => { setInput(s); textareaRef.current?.focus(); }}
                  className="text-left px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 transition-all duration-150 shadow-sm"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
            {msg.role === "assistant" && (
              <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center flex-shrink-0 mt-1">
                <Sparkles className="w-4 h-4 text-emerald-600" />
              </div>
            )}
            <div className={`max-w-[75%] ${msg.role === "user" ? "order-first" : ""}`}>
              <div
                className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${msg.role === "user"
                  ? "bg-emerald-600 text-white rounded-tr-sm"
                  : msg.content === HERMES_TYPING_CONTENT
                    ? "bg-white border border-slate-200 text-slate-400 rounded-tl-sm"
                    : "bg-white border border-slate-200 text-slate-800 rounded-tl-sm shadow-sm"
                  }`}
              >
                {msg.content === HERMES_TYPING_CONTENT ? (
                  <span className="flex items-center gap-2" aria-live="polite">
                    <span className="flex gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                      <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                      <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                    </span>
                    <span>Assistente está digitando…</span>
                  </span>
                ) : (
                  <div className="whitespace-pre-wrap">{msg.role === "assistant" ? formatAssistantMessageContent(msg) : msg.content}</div>
                )}
              </div>
              {msg.functionCalls && msg.functionCalls.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {msg.functionCalls.map((fc) => (
                    <span key={fc} className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">
                      🔍 {fc.replace(/_/g, " ")}
                    </span>
                  ))}
                </div>
              )}
              {msg.pendingActionRequest && (
                <div className="mt-2 rounded-xl border border-sky-500/40 bg-slate-900/90 p-4 text-xs text-slate-100 shadow-sm">
                  <p className="font-semibold text-sky-200">
                    {msg.pendingActionRequest.actionType === "SEND_WHATSAPP_OUTBOUND"
                      ? "Disparo Ativo de Mensagens via WhatsApp"
                      : msg.pendingActionRequest.actionType === "RESCHEDULE_PROSPECTING_QUEUE"
                        ? "Reagendamento da Fila de Prospecção B2B"
                        : "Ação sugerida pelo Assistente que requer sua aprovação"}
                  </p>
                  <p className="mt-1 text-slate-300">{msg.pendingActionRequest.summary ?? `${msg.pendingActionRequest.actionType === "RESCHEDULE_PROSPECTING_QUEUE" ? "Reagendamento em lote da fila de prospecção" : msg.pendingActionRequest.actionType.includes("PROPOSAL") ? "Nova Proposta Comercial" : msg.pendingActionRequest.actionType.includes("CLIENT") ? "Proposta de Ação: Cadastro de Cliente" : msg.pendingActionRequest.actionType.includes("PRODUCT") ? "Produto ERP" : msg.pendingActionRequest.actionType.includes("SUPPLIER") ? "Fornecedor" : msg.pendingActionRequest.actionType === "REQUEST_PURCHASE" ? "Pedido de compra" : msg.pendingActionRequest.actionType.includes("SERVICE") ? "Serviço ERP" : msg.pendingActionRequest.toolName.replace(/_/g, " ")}`} — nenhuma alteração foi executada.</p>
                  {msg.pendingActionRequest.actionType === "SEND_WHATSAPP_OUTBOUND" ? (
                    <div className="mt-3 space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                          WhatsApp Outbound
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {msg.pendingActionRequest.args.category === "supplier_quote"
                            ? "Cotação para Fornecedores"
                            : msg.pendingActionRequest.args.category === "customer_followup"
                              ? "Follow-up de Clientes"
                              : "Disparo Ativo"}
                        </span>
                      </div>

                      {/* Caixa com o texto da mensagem a ser enviada */}
                      <div className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-3">
                        <p className="text-[11px] font-semibold text-slate-400 mb-1">Mensagem a ser disparada:</p>
                        <p className="text-xs text-slate-200 whitespace-pre-wrap font-sans">
                          {String(msg.pendingActionRequest.args.message || "")}
                        </p>
                      </div>

                      {/* Lista de destinatários */}
                      <div className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-3">
                        <p className="text-[11px] font-semibold text-slate-400 mb-2">
                          Destinatários ({Array.isArray(msg.pendingActionRequest.args.recipients) ? msg.pendingActionRequest.args.recipients.length : 0}):
                        </p>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {Array.isArray(msg.pendingActionRequest.args.recipients) &&
                            (msg.pendingActionRequest.args.recipients as Array<{ name?: string; phone?: string }>).map((r, rIdx) => (
                              <div key={rIdx} className="flex items-center justify-between text-xs bg-slate-900/60 rounded px-2.5 py-1.5 border border-slate-800">
                                <span className="font-medium text-slate-200">{r.name || "Contato"}</span>
                                <span className="font-mono text-slate-400 text-[11px]">{validations.formatPhone(r.phone || "")}</span>
                              </div>
                            ))}
                        </div>
                      </div>

                      {msg.actionState === "EXECUTED" && (
                        <span className="mt-3 inline-block rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-semibold text-emerald-300">
                          ✓ Mensagens disparadas com sucesso!
                        </span>
                      )}
                      {msg.actionMessage && (
                        <p className={`mt-3 ${msg.actionState === "FAILED" ? "text-rose-300" : msg.actionState === "EXECUTED" ? "text-emerald-300" : "text-slate-300"}`}>
                          {msg.actionMessage}
                        </p>
                      )}
                      {!msg.actionState && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            className="bg-emerald-600 text-white hover:bg-emerald-500 font-semibold shadow-sm"
                            onClick={() => void confirmPendingAction(msg.pendingActionRequest!)}
                          >
                            Confirmar e Disparar Mensagens via WhatsApp
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-slate-600 bg-transparent text-slate-200 hover:bg-slate-800"
                            onClick={() => void cancelPendingAction(msg.pendingActionRequest!)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <dl className="mt-3 grid gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/60 p-2.5 text-slate-300">
                        {Object.entries(msg.pendingActionRequest.args).map(([key, value]) => (
                          <div key={key} className="flex items-start justify-between gap-3">
                            <dt className="capitalize text-slate-500">{key.replace(/([A-Z])/g, " $1")}</dt>
                            <dd className="max-w-[60%] break-words text-right text-slate-200">{typeof value === "boolean" ? (value ? "Sim" : "Não") : Array.isArray(value) ? `${value.length} item(ns)` : typeof value === "object" && value ? "Dados estruturados" : String(value)}</dd>
                          </div>
                        ))}
                      </dl>
                      {Array.isArray(msg.pendingActionRequest.args.items) && (
                        <table className="mt-2 w-full rounded-lg border border-slate-700/80 text-left text-slate-300">
                          <thead><tr className="text-slate-500"><th className="p-1.5">Item</th><th className="p-1.5">Qtd</th><th className="p-1.5">Unit.</th></tr></thead>
                          <tbody>
                            {(msg.pendingActionRequest.args.items as Array<Record<string, unknown>>).map((item, itemIndex) => (
                              <tr key={itemIndex}><td className="p-1.5">{String(item.productName ?? item.description ?? item.productId ?? "")}</td><td className="p-1.5">{String(item.quantity ?? "")}</td><td className="p-1.5">R$ {Number(item.unitPrice ?? 0).toFixed(2).replace(".", ",")}</td></tr>
                            ))}
                          </tbody>
                          <tfoot><tr className="font-semibold text-slate-100"><td className="p-1.5" colSpan={2}>Valor total</td><td className="p-1.5">R$ {(msg.pendingActionRequest.args.items as Array<Record<string, unknown>>).reduce((sum, item) => sum + Number(item.quantity ?? 0) * Number(item.unitPrice ?? 0), 0).toFixed(2).replace(".", ",")}</td></tr></tfoot>
                        </table>
                      )}
                      {msg.actionState === "EXECUTED" && (
                        <span className="mt-3 inline-block rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-semibold text-emerald-300">✓ Concluído com sucesso{msg.actionEntityId ? ` · registro ${msg.actionEntityId}` : ""}</span>
                      )}
                      {msg.actionMessage && (
                        <p className={`mt-3 ${msg.actionState === "FAILED" ? "text-rose-300" : msg.actionState === "EXECUTED" ? "text-emerald-300" : "text-slate-300"}`}>{msg.actionMessage}</p>
                      )}
                      {!msg.actionState && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button size="sm" className="bg-sky-600 text-white hover:bg-sky-500" onClick={() => void confirmPendingAction(msg.pendingActionRequest!)}>
                            {msg.pendingActionRequest.actionType === "RESCHEDULE_PROSPECTING_QUEUE" ? "Confirmar Reagendamento" : "Confirmar e Criar no Sistema"}
                          </Button>
                          <Button size="sm" variant="outline" className="border-slate-600 bg-transparent text-slate-200 hover:bg-slate-800" onClick={() => void cancelPendingAction(msg.pendingActionRequest!)}>
                            Rejeitar/Cancelar
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              <p className="text-xs text-slate-400 mt-1 px-1">
                {formatTime(msg.timestamp)}
              </p>
            </div>
            {msg.role === "user" && (
              <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center flex-shrink-0 mt-1">
                <span className="text-xs font-bold text-slate-600">{(session?.userName ?? "U").charAt(0).toUpperCase()}</span>
              </div>
            )}
          </div>
        ))}
        {sending && (
          <div className="flex gap-3 justify-start animate-fade-in">
            <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center flex-shrink-0 mt-1">
              <Sparkles className="w-4 h-4 text-emerald-600 animate-spin" />
            </div>
            <div className="max-w-[75%]">
              <div className="rounded-2xl px-4 py-3 text-sm leading-relaxed bg-white border border-slate-200 text-slate-500 rounded-tl-sm shadow-sm">
                <span className="flex items-center gap-2" aria-live="polite">
                  <span className="flex gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                    <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                    <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                  </span>
                  <span className="font-medium text-slate-600">Assistente está consultando os dados da operação...</span>
                </span>
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-6 py-4 border-t border-slate-100 bg-white">
        <div className="flex gap-3 items-end">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Digite sua mensagem... (Enter para enviar, Shift+Enter para nova linha)"
            rows={1}
            className="flex-1 resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-transparent transition-all bg-slate-50"
            style={{ maxHeight: "120px", overflowY: "auto" }}
            disabled={sending}
          />
          <button
            onClick={handleSend}
            disabled={!input.trim() || sending}
            className="w-11 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:cursor-not-allowed text-white flex items-center justify-center transition-all duration-150 active:scale-95 flex-shrink-0"
          >
            {sending ? (
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 22 6.477 22 12h-4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
              </svg>
            )}
          </button>
        </div>
        <p className="text-xs text-slate-400 mt-2 text-center">
          O assistente pode consultar dados do sistema em tempo real quando necessário.
        </p>
      </div>
    </div>
  );
}

function NotificationsPage() {
  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
        <h2 className="text-2xl font-bold text-slate-900 mb-4">Notificações</h2>
        <p className="text-slate-600">Gerencie suas notificações e alertas.</p>
      </div>
    </div>
  );
}



function getActiveModuleName(active: RouteId): string {
  if (active === "conversations" || active === "active-attendance") return "Atendimento";
  if (active === "tickets") return "Tickets";
  if (active === "motoboy-deliveries") return "Minhas Entregas";
  if (active === "motoboy-earnings") return "Minhas Corridas & Ganhos";
  if (active === "tracking") return "Rastreamento";
  if (active.startsWith("crm-")) return "CRM";
  if (active.startsWith("erp-")) return "ERP";
  if (active === "ai-assistant") return "Assistente IA";
  if (active === "ai-token-usage") return "Consumo de IA";
  if (active === "whatsapp-config") return "WhatsApp";
  if (active === "settings" || active === "admin-settings") return "Configurações";
  if (active === "notifications") return "Notificações";
  return "Home";
}

export interface AuthenticatedShellProps {
  session: MegaDeskSession;
  onLogout?: () => void;
  onSessionUpdate?: (session: MegaDeskSession) => void;
}

export function AuthenticatedShell({
  session,
  onLogout,
  onSessionUpdate,
}: AuthenticatedShellProps) {
  const { theme, toggleTheme } = useTheme();
  const [active, setActive] = useState<RouteId>(() => {
    if (window.location.pathname === "/clientes" || window.location.pathname === "/erp/clientes") {
      // Legacy redirect: `/erp/clientes${window.location.search}${window.location.hash}`
      window.history.replaceState(null, "", `/crm/clientes${window.location.search}${window.location.hash}`);
      return "crm-clients";
    }
    if (window.location.pathname === "/erp/orcamentos") {
      window.history.replaceState(null, "", `/crm/propostas${window.location.search}${window.location.hash}`);
      return "crm-proposals";
    }
    if (window.location.pathname === "/erp/produtos") return "erp-products";
    if (window.location.pathname === "/erp/servicos") return "erp-services";
    if (window.location.pathname === "/erp/estoque") return "erp-stock";
    if (window.location.pathname === "/erp/fornecedores") return "erp-suppliers";
    if (window.location.pathname === "/erp/compras") return "erp-purchases";
    if (readSalesRoute(window.location.pathname).matches) return "erp-sales";
    if (window.location.pathname === "/erp/financeiro") return "erp-finance";
    if (window.location.pathname === "/erp/fiscal") return "erp-fiscal";
    if (window.location.pathname === "/erp/relatorios") return "erp-reports";
    if (window.location.pathname === "/erp") return "erp-summary";
    if (window.location.pathname === "/crm/clientes") return "crm-clients";
    if (window.location.pathname === "/crm/funil") return "crm-pipeline";
    if (window.location.pathname === "/crm/leads") return "crm-leads";
    if (window.location.pathname === "/crm/prospeccao") return "crm-prospecting";
    if (window.location.pathname === "/crm/campanhas") return "crm-campaigns";
    if (window.location.pathname === "/crm/atividades") return "crm-activities";
    if (window.location.pathname === "/crm/propostas" || (window.location.pathname === "/crm" && new URLSearchParams(window.location.search).get("tab") === "proposals")) return "crm-proposals";
    if (window.location.pathname === "/crm/automacoes") return "crm-automations";
    if (window.location.pathname === "/tickets-restaurante") return "tickets-restaurant";
    if (window.location.pathname === "/tickets") return "tickets";
    if (window.location.pathname === "/crm/relatorios") return "crm-reports";
    if (window.location.pathname === "/crm") return "crm-summary";
    const stored = localStorage.getItem(MEGADESK_ACTIVE_PAGE_KEY);
    return stored === "active-attendance" ? "conversations" : (stored as RouteId) || "home";
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const sidebarRef = React.useRef<HTMLDivElement>(null);
  const sidebarTriggerRef = React.useRef<HTMLButtonElement>(null);
  const mainContentRef = React.useRef<HTMLElement>(null);
  const [indicadores, setIndicadores] = useState<any>(null);
  const [activeCrmClientId, setActiveCrmClientId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("crmClientId"));
  const [activeSalePublicId, setActiveSalePublicId] = useState<string | null>(() => {
    const route = readSalesRoute(window.location.pathname);
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    const isCrmProposals = window.location.pathname === "/crm/propostas" || (window.location.pathname === "/crm" && tabParam === "proposals");
    return route.salePublicId ?? (isCrmProposals ? new URLSearchParams(window.location.search).get("salePublicId") : null);
  });
  const [homeNavIntent, setHomeNavIntent] = useState<{ tab: "overview" | "admin"; subTab?: AdminHubSubTab; token: number } | null>(null);
  const [attendanceIntent, setAttendanceIntent] = useState(() => {
    const restoreLegacyAttendance = localStorage.getItem(MEGADESK_ACTIVE_PAGE_KEY) === "active-attendance";
    return createAttendanceLaunchIntent(
      restoreLegacyAttendance,
      restoreLegacyAttendance ? localStorage.getItem('MEGADESK_ACTIVE_ATTENDANCE_PHONE') ?? '' : '',
    );
  });
  const closeMobileSidebar = React.useCallback((restoreFocus = true) => {
    setSidebarOpen(false);
    if (restoreFocus) window.setTimeout(() => sidebarTriggerRef.current?.focus(), 0);
  }, []);
  const navigateToRoute = React.useCallback((route: RouteId, options?: { replace?: boolean; crmClientId?: string; salePublicId?: string; settingsTab?: string }) => {
    const isLegacyAttendanceRoute = route === "active-attendance";
    const isLegacyClientsRoute = route === "erp-clients";
    const targetRoute: RouteId = isLegacyAttendanceRoute ? "conversations" : isLegacyClientsRoute ? "crm-clients" : route;
    if (isLegacyAttendanceRoute) setAttendanceIntent(current => queueAttendanceLaunchIntent(current));
    const path = targetRoute === "crm-clients"
      ? `/crm/clientes${options?.crmClientId ? `?crmClientId=${encodeURIComponent(options.crmClientId)}` : ""}`
      : targetRoute === "erp-products"
        ? "/erp/produtos"
        : targetRoute === "erp-services"
          ? "/erp/servicos"
          : targetRoute === "erp-stock"
            ? "/erp/estoque"
            : targetRoute === "erp-suppliers"
              ? "/erp/fornecedores"
              : targetRoute === "erp-sales"
                ? buildSalesPath(
                  options?.salePublicId,
                  readSalesRoute(window.location.pathname).matches ? window.location.search : ""
                )
                : targetRoute === "erp-finance"
                  ? "/erp/financeiro"
                  : targetRoute === "erp-fiscal"
                    ? "/erp/fiscal"
                    : targetRoute === "erp-reports"
                      ? "/erp/relatorios"
                      : targetRoute === "erp-purchases"
                        ? "/erp/compras"
                        : targetRoute === "erp-summary"
                          ? "/erp"
                          : targetRoute === "crm-pipeline"
                            ? "/crm/funil"
                            : targetRoute === "crm-leads"
                              ? "/crm/leads"
                            : targetRoute === "crm-prospecting"
                              ? "/crm/prospeccao"
                              : targetRoute === "crm-campaigns"
                                ? "/crm/campanhas"
                              : targetRoute === "crm-activities"
                                ? "/crm/atividades"
                                : targetRoute === "crm-proposals"
                                  ? `/crm/propostas${options?.salePublicId ? `?salePublicId=${encodeURIComponent(options.salePublicId)}` : ""}`
                                  : targetRoute === "crm-automations"
                                    ? "/crm/automacoes"
                                    : targetRoute === "crm-reports"
                                      ? "/crm/relatorios"
                                      : targetRoute === "crm-summary"
                                        ? "/crm"
                                        : targetRoute === "tickets"
                                          ? "/tickets"
                                          : targetRoute === "tickets-restaurant"
                                            ? "/tickets-restaurante"
                                            : targetRoute === "settings" && options?.settingsTab
                                              ? `/?tab=${encodeURIComponent(options.settingsTab)}`
                                              : "/";
    window.history[options?.replace ? "replaceState" : "pushState"](null, "", path);
    setActiveCrmClientId(targetRoute === "crm-clients" ? options?.crmClientId ?? null : null);
    setActiveSalePublicId(targetRoute === "erp-sales" || targetRoute === "crm-proposals" ? options?.salePublicId ?? null : null);
    setActive(targetRoute);
    if (targetRoute === "settings" && options?.settingsTab) {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("megadesk-settings-tab", { detail: { tab: options.settingsTab } }));
      }, 0);
    }
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
      setMobileDrawerOpen(false);
      window.setTimeout(() => mainContentRef.current?.focus(), 0);
    }
  }, []);
  React.useEffect(() => {
    if (session?.userRole === "agent" && active === "erp-reports")
      navigateToRoute("erp-summary", { replace: true });
  }, [active, navigateToRoute, session?.userRole]);
  React.useEffect(() => {
    if (!sidebarOpen || window.innerWidth >= 1024) return;
    window.setTimeout(() => sidebarRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus(), 0);
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeMobileSidebar(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeMobileSidebar, sidebarOpen]);
  const whatsappStatusQuery = trpc.evolution.getStatus.useQuery(
    { clientId: session?.clientId ?? '' },
    {
      enabled: !!session?.clientId,
      staleTime: 60_000,
      refetchInterval: 60_000,
      refetchOnWindowFocus: false,
    },
  );
  const whatsappConnected = whatsappStatusQuery.data?.status === 'connected' && whatsappStatusQuery.data.providerReachable !== false;
  const canStartConversation = !!session?.permissions.includes("conversations");
  const handleClientNavigate = React.useCallback((intent: (CrmWhatsAppIntent & { route?: string }) | { route: "active-attendance"; phone: string; channel?: string; crmClientId?: string }) => {
    if (!canStartConversation || !whatsappConnected) return;
    const normalized = normalizeContactPhone(intent.phone);
    if (normalized.status !== "valid") return;
    if (("route" in intent && intent.route === "active-attendance") || !("crmClientId" in intent) || !intent.crmClientId) {
      setAttendanceIntent(current => ({ ...current, phone: normalized.value }));
      navigateToRoute("active-attendance");
      return;
    }
    sessionStorage.setItem("megadesk-crm-whatsapp-intent", JSON.stringify({ ...intent, phone: normalized.value }));
    navigateToRoute("conversations");
  }, [canStartConversation, navigateToRoute, whatsappConnected]);

  const logoutMutation = trpc.megadesk.logout.useMutation();
  const queryClient = useQueryClient();

  // Persistir página ativa no localStorage. A URL é alterada apenas por navegação explícita.
  useEffect(() => {
    localStorage.setItem(MEGADESK_ACTIVE_PAGE_KEY, active);
  }, [active]);

  useEffect(() => {
    const restoreFromHistory = (event: PopStateEvent) => {
      let path = window.location.pathname;
      if (path === "/clientes" || path === "/erp/clientes") {
        // Legacy redirect: `/erp/clientes${window.location.search}${window.location.hash}`
        window.history.replaceState(null, "", `/crm/clientes${window.location.search}${window.location.hash}`);
        path = "/crm/clientes";
      }
      if (path === "/erp/orcamentos") {
        window.history.replaceState(null, "", `/crm/propostas${window.location.search}${window.location.hash}`);
        path = "/crm/propostas";
      }
      setActiveCrmClientId(path === "/erp/clientes" || path === "/crm/clientes" ? new URLSearchParams(window.location.search).get("crmClientId") : null);
      const salesRoute = readSalesRoute(path);
      setActiveSalePublicId(salesRoute.matches ? salesRoute.salePublicId : null);
      setActive(path === "/tickets-restaurante" ? "tickets-restaurant" : path === "/tickets" ? "tickets" : path === "/erp/clientes" ? "erp-clients" : path === "/erp/produtos" ? "erp-products" : path === "/erp/servicos" ? "erp-services" : path === "/erp/estoque" ? "erp-stock" : path === "/erp/fornecedores" ? "erp-suppliers" : path === "/erp/compras" ? "erp-purchases" : salesRoute.matches ? "erp-sales" : path === "/erp/financeiro" ? "erp-finance" : path === "/erp/fiscal" ? "erp-fiscal" : path === "/erp/relatorios" ? "erp-reports" : path === "/erp" ? "erp-summary" : path === "/crm/clientes" ? "crm-clients" : path === "/crm/funil" ? "crm-pipeline" : path === "/crm/leads" ? "crm-leads" : path === "/crm/prospeccao" ? "crm-prospecting" : path === "/crm/campanhas" ? "crm-campaigns" : path === "/crm/atividades" ? "crm-activities" : path === "/crm/propostas" ? "crm-proposals" : path === "/crm/automacoes" ? "crm-automations" : path === "/crm/relatorios" ? "crm-reports" : path === "/crm" ? "crm-summary" : event.state?.megadeskRoute === "conversations" ? "conversations" : "home");
      window.setTimeout(() => mainContentRef.current?.focus(), 0);
    };
    window.addEventListener("popstate", restoreFromHistory);
    return () => window.removeEventListener("popstate", restoreFromHistory);
  }, []);

  useEffect(() => {
    if (session && active === "erp-clients" && !canAccessErpClients(session)) {
      const effective = getEffectiveSessionModules(session);
      const first = getFirstEnabledErpSection(effective);
      navigateToRoute(first && first !== "clients" ? (`erp-${first}` as RouteId) : "home", { replace: true });
    }
  }, [active, navigateToRoute, session]);

  useEffect(() => {
    if (session && active === "crm-clients" && !canAccessCrmClients(session)) {
      const effective = getEffectiveSessionModules(session);
      const first = getFirstEnabledCrmSection(effective);
      navigateToRoute(first && first !== "clients" ? (`crm-${first}` as RouteId) : "home", { replace: true });
    }
  }, [active, navigateToRoute, session]);

  // Escutar evento de navegação interna (ex: Atendimento Ativo com número preenchido)
  useEffect(() => {
    const handleNavigate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.route) {
        // Verificar se há número de telefone para preencher
        const phone = typeof detail.phone === 'string' && detail.phone.trim()
          ? detail.phone.trim()
          : localStorage.getItem('MEGADESK_ACTIVE_ATTENDANCE_PHONE');
        if (phone) {
          const norm = normalizeContactPhone(phone);
          const validPhone = norm.status === "valid" ? norm.value : phone;
          setAttendanceIntent(current => ({ ...current, phone: validPhone }));
          localStorage.removeItem('MEGADESK_ACTIVE_ATTENDANCE_PHONE');
        }
        const route = detail.route === "clients" ? "erp-clients" : detail.route as RouteId;
        if (route === "tickets" && detail.mode === "create" && typeof detail.crmClientId === "string") {
          sessionStorage.setItem("MEGADESK_TICKET_INTENT", JSON.stringify({ mode: "create", crmClientId: detail.crmClientId, companyName: detail.companyName, contactName: detail.contactName, conversationId: detail.conversationId }));
        }
        if (route === "home" && (detail.homeTab === "admin" || detail.homeTab === "overview")) {
          setHomeNavIntent({
            tab: detail.homeTab,
            subTab: detail.adminSubTab as AdminHubSubTab | undefined,
            token: Date.now(),
          });
        }
        if (route === "conversations" && typeof detail.conversationId === "string" && detail.conversationId.trim()) {
          try {
            sessionStorage.setItem(
              NOTIFICATION_CONVERSATION_INTENT_KEY,
              JSON.stringify({
                conversationId: detail.conversationId.trim(),
                inbox: detail.conversationInbox,
              })
            );
          } catch {}
        }
        if ((route === "tickets" || route === "tickets-restaurant") && typeof detail.ticketId === "string" && detail.ticketId.trim()) {
          try {
            sessionStorage.setItem(NOTIFICATION_TICKET_INTENT_KEY, detail.ticketId.trim());
          } catch {}
        }
        if (route === "crm-campaigns" && typeof detail.campaignId === "string" && detail.campaignId.trim()) {
          try {
            sessionStorage.setItem(NOTIFICATION_CAMPAIGN_INTENT_KEY, detail.campaignId.trim());
          } catch {}
        }
        navigateToRoute(route, {
          crmClientId: typeof detail.crmClientId === "string" ? detail.crmClientId : undefined,
          salePublicId: typeof detail.salePublicId === "string" ? detail.salePublicId : undefined,
          settingsTab: typeof detail.settingsTab === "string" ? detail.settingsTab : undefined,
        });
      }
    };
    window.addEventListener('megadesk-navigate', handleNavigate);
    return () => window.removeEventListener('megadesk-navigate', handleNavigate);
  }, [navigateToRoute]);

  const enabledModules = getEffectiveSessionModules(session);
  const isMotoboyMode = isRestaurantMotoboySession(session);
  const { preference: shellPersonalization } = useUserPersonalization();
  const sidebarNotificationBadgeStyle = resolveNotificationBadgeStyle(
    shellPersonalization.notificationBadgeColor
  );
  const {
    unreadCount: notificationUnreadCount,
    showSidebarBadge: showNotificationSidebarBadge,
  } = useRealtimeNotificationsMonitor({
    clientId: session?.clientId,
    enabled: !isMotoboyMode && Boolean(session?.clientId),
  });

  React.useEffect(() => {
    if (isMotoboyMode) {
      if (active !== "motoboy-deliveries" && active !== "motoboy-earnings") {
        navigateToRoute("motoboy-deliveries", { replace: true });
      }
      return;
    }
    if (active === "motoboy-deliveries" || active === "motoboy-earnings") {
      navigateToRoute("home", { replace: true });
    }
  }, [isMotoboyMode, active, navigateToRoute]);

  // Proteção e redirecionamento de rotas desabilitadas (Empresa ∩ Usuário, sem bypass para admin)
  React.useEffect(() => {
    if (!session) return;

    if ((active === "conversations" || active === "active-attendance") && !isModuleEnabled(enabledModules, "atendimento")) {
      navigateToRoute("home", { replace: true });
      return;
    }

    if (active === "tickets" && !isModuleEnabled(enabledModules, "chamados")) {
      navigateToRoute(
        isModuleEnabled(enabledModules, "chamados_restaurante") ? "tickets-restaurant" : "home",
        { replace: true },
      );
      return;
    }

    if (active === "tickets-restaurant" && !isModuleEnabled(enabledModules, "chamados_restaurante")) {
      navigateToRoute(
        isModuleEnabled(enabledModules, "chamados") ? "tickets" : "home",
        { replace: true },
      );
      return;
    }

    if ((active === "ai-assistant" || active === "ai-token-usage") && !isModuleEnabled(enabledModules, "assistente_ia")) {
      navigateToRoute("home", { replace: true });
      return;
    }

    if (active === "tracking" && !isModuleEnabled(enabledModules, "delivery") && !isModuleEnabled(enabledModules, "rastreamento")) {
      navigateToRoute("home", { replace: true });
      return;
    }

    if (active.startsWith("crm-")) {
      const section = active.slice(4);
      if (!hasAnyCrmEnabled(enabledModules)) {
        navigateToRoute("home", { replace: true });
        return;
      }
      if (!isCrmSectionEnabled(enabledModules, section)) {
        const first = getFirstEnabledCrmSection(enabledModules);
        navigateToRoute(first ? (`crm-${first}` as RouteId) : "home", { replace: true });
        return;
      }
    }

    if (active.startsWith("erp-")) {
      const section = active.slice(4);
      if (!hasAnyErpEnabled(enabledModules)) {
        navigateToRoute("home", { replace: true });
        return;
      }
      if (!isErpSectionEnabled(enabledModules, section)) {
        const first = getFirstEnabledErpSection(enabledModules);
        navigateToRoute(first ? (`erp-${first}` as RouteId) : "home", { replace: true });
        return;
      }
    }
  }, [session, enabledModules, active, navigateToRoute]);

  const doLogout = async () => {
    void queryClient.cancelQueries();
    try {
      await Promise.race([
        logoutMutation.mutateAsync(),
        new Promise((resolve) => window.setTimeout(resolve, 2500)),
      ]);
    } catch {
      // ignore
    }
    clearSession();
    queryClient.clear();
    localStorage.removeItem(MEGADESK_SESSION_KEY);
    localStorage.removeItem(MEGADESK_ACTIVE_PAGE_KEY);
    localStorage.removeItem("MEGADESK_SELECTED_CONVERSATION_ID");
    localStorage.removeItem("megadesk-session-token");
    localStorage.removeItem("manus-runtime-user-info");
    if (onLogout) {
      onLogout();
    } else {
      window.location.replace("/");
    }
  };

  const navItems = [
    { id: "home" as RouteId, label: "Home", icon: HomeIcon },
    { id: "conversations" as RouteId, label: "Atendimento", icon: MessageCircle },
    { id: "tickets" as RouteId, label: "Tickets", icon: ClipboardList },
    { id: "tickets-restaurant" as RouteId, label: "Tickets", icon: ClipboardList },
    { id: "tracking" as RouteId, label: "Rastreamento", icon: MapPin },
    { id: "crm-summary" as RouteId, label: "CRM", icon: Users },
    { id: "erp-summary" as RouteId, label: "ERP", icon: PackageSearch },
    { id: "ai-assistant" as RouteId, label: "Assistente IA", icon: Sparkles },
    { id: "whatsapp-config" as RouteId, label: "WhatsApp", icon: Smartphone },
    { id: "settings" as RouteId, label: "Configurações", icon: Cog },
    { id: "admin-settings" as RouteId, label: "Configurações Admin", icon: Cog },
    { id: "help" as RouteId, label: "Ajuda", icon: AlertCircle },
    { id: "notifications" as RouteId, label: "Notificações", icon: Bell },
  ];

  const motoboyNavItems = [
    { id: "motoboy-deliveries" as RouteId, label: "Minhas Entregas", icon: Bike },
    { id: "motoboy-earnings" as RouteId, label: "Minhas Corridas & Ganhos", icon: Wallet },
  ];

  // Itens que são sempre visíveis independente de permissões
  const alwaysVisibleItems = ["home", "settings", "help", "notifications"];

  const filteredNavItems = isMotoboyMode
    ? motoboyNavItems
    : navItems.filter(item => {
    // Itens sempre visíveis
    if (alwaysVisibleItems.includes(item.id)) return true;

    // Fonte única de verdade: effectiveModules = companyModules ∩ userPermissions (sem bypass para admin)
    if (item.id === "conversations") {
      return isModuleEnabled(enabledModules, "atendimento");
    }
    if (item.id === "tickets") {
      return isModuleEnabled(enabledModules, "chamados");
    }
    if (item.id === "tickets-restaurant") {
      return isModuleEnabled(enabledModules, "chamados_restaurante");
    }
    if (item.id === "tracking") {
      return isModuleEnabled(enabledModules, "delivery") || isModuleEnabled(enabledModules, "rastreamento");
    }
    if (item.id === "ai-assistant") {
      return isModuleEnabled(enabledModules, "assistente_ia");
    }
    if (item.id.startsWith("crm-")) {
      return hasAnyCrmEnabled(enabledModules);
    }
    if (item.id.startsWith("erp-")) {
      return hasAnyErpEnabled(enabledModules);
    }

    return session.permissions.includes(item.id);
  });

  // Separar itens em seções (Assistente IA permanece no bloco superior de módulos, logo abaixo de ERP; Configurar Bot removido da sidebar)
  const mainNavItems = isMotoboyMode
    ? motoboyNavItems
    : filteredNavItems.filter(item => !["settings", "admin-settings", "help", "notifications"].includes(item.id));
  const settingsNavItems = isMotoboyMode
    ? []
    : filteredNavItems.filter(item => ["settings", "admin-settings", "help", "notifications", "whatsapp-config"].includes(item.id));
  const canAccessClients = canAccessErpClients(session);
  const canAccessSales = isModuleEnabled(enabledModules, "erp.vendas");
  const canAccessFinance = isModuleEnabled(enabledModules, "erp.financeiro");
  const canAccessFiscal = isModuleEnabled(enabledModules, "erp.fiscal");
  const canAccessReports = isModuleEnabled(enabledModules, "erp.relatorios");
  const erpSection = (active === "erp-clients" ? "clients" : active === "erp-products" ? "products" : active === "erp-services" ? "services" : active === "erp-stock" ? "stock" : active === "erp-suppliers" ? "suppliers" : active === "erp-purchases" ? "purchases" : active === "erp-sales" ? "sales" : active === "erp-finance" ? "finance" : active === "erp-fiscal" ? "fiscal" : active === "erp-reports" ? "reports" : "summary") as ErpSection;
  const navigateToErpSection = (section: ErpSection) => navigateToRoute(section === "clients" ? "erp-clients" : section === "products" ? "erp-products" : section === "services" ? "erp-services" : section === "stock" ? "erp-stock" : section === "suppliers" ? "erp-suppliers" : section === "purchases" ? "erp-purchases" : section === "sales" ? "erp-sales" : section === "finance" ? "erp-finance" : section === "fiscal" ? "erp-fiscal" : section === "reports" ? "erp-reports" : "erp-summary");
  const erpTopbarItems = getErpTopbarItems({
    canAccessClients: false,
    canAccessSales,
    canAccessFinance,
    canAccessFiscal,
    canAccessReports,
    enabledModules,
    onNavigate: navigateToErpSection,
  });
  const crmSection = (active === "crm-pipeline" ? "pipeline" : active === "crm-leads" ? "leads" : active === "crm-prospecting" ? "prospecting" : active === "crm-campaigns" ? "campaigns" : active === "crm-clients" ? "clients" : active === "crm-activities" ? "activities" : active === "crm-proposals" ? "proposals" : active === "crm-automations" ? "automations" : active === "crm-reports" ? "reports" : "summary") as CrmSection;
  const navigateToCrmSection = (section: CrmSection) => navigateToRoute(section === "pipeline" ? "crm-pipeline" : section === "leads" ? "crm-leads" : section === "prospecting" ? "crm-prospecting" : section === "campaigns" ? "crm-campaigns" : section === "clients" ? "crm-clients" : section === "activities" ? "crm-activities" : section === "proposals" ? "crm-proposals" : section === "automations" ? "crm-automations" : section === "reports" ? "crm-reports" : "crm-summary");
  const crmTopbarItems = getCrmTopbarItems({
    enabledModules,
    onNavigate: navigateToCrmSection,
  });

  const shellLayout = getShellWorkspaceLayout(active, {
    restaurantTracking: hasDeliveryFeature(session.nicheProfile, enabledModules),
  });

  // Modo Motoboy (Restaurante): shell único estilo app nativo — sem sidebar desktop, sem cabeçalho redundante e sem barras duplicadas
  if (isMotoboyMode) {
    return (
      <div className={cn("h-screen h-[100dvh] max-h-[100dvh] w-full overflow-y-auto bg-background text-foreground", theme === "dark" && "dark")}>
        <ErrorBoundary key={active}>
          <MotoboyWorkspace
            activeView={active === "motoboy-earnings" ? "earnings" : "deliveries"}
            onSwitchView={(view) =>
              navigateToRoute(view === "earnings" ? "motoboy-earnings" : "motoboy-deliveries")
            }
            userName={session.userName}
            companyName={session.company}
            theme={theme}
            onToggleTheme={toggleTheme}
            onLogout={() => void doLogout()}
          />
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <div className={cn("flex h-screen h-[100dvh] max-h-[100dvh] min-w-0 overflow-hidden bg-slate-50", theme === "dark" && "dark bg-slate-950")}>
      {sidebarOpen && active !== 'conversations' && <button type="button" aria-label="Fechar menu lateral" onClick={() => closeMobileSidebar()} className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden" />}
      {/* Sidebar */}
      <div ref={sidebarRef} aria-label="Menu principal" className={cn(
        "fixed lg:relative z-40 h-full bg-slate-950 text-white flex-col transition-all duration-300",
        active === 'conversations' ? 'hidden lg:flex' : sidebarOpen ? 'flex' : 'hidden lg:flex',
        sidebarOpen ? "w-64" : "lg:w-20"
      )}>
        {/* Header com Logo */}
        <div className="p-4 flex items-center justify-between transition-all duration-300">
          {sidebarOpen ? (
            <>
              <div className="flex items-center gap-3 overflow-hidden">
                <Zap className="w-8 h-8 text-blue-400 flex-shrink-0" />
                <span className="font-bold text-2xl whitespace-nowrap transition-opacity duration-300">
                  MegaDesk
                </span>
              </div>
              <button
                onClick={() => closeMobileSidebar()}
                className="text-slate-400 hover:text-white transition-colors flex-shrink-0"
                title="Fechar menu"
              >
                <X className="w-5 h-5" />
              </button>
            </>
          ) : (
            <button
              onClick={() => setSidebarOpen(true)}
              className="w-full flex items-center justify-center text-slate-400 hover:text-white transition-colors py-2"
              title="Abrir menu"
            >
              <Menu className="w-6 h-6" />
            </button>
          )}
        </div>

        {/* Faixa de luz roxo minimalista */}
        <div className={cn(
          "bg-gradient-to-r from-purple-600/0 via-purple-500 to-purple-600/0 transition-all duration-300 my-2 shadow-lg shadow-purple-500/50",
          sidebarOpen ? "h-0.5 mx-4" : "h-px mx-2"
        )}></div>

        {/* Navigation */}
        <nav className={cn(
          "flex-1 p-3 space-y-1 pt-8 transition-all duration-300 scrollbar-hide",
          sidebarOpen ? "overflow-y-auto" : "overflow-hidden"
        )}>
          {mainNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === "crm-summary" ? active.startsWith("crm-") : active === item.id;
            if (item.id === "erp-summary") {
              const openErpWorkspace = () => {
                navigateToRoute("erp-summary");
              };
              return <button key="erp" type="button" onClick={openErpWorkspace} className={cn("flex items-center rounded-lg py-3 transition-all duration-300 relative px-3 mx-2", active.startsWith("erp-") ? "bg-gradient-to-r from-purple-600 to-magenta-600 text-white shadow-2xl shadow-purple-500/50 rounded-xl" : "text-slate-300 hover:text-white hover:bg-slate-800/50")} style={active.startsWith("erp-") && sidebarOpen ? { width: "215px" } : {}} title="ERP"><PackageSearch className="h-5 w-5 flex-shrink-0" />{sidebarOpen && <span className="ml-3 overflow-hidden whitespace-nowrap text-base font-medium">ERP</span>}</button>;
            }

            return (
              <button
                key={item.id}
                onClick={() => navigateToRoute(item.id)}
                className={cn(
                  "flex items-center py-3 rounded-lg transition-all duration-300 relative px-3 mx-2",
                  isActive
                    ? "bg-gradient-to-r from-purple-600 to-magenta-600 text-white shadow-2xl shadow-purple-500/50 rounded-xl"
                    : "text-slate-300 hover:text-white hover:bg-slate-800/50"
                )}
                style={isActive && sidebarOpen ? { width: '215px' } : {}}
                title={item.label}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                {sidebarOpen && (
                  <span className="text-base font-medium transition-opacity duration-300 overflow-hidden whitespace-nowrap ml-3">
                    {item.label}
                  </span>
                )}
                {/* Indicador real de notificações não lidas */}
                {item.id === "notifications" && showNotificationSidebarBadge && (
                  sidebarOpen ? (
                    <span
                      data-testid="sidebar-notifications-badge"
                      className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-xs"
                      style={sidebarNotificationBadgeStyle}
                    >
                      {notificationUnreadCount > 99 ? "99+" : notificationUnreadCount}
                    </span>
                  ) : (
                    <span
                      data-testid="sidebar-notifications-dot"
                      className="absolute top-2 right-2 size-2.5 rounded-full bg-red-500 ring-2 ring-slate-950"
                      style={sidebarNotificationBadgeStyle ? { backgroundColor: sidebarNotificationBadgeStyle.backgroundColor } : undefined}
                      title={`${notificationUnreadCount} notificação${notificationUnreadCount === 1 ? "" : "ões"} não lida${notificationUnreadCount === 1 ? "" : "s"}`}
                    />
                  )
                )}
                {/* Indicador de status do WhatsApp no item Conversas */}
                {item.id === "conversations" && (
                  <span
                    className={cn(
                      "absolute top-2 right-2 w-2.5 h-2.5 rounded-full border border-slate-900 transition-colors duration-500",
                      whatsappConnected ? "bg-green-400" : "bg-red-500"
                    )}
                    title={whatsappConnected ? "WhatsApp conectado" : "WhatsApp desconectado"}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Separador */}
        <div className="border-t border-slate-800"></div>

        {/* Settings Section */}
        <nav className="p-3 space-y-1">
          {settingsNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;

            return (
              <button
                key={item.id}
                onClick={() => navigateToRoute(item.id)}
                className={cn(
                  "flex items-center py-3 rounded-lg transition-all duration-300 relative px-3 mx-2",
                  isActive
                    ? "bg-gradient-to-r from-purple-600 to-magenta-600 text-white shadow-2xl shadow-purple-500/50 rounded-xl"
                    : "text-slate-300 hover:text-white hover:bg-slate-800/50"
                )}
                style={isActive && sidebarOpen ? { width: '215px' } : {}}
                title={item.label}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                {sidebarOpen && (
                  <span className="text-base font-medium transition-opacity duration-300 overflow-hidden whitespace-nowrap ml-3">
                    {item.label}
                  </span>
                )}
                {/* Indicador real de notificações não lidas */}
                {item.id === "notifications" && showNotificationSidebarBadge && (
                  sidebarOpen ? (
                    <span
                      data-testid="sidebar-notifications-badge"
                      className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-xs"
                      style={sidebarNotificationBadgeStyle}
                    >
                      {notificationUnreadCount > 99 ? "99+" : notificationUnreadCount}
                    </span>
                  ) : (
                    <span
                      data-testid="sidebar-notifications-dot"
                      className="absolute top-2 right-2 size-2.5 rounded-full bg-red-500 ring-2 ring-slate-950"
                      style={sidebarNotificationBadgeStyle ? { backgroundColor: sidebarNotificationBadgeStyle.backgroundColor } : undefined}
                      title={`${notificationUnreadCount} notificação${notificationUnreadCount === 1 ? "" : "ões"} não lida${notificationUnreadCount === 1 ? "" : "s"}`}
                    />
                  )
                )}
              </button>
            );
          })}
        </nav>

        {/* Separador */}
        <div className="border-t border-slate-800"></div>

        {/* Bottom Actions */}
        <div className="p-3 space-y-1">
          <button
            onClick={toggleTheme}
            className={cn(
              "flex items-center py-3 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/50 transition-all duration-200 px-2"
            )}
            title={`Mudar para modo ${theme === 'light' ? 'escuro' : 'claro'}`}
          >
            {theme === 'light' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
            {sidebarOpen && <span className="text-base font-medium ml-3">{theme === 'light' ? 'Modo Escuro' : 'Modo Claro'}</span>}
          </button>

          {/* Logout Button */}
          <button
            onClick={() => void doLogout()}
            className={cn(
              "flex items-center py-3 rounded-lg text-slate-300 hover:text-red-400 hover:bg-red-900/20 transition-all duration-200 px-2"
            )}
            title="Sair"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            {sidebarOpen && <span className="text-base font-medium ml-3">Sair</span>}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", active.startsWith("erp-") && "bg-background text-foreground", active === "ai-assistant" && "bg-slate-950 text-slate-100")}>
        {/* Mobile Topbar */}
        <header
          data-testid="mobile-topbar"
          className="sticky top-0 z-40 flex h-14 w-full shrink-0 items-center justify-between border-b border-slate-800 bg-slate-950/95 px-4 text-white backdrop-blur md:hidden pt-[env(safe-area-inset-top)]"
        >
          {/* Canto Esquerdo: Botão Menu */}
          <button
            type="button"
            data-testid="mobile-menu-trigger"
            onClick={() => {
              setSidebarOpen(true);
              setMobileDrawerOpen(true);
            }}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            aria-label="Abrir menu de navegação"
          >
            <Menu className="h-6 w-6" />
          </button>

          {/* Centro: Logo Compacto + Módulo Ativo */}
          <div className="flex items-center gap-2 min-w-0">
            <Zap className="h-5 w-5 text-blue-400 shrink-0" />
            <span className="font-bold text-base tracking-tight whitespace-nowrap">MegaDesk</span>
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-slate-800 text-blue-300 border border-slate-700/60 truncate max-w-[120px]">
              {getActiveModuleName(active)}
            </span>
          </div>

          {/* Canto Direito: Avatar do Usuário */}
          <button
            type="button"
            data-testid="mobile-user-avatar"
            onClick={() => {
              setSidebarOpen(true);
              setMobileDrawerOpen(true);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-purple-600 to-blue-500 text-xs font-bold text-white shadow-xs ring-2 ring-slate-800"
            title={session.userName || session.userEmail}
          >
            {(session.userName || session.userEmail || "U").slice(0, 1).toUpperCase()}
          </button>
        </header>

        <ShellTopbarBoundary active={active} mode={shellLayout.moduleTopbar}>
          <ModuleTopbar
            ariaLabel={active.startsWith("erp-") ? "Módulos do ERP" : active.startsWith("crm-") ? "Módulos do CRM" : "Ações da página"}
            activeItemId={active.startsWith("erp-") ? erpSection : active.startsWith("crm-") ? crmSection : undefined}
            items={active.startsWith("erp-") ? erpTopbarItems : active.startsWith("crm-") ? crmTopbarItems : []}
            leading={<button ref={sidebarTriggerRef} type="button" onClick={() => { setSidebarOpen(true); setMobileDrawerOpen(true); }} className="flex min-h-10 min-w-10 items-center justify-center rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden" title="Abrir menu" aria-label="Abrir menu principal"><Menu className="h-5 w-5" /></button>}
          />
        </ShellTopbarBoundary>

        {/* Content */}
        <main ref={mainContentRef} tabIndex={-1} className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col pb-16 md:pb-0",
          active.startsWith("erp-")
            ? "overflow-y-auto bg-background p-4 text-foreground sm:p-8"
            : shellLayout.mainContentClassName,
        )}>
          <ErrorBoundary key={active}>
            {isMotoboyMode && (active === "motoboy-deliveries" || active === "motoboy-earnings") && (
              <MotoboyWorkspace
                activeView={active === "motoboy-earnings" ? "earnings" : "deliveries"}
                onSwitchView={(view) =>
                  navigateToRoute(view === "earnings" ? "motoboy-earnings" : "motoboy-deliveries")
                }
                userName={session.userName}
                companyName={session.company}
              />
            )}
            {!isMotoboyMode && active === "home" && <DashboardPage setActive={navigateToRoute} indicadores={indicadores} session={session} homeNavigationIntent={homeNavIntent} />}
            {active === "conversations" && <ConversationsPage
              attendanceLaunch={attendanceIntent.activeToken}
              attendancePhone={attendanceIntent.phone}
              onAttendanceLaunchConsumed={(launch) => {
                setAttendanceIntent(current => consumeAttendanceLaunchIntent(current, launch));
              }}
            />}
            {active === "tickets" && <TicketsPage key="tickets-standard" ticketMode="standard" nicheProfile={session.nicheProfile} enabledModules={enabledModules} onNavigateToClient={crmClientId => navigateToRoute("crm-clients", { crmClientId })} onOpenMobileMenu={() => { setSidebarOpen(true); setMobileDrawerOpen(true); }} />}
            {active === "tickets-restaurant" && <TicketsPage key="tickets-restaurant" ticketMode="restaurant" nicheProfile={session.nicheProfile} enabledModules={enabledModules} onNavigateToClient={crmClientId => navigateToRoute("crm-clients", { crmClientId })} onOpenMobileMenu={() => { setSidebarOpen(true); setMobileDrawerOpen(true); }} />}
            {active === "tracking" && (hasDeliveryFeature(session.nicheProfile, enabledModules) ? <RestaurantTrackingWorkspace /> : <TrackingPage />)}
            {active.startsWith("crm-") && <CRMWorkspace section={crmSection} onNavigate={navigateToCrmSection} canAccessClients={canAccessCrmClients(session)} initialCrmClientId={activeCrmClientId ?? undefined} initialSalePublicId={activeSalePublicId ?? undefined} onClientNavigate={handleClientNavigate} onNavigateToClient={crmClientId => navigateToRoute("crm-clients", { crmClientId })} onNavigateToSale={salePublicId => navigateToRoute("crm-proposals", { salePublicId })} whatsappConnected={whatsappConnected} canStartConversation={canStartConversation} canPermanentlyDeleteClients={session.userRole === "admin"} enabledModules={enabledModules} isRestaurantNiche={hasDeliveryFeature(session.nicheProfile, enabledModules)} />}
            {active.startsWith("erp-") && <ERPWorkspace section={erpSection} onNavigate={navigateToErpSection} canAccessClients={canAccessClients} canAccessSales={canAccessSales} canAccessFinance={canAccessFinance} canAccessFiscal={canAccessFiscal} canAccessReports={canAccessReports} canPermanentlyDeleteClients={session.userRole === "admin"} initialCrmClientId={activeCrmClientId ?? undefined} initialSalePublicId={activeSalePublicId ?? undefined} onClientNavigate={handleClientNavigate} onNavigateToClient={crmClientId => navigateToRoute("crm-clients", { crmClientId })} onNavigateToSale={salePublicId => navigateToRoute("erp-sales", { salePublicId })} onNavigateToProposals={() => navigateToRoute("crm-proposals")} whatsappConnected={whatsappConnected} canStartConversation={canStartConversation} enabledModules={enabledModules} isRestaurantNiche={hasDeliveryFeature(session.nicheProfile, enabledModules)} />}
            {active === "settings" && <SettingsPageComponent layout={shellLayout.settingsPageLayout} />}
            {active === "admin-settings" && (session.role === "admin" || session.userRole === "admin") && <AdminSettingsPage clientId={session.clientId} />}
            {active === "bot-config" && <BotConfigPage />}
            {active === "whatsapp-config" && <WhatsAppConfigPage />}
            {active === "ai-assistant" && <AIAssistantPage />}
            {active === "ai-token-usage" && (session.role === "admin" || session.userRole === "admin") && <AITokenUsagePage />}
            {active === "notifications" && <NotificationsModernPage />}
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Drawer (Sheet) */}
      {mobileDrawerOpen && (
        <div
          data-testid="mobile-drawer-overlay"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs transition-opacity md:hidden"
          onClick={() => setMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        data-testid="mobile-drawer-sheet"
        className={cn(
          "fixed top-0 bottom-0 left-0 z-50 w-[280px] sm:w-[320px] max-w-[85vw] bg-slate-950 text-white border-r border-slate-800 shadow-2xl flex flex-col transition-transform duration-300 ease-out md:hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
          mobileDrawerOpen ? "translate-x-0" : "-translate-x-full pointer-events-none"
        )}
        aria-label="Menu móvel lateral"
        role="dialog"
        aria-modal="true"
      >
        {/* Header do Drawer */}
        <div className="p-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Zap className="w-6 h-6 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-bold text-lg leading-none">MegaDesk</h2>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[180px]">
                {session.company || "Operação Conectada"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Lista completa de módulos */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {filteredNavItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              active === item.id ||
              (item.id === "crm-summary" && active.startsWith("crm-")) ||
              (item.id === "erp-summary" && active.startsWith("erp-"));

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  navigateToRoute(item.id);
                }}
                className={cn(
                  "w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors text-left",
                  isActive
                    ? "bg-gradient-to-r from-purple-600 to-blue-600 text-white font-semibold shadow-sm"
                    : "text-slate-300 hover:text-white hover:bg-slate-800/60"
                )}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.id === "notifications" && showNotificationSidebarBadge && (
                  <span
                    className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                    style={sidebarNotificationBadgeStyle}
                  >
                    {notificationUnreadCount > 99 ? "99+" : notificationUnreadCount}
                  </span>
                )}
                {item.id === "conversations" && (
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full",
                      whatsappConnected ? "bg-emerald-400" : "bg-red-500"
                    )}
                    title={whatsappConnected ? "WhatsApp Conectado" : "WhatsApp Desconectado"}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Rodapé do Drawer: Modo Escuro e Logout */}
        <div className="p-3 border-t border-slate-800 space-y-1">
          <button
            type="button"
            onClick={() => toggleTheme()}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm text-slate-300 hover:text-white hover:bg-slate-800/60 transition-colors"
          >
            {theme === "light" ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
            <span>{theme === "light" ? "Modo Escuro" : "Modo Claro"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileDrawerOpen(false);
              void doLogout();
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm text-slate-300 hover:text-rose-400 hover:bg-rose-950/20 transition-colors"
          >
            <LogOut className="w-5 h-5" />
            <span>Sair da Conta</span>
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav
        data-testid="mobile-bottom-navigation"
        className="fixed bottom-0 left-0 right-0 h-16 bg-slate-950/95 border-t border-slate-800/80 flex items-center justify-around z-40 px-2 pb-[env(safe-area-inset-bottom)] md:hidden backdrop-blur"
      >
        {(isMotoboyMode
          ? [
              { id: "motoboy-deliveries" as RouteId, testId: "bottom-nav-motoboy-deliveries", label: "Entregas", icon: Bike, match: (r: string) => r === "motoboy-deliveries" },
              { id: "motoboy-earnings" as RouteId, testId: "bottom-nav-motoboy-earnings", label: "Ganhos", icon: Wallet, match: (r: string) => r === "motoboy-earnings" },
            ]
          : [
              { id: "conversations" as RouteId, testId: "bottom-nav-conversations", label: "Atendimento", icon: MessageCircle, match: (r: string) => r === "conversations" || r === "active-attendance" },
              {
                id: (!isModuleEnabled(enabledModules, "chamados") && isModuleEnabled(enabledModules, "chamados_restaurante")
                  ? "tickets-restaurant"
                  : "tickets") as RouteId,
                testId: "bottom-nav-tickets",
                label: "Tickets",
                icon: ClipboardList,
                match: (r: string) => r === "tickets" || r === "tickets-restaurant",
              },
              { id: "crm-summary" as RouteId, testId: "bottom-nav-crm-summary", label: "CRM", icon: Users, match: (r: string) => r.startsWith("crm-") },
              { id: "erp-summary" as RouteId, testId: "bottom-nav-erp-summary", label: "ERP", icon: PackageSearch, match: (r: string) => r.startsWith("erp-") },
              { id: "ai-assistant" as RouteId, testId: "bottom-nav-ai-assistant", label: "IA Copilot", icon: Sparkles, match: (r: string) => r === "ai-assistant" },
            ]
        ).map((item) => {
          const isActive = item.match(active);
          const Icon = item.icon;

          return (
            <button
              key={item.id}
              type="button"
              data-testid={item.testId}
              onClick={() => navigateToRoute(item.id)}
              className={cn(
                "flex flex-1 flex-col items-center justify-center py-1 px-1 transition-all relative rounded-lg",
                isActive
                  ? "text-blue-400 font-semibold"
                  : "text-slate-400 hover:text-slate-200"
              )}
            >
              <div className="relative">
                <Icon className={cn("w-5 h-5 transition-transform", isActive && "scale-110")} />
                {item.id === "notifications" && showNotificationSidebarBadge && (
                  <span
                    className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                    style={sidebarNotificationBadgeStyle}
                  >
                    {notificationUnreadCount > 99 ? "99+" : notificationUnreadCount}
                  </span>
                )}
                {item.id === "conversations" && (
                  <span
                    className={cn(
                      "absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-slate-950",
                      whatsappConnected ? "bg-emerald-400" : "bg-red-500"
                    )}
                  />
                )}
              </div>
              <span className="text-[10px] mt-1 tracking-tight leading-none truncate max-w-[64px]">
                {item.label}
              </span>
              {isActive && (
                <span className="absolute bottom-0 w-8 h-0.5 rounded-full bg-blue-500" />
              )}
            </button>
          );
        })}
      </nav>

    </div>
  );
}

// Import Moon and Sun icons
const Moon = (props: any) => (
  <svg {...props} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
  </svg>
);

const Sun = (props: any) => (
  <svg {...props} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1m-16 0H1m15.364 1.636l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
  </svg>
);

export function MegaDeskLoginGate({ onLogin }: { onLogin: (session: MegaDeskSession) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState("");
  const [forgotSent, setForgotSent] = useState(false);

  // Mantém a tela de login sempre no tema claro normal, mesmo quando o modo escuro está ativo no painel.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const hadDarkClass = root.classList.contains("dark");
    const prevColorScheme = root.style.colorScheme;
    if (hadDarkClass) {
      root.classList.remove("dark");
    }
    root.style.colorScheme = "light";
    return () => {
      let storedTheme: string | null = null;
      try {
        storedTheme = localStorage.getItem("megadesk_theme");
      } catch {
        storedTheme = null;
      }
      if (storedTheme === "dark" || (!storedTheme && hadDarkClass)) {
        root.classList.add("dark");
        root.style.colorScheme = "dark";
      } else {
        root.style.colorScheme = prevColorScheme || "light";
      }
    };
  }, []);

  const loginMutation = trpc.megadesk.loginByEmail.useMutation({
    onSuccess: (data) => {
      // Sempre salvar no localStorage para persistir após F5
      // rememberMe controla apenas a duração: 30 dias (true) vs 24 horas (false)
      const savedSession = saveSession(data.session, rememberMe);
      onLogin(savedSession);
    },
    onError: (err) => setError(err.message),
  });

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!email.trim() || !password.trim()) return;
    loginMutation.mutate({ email: email.trim(), password });
  }

  function handleForgot() {
    if (!email.trim()) {
      setError("Digite seu e-mail antes de solicitar recuperação de acesso.");
      return;
    }
    const msg = encodeURIComponent(`Olá! Preciso de ajuda para acessar o MegaDesk. Meu e-mail cadastrado é: ${email.trim()}`);
    window.open(`https://wa.me/5541995484515?text=${msg}`, "_blank", "noopener,noreferrer");
    setForgotSent(true);
    setTimeout(() => setForgotSent(false), 5000);
  }

  const features = [
    { icon: MessageCircle, label: "Atendimento WhatsApp centralizado" },
    { icon: Bot, label: "Triagem inteligente com IA" },
    { icon: ClipboardList, label: "Chamados e histórico unificados" },
  ];

  return (
    <div
      data-theme="light"
      data-testid="megadesk-login-gate"
      style={{
        colorScheme: "light",
        ["--bg-primary" as string]: "#f6f8fb",
        ["--bg-secondary" as string]: "#ffffff",
        ["--bg-tertiary" as string]: "#f1f5f9",
        ["--text-primary" as string]: "#0f172a",
        ["--text-secondary" as string]: "#475569",
        ["--text-tertiary" as string]: "#94a3b8",
        ["--border-color" as string]: "#e2e8f0",
      }}
      className="flex h-screen h-[100dvh] overflow-y-auto bg-white text-slate-950"
    >
      <div className="relative hidden w-[52%] flex-col justify-between overflow-hidden bg-slate-950 p-12 lg:flex">
        <div className="pointer-events-none absolute inset-0">
          <div className="login-orb-1 absolute -left-32 -top-32 h-[500px] w-[500px] rounded-full bg-blue-600/20 blur-[120px]" />
          <div className="login-orb-2 absolute -bottom-40 -right-20 h-[400px] w-[400px] rounded-full bg-cyan-500/15 blur-[100px]" />
          <div className="login-orb-3 absolute left-1/2 top-1/2 h-[300px] w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-600/10 blur-[80px]" />
        </div>

        <div className="login-anim-logo relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-600 shadow-lg shadow-blue-900">
            <Zap className="h-5 w-5 text-white" />
          </div>
          <span className="text-lg font-black tracking-tight text-white">MegaDesk</span>
        </div>

        <div className="relative">
          <p className="login-anim-badge mb-4 inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-1.5 text-xs font-bold uppercase tracking-[0.18em] text-blue-300">
            <Sparkles className="h-3.5 w-3.5" /> Plataforma de Atendimento
          </p>
          <h1 className="login-anim-hero text-5xl font-black leading-[1.1] tracking-tight text-white">
            Atendimento<br />
            <span className="login-gradient-text">inteligente</span><br />
            em um lugar só.
          </h1>
          <p className="login-anim-hero mt-6 max-w-sm text-base leading-7 text-slate-400">
            Gerencie conversas WhatsApp, chamados e integrações com IA de forma unificada e segura.
          </p>

          <div className="mt-10 space-y-4">
            {features.map(({ icon: Icon, label }, i) => (
              <div key={label} className={`login-anim-feat-${i} flex items-center gap-3 rounded-2xl border border-white/5 bg-white/[0.04] px-4 py-3 transition hover:bg-white/[0.08]`}>
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-500/20">
                  <Icon className="h-4 w-4 text-blue-300" />
                </div>
                <span className="text-sm font-medium text-slate-300">{label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="login-anim-footer relative">
          <p className="text-xs text-slate-600">© {new Date().getFullYear()} MegaDesk. Todos os direitos reservados.</p>
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 lg:px-16">
        <div className="mb-8 flex items-center gap-3 lg:hidden">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-600">
            <Zap className="h-5 w-5 text-white" />
          </div>
          <span className="text-xl font-black text-slate-950">MegaDesk</span>
        </div>

        <div className="login-anim-form w-full max-w-[400px]">
          <div className="mb-8">
            <h2 className="text-3xl font-black text-slate-950">Bem-vindo de volta</h2>
            <p className="mt-2 text-slate-500">Entre com seu e-mail para continuar.</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="mb-2 block text-sm font-bold text-slate-700">E-mail</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError(""); }}
                  placeholder="seu@email.com"
                  autoComplete="username"
                  className="h-13 w-full rounded-2xl border border-slate-200 bg-slate-50 py-3.5 pl-11 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:ring-4 focus:ring-blue-100"
                />
              </div>
            </div>

            <div>
              <label className="mb-2 block text-sm font-bold text-slate-700">Senha</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(""); }}
                  placeholder="Sua senha de acesso"
                  className="h-13 w-full rounded-2xl border border-slate-200 bg-slate-50 py-3.5 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:ring-4 focus:ring-blue-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <label className="flex cursor-pointer items-center gap-2.5">
                <div
                  onClick={() => setRememberMe((v) => !v)}
                  className={cn(
                    "flex h-5 w-5 items-center justify-center rounded-md border-2 transition",
                    rememberMe ? "border-blue-600 bg-blue-600" : "border-slate-300 bg-white"
                  )}
                >
                  {rememberMe && <CheckCircle2 className="h-3.5 w-3.5 text-white" />}
                </div>
                <span className="text-sm text-slate-600">Lembrar meu acesso</span>
              </label>
              <button
                type="button"
                onClick={handleForgot}
                className="text-sm font-semibold text-blue-600 transition hover:text-blue-700"
              >
                Esqueceu o acesso?
              </button>
            </div>

            {error && (
              <div className="flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3">
                <Lock className="h-4 w-4 shrink-0 text-red-500" />
                <p className="text-sm font-semibold text-red-700">{error}</p>
              </div>
            )}

            {forgotSent && (
              <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3">
                <Mail className="h-4 w-4 shrink-0 text-emerald-600" />
                <p className="text-sm font-semibold text-emerald-700">Solicitação enviada. Aguarde o contato do suporte.</p>
              </div>
            )}

            <button
              type="submit"
              disabled={loginMutation.isPending || !email.trim() || !password.trim()}
              className="login-anim-btn group flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-200 transition hover:bg-blue-700 hover:shadow-blue-300 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
            >
              {loginMutation.isPending ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Verificando...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  Entrar na plataforma
                  <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                </span>
              )}
            </button>
          </form>

          <div className="my-8 flex items-center gap-4">
            <div className="h-px flex-1 bg-slate-100" />
            <span className="text-xs font-semibold text-slate-400">Precisa de ajuda?</span>
            <div className="h-px flex-1 bg-slate-100" />
          </div>

          <a
            href="https://wa.me/5541995484515?text=Ol%C3%A1%2C%20preciso%20de%20suporte%20para%20acessar%20o%20MegaDesk."
            target="_blank"
            rel="noopener noreferrer"
            className="login-anim-support flex h-12 w-full items-center justify-center gap-3 rounded-2xl border-2 border-slate-200 bg-white text-sm font-bold text-slate-700 transition hover:border-green-400 hover:bg-green-50 hover:text-green-700 hover:scale-[1.02] active:scale-[0.98]"
          >
            <MessageSquare className="h-4 w-4" />
            Falar com o suporte
          </a>

          <p className="mt-8 text-center text-xs text-slate-400">
            MegaDesk · Powered by MegaAdmin
          </p>
        </div>
      </div>
    </div>
  );
}

function useSessionRefresh(session: MegaDeskSession | null, setSession: (session: MegaDeskSession | null) => void) {
  const refreshMutation = trpc.megadesk.refreshSession.useMutation();

  React.useEffect(() => {
    if (!session) return;

    // Verificar se a sessão precisa ser renovada
    const checkAndRefresh = async () => {
      try {
        const result = await refreshMutation.mutateAsync();
        if (result.ok) {
          const updatedSession = saveSession({ ...session, ...result.session });
          setSession(updatedSession);
        }
      } catch {
        clearSession();
        setSession(null);
      }
    };

    // Configurar intervalo para verificar periodicamente
    const interval = setInterval(checkAndRefresh, REFRESH_INTERVAL);

    return () => clearInterval(interval);
  }, [session?.userEmail]);
}

export interface ShellProps {
  session?: MegaDeskSession | null;
  onLogout?: () => void;
  onSessionUpdate?: (session: MegaDeskSession) => void;
}

export function Shell({
  session: propSession,
  onLogout,
  onSessionUpdate,
}: ShellProps = {}) {
  const [session, setSession] = useState<MegaDeskSession | null>(() => propSession ?? loadSession());
  const queryClient = useQueryClient();

  useEffect(() => {
    if (propSession !== undefined) {
      setSession(propSession);
    }
  }, [propSession]);

  const handleLogin = (newSession: MegaDeskSession) => {
    saveSession(newSession);
    setSession(newSession);
    onSessionUpdate?.(newSession);
  };

  const handleLogout = () => {
    clearSession();
    queryClient.clear();
    localStorage.removeItem(MEGADESK_SESSION_KEY);
    localStorage.removeItem(MEGADESK_ACTIVE_PAGE_KEY);
    localStorage.removeItem("megadesk-session-token");
    localStorage.removeItem("manus-runtime-user-info");
    setSession(null);
    onLogout?.();
  };

  const handleSessionUpdate = (updated: MegaDeskSession) => {
    saveSession(updated);
    setSession(updated);
    onSessionUpdate?.(updated);
  };

  if (!session) {
    return <MegaDeskLoginGate onLogin={handleLogin} />;
  }

  return (
    <AuthenticatedShell
      session={session}
      onLogout={handleLogout}
      onSessionUpdate={handleSessionUpdate}
    />
  );
}

export function shouldBlockInitialRenderForSessionValidation(
  loadedSession: MegaDeskSession | null
): boolean {
  if (!loadedSession) return false;
  // Quando já existe sessão local válida e não expirada, renderiza o painel imediatamente
  // e revalida com o servidor em segundo plano para eliminar a espera no loader.
  return false;
}

export function Home() {
  const [session, setSession] = useState<MegaDeskSession | null>(() => loadSession());
  const [isValidating, setIsValidating] = useState<boolean>(() =>
    shouldBlockInitialRenderForSessionValidation(loadSession())
  );
  const queryClient = useQueryClient();
  const refreshMutation = trpc.megadesk.refreshSession.useMutation();
  const validationStartedRef = React.useRef(false);
  const lastLoginAtRef = React.useRef<number>(0);

  const handleHomeLogin = React.useCallback((newSession: MegaDeskSession) => {
    lastLoginAtRef.current = Date.now();
    queryClient.clear();
    const persisted = saveSession(newSession);
    setSession(persisted);
  }, [queryClient]);

  const handleHomeLogout = React.useCallback(() => {
    lastLoginAtRef.current = 0;
    clearSession();
    queryClient.clear();
    setSession(null);
  }, [queryClient]);

  // Validar e renovar sessão em segundo plano ao carregar a página
  React.useEffect(() => {
    if (validationStartedRef.current) return;
    validationStartedRef.current = true;
    const validateAndRefreshSession = async () => {
      try {
        const loadedSession = loadSession();

        if (!loadedSession) {
          setIsValidating(false);
          return;
        }

        // Browser storage is display-only; the opaque cookie is authoritative.
        try {
          const result = await refreshMutation.mutateAsync();
          if (result.ok) {
            const updatedSession = saveSession({ ...loadedSession, ...result.session });
            setSession(updatedSession);
          } else {
            clearSession();
            setSession(null);
          }
        } catch (error) {
          console.error("Erro ao renovar sessão ao carregar:", error);
          // Se falhar ao renovar, limpar sessão
          clearSession();
          setSession(null);
        }
      } catch (error) {
        console.error("Erro ao validar sessão:", error);
        clearSession();
        setSession(null);
      } finally {
        setIsValidating(false);
      }
    };

    validateAndRefreshSession();
  }, []);

  React.useEffect(() => {
    const handleInvalidated = () => {
      // Evita que um 401 atrasado de uma requisição em voo derrube uma sessão recém-criada no login
      if (Date.now() - lastLoginAtRef.current < 3000) return;
      clearSession();
      queryClient.clear();
      localStorage.removeItem(MEGADESK_ACTIVE_PAGE_KEY);
      localStorage.removeItem("MEGADESK_SELECTED_CONVERSATION_ID");
      localStorage.removeItem("megadesk-session-token");
      localStorage.removeItem("manus-runtime-user-info");
      setSession(null);
    };
    window.addEventListener("megadesk-session-invalidated", handleInvalidated);
    return () => window.removeEventListener("megadesk-session-invalidated", handleInvalidated);
  }, [queryClient]);

  useSessionRefresh(session, setSession);

  if (isValidating) {
    return <LoadingSpinner />;
  }

  if (!session) {
    return <MegaDeskLoginGate onLogin={handleHomeLogin} />;
  }

  return (
    <Shell
      session={session}
      onLogout={handleHomeLogout}
      onSessionUpdate={setSession}
    />
  );
}
