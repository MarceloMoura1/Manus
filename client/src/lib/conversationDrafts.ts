export function getConversationDraft(
  draftsByConversation: Record<string, string>,
  conversationId: string | null | undefined,
): string {
  if (!conversationId) return "";
  return draftsByConversation[conversationId] ?? "";
}

export function setConversationDraft(
  draftsByConversation: Record<string, string>,
  conversationId: string | null | undefined,
  value: string,
): Record<string, string> {
  if (!conversationId) return draftsByConversation;
  if (!value) {
    if (!(conversationId in draftsByConversation)) return draftsByConversation;
    const { [conversationId]: _removed, ...rest } = draftsByConversation;
    return rest;
  }
  if (draftsByConversation[conversationId] === value) return draftsByConversation;
  return {
    ...draftsByConversation,
    [conversationId]: value,
  };
}

export function clearConversationDraft(
  draftsByConversation: Record<string, string>,
  conversationId: string | null | undefined,
): Record<string, string> {
  return setConversationDraft(draftsByConversation, conversationId, "");
}

