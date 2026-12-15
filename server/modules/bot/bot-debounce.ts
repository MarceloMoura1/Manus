import { dispatchBotConversationMessage, type BotDispatchInput } from "./bot-orchestrator";
import { DEFAULT_BOT_SETTINGS, getBotSettings, type BotSettings } from "./bot-settings.service";
import { normalizeContactPhone } from "../../../shared/contact-phone";

interface DebounceEntry {
  texts: string[];
  latestInput: BotDispatchInput;
  timer: ReturnType<typeof setTimeout> | null;
  delaySeconds: number;
  dispatch: (payload: BotDispatchInput) => Promise<void>;
}

interface RecentDispatchRecord {
  normalizedText: string;
  atMs: number;
}

const pendingDebounceMap = new Map<string, DebounceEntry>();
const inFlightConversations = new Set<string>();
const queuedDuringInFlight = new Map<string, DebounceEntry>();
const recentDispatchedMap = new Map<string, RecentDispatchRecord>();

/** Janela mínima de agrupamento (em segundos) para rajadas de mensagens na Prospecção B2B. */
export const MIN_B2B_DEBOUNCE_SECONDS = 4;

/** Janela de supressão de webhooks idênticos reentregues em rajada curta (ms). */
const DUPLICATE_SUPPRESSION_WINDOW_MS = 8_000;

