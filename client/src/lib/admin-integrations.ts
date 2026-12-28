/**
 * Admin Integrations catalog, status rules and tenant-scoped state helpers (Passo 1).
 * Strictly isolated per tenant (`client_id`) and White-Label safe.
 */

export type IntegrationCategoryId =
  | "delivery"
  | "ecommerce"
  | "fiscal_finance"
  | "web_messaging";

export type IntegrationConnectionStatus = "active" | "attention" | "disconnected";

export type IntegrationPlatformId =
  | "ifood"
  | "99food"
  | "mercado_livre"
  | "shopee"
  | "amazon"
  | "bling"
  | "fiscal_gateway"
  | "client_website"
  | "meta_social";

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

export interface TenantIntegrationRecord {
  platformId: IntegrationPlatformId;
  enabled: boolean;
  identifier: string;
  credentialConfigured: boolean;
  credentialPreview: string;
  notes: string;
  status: IntegrationConnectionStatus;
  statusMessage: string;
  lastCheckedAt: string | null;
  updatedAt: string | null;
}

export interface IntegrationConfigDraft {
  enabled: boolean;
  identifier: string;
  credential: string;
  notes: string;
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
    accentClass: "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70",
    nextStepHint: "Sincronização automática de pedidos e status entrará na próxima etapa.",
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
    accentClass: "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70",
    nextStepHint: "Recebimento em tempo real via webhook entrará na próxima etapa.",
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
    accentClass: "text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-950/50 border-yellow-200 dark:border-yellow-800/70",
    nextStepHint: "Sincronização bidirecional de pedidos e estoque entrará na próxima etapa.",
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
    accentClass: "text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/50 border-orange-200 dark:border-orange-800/70",
    nextStepHint: "Importação automática de pedidos e estoque entrará na próxima etapa.",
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
    accentClass: "text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/70",
    nextStepHint: "Sincronização automática de catálogo e pedidos entrará na próxima etapa.",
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
    accentClass: "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70",
    nextStepHint: "Sincronização contínua de NF-e e estoque entrará na próxima etapa.",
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
    accentClass: "text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800/70",
    nextStepHint: "Conciliação automática e webhooks financeiros entrarão na próxima etapa.",
  },
  {
    id: "client_website",
    name: "Site do Cliente",
    category: "web_messaging",
    categoryLabel: "Web & Mensagens",
    description:
      "Receba formulários, leads, pedidos do site institucional ou loja própria diretamente no painel.",
    identifierLabel: "URL do Site",
    identifierPlaceholder: "Ex.: https://suaempresa.com.br",
    credentialLabel: "Chave do Webhook / Widget",
    credentialPlaceholder: "Informe ou defina o token de verificação do site",
    accentClass: "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800/70",
    nextStepHint: "Recepção automática de eventos e leads do site entrará na próxima etapa.",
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
    accentClass: "text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800/70",
    nextStepHint: "Entrada de mensagens em tempo real na caixa de atendimento entrará na próxima etapa.",
  },
];

const STORAGE_PREFIX = "megadesk_admin_integrations_v1::";

export function maskCredentialPreview(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return "";
  if (cleaned.length <= 4) return "••••";
  return `••••${cleaned.slice(-4)}`;
}

export function deriveIntegrationStatus(params: {
  enabled: boolean;
  identifier: string;
  credentialConfigured: boolean;
}): { status: IntegrationConnectionStatus; statusMessage: string } {
  const hasIdentifier = params.identifier.trim().length > 0;
  if (!params.enabled) {
    return {
      status: "disconnected",
      statusMessage: hasIdentifier
        ? "Configuração salva, integração desativada."
        : "Nenhuma conexão configurada.",
    };
  }
  if (!hasIdentifier || !params.credentialConfigured) {
    return {
      status: "attention",
      statusMessage: !hasIdentifier
        ? "Informe o identificador da conta para concluir a validação."
        : "Credencial pendente para ativar a conexão completa.",
    };
  }
  return {
    status: "active",
    statusMessage: "Configuração validada · pronto para sincronização na próxima etapa.",
  };
}

export function createDefaultTenantIntegrations(): Record<
  IntegrationPlatformId,
  TenantIntegrationRecord
> {
  const map = {} as Record<IntegrationPlatformId, TenantIntegrationRecord>;
  for (const item of ADMIN_INTEGRATION_CATALOG) {
    map[item.id] = {
      platformId: item.id,
      enabled: false,
      identifier: "",
      credentialConfigured: false,
      credentialPreview: "",
      notes: "",
      status: "disconnected",
      statusMessage: "Nenhuma conexão configurada.",
      lastCheckedAt: null,
      updatedAt: null,
    };
  }
  return map;
}

