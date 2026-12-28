/**
 * Shared Integrations catalog, status contracts and pure helpers (Frontend + Backend).
 * White-Label safe and strictly tenant-scoped (`client_id`).
 */

export type IntegrationCategoryId =
  | "delivery"
  | "ecommerce"
  | "fiscal_finance"
  | "web_messaging";

export type IntegrationConnectionStatus = "active" | "attention" | "disconnected";

export type IntegrationSyncResultStatus = "success" | "warning" | "error";

export type IntegrationSyncJobStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type IntegrationSyncAction =
  | "config_saved"
  | "status_toggle"
  | "health_check"
  | "manual_sync"
  | "scheduled_sync"
  | "cleared";

export const INTEGRATION_PLATFORM_IDS = [
  "client_website",
  "facebook",
  "instagram",
  "olx",
  "mercado_livre",
  "amazon",
  "shopee",
  "bling",
  "fiscal_gateway",
  "mercado_pago",
  "ifood",
  "99food",
  "google_sheets",
  "webhook_http",
] as const;

export type IntegrationPlatformId = (typeof INTEGRATION_PLATFORM_IDS)[number];

/**
 * Canais de mensageria externa integrados diretamente ao módulo de Atendimento.
 */
export const ATTENDANCE_MESSAGING_INTEGRATION_IDS = [
  "facebook",
  "instagram",
  "olx",
] as const;

export type AttendanceMessagingIntegrationId =
  (typeof ATTENDANCE_MESSAGING_INTEGRATION_IDS)[number];

export function isAttendanceMessagingIntegrationId(
  value: unknown
): value is AttendanceMessagingIntegrationId {
  return (
    typeof value === "string" &&
    (ATTENDANCE_MESSAGING_INTEGRATION_IDS as readonly string[]).includes(value)
  );
}

/**
 * Canais/plataformas onde um produto do ERP pode ser publicado/sincronizado.
 * Estrutura extensível: basta registrar novos IDs aqui para expor no cadastro de produtos e nos conectores.
 */
export const PRODUCT_PUBLICATION_CHANNEL_IDS = [
  "client_website",
  "mercado_livre",
  "amazon",
  "shopee",
] as const;

export type ProductPublicationChannelId =
  (typeof PRODUCT_PUBLICATION_CHANNEL_IDS)[number];

export interface ProductPublicationChannelDefinition {
  id: ProductPublicationChannelId;
  label: string;
  shortLabel: string;
  description: string;
  categoryLabel: string;
}

export const PRODUCT_PUBLICATION_CHANNELS: ReadonlyArray<ProductPublicationChannelDefinition> = [
  {
    id: "client_website",
    label: "Site / Portfólio",
    shortLabel: "Site / Portfólio",
    description: "Publica e sincroniza este produto no site da empresa.",
    categoryLabel: "Site próprio",
  },
  {
    id: "mercado_livre",
    label: "Mercado Livre",
    shortLabel: "Mercado Livre",
    description: "Disponibiliza este produto para publicação e sincronização no Mercado Livre.",
    categoryLabel: "Marketplace",
  },
  {
    id: "amazon",
    label: "Amazon",
    shortLabel: "Amazon",
    description: "Disponibiliza este produto para publicação e sincronização na Amazon.",
    categoryLabel: "Marketplace",
  },
  {
    id: "shopee",
    label: "Shopee",
    shortLabel: "Shopee",
    description: "Disponibiliza este produto para publicação e sincronização na Shopee.",
    categoryLabel: "Marketplace",
  },
];

export const PRODUCT_PUBLICATION_CHANNELS_BY_ID: Record<
  ProductPublicationChannelId,
  ProductPublicationChannelDefinition
> = PRODUCT_PUBLICATION_CHANNELS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ProductPublicationChannelId, ProductPublicationChannelDefinition>
);

export function isProductPublicationChannelId(
  value: unknown
): value is ProductPublicationChannelId {
  return (
    typeof value === "string" &&
    (PRODUCT_PUBLICATION_CHANNEL_IDS as readonly string[]).includes(value)
  );
}

