import { createHash, createHmac } from "node:crypto";
import type {
  ClientWebsiteCatalogItem,
  ClientWebsiteSyncConfig,
  IntegrationConnectionStatus,
  IntegrationSyncResultStatus,
} from "../../../shared/integrations-catalog";
import { normalizeClientWebsiteSyncConfig } from "../../../shared/integrations-catalog";

export type FetchLike = typeof fetch;

const DEFAULT_TIMEOUT_MS = 8_000;
const SYNC_TIMEOUT_MS = 12_000;
const BRL_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export interface ClientWebsiteProbeResult {
  ok: boolean;
  status: IntegrationConnectionStatus;
  resultStatus: IntegrationSyncResultStatus;
  statusMessage: string;
  summary: string;
  siteReachable: boolean;
  siteHttpStatus: number | null;
  endpointConfigured: boolean;
  endpointReachable: boolean | null;
  endpointHttpStatus: number | null;
  siteTypeHint: "spa_or_html" | "json_api" | "unknown";
}

export interface ClientWebsiteSyncResult {
  ok: boolean;
  status: IntegrationConnectionStatus;
  resultStatus: IntegrationSyncResultStatus;
  statusMessage: string;
  summary: string;
  syncedItemsCount: number;
  httpStatus: number | null;
  idempotencyKey: string;
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

export function validateExternalWebsiteUrl(
  rawUrl: string,
  options?: { allowPrivateHosts?: boolean }
): { ok: true; normalizedUrl: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    return { ok: false, error: "URL não informada." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "URL inválida. Use o formato https://exemplo.com.br." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Apenas URLs http:// ou https:// são permitidas." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!options?.allowPrivateHosts) {
    if (
      host === "localhost" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      PRIVATE_IPV4_PATTERNS.some((re) => re.test(host))
    ) {
      return {
        ok: false,
        error: "Endereços locais ou redes privadas não são permitidos para integração externa.",
      };
    }
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: FetchLike = fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function classifyErrorMessage(error: unknown): string {
  const name = (error as any)?.name;
  const message = String((error as any)?.message ?? "");
  if (name === "AbortError" || /abort|timeout/i.test(message)) {
    return "tempo limite esgotado (timeout)";
  }
  if (/ENOTFOUND|getaddrinfo/i.test(message)) {
    return "domínio não encontrado (DNS)";
  }
  if (/ECONNREFUSED/i.test(message)) {
    return "conexão recusada pelo servidor remoto";
  }
  if (/CERT|TLS|SSL/i.test(message)) {
    return "falha de certificado SSL/TLS";
  }
  return "falha de rede ao conectar no servidor remoto";
}

function buildAuthHeaders(params: {
  token?: string | null;
  payloadString?: string;
  event: string;
  idempotencyKey?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
    "User-Agent": "MegaDesk-Integrations/1.0",
    "X-MegaDesk-Event": params.event,
  };
  if (params.idempotencyKey) {
    headers["X-MegaDesk-Idempotency-Key"] = params.idempotencyKey;
  }
  const cleanToken = typeof params.token === "string" ? params.token.trim() : "";
  if (cleanToken) {
    headers["Authorization"] = `Bearer ${cleanToken}`;
    if (params.payloadString) {
      const signature = createHmac("sha256", cleanToken)
        .update(params.payloadString, "utf8")
        .digest("hex");
      headers["X-MegaDesk-Signature"] = `sha256=${signature}`;
    }
  }
  return headers;
}

export function mapErpProductRowToWebsiteItem(
  row: any,
  mediaBaseUrl?: string | null
): ClientWebsiteCatalogItem {
  const priceCents = Math.max(0, Number(row?.sale_price_cents ?? row?.salePriceCents ?? 0) || 0);
  const publicId = String(row?.public_id ?? row?.publicId ?? row?.id ?? "").trim();
  const hasMedia = Boolean(row?.primary_media_id ?? row?.primaryMediaId);
  const cleanBase = typeof mediaBaseUrl === "string" ? mediaBaseUrl.replace(/\/+$/, "") : "";
  const imageUrl =
    hasMedia && publicId
      ? `${cleanBase}/api/products/${encodeURIComponent(publicId)}/image?variant=thumbnail`
      : null;

  const updatedAtRaw = row?.updated_at ?? row?.updatedAt ?? null;
  let updatedAt: string | null = null;
  if (updatedAtRaw instanceof Date && !Number.isNaN(updatedAtRaw.getTime())) {
    updatedAt = updatedAtRaw.toISOString();
  } else if (typeof updatedAtRaw === "string" && updatedAtRaw.trim()) {
    updatedAt = updatedAtRaw.trim();
  }

  return {
    externalId: publicId,
    sku: String(row?.sku ?? "").trim(),
    title: String(row?.name ?? "").trim(),
    description: String(row?.description ?? "").trim(),
    category:
      typeof row?.category_name === "string" && row.category_name.trim()
        ? row.category_name.trim()
        : typeof row?.category === "string" && row.category.trim()
          ? row.category.trim()
          : null,
    priceCents,
    priceFormatted: BRL_FORMATTER.format(priceCents / 100),
    active: Boolean(row?.active ?? true),
    imageUrl,
    updatedAt,
  };
}

export function computeCatalogSyncIdempotencyKey(
  clientId: string,
  items: ReadonlyArray<ClientWebsiteCatalogItem>
): string {
  const fingerprint = items
    .map((item) =>
      [
        item.externalId,
        item.sku,
        item.title,
        item.description,
        item.category ?? "",
        item.priceCents,
        item.active ? 1 : 0,
        item.imageUrl ?? "",
      ].join("|")
    )
    .sort()
    .join("\n");
  return createHash("sha256").update(`${clientId}\n${fingerprint}`).digest("hex").slice(0, 32);
}

/**
 * Executa teste real HTTPS no Site do Cliente e (quando configurado) no endpoint/webhook de sincronização.
 * Nunca lança exceção não tratada e retorna diagnóstico claro e acionável.
 */
export async function probeClientWebsiteConnection(params: {
  clientId: string;
  siteUrl: string;
  websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
  token?: string | null;
  enabled?: boolean;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  allowPrivateHosts?: boolean;
}): Promise<ClientWebsiteProbeResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cfg = normalizeClientWebsiteSyncConfig(params.websiteConfig, params.siteUrl);

  if (params.enabled === false) {
    return {
      ok: false,
      status: "disconnected",
      resultStatus: "warning",
      statusMessage: "Integração com Site do Cliente desativada.",
      summary: "Site do Cliente está desativado. Ative a integração para testar e sincronizar.",
      siteReachable: false,
      siteHttpStatus: null,
      endpointConfigured: Boolean(cfg.syncEndpointUrl),
      endpointReachable: null,
      endpointHttpStatus: null,
      siteTypeHint: "unknown",
    };
  }

  const siteValidation = validateExternalWebsiteUrl(params.siteUrl, {
    allowPrivateHosts: params.allowPrivateHosts,
  });
  if (!siteValidation.ok) {
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage: siteValidation.error,
      summary: `URL do Site do Cliente inválida: ${siteValidation.error}`,
      siteReachable: false,
      siteHttpStatus: null,
      endpointConfigured: Boolean(cfg.syncEndpointUrl),
      endpointReachable: null,
      endpointHttpStatus: null,
      siteTypeHint: "unknown",
    };
  }

  // 1. Verifica acessibilidade real do site do cliente
  let siteHttpStatus: number | null = null;
  let siteTypeHint: "spa_or_html" | "json_api" | "unknown" = "unknown";
  try {
    const siteResponse = await fetchWithTimeout(
      siteValidation.normalizedUrl,
      {
        method: "GET",
        redirect: "follow",
        headers: {
          Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
          "User-Agent": "MegaDesk-Integrations/1.0",
        },
      },
      timeoutMs,
      fetchImpl
    );
    siteHttpStatus = siteResponse.status;
    const contentType = (siteResponse.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("text/html")) {
      siteTypeHint = "spa_or_html";
    } else if (contentType.includes("application/json")) {
      siteTypeHint = "json_api";
    }

    if (!siteResponse.ok) {
      return {
        ok: false,
        status: "attention",
        resultStatus: "error",
        statusMessage: `Site respondeu HTTP ${siteResponse.status}.`,
        summary: `Não foi possível validar o site ${siteValidation.normalizedUrl}: servidor retornou HTTP ${siteResponse.status}.`,
        siteReachable: false,
        siteHttpStatus,
        endpointConfigured: Boolean(cfg.syncEndpointUrl),
        endpointReachable: null,
        endpointHttpStatus: null,
        siteTypeHint,
      };
    }
  } catch (error) {
    const reason = classifyErrorMessage(error);
    return {
      ok: false,
      status: "attention",
      resultStatus: "error",
      statusMessage: `Falha ao acessar o site (${reason}).`,
      summary: `Não foi possível conectar ao site ${siteValidation.normalizedUrl}: ${reason}.`,
      siteReachable: false,
      siteHttpStatus: null,
      endpointConfigured: Boolean(cfg.syncEndpointUrl),
      endpointReachable: null,
      endpointHttpStatus: null,
      siteTypeHint: "unknown",
    };
  }

  // 2. Se não há endpoint/webhook de sincronização configurado, retorna diagnóstico claro
  if (!cfg.syncEndpointUrl) {
    const spaNote =
      siteTypeHint === "spa_or_html"
        ? " (página web/SPA sem endpoint próprio configurado)"
        : "";
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage: `Site acessível (HTTP ${siteHttpStatus}), mas sem endpoint/webhook de sincronização configurado.`,
      summary: `Site acessível (HTTP ${siteHttpStatus})${spaNote}, porém nenhum endpoint/webhook de sincronização foi configurado para receber catálogo/portfólio.`,
      siteReachable: true,
      siteHttpStatus,
      endpointConfigured: false,
      endpointReachable: null,
      endpointHttpStatus: null,
      siteTypeHint,
    };
  }

