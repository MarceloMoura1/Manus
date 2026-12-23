import { MessageCircle } from "lucide-react";
import { ConversationBackground } from "@/components/ConversationBackground";
import {
  conversationMessageAreaClasses,
  ConversationMessageBubble,
} from "@/components/ConversationMessageBubble";
import {
  resolveNotificationBadgeStyle,
  resolveSelectedItemSurface,
  type ConversationBackgroundPreference,
} from "@shared/user-personalization";
import { useTheme } from "@/contexts/ThemeContext";

type ConversationAppearancePreviewProps = {
  preference: ConversationBackgroundPreference;
};

/** Presentation-only canvas that deliberately reuses the production message bubble. */
export function ConversationAppearancePreview({
  preference,
}: ConversationAppearancePreviewProps) {
  const { theme } = useTheme();
  const selectedPreviewStyle = resolveSelectedItemSurface(
    preference.selectedItemColor,
    theme
  );
  const badgePreviewStyle = resolveNotificationBadgeStyle(
    preference.notificationBadgeColor
  );

  return (
    <section
      className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm"
      aria-labelledby="conversation-preview-title"
      data-testid="conversation-appearance-preview"
    >
      <div
        className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 border-l-2 border-l-violet-600 bg-violet-50/70 dark:bg-violet-500/20 px-4 py-3 sm:px-5"
        style={selectedPreviewStyle}
        data-testid="conversation-preview-selected-item"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-800"
            aria-hidden="true"
          >
            AM
          </span>
          <div className="min-w-0">
            <h3
              id="conversation-preview-title"
              className="truncate text-sm font-semibold text-slate-950 dark:text-slate-100"
            >
              Atendimento MegaDesk
            </h3>
            <p className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400">
              Item selecionado · Disponível
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid="conversation-preview-unread-badge"
            style={badgePreviewStyle}
            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-violet-600 px-1.5 text-[11px] font-bold tabular-nums text-white"
            title="Prévia da cor do badge de não lidas"
          >
            3
          </span>
          <span
            className="flex size-8 items-center justify-center rounded-lg bg-white/70 dark:bg-slate-800 text-slate-500 dark:text-slate-300"
            aria-label="Prévia de conversa"
          >
            <MessageCircle className="size-4" />
          </span>
        </div>
      </div>

      <ConversationBackground
        preference={preference}
        className={`${conversationMessageAreaClasses} aspect-[16/10] w-full`}
      >
        <div
          className="space-y-3"
          data-testid="conversation-preview-message-area"
        >
          <ConversationMessageBubble
            direction="incoming"
            preference={preference}
          >
            <p>Olá! Preciso de uma atualização sobre meu atendimento.</p>
            <time
              className="mt-1 block text-[10px] opacity-70"
              dateTime="2026-09-09T10:30:00"
            >
              10:30
            </time>
          </ConversationMessageBubble>
          <ConversationMessageBubble
            direction="outgoing"
            preference={preference}
          >
            <p>Claro! Vou verificar os detalhes para você.</p>
            <time
              className="mt-1 block text-[10px] opacity-70"
              dateTime="2026-09-09T10:31:00"
            >
              10:31
            </time>
          </ConversationMessageBubble>
          <ConversationMessageBubble
            direction="incoming"
            preference={preference}
          >
            <p>Perfeito, obrigada pela ajuda.</p>
            <time
              className="mt-1 block text-[10px] opacity-70"
              dateTime="2026-09-09T10:31:30"
            >
              10:31
            </time>
          </ConversationMessageBubble>
        </div>
      </ConversationBackground>

      <div className="border-t border-slate-100 bg-white px-4 py-3 text-xs text-slate-500 sm:px-5">
        Prévia ao vivo da área de mensagens
      </div>
    </section>
  );
}