export function normalizeProductPublicationChannels(
  raw: unknown
): ProductPublicationChannelId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<ProductPublicationChannelId>();
  const normalized: ProductPublicationChannelId[] = [];
  for (const item of raw) {
    const candidate = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (isProductPublicationChannelId(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      normalized.push(candidate);
    }
  }
  return normalized;
}

export interface IntegrationPlatformDefinition {
  id: IntegrationPlatformId;
  name: string;
  category: IntegrationCategoryId;
  categoryLabel: string;
  description: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  credentialLabel: string;
  credentialPlaceholder: string;
  accentClass: string;
  nextStepHint: string;
}

export interface ClientWebsiteSiteEntry {
  id: string;
  label: string;
  siteUrl: string;
  syncEndpointUrl: string;
  enabled: boolean;
  credentialConfigured?: boolean;
  credentialPreview?: string;
  /** Usado apenas ao enviar nova chave/token do cliente para o backend (nunca persistido em claro nem retornado na leitura). */
  credential?: string;
}

export interface ClientWebsiteSyncConfig {
  syncEndpointUrl: string;
  includeInactive: boolean;
  sites?: ClientWebsiteSiteEntry[];
  /** @deprecated Seleção de itens agora é gerenciada por produto em ERP > Produtos. */
  syncScope?: "all_active" | "selected";
  /** @deprecated Seleção de itens agora é gerenciada por produto em ERP > Produtos. */
  selectedProductIds?: string[];
}

export interface ClientWebsiteCatalogItem {
  externalId: string;
  sku: string;
  title: string;
  description: string;
  category: string | null;
  priceCents: number;
  priceFormatted: string;
  active: boolean;
  imageUrl: string | null;
  updatedAt: string | null;
}

export interface TenantIntegrationRecord {
  platformId: IntegrationPlatformId;
  enabled: boolean;
  identifier: string;
  credentialConfigured: boolean;
  credentialPreview: string;
  notes: string;
  websiteConfig?: ClientWebsiteSyncConfig | null;
  status: IntegrationConnectionStatus;
  statusMessage: string;
  lastCheckedAt: string | null;
  lastSyncedAt: string | null;
  updatedAt: string | null;
  pendingJobsCount?: number;
  publishedProductsCount?: number;
}