export function readTenantIntegrations(
  clientId: string
): Record<IntegrationPlatformId, TenantIntegrationRecord> {
  const defaults = createDefaultTenantIntegrations();
  const safeClientId = String(clientId ?? "").trim();
  if (!safeClientId || typeof window === "undefined") return defaults;

  try {
    const raw = window.localStorage?.getItem(`${STORAGE_PREFIX}${safeClientId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<
      Record<IntegrationPlatformId, Partial<TenantIntegrationRecord>>
    >;
    if (!parsed || typeof parsed !== "object") return defaults;

    for (const def of ADMIN_INTEGRATION_CATALOG) {
      const saved = parsed[def.id];
      if (!saved || typeof saved !== "object") continue;
      const enabled = Boolean(saved.enabled);
      const identifier = typeof saved.identifier === "string" ? saved.identifier.trim() : "";
      const credentialConfigured = Boolean(saved.credentialConfigured);
      const credentialPreview =
        typeof saved.credentialPreview === "string" ? saved.credentialPreview : "";
      const notes = typeof saved.notes === "string" ? saved.notes : "";
      const derived = deriveIntegrationStatus({
        enabled,
        identifier,
        credentialConfigured,
      });

      defaults[def.id] = {
        platformId: def.id,
        enabled,
        identifier,
        credentialConfigured,
        credentialPreview,
        notes,
        status: derived.status,
        statusMessage:
          typeof saved.statusMessage === "string" && saved.statusMessage.trim()
            ? saved.statusMessage
            : derived.statusMessage,
        lastCheckedAt: typeof saved.lastCheckedAt === "string" ? saved.lastCheckedAt : null,
        updatedAt: typeof saved.updatedAt === "string" ? saved.updatedAt : null,
      };
    }
  } catch {
    return defaults;
  }

  return defaults;
}

export function writeTenantIntegrations(
  clientId: string,
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>
): void {
  const safeClientId = String(clientId ?? "").trim();
  if (!safeClientId || typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(
      `${STORAGE_PREFIX}${safeClientId}`,
      JSON.stringify(records)
    );
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function applyIntegrationConfigUpdate(
  current: TenantIntegrationRecord,
  draft: IntegrationConfigDraft,
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  const identifier = draft.identifier.trim();
  const newCredential = draft.credential.trim();
  const credentialConfigured = newCredential.length > 0 || current.credentialConfigured;
  const credentialPreview =
    newCredential.length > 0
      ? maskCredentialPreview(newCredential)
      : current.credentialPreview;

  const derived = deriveIntegrationStatus({
    enabled: draft.enabled,
    identifier,
    credentialConfigured,
  });

  return {
    ...current,
    enabled: draft.enabled,
    identifier,
    credentialConfigured,
    credentialPreview,
    notes: draft.notes.trim(),
    status: derived.status,
    statusMessage: derived.statusMessage,
    lastCheckedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function toggleIntegrationEnabled(
  current: TenantIntegrationRecord,
  enabled: boolean,
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  const derived = deriveIntegrationStatus({
    enabled,
    identifier: current.identifier,
    credentialConfigured: current.credentialConfigured,
  });
  return {
    ...current,
    enabled,
    status: derived.status,
    statusMessage: derived.statusMessage,
    lastCheckedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function clearIntegrationRecord(
  platformId: IntegrationPlatformId,
  nowIso: string = new Date().toISOString()
): TenantIntegrationRecord {
  return {
    platformId,
    enabled: false,
    identifier: "",
    credentialConfigured: false,
    credentialPreview: "",
    notes: "",
    status: "disconnected",
    statusMessage: "Nenhuma conexão configurada.",
    lastCheckedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function summarizeTenantIntegrations(
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>
): {
  total: number;
  active: number;
  attention: number;
  disconnected: number;
} {
  let active = 0;
  let attention = 0;
  let disconnected = 0;
  for (const def of ADMIN_INTEGRATION_CATALOG) {
    const status = records[def.id]?.status ?? "disconnected";
    if (status === "active") active += 1;
    else if (status === "attention") attention += 1;
    else disconnected += 1;
  }
  return {
    total: ADMIN_INTEGRATION_CATALOG.length,
    active,
    attention,
    disconnected,
  };
}

export function filterAdminIntegrations(params: {
  records: Record<IntegrationPlatformId, TenantIntegrationRecord>;
  category: "all" | IntegrationCategoryId;
  status: "all" | IntegrationConnectionStatus;
  search: string;
}): Array<{
  definition: IntegrationPlatformDefinition;
  record: TenantIntegrationRecord;
}> {
  const query = params.search.trim().toLowerCase();
  return ADMIN_INTEGRATION_CATALOG.map((definition) => ({
    definition,
    record: params.records[definition.id] ?? clearIntegrationRecord(definition.id, ""),
  })).filter(({ definition, record }) => {
    if (params.category !== "all" && definition.category !== params.category) {
      return false;
    }
    if (params.status !== "all" && record.status !== params.status) {
      return false;
    }
    if (!query) return true;
    const haystack = `${definition.name} ${definition.categoryLabel} ${definition.description} ${record.identifier}`.toLowerCase();
    return haystack.includes(query);
  });
}