  // 3. Valida e testa o endpoint/webhook de sincronização
  const endpointValidation = validateExternalWebsiteUrl(cfg.syncEndpointUrl, {
    allowPrivateHosts: params.allowPrivateHosts,
  });
  if (!endpointValidation.ok) {
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage: `Endpoint de sincronização inválido: ${endpointValidation.error}`,
      summary: `Site acessível (HTTP ${siteHttpStatus}), mas o endpoint de sincronização é inválido: ${endpointValidation.error}`,
      siteReachable: true,
      siteHttpStatus,
      endpointConfigured: true,
      endpointReachable: false,
      endpointHttpStatus: null,
      siteTypeHint,
    };
  }

  const probePayload = JSON.stringify({
    event: "megadesk.health_check",
    dryRun: true,
    clientId: params.clientId,
    siteUrl: siteValidation.normalizedUrl,
    timestamp: new Date().toISOString(),
  });

  try {
    const endpointRes = await fetchWithTimeout(
      endpointValidation.normalizedUrl,
      {
        method: "POST",
        redirect: "follow",
        headers: buildAuthHeaders({
          token: params.token,
          payloadString: probePayload,
          event: "megadesk.health_check",
        }),
        body: probePayload,
      },
      timeoutMs,
      fetchImpl
    );

    if (endpointRes.ok) {
      return {
        ok: true,
        status: "active",
        resultStatus: "success",
        statusMessage: `Site acessível (HTTP ${siteHttpStatus}) e endpoint ativo (HTTP ${endpointRes.status}).`,
        summary: `Site acessível (HTTP ${siteHttpStatus}) e endpoint de sincronização ativo respondendo HTTP ${endpointRes.status}.`,
        siteReachable: true,
        siteHttpStatus,
        endpointConfigured: true,
        endpointReachable: true,
        endpointHttpStatus: endpointRes.status,
        siteTypeHint,
      };
    }

    if (endpointRes.status === 401 || endpointRes.status === 403) {
      return {
        ok: false,
        status: "attention",
        resultStatus: "error",
        statusMessage: `Endpoint recusou autenticação (HTTP ${endpointRes.status}). Verifique o token.`,
        summary: `Site acessível (HTTP ${siteHttpStatus}), mas o endpoint de sincronização retornou HTTP ${endpointRes.status} (token/chave inválido ou ausente).`,
        siteReachable: true,
        siteHttpStatus,
        endpointConfigured: true,
        endpointReachable: false,
        endpointHttpStatus: endpointRes.status,
        siteTypeHint,
      };
    }

    return {
      ok: false,
      status: "attention",
      resultStatus: "error",
      statusMessage: `Endpoint de sincronização retornou HTTP ${endpointRes.status}.`,
      summary: `Site acessível (HTTP ${siteHttpStatus}), mas o endpoint de sincronização respondeu HTTP ${endpointRes.status}.`,
      siteReachable: true,
      siteHttpStatus,
      endpointConfigured: true,
      endpointReachable: false,
      endpointHttpStatus: endpointRes.status,
      siteTypeHint,
    };
  } catch (error) {
    const reason = classifyErrorMessage(error);
    return {
      ok: false,
      status: "attention",
      resultStatus: "error",
      statusMessage: `Falha ao conectar no endpoint de sincronização (${reason}).`,
      summary: `Site acessível (HTTP ${siteHttpStatus}), mas o endpoint de sincronização falhou: ${reason}.`,
      siteReachable: true,
      siteHttpStatus,
      endpointConfigured: true,
      endpointReachable: false,
      endpointHttpStatus: null,
      siteTypeHint,
    };
  }
}

