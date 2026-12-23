export type ConversationActivityEvent = {
  id: string;
  eventType: string;
  timestamp?: string | Date | null;
  /** Canonical message immediately preceding this event when it was written. */
  anchorMessageId?: string | null;
  /** `before_first` is distinct from legacy rows that have no anchor metadata. */
  timelineAnchorKind?: "message" | "before_first" | null;
  actorName?: string | null;
  fromUserName?: string | null;
  toUserName?: string | null;
};

export type ConversationTimelineMessage = Record<string, unknown> & {
  id?: string;
  clientAttemptId?: string;
  timestamp?: string | Date | null;
};

export type ConversationTimelineItem =
  | (ConversationTimelineMessage & { kind: "message" })
  | (ConversationActivityEvent & { kind: "activity" });

type TimelineCandidate = ConversationTimelineItem & { sourceOrder: number };

export type ConversationTimelineComposition = {
  timeline: ConversationTimelineItem[];
  indeterminateHistory: ConversationTimelineItem[];
};

function timestampValue(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

export function hasConfirmedTimelineTimestamp(item: Pick<ConversationTimelineItem, "timestamp">) {
  return timestampValue(item.timestamp) !== null;
}
function timelineItemId(item: ConversationTimelineItem) {
  return item.kind === "message" ? String(item.id ?? item.clientAttemptId ?? "") : item.id;
}

export function isPendingOrOptimistic(candidate: TimelineCandidate): boolean {
  if (candidate.kind !== "message") return false;
  const msg = candidate as any;
  if (msg.pending === true || msg.isOptimistic === true || msg.optimistic === true || msg.status === "sending") {
    return true;
  }
  const id = String(msg.id ?? msg.clientAttemptId ?? "");
  if (id.startsWith("pending-") || id.startsWith("temp-") || id.startsWith("optimistic-")) {
    return true;
  }
  return false;
}

function compareTimelineCandidates(left: TimelineCandidate, right: TimelineCandidate) {
  const leftPending = isPendingOrOptimistic(left);
  const rightPending = isPendingOrOptimistic(right);
  if (leftPending !== rightPending) {
    return leftPending ? 1 : -1;
  }
  const leftTimestamp = timestampValue(left.timestamp);
  const rightTimestamp = timestampValue(right.timestamp);
  if (leftTimestamp === null || rightTimestamp === null) return left.sourceOrder - right.sourceOrder;

  const timeDifference = leftTimestamp - rightTimestamp;
  if (timeDifference) return timeDifference;

  const leftId = timelineItemId(left);
  const rightId = timelineItemId(right);
  if (leftId && rightId && leftId !== rightId) return leftId.localeCompare(rightId);

  // Same timestamp without two distinct canonical IDs: retain the explicit input
  // order instead of assigning a semantic message/event precedence.
  return left.sourceOrder - right.sourceOrder;
}

export function composeConversationTimeline(
  messages: ConversationTimelineMessage[],
  events: ConversationActivityEvent[],
): ConversationTimelineComposition {
  const uniqueEventIds = new Set<string>();
  const candidates: TimelineCandidate[] = [
    ...messages.map((message, sourceOrder) => ({ ...message, kind: "message" as const, sourceOrder })),
    ...events
      .filter(event => {
        if (uniqueEventIds.has(event.id)) return false;
        uniqueEventIds.add(event.id);
        return true;
      })
      .map((event, index) => ({ ...event, kind: "activity" as const, sourceOrder: messages.length + index })),
  ];
  const chronological: TimelineCandidate[] = [];
  const indeterminate: TimelineCandidate[] = [];

  for (const candidate of candidates) {
    (hasConfirmedTimelineTimestamp(candidate) ? chronological : indeterminate).push(candidate);
  }

  const canonicalMessageIds = new Set(
    chronological
      .filter((candidate): candidate is TimelineCandidate & { kind: "message" } => candidate.kind === "message")
      .map(timelineItemId)
      .filter(Boolean),
  );
  const anchoredAfterMessage = new Map<string, TimelineCandidate[]>();
  const beforeFirstMessage: TimelineCandidate[] = [];
  const unanchored = chronological.filter(candidate => {
    if (candidate.kind !== "activity") return true;

    if (candidate.timelineAnchorKind === "before_first" && !candidate.anchorMessageId) {
      beforeFirstMessage.push(candidate);
      return false;
    }

    const anchorMessageId = candidate.timelineAnchorKind === "message"
      ? candidate.anchorMessageId?.trim()
      : undefined;
    if (!anchorMessageId || !canonicalMessageIds.has(anchorMessageId)) return true;

    const anchoredEvents = anchoredAfterMessage.get(anchorMessageId) ?? [];
    anchoredEvents.push(candidate);
    anchoredAfterMessage.set(anchorMessageId, anchoredEvents);
    return false;
  }).sort(compareTimelineCandidates);

  // An anchor is a durable structural fact captured at event creation. It takes
  // precedence over timestamps, whose sources can differ. Events without a
  // usable anchor retain the legacy chronological policy above.
  for (const anchoredEvents of anchoredAfterMessage.values()) anchoredEvents.sort(compareTimelineCandidates);
  beforeFirstMessage.sort(compareTimelineCandidates);

  const orderedTimeline: TimelineCandidate[] = [];
  let insertedBeforeFirstMessage = false;
  for (const candidate of unanchored) {
    if (!insertedBeforeFirstMessage && candidate.kind === "message") {
      orderedTimeline.push(...beforeFirstMessage);
      insertedBeforeFirstMessage = true;
    }
    orderedTimeline.push(candidate);
    if (candidate.kind === "message") {
      orderedTimeline.push(...(anchoredAfterMessage.get(timelineItemId(candidate)) ?? []));
    }
  }
  if (!insertedBeforeFirstMessage) orderedTimeline.unshift(...beforeFirstMessage);

  return {
    timeline: orderedTimeline.map(({ sourceOrder: _sourceOrder, ...item }) => item),
    indeterminateHistory: indeterminate.map(({ sourceOrder: _sourceOrder, ...item }) => item),
  };
}

export function mergeConversationTimeline(messages: ConversationTimelineMessage[], events: ConversationActivityEvent[]): ConversationTimelineItem[] {
  return composeConversationTimeline(messages, events).timeline;
}

/** Removes an optimistic message only when its persisted canonical attempt exists. */
export function reconcileConversationMessages(
  persisted: ConversationTimelineMessage[],
  optimistic: ConversationTimelineMessage[],
) {
  const persistedAttempts = new Set(
    persisted
      .map(message => String(message.clientAttemptId ?? "").trim())
      .filter(Boolean),
  );

  return [
    ...persisted,
    ...optimistic.filter(message => !persistedAttempts.has(String(message.clientAttemptId ?? "").trim())),
  ];
}


/**
 * Injeta imediatamente uma mensagem recebida via Socket.IO no cache de `conversations.messages`
 * mantendo deduplicação por `id`, `externalMessageId` ou `clientAttemptId` e ordem cronológica.
 */
export function appendSocketMessageToTimelineCache<
  TCache extends { messages?: ConversationTimelineMessage[] } | null | undefined,
>(
  oldCache: TCache,
  incomingRaw: Record<string, unknown> | null | undefined,
): TCache {
  if (!oldCache || !Array.isArray(oldCache.messages) || !incomingRaw) {
    return oldCache;
  }

  const incomingId = String(
    incomingRaw.id ?? incomingRaw.messageId ?? incomingRaw.externalMessageId ?? ""
  ).trim();
  const incomingExternalId = String(incomingRaw.externalMessageId ?? "").trim();
  const incomingAttemptId = String(incomingRaw.clientAttemptId ?? "").trim();

  const alreadyPresent = oldCache.messages.some((existing) => {
    const existingId = String(existing.id ?? "").trim();
    const existingExt = String(existing.externalMessageId ?? "").trim();
    const existingAttempt = String(existing.clientAttemptId ?? "").trim();
    if (incomingId && (existingId === incomingId || existingExt === incomingId)) return true;
    if (incomingExternalId && (existingExt === incomingExternalId || existingId === incomingExternalId)) return true;
    if (incomingAttemptId && existingAttempt === incomingAttemptId) return true;
    return false;
  });

  if (alreadyPresent) return oldCache;

  const senderRaw = String(incomingRaw.sender ?? incomingRaw.from ?? "customer").trim();
  const directionRaw = String(
    incomingRaw.direction ??
      (senderRaw === "agent" || senderRaw === "bot" || senderRaw === "system" ? "outbound" : "inbound")
  ).trim();
  const textRaw = String(incomingRaw.text ?? incomingRaw.message ?? "");
  const timestampRaw =
    incomingRaw.timestamp ?? incomingRaw.createdAt ?? new Date().toISOString();

  const normalizedMessage: ConversationTimelineMessage = {
    ...incomingRaw,
    id: incomingId || `ws-${Date.now()}`,
    ...(incomingExternalId ? { externalMessageId: incomingExternalId } : {}),
    ...(incomingAttemptId ? { clientAttemptId: incomingAttemptId } : {}),
    sender: senderRaw,
    from: String(incomingRaw.from ?? senderRaw),
    direction: directionRaw,
    text: textRaw,
    message: String(incomingRaw.message ?? textRaw),
    type: String(incomingRaw.type ?? incomingRaw.messageType ?? "text"),
    timestamp: typeof timestampRaw === "string" || timestampRaw instanceof Date
      ? timestampRaw
      : new Date().toISOString(),
    status: String(incomingRaw.status ?? (directionRaw === "inbound" ? "received" : "sent")),
  };

  const nextMessages = [...oldCache.messages, normalizedMessage].sort((a, b) => {
    const ta = timestampValue(a.timestamp);
    const tb = timestampValue(b.timestamp);
    if (ta === null || tb === null) return 0;
    return ta - tb;
  });

  return {
    ...oldCache,
    messages: nextMessages,
  } as TCache;
}

/**
 * Gera uma assinatura estável do último estado visível no card lateral da conversa
 * para detectar imediatamente quando a lista avançou além da timeline aberta.
 */
export function buildConversationPreviewFingerprint(
  conv: {
    id?: string | null;
    lastMessage?: string | null;
    lastMessageAt?: string | Date | null;
    timestamp?: string | Date | null;
  } | null | undefined,
): string | null {
  if (!conv?.id) return null;
  const rawTs = conv.lastMessageAt ?? conv.timestamp ?? "";
  const ts = rawTs instanceof Date ? rawTs.toISOString() : String(rawTs ?? "");
  const text = String(conv.lastMessage ?? "");
  return `${conv.id}::${ts}::${text}`;
}

/**
 * Detecta se a timeline atualmente em cache está atrasada em relação ao preview
 * do card lateral (ex.: mensagem chegou enquanto a conversa estava fora do foco).
 */
export function isTimelineBehindConversationPreview(
  preview: {
    lastMessage?: string | null;
    lastMessageAt?: string | Date | null;
    timestamp?: string | Date | null;
  } | null | undefined,
  messages: readonly ConversationTimelineMessage[] | null | undefined,
): boolean {
  if (!preview) return false;
  const list = Array.isArray(messages) ? messages : [];
  const previewText = String(preview.lastMessage ?? "").trim();
  const previewTs = timestampValue(preview.lastMessageAt ?? preview.timestamp);

  if (list.length === 0) {
    return Boolean(previewText || previewTs !== null);
  }
  if (previewTs === null) return false;

  let latestMessageTs: number | null = null;
  for (const msg of list) {
    const t = timestampValue(msg.timestamp);
    if (t !== null && (latestMessageTs === null || t > latestMessageTs)) {
      latestMessageTs = t;
    }
  }
  if (latestMessageTs === null) return true;
  return previewTs - latestMessageTs > 1000;
}
