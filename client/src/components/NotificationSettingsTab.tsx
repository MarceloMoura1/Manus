import React, { useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  Clock,
  Database,
  ExternalLink,
  LifeBuoy,
  Loader2,
  MessageSquare,
  Moon,
  Monitor,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useNotificationPreferences } from "@/hooks/useNotificationPreferences";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  getBrowserNotificationPermission,
  getEffectiveAlertStatus,
  isWithinQuietHours,
  requestBrowserNotificationPermission,
  showBrowserDesktopNotification,
  type BrowserNotificationPermissionState,
  type NotificationAlertMode,
  type NotificationCategoryKey,
  type NotificationPreferences,
} from "@/lib/notification-preferences";
import {
  NOTIFICATION_SOUND_OPTIONS,
  playNotificationSoundAsync,
  unlockNotificationAudio,
  type NotificationSoundTone,
} from "@/lib/notification-sound";

const ALERT_MODE_CARDS: ReadonlyArray<{
  id: NotificationAlertMode;
  label: string;
  subtitle: string;
  icon: React.ElementType;
  accentClass: string;
}> = [
  {
    id: "active",
    label: "Ativo",
    subtitle: "Alertas visuais, sons e avisos conforme suas regras.",
    icon: BellRing,
    accentClass:
      "border-blue-500 bg-blue-50/90 text-blue-900 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-100",
  },
  {
    id: "silent",
    label: "Modo Silencioso",
    subtitle: "Sem som, mantendo badge na barra lateral e alertas visuais.",
    icon: VolumeX,
    accentClass:
      "border-amber-500 bg-amber-50/90 text-amber-950 dark:border-amber-400 dark:bg-amber-950/45 dark:text-amber-100",
  },
  {
    id: "dnd",
    label: "Não Perturbe",
    subtitle: "Pausa sons e popups do navegador até você reativar.",
    icon: Moon,
    accentClass:
      "border-purple-500 bg-purple-50/90 text-purple-950 dark:border-purple-400 dark:bg-purple-950/45 dark:text-purple-100",
  },
];

