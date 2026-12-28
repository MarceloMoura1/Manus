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
  "ifood",
  "99food",
  "mercado_livre",
  "shopee",
  "amazon",
  "bling",
  "fiscal_gateway",
  "client_website",
  "meta_social",
] as const;

export type IntegrationPlatformId = (typeof INTEGRATION_PLATFORM_IDS)[number];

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

export interface ClientWebsiteSyncConfig {
  syncEndpointUrl: string;
  includeInactive: boolean;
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
  { id: "delivery", label: "Delivery / Restaurante" },
  { id: "ecommerce", label: "E-commerce" },
  { id: "fiscal_finance", label: "Fiscal & Financeiro" },
  { id: "web_messaging", label: "Web & Mensagens" },
];

export const ADMIN_INTEGRATION_CATALOG: ReadonlyArray<IntegrationPlatformDefinition> = [
  {
    id: "ifood",
    name: "iFood",
    category: "delivery",
    categoryLabel: "Delivery / Restaurante",
    description:
      "Receba pedidos de delivery, acompanhe status de preparo e mantenha o cardápio alinhado com a operação.",
    identifierLabel: "ID da Loja (Merchant ID)",
    identifierPlaceholder: "Ex.: 8a2f4b10-loja-principal",
    credentialLabel: "Chave / Token de integração",
    credentialPlaceholder: "Informe a chave gerada no portal do parceiro",
    accentClass:
      "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70",
    nextStepHint: "Conector completo de pedidos e status entrará no Passo 3.",
  },
  {
    id: "99food",
    name: "99Food",
    category: "delivery",
    categoryLabel: "Delivery / Restaurante",
    description:
      "Centralize os pedidos recebidos pelo 99Food diretamente na operação de cozinha e entregas.",
    identifierLabel: "ID do Estabelecimento",
    identifierPlaceholder: "Ex.: 99f-estabelecimento-01",
    credentialLabel: "Chave de acesso da loja",
    credentialPlaceholder: "Informe o token de autenticação da loja",
    accentClass:
      "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70",
    nextStepHint: "Conector de recebimento via webhook entrará no Passo 3.",
  },
  {
    id: "mercado_livre",
    name: "Mercado Livre",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Conecte sua conta para acompanhar vendas, estoque e mensagens pós-venda em um só lugar.",
    identifierLabel: "Seller ID / Conta",
    identifierPlaceholder: "Ex.: MLB-123456789",
    credentialLabel: "Token de aplicação",
    credentialPlaceholder: "Informe o token OAuth ou chave da conta",
    accentClass:
      "text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-950/50 border-yellow-200 dark:border-yellow-800/70",
    nextStepHint: "Sincronização bidirecional de pedidos e estoque entrará no Passo 3.",
  },
  {
    id: "shopee",
    name: "Shopee",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Integre sua loja Shopee para consolidar pedidos, estoque disponível e status de envio.",
    identifierLabel: "Shop ID",
    identifierPlaceholder: "Ex.: 987654321",
    credentialLabel: "Chave de parceiro (Partner Key)",
    credentialPlaceholder: "Informe a chave de acesso da loja Shopee",
    accentClass:
      "text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/50 border-orange-200 dark:border-orange-800/70",
    nextStepHint: "Importação automática de pedidos e estoque entrará no Passo 3.",
  },
  {
    id: "amazon",
    name: "Amazon",
    category: "ecommerce",
    categoryLabel: "E-commerce",
    description:
      "Unifique pedidos, inventário e faturamento da sua operação na Amazon Seller.",
    identifierLabel: "Merchant Token / Seller ID",
    identifierPlaceholder: "Ex.: A1B2C3D4E5F6G7",
    credentialLabel: "Chave de integração",
    credentialPlaceholder: "Informe o token de acesso do vendedor",
    accentClass:
      "text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/70",
    nextStepHint: "Sincronização automática de catálogo e pedidos entrará no Passo 3.",
  },
  {
    id: "bling",
    name: "Bling",
    category: "fiscal_finance",
    categoryLabel: "Fiscal & Financeiro",
    description:
      "Integre produtos, pedidos, emissão de notas fiscais e movimentações financeiras com o Bling.",
    identifierLabel: "Identificador da Conta / Empresa",
    identifierPlaceholder: "Ex.: empresa-matriz-bling",
    credentialLabel: "API Key / Token",
    credentialPlaceholder: "Informe a chave de API do Bling",
    accentClass:
      "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70",
    nextStepHint: "Sincronização contínua de NF-e e estoque entrará no Passo 3.",
  },
  {
    id: "fiscal_gateway",
    name: "Fiscal & Pagamentos",
    category: "fiscal_finance",
    categoryLabel: "Fiscal & Financeiro",
    description:
      "Conecte emissores fiscais (NF-e / NFC-e), gateways de pagamento e conciliação financeira.",
    identifierLabel: "CNPJ ou ID da Conta",
    identifierPlaceholder: "Ex.: 12.345.678/0001-90",
    credentialLabel: "Chave da API",
    credentialPlaceholder: "Informe a chave secreta do provedor fiscal/financeiro",
    accentClass:
      "text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800/70",
    nextStepHint: "Conciliação automática e webhooks financeiros entrarão no Passo 3.",
  },
  {
    id: "client_website",
    name: "Site do Cliente",
    category: "web_messaging",
    categoryLabel: "Web & Mensagens",
    description:
      "Conecte seu site para verificar disponibilidade e enviar itens do catálogo/portfólio via endpoint HTTP/JSON.",
    identifierLabel: "URL do Site",
    identifierPlaceholder: "Ex.: https://suaempresa.com.br",
    credentialLabel: "Token / Chave de Autenticação (opcional)",
    credentialPlaceholder: "Token enviado em Authorization: Bearer e assinatura HMAC",
    accentClass:
      "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800/70",
    nextStepHint: "Conector piloto ativo: teste HTTPS real e envio de catálogo/portfólio via webhook.",
  },
  {
    id: "meta_social",
    name: "Facebook / Instagram",
    category: "web_messaging",
    categoryLabel: "Web & Mensagens",
    description:
      "Centralize mensagens do Instagram Direct, Messenger e interações comerciais da sua marca.",
    identifierLabel: "Conta / Página (@usuario)",
    identifierPlaceholder: "Ex.: @suaempresaoficial",
    credentialLabel: "Token da Conta Comercial",
    credentialPlaceholder: "Informe o token de acesso da conta conectada",
    accentClass:
      "text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800/70",
    nextStepHint: "Entrada de mensagens em tempo real na caixa de atendimento entrará no Passo 3.",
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

export function normalizeClientWebsiteSyncConfig(
  raw?: Partial<ClientWebsiteSyncConfig> | null,
  siteUrl?: string | null
): ClientWebsiteSyncConfig {
  const syncEndpointUrl = resolveClientWebsiteEndpointUrl(
    siteUrl,
    typeof raw?.syncEndpointUrl === "string" ? raw.syncEndpointUrl : ""
  ).slice(0, 500);
  const includeInactive = Boolean(raw?.includeInactive);

  return {
    syncEndpointUrl,
    includeInactive,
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

  if (!hasIdentifier) {
    return {
      status: "attention",
      statusMessage: "Informe o identificador da conta para concluir a validação.",
    };
  }

  if (params.provider === "client_website") {
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmedIdentifier)) {
      return {
        status: "attention",
        statusMessage: "Informe uma URL válida iniciada por http:// ou https://.",
      };
    }
    const endpoint = resolveClientWebsiteEndpointUrl(
      trimmedIdentifier,
      params.websiteConfig?.syncEndpointUrl
    );
    if (!endpoint) {
      return {
        status: "attention",
        statusMessage:
          "URL do site configurada, mas sem endpoint/webhook de sincronização para envio de catálogo/portfólio.",
      };
    }
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(endpoint)) {
      return {
        status: "attention",
        statusMessage:
          "Informe um endpoint/webhook de sincronização válido iniciado por http:// ou https://.",
      };
    }
    return {
      status: "active",
      statusMessage: "Site e endpoint de sincronização configurados · pronto para envio de itens.",
    };
  }

  if (!params.credentialConfigured) {
    return {
      status: "attention",
      statusMessage: "Credencial pendente para ativar a conexão completa.",
    };
  }

  return {
    status: "active",
    statusMessage: "Configuração validada e ativa · pronta para sincronização.",
  };
}