function normalizeTextForDedup(value: string): string {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const debounceKey = (tenantId: string, phone: string, conversationId: string) => {
  const cleanConv = String(conversationId || "").trim();
  if (cleanConv) {
    return `${tenantId}:conv:${cleanConv}`;
  }
  const normalized = normalizeContactPhone(phone || "");
  const cleanPhone =
    normalized.status === "valid" && normalized.value
      ? normalized.value
      : String(phone || "").replace(/\D/g, "");
  return `${tenantId}:phone:${cleanPhone}`;
};

export function __resetBotDebounceQueues(): void {
  for (const entry of pendingDebounceMap.values()) {
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
  }
  pendingDebounceMap.clear();
  inFlightConversations.clear();
  queuedDuringInFlight.clear();
  recentDispatchedMap.clear();
}

function appendUniqueBurstText(texts: string[], incoming: string): void {
  const normIncoming = normalizeTextForDedup(incoming);
  if (!normIncoming) return;
  const last = texts[texts.length - 1];
  if (last && normalizeTextForDedup(last) === normIncoming) {
    return;
  }
  texts.push(incoming);
}

async function runSerializedDispatch(
  key: string,
  payload: BotDispatchInput,
  dispatch: (payload: BotDispatchInput) => Promise<void>,
  delaySeconds: number
): Promise<void> {
  const norm = normalizeTextForDedup(payload.text);
  const recent = recentDispatchedMap.get(key);
  if (recent && recent.normalizedText === norm && Date.now() - recent.atMs < DUPLICATE_SUPPRESSION_WINDOW_MS) {
    console.log(`[BotDebounce] Ignorando reentrega duplicada para key=${key} dentro de ${DUPLICATE_SUPPRESSION_WINDOW_MS}ms.`);
    return;
  }

  inFlightConversations.add(key);
  recentDispatchedMap.set(key, { normalizedText: norm, atMs: Date.now() });

  try {
    await dispatch(payload);
  } finally {
    inFlightConversations.delete(key);

    // Se novas mensagens chegaram enquanto o turno anterior ainda processava,
    // consolida em um único novo agendamento em vez de disparar respostas paralelas.
    const followUp = queuedDuringInFlight.get(key);
    if (followUp && followUp.texts.length > 0) {
      queuedDuringInFlight.delete(key);
      const nextDelay = Math.max(
        followUp.latestInput.isB2bProspecting ? MIN_B2B_DEBOUNCE_SECONDS : 0,
        followUp.delaySeconds,
        delaySeconds
      );
      if (nextDelay <= 0) {
        const merged = followUp.texts.join("\n");
        void runSerializedDispatch(
          key,
          { ...followUp.latestInput, text: merged },
          followUp.dispatch,
          0
        ).catch((err) => {
          console.error("[BotDebounce] Erro ao despachar fila pós-turno:", err);
        });
      } else {
        scheduleDebounceTimer(key, followUp, nextDelay);
      }
    }
  }
}

function scheduleDebounceTimer(key: string, entry: DebounceEntry, delaySeconds: number): void {
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  entry.delaySeconds = delaySeconds;
  entry.timer = setTimeout(() => {
    pendingDebounceMap.delete(key);
    entry.timer = null;

    if (inFlightConversations.has(key)) {
      const existingFollowUp = queuedDuringInFlight.get(key) ?? {
        texts: [],
        latestInput: entry.latestInput,
        timer: null,
        delaySeconds,
        dispatch: entry.dispatch,
      };
      for (const t of entry.texts) {
        appendUniqueBurstText(existingFollowUp.texts, t);
      }
      existingFollowUp.latestInput = entry.latestInput;
      queuedDuringInFlight.set(key, existingFollowUp);
      return;
    }

    const combinedText = entry.texts.join("\n");
    console.log(
      `[BotDebounce] Disparando resposta agrupada para ${entry.latestInput.tenantId} após ${delaySeconds}s (${entry.texts.length} msg(s))`
    );
    void runSerializedDispatch(
      key,
      {
        ...entry.latestInput,
        text: combinedText,
      },
      entry.dispatch,
      delaySeconds
    ).catch((err) => {
      console.error("[BotDebounce] Erro ao despachar mensagem agrupada:", err);
    });
  }, delaySeconds * 1000);

  pendingDebounceMap.set(key, entry);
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
  const existing = pendingDebounceMap.get(key);
  const existingInFlightQueue = queuedDuringInFlight.get(key);
  const isB2b = Boolean(
    input.isB2bProspecting ||
      existing?.latestInput.isB2bProspecting ||
      existingInFlightQueue?.latestInput.isB2bProspecting
  );

  // Na Prospecção B2B, sempre aplica janela mínima de 4s para consolidar rajadas
  // (ex: "Boa noite" + "Tenho interesse" enviados em sequência) em um único turno.
  if (isB2b) {
    delaySeconds = Math.max(MIN_B2B_DEBOUNCE_SECONDS, delaySeconds);
  }

  // Se já existe um turno do bot executando para esta conversa, absorve a mensagem
  // no buffer de pós-turno (evitando duas respostas em paralelo/sequência imediata).
  if (inFlightConversations.has(key)) {
    const recent = recentDispatchedMap.get(key);
    if (
      recent &&
      recent.normalizedText === normalizeTextForDedup(trimmedText) &&
      Date.now() - recent.atMs < DUPLICATE_SUPPRESSION_WINDOW_MS
    ) {
      console.log(`[BotDebounce] Ignorando duplicata em voo para key=${key}.`);
      return;
    }

    const followUp: DebounceEntry = existingInFlightQueue ?? {
      texts: [],
      latestInput: input,
      timer: null,
      delaySeconds,
      dispatch,
    };
    appendUniqueBurstText(followUp.texts, trimmedText);
    followUp.latestInput = {
      ...input,
      ...(isB2b ? { isB2bProspecting: true } : {}),
    };
    followUp.delaySeconds = delaySeconds;
    followUp.dispatch = dispatch;
    queuedDuringInFlight.set(key, followUp);
    console.log(
      `[BotDebounce] Turno já em andamento para key=${key}; mensagem absorvida para consolidação (buffer=${followUp.texts.length}).`
    );
    return;
  }

  if (delaySeconds <= 0) {
    if (existing) {
      if (existing.timer) clearTimeout(existing.timer);
      pendingDebounceMap.delete(key);
      appendUniqueBurstText(existing.texts, trimmedText);
      const merged = existing.texts.join("\n");
      console.log(`[BotDebounce] Delay 0s: disparando imediatamente ${existing.texts.length} msg(s) agrupadas para ${input.tenantId}`);
      await runSerializedDispatch(
        key,
        { ...input, isB2bProspecting: isB2b || undefined, text: merged },
        dispatch,
        0
      );
      return;
    }
    console.log(`[BotDebounce] Delay 0s: disparando imediatamente para ${input.tenantId}`);
    await runSerializedDispatch(key, { ...input, text: trimmedText }, dispatch, 0);
    return;
  }

  const entry: DebounceEntry = existing ?? {
    texts: [],
    latestInput: input,
    timer: null,
    delaySeconds,
    dispatch,
  };

  appendUniqueBurstText(entry.texts, trimmedText);
  entry.latestInput = {
    ...input,
    ...(isB2b ? { isB2bProspecting: true } : {}),
  };
  entry.dispatch = dispatch;

  console.log(
    `[BotDebounce] Agendando resposta para ${input.tenantId} em ${delaySeconds}s (key=${key}, msgs=${entry.texts.length})`
  );

  scheduleDebounceTimer(key, entry, delaySeconds);
}