export interface IntegrationSyncJobRecord {
  jobId: string;
  clientId: string;
  provider: IntegrationPlatformId;
  action: "health_check" | "manual_sync" | "scheduled_sync";
  status: IntegrationSyncJobStatus;
  attempts: number;
  maxAttempts: number;
  requestedBy: string | null;
  resultStatus: IntegrationSyncResultStatus | null;
  resultSummary: string | null;
  scheduledFor: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface IntegrationSyncHistoryRecord {
  eventId: string;
  clientId: string;
  provider: IntegrationPlatformId;
  jobId: string | null;
  action: IntegrationSyncAction;
  status: IntegrationSyncResultStatus;
  summary: string;
  triggeredBy: string | null;
  durationMs: number | null;
  createdAt: string;
}

export const INTEGRATION_CATEGORIES: ReadonlyArray<{
  id: "all" | IntegrationCategoryId;
  label: string;
}> = [
  { id: "all", label: "Todas" },
  { id: "ecommerce", label: "E-commerce" },
  { id: "delivery", label: "Delivery" },
  { id: "fiscal_finance", label: "Fiscal & Pagamentos" },
  { id: "web_messaging", label: "Web & Automação" },
];

export const ADMIN_INTEGRATION_CATALOG: ReadonlyArray<IntegrationPlatformDefinition> = [
  {
    id: "client_website",
    name: "Site",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Conecte um ou mais sites para verificar disponibilidade e enviar produtos marcados no ERP via HTTP/JSON.",
    identifierLabel: "URL do Site",
    identifierPlaceholder: "https://suaempresa.com.br",
    credentialLabel: "Token / Chave (opcional)",
    credentialPlaceholder: "Token Bearer / HMAC",
    accentClass:
      "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800/70",
    nextStepHint: "Suporta múltiplos sites com envio HTTP/JSON idempotente.",
  },
  {
    id: "facebook",
    name: "Facebook",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Receba e sincronize mensagens do Facebook Messenger diretamente no Atendimento.",
    identifierLabel: "ID da Página / Conta",
    identifierPlaceholder: "Ex.: 104928374655210",
    credentialLabel: "Token da Página / Verify Token",
    credentialPlaceholder: "Token de acesso ou verificação do webhook",
    accentClass:
      "text-[#1877F2] dark:text-[#60A5FA] bg-[#1877F2]/10 dark:bg-[#1877F2]/15 border-[#1877F2]/30 dark:border-[#1877F2]/40",
    nextStepHint: "Mensagens do Messenger sincronizadas no Atendimento por tenant.",
  },
  {
    id: "instagram",
    name: "Instagram",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Centralize mensagens do Instagram Direct diretamente na caixa de Atendimento.",
    identifierLabel: "Conta Comercial (@usuario ou ID)",
    identifierPlaceholder: "Ex.: @suaempresaoficial",
    credentialLabel: "Token da Conta / Verify Token",
    credentialPlaceholder: "Token de acesso ou verificação do webhook",
    accentClass:
      "text-pink-600 dark:text-pink-400 bg-pink-50 dark:bg-pink-950/50 border-pink-200 dark:border-pink-800/70",
    nextStepHint: "Mensagens do Direct sincronizadas no Atendimento por tenant.",
  },
  {
    id: "olx",
    name: "OLX",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Receba perguntas e chats dos seus anúncios OLX diretamente no Atendimento.",
    identifierLabel: "ID da Conta / Loja OLX",
    identifierPlaceholder: "Ex.: loja-olx-principal",
    credentialLabel: "Token / Chave do Webhook",
    credentialPlaceholder: "Chave de autenticação OLX",
    accentClass:
      "text-[#6E0AD6] dark:text-[#C084FC] bg-[#6E0AD6]/10 dark:bg-[#6E0AD6]/20 border-[#6E0AD6]/25 dark:border-[#6E0AD6]/40",
    nextStepHint: "Chats de anúncios OLX sincronizados no Atendimento por tenant.",
  },
  {
    id: "mercado_livre",
    name: "Mercado Livre",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Conecte sua conta para sincronizar produtos, vendas e estoque do Mercado Livre.",
    identifierLabel: "Seller ID / Conta",
    identifierPlaceholder: "MLB-123456789",
    credentialLabel: "Token de aplicação",
    credentialPlaceholder: "Token OAuth ou chave da conta",
    accentClass:
      "text-amber-700 dark:text-yellow-300 bg-yellow-100/90 dark:bg-yellow-950/50 border-yellow-300 dark:border-yellow-700/70",
    nextStepHint: "Canais de produto selecionados em ERP > Produtos.",
  },
  {
    id: "amazon",
    name: "Amazon",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Unifique catálogo, pedidos e inventário da sua operação na Amazon Seller.",
    identifierLabel: "Merchant Token / Seller ID",
    identifierPlaceholder: "A1B2C3D4E5F6G7",
    credentialLabel: "Chave de integração",
    credentialPlaceholder: "Token de acesso do vendedor",
    accentClass:
      "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-300/80 dark:border-amber-700/70",
    nextStepHint: "Canais de produto selecionados em ERP > Produtos.",
  },
  {
    id: "shopee",
    name: "Shopee",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Integre sua loja Shopee para consolidar catálogo, pedidos e estoque.",
    identifierLabel: "Shop ID",
    identifierPlaceholder: "987654321",
    credentialLabel: "Partner Key / Token",
    credentialPlaceholder: "Chave de acesso da loja Shopee",
    accentClass:
      "text-[#EE4D2D] dark:text-[#FF785A] bg-[#EE4D2D]/10 dark:bg-[#EE4D2D]/15 border-[#EE4D2D]/25 dark:border-[#EE4D2D]/40",
    nextStepHint: "Canais de produto selecionados em ERP > Produtos.",
  },
  {
    id: "bling",
    name: "Bling",
    category: "fiscal_finance",
    categoryLabel: "Fiscal & Pagamentos",
    description:
      "Integre produtos, pedidos, notas fiscais e estoque com o Bling.",
    identifierLabel: "Conta / Empresa",
    identifierPlaceholder: "empresa-matriz-bling",
    credentialLabel: "API Key / Token",
    credentialPlaceholder: "Chave de API do Bling",
    accentClass:
      "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70",
    nextStepHint: "Sincronização de ERP, estoque e notas fiscais.",
  },
  {
    id: "fiscal_gateway",
    name: "Fiscal & Pagamentos",
    category: "fiscal_finance",
    categoryLabel: "Fiscal & Pagamentos",
    description:
      "Conecte emissores fiscais (NF-e / NFC-e) e gateways de conciliação financeira.",
    identifierLabel: "CNPJ ou ID da Conta",
    identifierPlaceholder: "12.345.678/0001-90",
    credentialLabel: "Chave da API",
    credentialPlaceholder: "Chave secreta do provedor fiscal",
    accentClass:
      "text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800/70",
    nextStepHint: "Emissão fiscal e conciliação automatizada.",
  },
  {
    id: "mercado_pago",
    name: "Mercado Pago",
    category: "fiscal_finance",
    categoryLabel: "Fiscal & Pagamentos",
    description:
      "Gere links de pagamento, Pix e acompanhe recebimentos no ERP.",
    identifierLabel: "Conta / Collector ID",
    identifierPlaceholder: "collector-123456",
    credentialLabel: "Access Token",
    credentialPlaceholder: "APP_USR-...",
    accentClass:
      "text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/70",
    nextStepHint: "Pagamentos Pix, cartão e baixa automática.",
  },
  {
    id: "ifood",
    name: "iFood",
    category: "delivery",
    categoryLabel: "Delivery",
    description:
      "Receba pedidos de delivery e sincronize o cardápio com a cozinha.",
    identifierLabel: "Merchant ID",
    identifierPlaceholder: "8a2f4b10-loja-principal",
    credentialLabel: "Chave / Token",
    credentialPlaceholder: "Chave gerada no portal iFood",
    accentClass:
      "text-[#EA1D2C] dark:text-rose-400 bg-[#EA1D2C]/10 dark:bg-rose-950/50 border-[#EA1D2C]/25 dark:border-rose-800/70",
    nextStepHint: "Pedidos de delivery e status em tempo real.",
  },
  {
    id: "99food",
    name: "99Food",
    category: "delivery",
    categoryLabel: "Delivery",
    description:
      "Centralize os pedidos recebidos pelo 99Food na operação de entregas.",
    identifierLabel: "ID do Estabelecimento",
    identifierPlaceholder: "99f-estabelecimento-01",
    credentialLabel: "Token da loja",
    credentialPlaceholder: "Token de autenticação da loja",
    accentClass:
      "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800/70",
    nextStepHint: "Recebimento de pedidos 99Food via webhook.",
  },
  {
    id: "google_sheets",
    name: "Google Sheets",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Exporte vendas, leads e estoque automaticamente para planilhas Google.",
    identifierLabel: "ID ou URL da Planilha",
    identifierPlaceholder: "https://docs.google.com/spreadsheets/d/...",
    credentialLabel: "Token / Chave da API",
    credentialPlaceholder: "Token OAuth ou Service Key",
    accentClass:
      "text-[#0F9D58] dark:text-emerald-400 bg-[#0F9D58]/10 dark:bg-emerald-950/50 border-[#0F9D58]/25 dark:border-emerald-800/70",
    nextStepHint: "Sincronização de relatórios e planilhas do ERP.",
  },
  {
    id: "webhook_http",
    name: "Webhook / HTTP",
    category: "web_messaging",
    categoryLabel: "Web & Atendimento",
    description:
      "Dispare eventos de pedidos, clientes e estoque para qualquer API externa.",
    identifierLabel: "URL do Webhook",
    identifierPlaceholder: "https://api.suaempresa.com.br/webhook",
    credentialLabel: "Segredo / Token (opcional)",
    credentialPlaceholder: "Token Bearer ou assinatura HMAC",
    accentClass:
      "text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/50 border-violet-200 dark:border-violet-800/70",
    nextStepHint: "Integração flexível com Make, n8n ou APIs próprias.",
  },
];

export const INTEGRATION_CATALOG_BY_ID: Record<
  IntegrationPlatformId,
  IntegrationPlatformDefinition
> = ADMIN_INTEGRATION_CATALOG.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<IntegrationPlatformId, IntegrationPlatformDefinition>
);

