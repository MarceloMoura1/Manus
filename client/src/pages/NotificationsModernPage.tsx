import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Database,
  Info,
  LifeBuoy,
  MessageSquare,
  Moon,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  TriangleAlert,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { formatDateTime } from "@/lib/conversationDateTime";
import { toast } from "sonner";
import { useNotificationPreferences } from "@/hooks/useNotificationPreferences";
import {
  getEffectiveAlertStatus,
  type NotificationCategoryKey,
} from "@/lib/notification-preferences";
import {
  NOTIFICATION_STATE_EVENT,
  applyNotificationCenterState,
  clearReadNotificationItemsInState,
  filterNotificationItems,
  markAllNotificationItemsReadInState,
  markNotificationItemReadInState,
  navigateFromNotificationTarget,
  readNotificationCenterState,
  resolveNotificationNavigationTarget,
  writeNotificationCenterState,
  type NotificationCenterFilterTab,
  type NotificationFeedItem,
} from "@/lib/notification-center";

const CATEGORY_TABS: ReadonlyArray<{
  id: NotificationCenterFilterTab;
  label: string;
  icon: React.ElementType;
}> = [
  { id: "all", label: "Todas", icon: Bell },
  { id: "unread", label: "Não lidas", icon: AlertCircle },
  { id: "messages", label: "Mensagens & WhatsApp", icon: MessageSquare },
  { id: "leads", label: "Leads & Vendas", icon: Zap },
  { id: "tickets", label: "Chamados & SLA", icon: LifeBuoy },
  { id: "ai", label: "Rotinas IA", icon: Sparkles },
  { id: "system", label: "Sistema / ERP", icon: Database },
] as const;

const CATEGORY_META: Record<
  NotificationCategoryKey,
  {
    label: string;
    badgeClass: string;
    originLabel: string;
    iconBgClass: string;
    icon: React.ElementType;
  }
> = {
  messages: {
    label: "Mensagens & WhatsApp",
    badgeClass:
      "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/75 dark:text-emerald-300",
    originLabel: "Abrir conversa",
    iconBgClass:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300",
    icon: MessageSquare,
  },
  leads: {
    label: "Leads & Vendas",
    badgeClass:
      "bg-blue-100 text-blue-800 dark:bg-blue-950/75 dark:text-blue-300",
    originLabel: "Abrir no CRM",
    iconBgClass:
      "bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300",
    icon: Zap,
  },
  tickets: {
    label: "Chamados & SLA",
    badgeClass:
      "bg-amber-100 text-amber-800 dark:bg-amber-950/75 dark:text-amber-300",
    originLabel: "Abrir chamado",
    iconBgClass:
      "bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300",
    icon: LifeBuoy,
  },
  ai: {
    label: "Rotinas IA",
    badgeClass:
      "bg-violet-100 text-violet-800 dark:bg-violet-950/75 dark:text-violet-300",
    originLabel: "Abrir Assistente IA",
    iconBgClass:
      "bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300",
    icon: Sparkles,
  },
  system: {
    label: "Sistema / ERP",
    badgeClass:
      "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
    originLabel: "Abrir no ERP",
    iconBgClass:
      "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
    icon: Database,
  },
};

