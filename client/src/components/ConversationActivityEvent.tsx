import { ArrowRightLeft, CheckCircle2, Link2, MessageCircle, RotateCcw, UserCheck } from "lucide-react";
import { formatDate, formatTime } from "@/lib/conversationDateTime";
import type { ConversationActivityEvent as ConversationActivity } from "@/lib/conversationTimeline";

type ActivityPresentation = {
  icon: typeof MessageCircle;
  label: string;
  tone: string;
};

function actorName(event: ConversationActivity) {
  return event.actorName?.trim() || "Sistema";
}

/**
 * Formats an activity event timestamp with both date and time (`DD/MM/YYYY HH:mm`),
 * used on attendance start/close and lifecycle markers.
 */
export function formatActivityDateTime(value: string | Date | null | undefined): string {
  const datePart = formatDate(value);
  const timePart = formatTime(value);
  if (datePart && timePart) return `${datePart} ${timePart}`;
  return datePart || timePart || "";
}

function activityPresentation(event: ConversationActivity): ActivityPresentation {
  const actor = actorName(event);
  switch (event.eventType) {
    case "created_inbound":
      return {
        icon: MessageCircle,
        label: "Atendimento iniciado pelo WhatsApp.",
        tone: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/60 dark:text-sky-200 group-data-[theme=dark]:border-sky-800/60 group-data-[theme=dark]:bg-sky-950/60 group-data-[theme=dark]:text-sky-200",
      };
    case "created_outbound":
      return {
        icon: MessageCircle,
        label: `Atendimento iniciado por ${actor}.`,
        tone: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/60 dark:text-sky-200 group-data-[theme=dark]:border-sky-800/60 group-data-[theme=dark]:bg-sky-950/60 group-data-[theme=dark]:text-sky-200",
      };
    case "claimed": {
      const dateTime = formatActivityDateTime(event.timestamp);
      return {
        icon: UserCheck,
        label: dateTime
          ? `${actor} assumiu o atendimento em ${dateTime}`
          : `${actor} assumiu o atendimento.`,
        tone: "border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-800/50 dark:bg-violet-950/55 dark:text-violet-200 group-data-[theme=dark]:border-violet-800/50 group-data-[theme=dark]:bg-violet-950/55 group-data-[theme=dark]:text-violet-200",
      };
    }
    case "transferred":
      return {
        icon: ArrowRightLeft,
        label: `${event.fromUserName?.trim() || actor} transferiu a conversa para ${event.toUserName?.trim() || "atendente"}.`,
        tone: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/55 dark:text-amber-200 group-data-[theme=dark]:border-amber-800/50 group-data-[theme=dark]:bg-amber-950/55 group-data-[theme=dark]:text-amber-200",
      };
    case "closed":
      return {
        icon: CheckCircle2,
        label: `Atendimento encerrado por ${actor}.`,
        tone: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-200 group-data-[theme=dark]:border-emerald-800/60 group-data-[theme=dark]:bg-emerald-950/60 group-data-[theme=dark]:text-emerald-200",
      };
    case "reopened":
      return {
        icon: RotateCcw,
        label: `Atendimento reaberto por ${actor}.`,
        tone: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800/60 dark:bg-blue-950/60 dark:text-blue-200 group-data-[theme=dark]:border-blue-800/60 group-data-[theme=dark]:bg-blue-950/60 group-data-[theme=dark]:text-blue-200",
      };
    case "ticket_linked":
      return {
        icon: Link2,
        label: `Chamado vinculado por ${actor}.`,
        tone: "border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900/80 group-data-[theme=dark]:text-slate-200",
      };
    default:
      return {
        icon: MessageCircle,
        label: "Atividade registrada no atendimento.",
        tone: "border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900/80 group-data-[theme=dark]:text-slate-200",
      };
  }
}

export function ConversationActivityEvent({
  event,
  compact = false,
}: {
  event: ConversationActivity;
  compact?: boolean;
}) {
  const presentation = activityPresentation(event);
  const Icon = presentation.icon;
  const dateTime = formatActivityDateTime(event.timestamp);
  return (
    <div data-testid="conversation-activity-event" className={compact ? "py-1" : "py-1.5"}>
      <div
        className={`mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full border px-3.5 py-2 text-xs font-medium shadow-sm ${presentation.tone}`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{presentation.label}</span>
        {dateTime && event.eventType !== "claimed" && (
          <time
            data-testid="conversation-activity-datetime"
            className="shrink-0 text-[11px] font-semibold tabular-nums opacity-85"
          >
            {dateTime}
          </time>
        )}
      </div>
    </div>
  );
}