const CATEGORY_RULES: ReadonlyArray<{
  key: NotificationCategoryKey;
  label: string;
  description: string;
  icon: React.ElementType;
  iconBadgeClass: string;
}> = [
  {
    key: "messages",
    label: "Mensagens & WhatsApp",
    description: "Novas mensagens de clientes, fila de espera e transferências de atendimento.",
    icon: MessageSquare,
    iconBadgeClass:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300",
  },
  {
    key: "leads",
    label: "Leads & Vendas",
    description: "Novos leads, oportunidades do funil, propostas e status de campanhas.",
    icon: Zap,
    iconBadgeClass:
      "bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300",
  },
  {
    key: "tickets",
    label: "Chamados & SLA",
    description: "Abertura de chamados/pedidos, atualizações e alertas de prioridade alta.",
    icon: LifeBuoy,
    iconBadgeClass:
      "bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300",
  },
  {
    key: "ai",
    label: "Rotinas IA",
    description: "Conclusão de rotinas autônomas, resumos e atividades do Assistente IA.",
    icon: Sparkles,
    iconBadgeClass:
      "bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300",
  },
  {
    key: "system",
    label: "Sistema / ERP",
    description: "Vendas confirmadas, movimentações do ERP e avisos operacionais gerais.",
    icon: Database,
    iconBadgeClass:
      "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
];

function SettingToggleRow({
  icon: Icon,
  title,
  description,
  checked,
  onCheckedChange,
  disabled,
  testId,
  extra,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  testId?: string;
  extra?: React.ReactNode;
}) {
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-4 transition-colors sm:flex-row sm:items-center sm:justify-between ${
        disabled
          ? "border-slate-200/70 bg-slate-50/70 opacity-60 dark:border-slate-800/70 dark:bg-slate-900/40"
          : "border-slate-200 bg-slate-50/80 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-slate-700"
      }`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-white text-slate-600 shadow-xs ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {title}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {description}
          </p>
          {extra && <div className="mt-2">{extra}</div>}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2.5 sm:pl-4">
        <span
          className={`text-[11px] font-bold uppercase tracking-wide ${
            checked
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {checked ? "Ativado" : "Desativado"}
        </span>
        <Switch
          variant="status"
          data-testid={testId}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
        />
      </div>
    </div>
  );
}

export function NotificationSettingsTab() {
  const { preferences, isSaving, savePreferences, resetPreferences } =
    useNotificationPreferences();

  const [draft, setDraft] = useState<NotificationPreferences>(preferences);
  const [browserPermission, setBrowserPermission] =
    useState<BrowserNotificationPermissionState>(() =>
      getBrowserNotificationPermission()
    );
  const [playingTone, setPlayingTone] = useState<NotificationSoundTone | null>(
    null
  );
  const [lastSavedNotice, setLastSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraft(preferences);
  }, [preferences]);

  const hasPendingChanges = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(preferences),
    [draft, preferences]
  );

  const effectiveStatus = useMemo(
    () => getEffectiveAlertStatus(draft),
    [draft]
  );

  const insideQuietWindowNow = useMemo(
    () =>
      draft.quietHoursEnabled &&
      isWithinQuietHours(new Date(), draft.quietHoursStart, draft.quietHoursEnd),
    [draft.quietHoursEnabled, draft.quietHoursStart, draft.quietHoursEnd]
  );

  const commitDraft = async (
    next: NotificationPreferences,
    options?: { showToast?: boolean }
  ) => {
    setDraft(next);
    const result = await savePreferences(next);
    const timeStr = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
    setLastSavedNotice(
      result.syncedBackend
        ? `Sincronizado às ${timeStr}`
        : `Salvo localmente às ${timeStr}`
    );
    if (options?.showToast) {
      toast.success(
        result.syncedBackend
          ? "Preferências de notificação salvas!"
          : "Preferências salvas localmente para sua sessão."
      );
    }
  };

  const updateField = <K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K]
  ) => {
    const next = { ...draft, [key]: value };
    void commitDraft(next);
  };

  const updateCategory = (key: NotificationCategoryKey, enabled: boolean) => {
    const next: NotificationPreferences = {
      ...draft,
      categories: {
        ...draft.categories,
        [key]: enabled,
      },
    };
    void commitDraft(next);
  };

  const handleTestSound = async (toneToPlay: NotificationSoundTone = draft.soundTone) => {
    if (draft.soundVolume <= 0) {
      toast.info("Aumente o volume acima de 0% para ouvir o teste de som.");
      return;
    }
    unlockNotificationAudio();
    const played = await playNotificationSoundAsync(toneToPlay, draft.soundVolume);
    if (!played) {
      toast.error(
        "Seu navegador bloqueou o áudio agora. Clique novamente ou verifique o volume/som da aba."
      );
      return;
    }
    setPlayingTone(toneToPlay);
    window.setTimeout(() => {
      setPlayingTone((current) => (current === toneToPlay ? null : current));
    }, 650);
  };

  const handleRequestBrowserPermission = async () => {
    const permission = await requestBrowserNotificationPermission();
    setBrowserPermission(permission);
    if (permission === "granted") {
      toast.success("Notificações do navegador ativadas!");
      showBrowserDesktopNotification({
        title: "MegaDesk • Notificações ativadas",
        body: "Você receberá alertas de novas mensagens e eventos por aqui.",
        tag: "megadesk-permission-test",
      });
    } else if (permission === "denied") {
      toast.error(
        "Permissão bloqueada no navegador. Libere notificações nas configurações do site."
      );
    }
  };

  const handleTestDesktopAlert = () => {
    const ok = showBrowserDesktopNotification({
      title: "MegaDesk • Teste de alerta",
      body: draft.showMessagePreview
        ? "Maria Silva: Olá! Gostaria de confirmar meu pedido."
        : "Você recebeu uma nova mensagem no atendimento.",
      tag: "megadesk-desktop-test",
    });
    if (ok) {
      toast.success("Alerta de teste enviado para o navegador.");
    } else {
      toast.info("Permita notificações no navegador para testar alertas desktop.");
    }
  };

  const handleReset = async () => {
    const result = await resetPreferences();
    setDraft({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories },
    });
    toast.success(
      result.syncedBackend
        ? "Preferências restauradas para o padrão."
        : "Preferências restauradas localmente."
    );
  };

  const statusBadgeMeta = (() => {
    switch (effectiveStatus) {
      case "disabled":
        return {
          label: "Alertas desativados",
          cls: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
          icon: BellOff,
        };
      case "dnd":
        return {
          label: "Não Perturbe ativo",
          cls: "bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-200",
          icon: Moon,
        };
      case "quiet_hours":
        return {
          label: `Faixa silenciosa (${draft.quietHoursStart}–${draft.quietHoursEnd})`,
          cls: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200",
          icon: Clock,
        };
      case "silent":
        return {
          label: "Modo Silencioso (visual ativo)",
          cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200",
          icon: VolumeX,
        };
      default:
        return {
          label: "Alertas ativos",
          cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200",
          icon: BellRing,
        };
    }
  })();

  const StatusIcon = statusBadgeMeta.icon;
  const VolumeIcon =
    draft.soundVolume === 0
      ? VolumeX
      : draft.soundVolume < 50
        ? Volume1
        : Volume2;

  return (
    <div
      className="space-y-6 pb-8"
      data-testid="notification-settings-panel"
    >
      {/* Header & Status Bar */}
      <Card className="border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <Bell className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Notificações e Alertas
                </h2>
                <span
                  data-testid="notification-effective-status"
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeMeta.cls}`}
                >
                  <StatusIcon className="size-3.5" />
                  {statusBadgeMeta.label}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Defina modo silencioso, escolha o som das mensagens, teste o volume e controle quais categorias aparecem na sua Central de Notificações.
              </p>
              {lastSavedNotice && (
                <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="size-3" />
                  {lastSavedNotice}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("megadesk-navigate", {
                    detail: { route: "notifications" },
                  })
                );
              }}
            >
              <ExternalLink className="mr-1.5 size-3.5" />
              Abrir Central
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              onClick={() => void handleReset()}
            >
              <RotateCcw className="mr-1.5 size-3.5" />
              Padrão
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSaving}
              className="bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
              onClick={() => void commitDraft(draft, { showToast: true })}
            >
              {isSaving ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <Save className="mr-1.5 size-3.5" />
              )}
              {hasPendingChanges ? "Salvar alterações" : "Salvar preferências"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Card 1: Modo de Alerta & Silencioso */}
      <Card className="border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
            Modo de alerta e silencioso
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
            Escolha como a plataforma deve se comportar ao receber novos eventos ou agende uma faixa silenciosa automática.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SettingToggleRow
            icon={Bell}
            title="Notificações da plataforma"
            description="Controle geral para ligar ou pausar todos os alertas no MegaDesk."
            checked={draft.notificationsEnabled}
            onCheckedChange={(checked) =>
              updateField("notificationsEnabled", checked)
            }
            testId="switch-notifications-enabled"
          />

          <div
            className={`grid grid-cols-1 gap-3 sm:grid-cols-3 ${
              !draft.notificationsEnabled ? "pointer-events-none opacity-55" : ""
            }`}
            role="radiogroup"
            aria-label="Modo de alerta"
          >
            {ALERT_MODE_CARDS.map((mode) => {
              const ModeIcon = mode.icon;
              const isSelected = draft.alertMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`alert-mode-${mode.id}`}
                  onClick={() => updateField("alertMode", mode.id)}
                  className={`flex flex-col items-start gap-2 rounded-xl border-2 p-4 text-left transition-all ${
                    isSelected
                      ? mode.accentClass
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-900"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ModeIcon className="size-4 shrink-0" />
                      <span className="text-sm font-semibold">{mode.label}</span>
                    </div>
                    {isSelected && (
                      <span className="flex size-5 items-center justify-center rounded-full bg-current/15">
                        <Check className="size-3.5" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed opacity-85">
                    {mode.subtitle}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Faixa silenciosa agendada */}
          <div
            className={`rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/60 ${
              !draft.notificationsEnabled ? "pointer-events-none opacity-55" : ""
            }`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-white text-indigo-600 shadow-xs ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-indigo-400 dark:ring-slate-700">
                  <Clock className="size-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Agendar faixa silenciosa (Não Perturbe)
                    </p>
                    {insideQuietWindowNow && (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/80 dark:text-indigo-300">
                        Em vigor agora
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Silencia automaticamente sons e popups dentro do horário escolhido (funciona mesmo virando a meia-noite).
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wide ${
                    draft.quietHoursEnabled
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {draft.quietHoursEnabled ? "Ativado" : "Desativado"}
                </span>
                <Switch
                  variant="status"
                  data-testid="switch-quiet-hours"
                  checked={draft.quietHoursEnabled}
                  onCheckedChange={(checked) =>
                    updateField("quietHoursEnabled", checked)
                  }
                />
              </div>
            </div>

            {draft.quietHoursEnabled && (
              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
                <label className="space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Início do silêncio
                  </span>
                  <input
                    type="time"
                    data-testid="quiet-hours-start"
                    value={draft.quietHoursStart}
                    onChange={(e) =>
                      updateField("quietHoursStart", e.target.value)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Fim do silêncio
                  </span>
                  <input
                    type="time"
                    data-testid="quiet-hours-end"
                    value={draft.quietHoursEnd}
                    onChange={(e) =>
                      updateField("quietHoursEnd", e.target.value)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Grid 2 colunas no desktop para Canais de Entrega + Som & Teste */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Card 2: Como receber alertas de mensagens */}
        <Card className="border border-slate-200 bg-white shadow-sm xl:col-span-6 dark:border-slate-800 dark:bg-[#0B1120]">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
              Como receber alertas de mensagens
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
              Personalize avisos visuais, sonoros e notificações do navegador para seu fluxo de atendimento.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <SettingToggleRow
              icon={Volume2}
              title="Som ao receber mensagem"
              description="Reproduz o toque escolhido quando chegar uma nova mensagem."
              checked={draft.soundEnabled}
              disabled={!draft.notificationsEnabled}
              onCheckedChange={(checked) => updateField("soundEnabled", checked)}
              testId="switch-sound-enabled"
            />

            <SettingToggleRow
              icon={Bell}
              title="Badge/ponto na barra lateral e abas"
              description="Mostra o indicador e o contador de não lidas no menu Notificações."
              checked={draft.sidebarBadgeEnabled}
              disabled={!draft.notificationsEnabled}
              onCheckedChange={(checked) =>
                updateField("sidebarBadgeEnabled", checked)
              }
              testId="switch-sidebar-badge"
            />

            <SettingToggleRow
              icon={Monitor}
              title="Notificação do navegador / desktop"
              description="Exibe alerta nativo do sistema quando outra aba estiver aberta."
              checked={draft.desktopNotificationsEnabled}
              disabled={!draft.notificationsEnabled}
              onCheckedChange={(checked) =>
                updateField("desktopNotificationsEnabled", checked)
              }
              testId="switch-desktop-notifications"
              extra={
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      browserPermission === "granted"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                        : browserPermission === "denied"
                          ? "bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {browserPermission === "granted"
                      ? "Permissão concedida"
                      : browserPermission === "denied"
                        ? "Bloqueada no navegador"
                        : browserPermission === "default"
                          ? "Aguardando permissão"
                          : "Navegador sem suporte"}
                  </span>

                  {browserPermission === "default" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      onClick={() => void handleRequestBrowserPermission()}
                    >
                      Solicitar permissão
                    </Button>
                  )}

                  {browserPermission === "granted" &&
                    draft.desktopNotificationsEnabled && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        onClick={handleTestDesktopAlert}
                      >
                        Testar alerta desktop
                      </Button>
                    )}
                </div>
              }
            />

            <SettingToggleRow
              icon={MessageSquare}
              title="Não tocar som se já estiver com a conversa aberta"
              description="Silencia o toque quando a mensagem chegar exatamente no chat que você está vendo."
              checked={draft.muteWhenConversationOpen}
              disabled={!draft.notificationsEnabled}
              onCheckedChange={(checked) =>
                updateField("muteWhenConversationOpen", checked)
              }
              testId="switch-mute-open-conversation"
            />

            <SettingToggleRow
              icon={BellRing}
              title="Mostrar prévia da mensagem no alerta"
              description="Exibe trecho do texto recebido na notificação desktop (desative para mais privacidade)."
              checked={draft.showMessagePreview}
              disabled={!draft.notificationsEnabled}
              onCheckedChange={(checked) =>
                updateField("showMessagePreview", checked)
              }
              testId="switch-show-message-preview"
            />
          </CardContent>
        </Card>

        {/* Card 3: Escolha de som + Volume + Teste real */}
        <Card className="border border-slate-200 bg-white shadow-sm xl:col-span-6 dark:border-slate-800 dark:bg-[#0B1120]">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
              Som de mensagem e volume
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
              Escolha o toque gerado via Web Audio API, ajuste o volume e clique em testar para ouvir na hora.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {NOTIFICATION_SOUND_OPTIONS.map((option) => {
                const isSelected = draft.soundTone === option.id;
                const isPlaying = playingTone === option.id;
                return (
                  <div
                    key={option.id}
                    data-testid={`sound-tone-${option.id}`}
                    onClick={() => updateField("soundTone", option.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        updateField("soundTone", option.id);
                      }
                    }}
                    className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-xl border-2 p-3.5 transition-all ${
                      isSelected
                        ? "border-blue-500 bg-blue-50/90 dark:border-blue-400 dark:bg-blue-950/45"
                        : "border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/55 dark:hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p
                          className={`text-sm font-semibold ${
                            isSelected
                              ? "text-blue-800 dark:text-blue-200"
                              : "text-slate-900 dark:text-slate-100"
                          }`}
                        >
                          {option.label}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          {option.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Ouvir ${option.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          updateField("soundTone", option.id);
                          void handleTestSound(option.id);
                        }}
                        className={`flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                          isPlaying
                            ? "border-blue-500 bg-blue-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-400 dark:hover:text-blue-300"
                        }`}
                      >
                        <Play className="size-3.5 fill-current" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span
                        className={
                          isSelected
                            ? "font-semibold text-blue-700 dark:text-blue-300"
                            : "text-slate-400 dark:text-slate-500"
                        }
                      >
                        {isSelected ? "Som selecionado" : "Clique para selecionar"}
                      </span>
                      {isPlaying && (
                        <span className="font-semibold text-blue-600 dark:text-blue-300">
                          Tocando…
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Volume + Botão Testar som */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <VolumeIcon className="size-4 text-blue-600 dark:text-blue-400" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Volume do toque
                  </span>
                </div>
                <span
                  data-testid="sound-volume-label"
                  className="rounded-md bg-white px-2.5 py-0.5 text-xs font-bold text-slate-800 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
                >
                  {draft.soundVolume}%
                </span>
              </div>

              <div className="mt-4">
                <Slider
                  value={[draft.soundVolume]}
                  min={0}
                  max={100}
                  step={5}
                  onValueChange={([value]) =>
                    setDraft((prev) => ({ ...prev, soundVolume: value }))
                  }
                  onValueCommit={([value]) => updateField("soundVolume", value)}
                  className="w-full"
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {[25, 50, 75, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updateField("soundVolume", preset)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                        draft.soundVolume === preset
                          ? "bg-blue-600 text-white"
                          : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-700"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>

                <Button
                  type="button"
                  size="sm"
                  data-testid="test-sound-button"
                  onClick={() => void handleTestSound(draft.soundTone)}
                  className="bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Volume2 className="mr-1.5 size-4" />
                  Testar som
                </Button>
              </div>

              {(effectiveStatus === "silent" ||
                effectiveStatus === "dnd" ||
                effectiveStatus === "quiet_hours") && (
                <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300">
                  Observação: seu modo atual está silenciado — o botão "Testar som" ainda reproduz a prévia para você ajustar o toque e o volume.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Card 4: Regras por categoria */}
      <Card className="border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
            Regras por categoria
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
            Escolha quais módulos geram alertas sonoros, badges e itens na sua Central de Notificações.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {CATEGORY_RULES.map((rule) => {
            const Icon = rule.icon;
            const checked = draft.categories[rule.key];
            return (
              <div
                key={rule.key}
                className={`flex items-center justify-between gap-3 rounded-xl border p-4 transition-colors ${
                  !draft.notificationsEnabled
                    ? "border-slate-200/70 bg-slate-50/70 opacity-60 dark:border-slate-800/70 dark:bg-slate-900/40"
                    : checked
                      ? "border-slate-200 bg-slate-50/90 dark:border-slate-800 dark:bg-slate-900/70"
                      : "border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-950/50"
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg ${rule.iconBadgeClass}`}
                  >
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rule.label}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {rule.description}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <span
                    className={`hidden sm:inline text-[11px] font-bold uppercase tracking-wide ${
                      checked
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {checked ? "Ativado" : "Desativado"}
                  </span>
                  <Switch
                    variant="status"
                    data-testid={`switch-category-${rule.key}`}
                    checked={checked}
                    disabled={!draft.notificationsEnabled}
                    onCheckedChange={(val) => updateCategory(rule.key, val)}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}