export function isIntegrationPlatformId(value: unknown): value is IntegrationPlatformId {
  return (
    typeof value === "string" &&
    (INTEGRATION_PLATFORM_IDS as readonly string[]).includes(value)
  );
}

export function maskCredentialPreview(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return "";
  if (cleaned.length <= 4) return "••••";
  return `••••${cleaned.slice(-4)}`;
}

export function resolveClientWebsiteEndpointUrl(
  siteUrl: string | null | undefined,
  rawEndpoint: string | null | undefined
): string {
  const endpoint = String(rawEndpoint ?? "").trim();
  if (!endpoint) return "";
  if (/^https?:\/\//i.test(endpoint)) {
    return endpoint;
  }
  if (endpoint.startsWith("/")) {
    const cleanSite = String(siteUrl ?? "").trim();
    if (/^https?:\/\//i.test(cleanSite)) {
      try {
        return new URL(endpoint, cleanSite).toString();
      } catch {
        return endpoint;
      }
    }
  }
  return endpoint;
}

export function normalizeClientWebsiteSites(
  rawSites: unknown,
  fallbackSiteUrl?: string | null,
  fallbackEndpointUrl?: string | null
): ClientWebsiteSiteEntry[] {
  const normalized: ClientWebsiteSiteEntry[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(rawSites)) {
    for (let idx = 0; idx < rawSites.length && normalized.length < 20; idx += 1) {
      const entry = rawSites[idx];
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Partial<ClientWebsiteSiteEntry>;
      const rawId = typeof obj.id === "string" ? obj.id.trim().slice(0, 64) : "";
      const id = rawId && !seenIds.has(rawId) ? rawId : `site-${idx + 1}`;
      seenIds.add(id);

      const siteUrl = typeof obj.siteUrl === "string" ? obj.siteUrl.trim().slice(0, 255) : "";
      const syncEndpointUrl = resolveClientWebsiteEndpointUrl(
        siteUrl,
        typeof obj.syncEndpointUrl === "string" ? obj.syncEndpointUrl : ""
      ).slice(0, 500);
      const label =
        typeof obj.label === "string" && obj.label.trim()
          ? obj.label.trim().slice(0, 80)
          : idx === 0
            ? "Site Principal"
            : `Site ${idx + 1}`;
      const enabled = obj.enabled !== false;

      normalized.push({
        id,
        label,
        siteUrl,
        syncEndpointUrl,
        enabled,
        ...(obj.credentialConfigured ? { credentialConfigured: true } : {}),
        ...(typeof obj.credentialPreview === "string" && obj.credentialPreview
          ? { credentialPreview: obj.credentialPreview.slice(0, 32) }
          : {}),
        ...(typeof obj.credential === "string" && obj.credential.trim()
          ? { credential: obj.credential.trim().slice(0, 2048) }
          : {}),
      });
    }
  }

  if (normalized.length === 0) {
    const cleanUrl = String(fallbackSiteUrl ?? "").trim().slice(0, 255);
    const cleanEndpoint = resolveClientWebsiteEndpointUrl(
      cleanUrl,
      fallbackEndpointUrl
    ).slice(0, 500);
    if (cleanUrl || cleanEndpoint) {
      normalized.push({
        id: "site-1",
        label: "Site Principal",
        siteUrl: cleanUrl,
        syncEndpointUrl: cleanEndpoint,
        enabled: true,
      });
    }
  }

  return normalized;
}