/**
 * Sincroniza itens do catálogo/portfólio do MegaDesk com o endpoint/webhook do Site do Cliente.
 * Garante idempotência por SKU/externalId + idempotencyKey e tratamento 100% seguro de erros/ausência de endpoint.
 */
export async function dispatchClientWebsiteCatalogSync(params: {
  clientId: string;
  siteUrl: string;
  websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
  token?: string | null;
  items: ReadonlyArray<ClientWebsiteCatalogItem>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  allowPrivateHosts?: boolean;
}): Promise<ClientWebsiteSyncResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? SYNC_TIMEOUT_MS;
  const cfg = normalizeClientWebsiteSyncConfig(params.websiteConfig, params.siteUrl);
  const idempotencyKey = computeCatalogSyncIdempotencyKey(params.clientId, params.items);

  const siteValidation = validateExternalWebsiteUrl(params.siteUrl, {
    allowPrivateHosts: params.allowPrivateHosts,
  });
  if (!siteValidation.ok) {
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage: siteValidation.error,
      summary: `Sincronização não enviada: URL do site inválida (${siteValidation.error}).`,
      syncedItemsCount: 0,
      httpStatus: null,
      idempotencyKey,
    };
  }

  if (!cfg.syncEndpointUrl) {
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage:
        "Site configurado, mas sem endpoint/webhook de sincronização para receber o catálogo.",
      summary: `Sincronização preparada com ${params.items.length} item(ns) do catálogo, porém o site ainda não possui endpoint/webhook de ingestão configurado. Informe a URL do endpoint em Configurar.`,
      syncedItemsCount: 0,
      httpStatus: null,
      idempotencyKey,
    };
  }

  const endpointValidation = validateExternalWebsiteUrl(cfg.syncEndpointUrl, {
    allowPrivateHosts: params.allowPrivateHosts,
  });
  if (!endpointValidation.ok) {
    return {
      ok: false,
      status: "attention",
      resultStatus: "warning",
      statusMessage: `Endpoint de sincronização inválido: ${endpointValidation.error}`,
      summary: `Sincronização cancelada: endpoint de destino inválido (${endpointValidation.error}).`,
      syncedItemsCount: 0,
      httpStatus: null,
      idempotencyKey,
    };
  }

  const payloadObj = {
    event: "catalog.sync",
    source: "megadesk",
    clientId: params.clientId,
    siteUrl: siteValidation.normalizedUrl,
    idempotencyKey,
    syncedAt: new Date().toISOString(),
    totalItems: params.items.length,
    items: params.items,
  };
  const payloadString = JSON.stringify(payloadObj);

  try {
    const res = await fetchWithTimeout(
      endpointValidation.normalizedUrl,
      {
        method: "POST",
        redirect: "follow",
        headers: buildAuthHeaders({
          token: params.token,
          payloadString,
          event: "catalog.sync",
          idempotencyKey,
        }),
        body: payloadString,
      },
      timeoutMs,
      fetchImpl
    );

    if (res.ok) {
      return {
        ok: true,
        status: "active",
        resultStatus: "success",
        statusMessage: `Catálogo sincronizado com sucesso (${params.items.length} item(ns) · HTTP ${res.status}).`,
        summary: `Sincronização com Site do Cliente concluída: ${params.items.length} item(ns) enviado(s) com idempotência (HTTP ${res.status}).`,
        syncedItemsCount: params.items.length,
        httpStatus: res.status,
        idempotencyKey,
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: "attention",
        resultStatus: "error",
        statusMessage: `Endpoint recusou autenticação ao sincronizar (HTTP ${res.status}).`,
        summary: `Falha ao enviar ${params.items.length} item(ns) para o Site do Cliente: autenticação recusada (HTTP ${res.status}). Verifique o token.`,
        syncedItemsCount: 0,
        httpStatus: res.status,
        idempotencyKey,
      };
    }

    return {
      ok: false,
      status: "attention",
      resultStatus: "error",
      statusMessage: `Endpoint de sincronização retornou HTTP ${res.status}.`,
      summary: `Falha ao enviar ${params.items.length} item(ns) para o Site do Cliente: endpoint respondeu HTTP ${res.status}.`,
      syncedItemsCount: 0,
      httpStatus: res.status,
      idempotencyKey,
    };
  } catch (error) {
    const reason = classifyErrorMessage(error);
    return {
      ok: false,
      status: "attention",
      resultStatus: "error",
      statusMessage: `Falha de conexão ao sincronizar catálogo (${reason}).`,
      summary: `Erro ao enviar ${params.items.length} item(ns) para o Site do Cliente: ${reason}.`,
      syncedItemsCount: 0,
      httpStatus: null,
      idempotencyKey,
    };
  }
}