function severityIcon(type: string, category: NotificationCategoryKey) {
  switch (type) {
    case "error":
      return (
        <div className="flex size-10 items-center justify-center rounded-xl bg-red-100 text-red-600 ring-1 ring-red-200/70 dark:bg-red-950/70 dark:text-red-400 dark:ring-red-900/60">
          <ShieldAlert className="size-4.5" />
        </div>
      );
    case "warning":
      return (
        <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700 ring-1 ring-amber-200/70 dark:bg-amber-950/70 dark:text-amber-300 dark:ring-amber-900/60">
          {category === "messages" ? (
            <MessageSquare className="size-4.5" />
          ) : (
            <TriangleAlert className="size-4.5" />
          )}
        </div>
      );
    case "success":
      return (
        <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 ring-1 ring-emerald-200/70 dark:bg-emerald-950/70 dark:text-emerald-300 dark:ring-emerald-900/60">
          <Check className="size-4.5" />
        </div>
      );
    default: {
      const CatIcon = CATEGORY_META[category]?.icon ?? Info;
      return (
        <div
          className={`flex size-10 items-center justify-center rounded-xl ring-1 ring-black/5 dark:ring-white/10 ${CATEGORY_META[category]?.iconBgClass ?? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
        >
          <CatIcon className="size-4.5" />
        </div>
      );
    }
  }
}

function priorityBadge(type: string) {
  switch (type) {
    case "error":
      return (
        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/80 dark:text-red-300">
          Alta Prioridade
        </span>
      );
    case "warning":
      return (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
          Atenção
        </span>
      );
    case "success":
      return (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
          Concluído
        </span>
      );
    default:
      return (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          Informativo
        </span>
      );
  }
}

function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return "agora";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `há ${diffHour} h`;
  const diffDays = Math.floor(diffHour / 24);
  if (diffDays < 7) return `há ${diffDays} dia${diffDays === 1 ? "" : "s"}`;
  return formatDateTime(new Date(epochMs).toISOString());
}

export function NotificationsModernPage() {
  const utils = trpc.useUtils();
  const { preferences } = useNotificationPreferences();

  const [activeTab, setActiveTab] = useState<NotificationCenterFilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [localState, setLocalState] = useState(() =>
    readNotificationCenterState()
  );

  // Feed operacional + notificações persistidas em tempo real (atualização a cada 10s + foco da janela)
  const feedQuery = trpc.notifications.feedV2.useQuery(
    { limit: 80 },
    {
      refetchInterval: 10_000,
      refetchOnWindowFocus: true,
      staleTime: 3_000,
    }
  );

  const invalidateAllNotificationQueries = () => {
    void utils.notifications.feedV2.invalidate();
    void utils.notifications.listV2.invalidate();
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncState = () => setLocalState(readNotificationCenterState());
    window.addEventListener(NOTIFICATION_STATE_EVENT, syncState);
    window.addEventListener("storage", syncState);
    return () => {
      window.removeEventListener(NOTIFICATION_STATE_EVENT, syncState);
      window.removeEventListener("storage", syncState);
    };
  }, []);

  const mark = trpc.notifications.markAsReadV2.useMutation({
    onSuccess: invalidateAllNotificationQueries,
  });
  const markAll = trpc.notifications.markAllAsReadV2.useMutation({
    onSuccess: invalidateAllNotificationQueries,
  });
  const deleteRead = trpc.notifications.deleteReadV2.useMutation({
    onSuccess: invalidateAllNotificationQueries,
  });

  const mutationPending =
    mark.isPending || markAll.isPending || deleteRead.isPending;

  const resolvedState = useMemo(() => {
    const rawItems = (feedQuery.data?.items ?? []) as NotificationFeedItem[];
    return applyNotificationCenterState(rawItems, localState, preferences);
  }, [feedQuery.data?.items, localState, preferences]);

  const filteredItems = useMemo(
    () =>
      filterNotificationItems(resolvedState.items, {
        activeTab,
        searchQuery,
      }),
    [resolvedState.items, activeTab, searchQuery]
  );

  const effectiveAlertStatus = useMemo(
    () => getEffectiveAlertStatus(preferences),
    [preferences]
  );

  const openNotificationSettings = () => {
    navigateFromNotificationTarget({
      route: "settings",
      settingsTab: "notifications",
      fallbackPath: "/settings?tab=notifications",
    });
  };

  const handleMarkItemRead = (item: NotificationFeedItem) => {
    if (!item.isRead) {
      const next = markNotificationItemReadInState(localState, item);
      writeNotificationCenterState(next);
      setLocalState(next);
    }
    if (item.persistedNotificationId && !item.isRead) {
      mark.mutate({ notificationId: item.persistedNotificationId });
    }
  };

  const handleMarkAllRead = () => {
    if (resolvedState.unreadCount === 0) return;
    const next = markAllNotificationItemsReadInState(
      localState,
      resolvedState.items
    );
    writeNotificationCenterState(next);
    setLocalState(next);

    const hasPersistedUnread = resolvedState.items.some(
      (item) => item.persistedNotificationId && !item.isRead
    );
    if (hasPersistedUnread) {
      markAll.mutate();
    }
    toast.success("Todas as notificações foram marcadas como lidas.");
  };

  const handleClearRead = () => {
    if (resolvedState.readCount === 0) {
      toast.info("Não há notificações lidas para limpar.");
      return;
    }
    const next = clearReadNotificationItemsInState(
      localState,
      resolvedState.items
    );
    writeNotificationCenterState(next);
    setLocalState(next);

    const hasPersistedRead = resolvedState.items.some(
      (item) => item.persistedNotificationId && item.isRead
    );
    if (hasPersistedRead) {
      deleteRead.mutate();
    }
    toast.success("Notificações lidas removidas da visualização.");
  };

  const handleOpenItem = (item: NotificationFeedItem) => {
    handleMarkItemRead(item);
    const target = resolveNotificationNavigationTarget(item.actionUrl);
    if (target) {
      navigateFromNotificationTarget(target);
    } else {
      toast.info("Esta notificação não possui tela de origem vinculada.");
    }
  };

  const getTabBadgeCount = (tabId: NotificationCenterFilterTab): number => {
    if (tabId === "all") return resolvedState.items.length;
    if (tabId === "unread") return resolvedState.unreadCount;
    return resolvedState.countsByCategory[tabId] ?? 0;
  };

  return (
    <main
      className="mx-auto min-w-0 max-w-6xl space-y-5 pb-12"
      data-testid="notifications-page"
    >
      {/* Header Card */}
      <header className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/20">
              <Bell className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Central de Notificações
                </h1>
                {resolvedState.unreadCount > 0 ? (
                  <span
                    data-testid="notifications-unread-pill"
                    className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-0.5 text-xs font-bold text-white shadow-xs"
                  >
                    <span className="size-1.5 rounded-full bg-white animate-pulse" />
                    {resolvedState.unreadCount} nova
                    {resolvedState.unreadCount === 1 ? "" : "s"}
                  </span>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                    Tudo em dia
                  </span>
                )}
                {effectiveAlertStatus !== "active" && (
                  <button
                    type="button"
                    onClick={openNotificationSettings}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:hover:bg-amber-900/70"
                  >
                    {effectiveAlertStatus === "disabled" ? (
                      <BellOff className="size-3" />
                    ) : effectiveAlertStatus === "dnd" ? (
                      <Moon className="size-3" />
                    ) : effectiveAlertStatus === "quiet_hours" ? (
                      <Clock className="size-3" />
                    ) : (
                      <VolumeX className="size-3" />
                    )}
                    {effectiveAlertStatus === "disabled"
                      ? "Alertas pausados"
                      : effectiveAlertStatus === "dnd"
                        ? "Não Perturbe"
                        : effectiveAlertStatus === "quiet_hours"
                          ? "Faixa silenciosa"
                          : "Modo Silencioso"}
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Alertas sincronizados em tempo real de WhatsApp, Chamados & SLA, Leads & Vendas, Rotinas IA e ERP. Clique em qualquer card para abrir exatamente a origem.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              disabled={feedQuery.isFetching}
              onClick={() => void feedQuery.refetch()}
            >
              <RefreshCw
                className={`mr-1.5 size-3.5 ${feedQuery.isFetching ? "animate-spin" : ""}`}
              />
              Atualizar
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="configure-alerts-button"
              className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              onClick={openNotificationSettings}
            >
              <Settings className="mr-1.5 size-3.5 text-blue-600 dark:text-blue-400" />
              Configurar Alertas
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="mark-all-read-button"
              className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              disabled={resolvedState.unreadCount === 0 || mutationPending}
              onClick={handleMarkAllRead}
            >
              <CheckCheck className="mr-1.5 size-3.5 text-emerald-600 dark:text-emerald-400" />
              Marcar todas lidas
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="clear-read-button"
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
              disabled={resolvedState.readCount === 0 || mutationPending}
              onClick={handleClearRead}
              title="Remover notificações já lidas"
            >
              <Trash2 className="mr-1.5 size-3.5" />
              Limpar lidas
            </Button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4 sm:grid-cols-4 dark:border-slate-800/80">
          {[
            {
              tab: "unread" as const,
              label: "Não lidas",
              value: resolvedState.unreadCount,
              tone: "text-blue-600 dark:text-blue-400",
            },
            {
              tab: "messages" as const,
              label: "Mensagens & WhatsApp",
              value: resolvedState.countsByCategory.messages,
              tone: "text-emerald-600 dark:text-emerald-400",
            },
            {
              tab: "tickets" as const,
              label: "Chamados & SLA",
              value: resolvedState.countsByCategory.tickets,
              tone: "text-amber-600 dark:text-amber-400",
            },
            {
              tab: "leads" as const,
              label: "Leads & Vendas",
              value: resolvedState.countsByCategory.leads,
              tone: "text-indigo-600 dark:text-indigo-400",
            },
          ].map((stat) => {
            const active = activeTab === stat.tab;
            return (
              <button
                key={stat.tab}
                type="button"
                onClick={() => setActiveTab(active ? "all" : stat.tab)}
                className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                  active
                    ? "border-blue-500 bg-blue-50/70 dark:border-blue-500/70 dark:bg-blue-950/35"
                    : "border-slate-200/80 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/55 dark:hover:border-slate-700"
                }`}
              >
                <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {stat.label}
                </span>
                <span className={`mt-0.5 block text-lg font-bold tabular-nums ${stat.tone}`}>
                  {stat.value}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Filters & Quick Search */}
      <section
        aria-label="Filtros e busca de notificações"
        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-[#0B1120]"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            const tabCount = getTabBadgeCount(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`notification-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  isSelected
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-white"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{tab.label}</span>
                {tabCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      isSelected
                        ? "bg-white/20 text-white"
                        : tab.id === "unread"
                          ? "bg-blue-100 text-blue-700 dark:bg-blue-950/80 dark:text-blue-300"
                          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {tabCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por contato, chamado ou texto..."
            aria-label="Buscar notificações"
            className="h-9 bg-slate-50 pl-9 pr-8 text-xs border-slate-200 text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Content */}
      {feedQuery.isLoading ? (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-slate-500 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-400"
        >
          <RefreshCw className="mx-auto size-6 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="mt-2.5 text-sm font-medium">
            Sincronizando eventos e notificações…
          </p>
        </div>
      ) : feedQuery.error ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center dark:border-red-900/60 dark:bg-red-950/30"
        >
          <AlertCircle className="mx-auto size-6 text-red-600 dark:text-red-400" />
          <p className="mt-2 font-semibold text-red-800 dark:text-red-200">
            Não foi possível carregar as notificações agora.
          </p>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => void feedQuery.refetch()}
          >
            <RefreshCw className="mr-2 size-4" />
            Tentar novamente
          </Button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-xs dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800/80 dark:text-slate-500">
            <Bell className="size-6" />
          </div>
          <h2 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {searchQuery.trim()
              ? "Nenhuma notificação corresponde à busca"
              : activeTab === "unread"
                ? "Tudo em dia! Nenhuma notificação não lida"
                : "Nenhuma notificação nesta categoria"}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {searchQuery.trim() || activeTab !== "all"
              ? "Tente limpar a busca ou voltar para a aba Todas para ver todos os eventos recentes."
              : "Novas mensagens do WhatsApp, leads, vendas, chamados e rotinas de IA aparecerão automaticamente aqui."}
          </p>
          {(searchQuery.trim() || activeTab !== "all") && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4 dark:border-slate-700 dark:bg-slate-900"
              onClick={() => {
                setSearchQuery("");
                setActiveTab("all");
              }}
            >
              Mostrar todas as notificações
            </Button>
          )}
        </div>
      ) : (
        <section
          aria-label="Lista de notificações"
          className="space-y-2.5"
        >
          {filteredItems.map((item) => {
            const catMeta = CATEGORY_META[item.category];
            const target = resolveNotificationNavigationTarget(item.actionUrl);
            const hasDestination = Boolean(target);
            return (
              <article
                key={item.id}
                data-testid={`notification-item-${item.id}`}
                data-unread={item.isRead ? "false" : "true"}
                onClick={() => handleOpenItem(item)}
                className={`group flex flex-col gap-3.5 rounded-2xl border p-4 transition-all sm:flex-row sm:items-center sm:justify-between ${
                  hasDestination ? "cursor-pointer" : ""
                } ${
                  item.isRead
                    ? "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800 dark:bg-[#0B1120] dark:hover:border-slate-700 dark:hover:bg-slate-900/70"
                    : "border-blue-200 border-l-4 border-l-blue-600 bg-blue-50/45 shadow-xs hover:bg-blue-50/80 dark:border-blue-800/70 dark:border-l-blue-400 dark:bg-blue-950/30 dark:hover:bg-blue-950/45"
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <div className="mt-0.5 shrink-0">
                    {severityIcon(item.type, item.category)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {!item.isRead && (
                        <span
                          data-testid="notification-new-badge"
                          className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white"
                        >
                          Nova
                        </span>
                      )}
                      <h2
                        className={`text-sm tracking-tight text-slate-900 dark:text-slate-100 ${
                          item.isRead ? "font-semibold" : "font-bold"
                        }`}
                      >
                        {item.title}
                      </h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${catMeta.badgeClass}`}
                      >
                        {catMeta.label}
                      </span>
                      {priorityBadge(item.type)}
                    </div>

                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 line-clamp-2 dark:text-slate-300">
                      {item.message}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <time
                        className="inline-flex items-center gap-1 font-medium"
                        title={formatDateTime(item.createdAt)}
                        dateTime={item.createdAt}
                      >
                        <Clock className="size-3 opacity-75" />
                        <span>{formatRelativeTime(item.eventEpochMs)}</span>
                        <span className="opacity-60">·</span>
                        <span className="tabular-nums">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </time>
                      {item.metaLabel && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800/90 dark:text-slate-300">
                          {item.metaLabel}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:pl-3">
                  {!item.isRead && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-slate-600 hover:bg-blue-100/70 hover:text-blue-700 dark:text-slate-300 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
                      disabled={mutationPending}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkItemRead(item);
                      }}
                    >
                      <Check className="mr-1 size-3.5" />
                      Marcar lida
                    </Button>
                  )}
                  {hasDestination && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="notification-open-origin-button"
                      className="h-8 border-blue-200 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800/70 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950/60"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenItem(item);
                      }}
                    >
                      <span>{catMeta.originLabel}</span>
                      <ArrowUpRight className="ml-1 size-3.5" />
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </main>
  );
}