export function normalizeClientWebsiteSyncConfig(
  raw?: Partial<ClientWebsiteSyncConfig> | null,
  siteUrl?: string | null
): ClientWebsiteSyncConfig {
  const sites = normalizeClientWebsiteSites(
    raw?.sites,
    siteUrl,
    typeof raw?.syncEndpointUrl === "string" ? raw.syncEndpointUrl : ""
  );
  const primaryActive = sites.find((s) => s.enabled) ?? sites[0];
  const syncEndpointUrl = resolveClientWebsiteEndpointUrl(
    primaryActive?.siteUrl || siteUrl,
    primaryActive?.syncEndpointUrl ||
      (typeof raw?.syncEndpointUrl === "string" ? raw.syncEndpointUrl : "")
  ).slice(0, 500);
  const includeInactive = Boolean(raw?.includeInactive);

  return {
    syncEndpointUrl,
    includeInactive,
    sites,
  };
}

export function deriveIntegrationStatus(params: {
  provider?: IntegrationPlatformId;
  enabled: boolean;
  identifier: string;
  credentialConfigured: boolean;
  websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
}): { status: IntegrationConnectionStatus; statusMessage: string } {
  const trimmedIdentifier = params.identifier.trim();
  const hasIdentifier = trimmedIdentifier.length > 0;

  if (!params.enabled) {
    return {
      status: "disconnected",
      statusMessage: hasIdentifier
        ? "Configuração salva, integração desativada."
        : "Nenhuma conexão configurada.",
    };
  }

  if (params.provider === "client_website") {
    const normalized = normalizeClientWebsiteSyncConfig(
      params.websiteConfig,
      trimmedIdentifier
    );
    const configuredSites = (normalized.sites ?? []).filter(
      (s) => s.enabled && s.siteUrl.trim().length > 0
    );
    const fallbackValid =
      configuredSites.length === 0 && hasIdentifier
        ? [
            {
              id: "site-1",
              label: "Site Principal",
              siteUrl: trimmedIdentifier,
              syncEndpointUrl: normalized.syncEndpointUrl,
              enabled: true,
            },
          ]
        : configuredSites;

    if (fallbackValid.length === 0) {
      return {
        status: "attention",
        statusMessage: "Informe ao menos 1 URL de site válida para conectar.",
      };
    }

    for (const site of fallbackValid) {
      if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(site.siteUrl.trim())) {
        return {
          status: "attention",
          statusMessage: `Informe uma URL válida para "${site.label}" iniciada por http:// ou https://.`,
        };
      }
      const endpoint = resolveClientWebsiteEndpointUrl(
        site.siteUrl,
        site.syncEndpointUrl
      );
      if (endpoint && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(endpoint)) {
        return {
          status: "attention",
          statusMessage: `Endpoint inválido em "${site.label}". Use http:// ou https://.`,
        };
      }
    }

    const withEndpoint = fallbackValid.filter((s) =>
      Boolean(resolveClientWebsiteEndpointUrl(s.siteUrl, s.syncEndpointUrl))
    );
    if (withEndpoint.length === 0) {
      return {
        status: "attention",
        statusMessage:
          "Site configurado, mas sem endpoint/webhook de sincronização para envio do catálogo.",
      };
    }

    return {
      status: "active",
      statusMessage:
        fallbackValid.length > 1
          ? `${fallbackValid.length} sites configurados e prontos para sincronização.`
          : "Site e endpoint de sincronização configurados · pronto para envio de itens.",
    };
  }

  if (!hasIdentifier) {
    return {
      status: "attention",
      statusMessage: "Informe o identificador da conta para concluir a validação.",
    };
  }

  if (params.provider === "webhook_http") {
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmedIdentifier)) {
      return {
        status: "attention",
        statusMessage: "Informe uma URL de webhook válida iniciada por http:// ou https://.",
      };
    }
    return {
      status: "active",
      statusMessage: "Webhook HTTP configurado e ativo.",
    };
  }

  if (!params.credentialConfigured) {
    return {
      status: "attention",
      statusMessage: "Credencial pendente para ativar a conexão completa.",
    };
  }

  if (isAttendanceMessagingIntegrationId(params.provider)) {
    return {
      status: "active",
      statusMessage: "Canal pronto para receber mensagens no Atendimento.",
    };
  }

  return {
    status: "active",
    statusMessage: "Configuração validada e ativa · pronta para sincronização.",
  };
}

