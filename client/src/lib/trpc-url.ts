export const USER_PERSONALIZATION_BACKGROUND_PATH = "/api/user-personalization/background";

export function isUserPersonalizationBackgroundPath(value: string | null | undefined): value is string {
  return Boolean(value && (value === USER_PERSONALIZATION_BACKGROUND_PATH || value.startsWith(`${USER_PERSONALIZATION_BACKGROUND_PATH}?`)));
}

export function trpcBaseUrl(
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  return hostname.endsWith("megadesk.online")
    ? "https://api.megadesk.online/api/trpc"
    : "/api/trpc";
}

export function apiOrigin(
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  return trpcBaseUrl(hostname).replace(/\/api\/trpc$/, "");
}

export function socketOrigin(
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  const origin = apiOrigin(hostname);
  if (origin) return origin;
  return typeof window !== "undefined" ? window.location.origin : "";
}

export function resolveApiUrl(
  pathOrUrl: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return trimmed;
  if (/^(https?:|blob:|data:)/i.test(trimmed)) return trimmed;
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${apiOrigin(hostname)}${normalized}`;
}

export function trpcProcedureUrl(
  procedure: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  return `${trpcBaseUrl(hostname)}/${procedure}`;
}

export function conversationMediaUrl(
  conversationId: string,
  messageId: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  return `${apiOrigin(hostname)}/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/media`;
}

export function userPersonalizationBackgroundUrl(hostname = window.location.hostname): string {
  return `${trpcBaseUrl(hostname).replace(/\/api\/trpc$/, "")}${USER_PERSONALIZATION_BACKGROUND_PATH}`;
}

export function ticketAttachmentUrl(
  chamadoId: string,
  attachmentId: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  const apiOrigin = trpcBaseUrl(hostname).replace(/\/api\/trpc$/, "");
  return `${apiOrigin}/api/chamados/${encodeURIComponent(chamadoId)}/attachments/${encodeURIComponent(attachmentId)}/file`;
}

export function resolveUserPersonalizationBackgroundUrl(value: string, hostname = window.location.hostname): string {
  if (!isUserPersonalizationBackgroundPath(value)) return value;
  return `${userPersonalizationBackgroundUrl(hostname)}${value.slice(USER_PERSONALIZATION_BACKGROUND_PATH.length)}`;
}

export function productMediaUrl(
  path: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  const apiOrigin = trpcBaseUrl(hostname).replace(/\/api\/trpc$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${apiOrigin}${normalizedPath}`;
}

export function saleDocumentUrl(
  path: string,
  hostname = typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost",
): string {
  if (!/^\/api\/erp\/sales\/[0-9a-f-]+\/documents\/[0-9a-f-]+$/i.test(path)) {
    throw new Error("Caminho de documento da venda inválido.");
  }
  return `${trpcBaseUrl(hostname).replace(/\/api\/trpc$/, "")}${path}`;
}
