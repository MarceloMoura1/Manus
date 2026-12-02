import { dispatchBotConversationMessage, type BotDispatchInput } from "./bot-orchestrator";
import { DEFAULT_BOT_SETTINGS, getBotSettings, type BotSettings } from "./bot-settings.service";

interface DebounceEntry {
  texts: string[];
  latestInput: BotDispatchInput;
  timer: ReturnType<typeof setTimeout> | null;
}

const pendingDebounceMap = new Map<string, DebounceEntry>();

const debounceKey = (tenantId: string, phone: string, conversationId: string) => {
  const cleanPhone = String(phone || "").replace(/\D/g, "");
  return `${tenantId}:${cleanPhone || conversationId}`;
};

export function __resetBotDebounceQueues(): void {
  for (const entry of pendingDebounceMap.values()) {
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
  }
  pendingDebounceMap.clear();
}

export async function enqueueDebouncedBotMessage(
  input: BotDispatchInput,
  deps?: {
    getSettings?: (clientId: string) => Promise<BotSettings>;
    dispatch?: (payload: BotDispatchInput) => Promise<void>;
  }
): Promise<void> {
  const fetchSettings = deps?.getSettings ?? getBotSettings;
  const dispatch = deps?.dispatch ?? dispatchBotConversationMessage;
  const trimmedText = (input.text || "").trim();
  if (!trimmedText) return;

  let delaySeconds = DEFAULT_BOT_SETTINGS.botResponseDelaySeconds;
  try {
    const settings = await fetchSettings(input.tenantId);
    delaySeconds = Math.max(0, Math.min(60, Math.round(Number(settings.botResponseDelaySeconds ?? 0))));
  } catch {
    delaySeconds = DEFAULT_BOT_SETTINGS.botResponseDelaySeconds;
  }

  const key = debounceKey(input.tenantId, input.phone, input.conversationId);

  if (delaySeconds <= 0) {
    const existing = pendingDebounceMap.get(key);
    if (existing) {
      if (existing.timer) clearTimeout(existing.timer);
      pendingDebounceMap.delete(key);
      const merged = [...existing.texts, trimmedText].join("\n");
      console.log(`[BotDebounce] Delay 0s: disparando imediatamente ${existing.texts.length + 1} msg(s) agrupadas para ${input.tenantId}`);
      await dispatch({ ...input, text: merged });
      return;
    }
    console.log(`[BotDebounce] Delay 0s: disparando imediatamente para ${input.tenantId}`);
    await dispatch({ ...input, text: trimmedText });
    return;
  }

  const existing = pendingDebounceMap.get(key);
  const entry: DebounceEntry = existing ?? {
    texts: [],
    latestInput: input,
    timer: null,
  };

  entry.texts.push(trimmedText);
  entry.latestInput = input;

  if (entry.timer) {
    clearTimeout(entry.timer);
  }

  console.log(
    `[BotDebounce] Agendando resposta para ${input.tenantId} em ${delaySeconds}s (key=${key}, msgs=${entry.texts.length})`
  );

  entry.timer = setTimeout(() => {
    pendingDebounceMap.delete(key);
    const combinedText = entry.texts.join("\n");
    console.log(
      `[BotDebounce] Disparando resposta agrupada para ${input.tenantId} após ${delaySeconds}s (${entry.texts.length} msg(s))`
    );
    void dispatch({
      ...entry.latestInput,
      text: combinedText,
    }).catch((err) => {
      console.error("[BotDebounce] Erro ao despachar mensagem agrupada:", err);
    });
  }, delaySeconds * 1000);

  pendingDebounceMap.set(key, entry);
}

