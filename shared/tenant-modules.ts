import { normalizeModuleNameToAdmin, normalizeModuleNameToBackend } from './const';
export type TenantNicheProfile = 'restaurante' | 'prestacao_servicos' | 'ecommerce' | 'personalizado';

/**
 * Flag global de feature em standby: controla a exibição do bloco
 * "Dados do Veículo / Objeto (Nicho Automotivo & Serviços)" em Propostas/Orçamentos.
 * Mantido desativado (false) por padrão até reativação futura do nicho automotivo.
 */
export const ENABLE_VEHICLE_QUOTE_FIELDS = false;

export type OperationModuleKey = 'atendimento' | 'chamados' | 'assistente_ia';
export type DeliveryModuleKey = 'chamados_restaurante' | 'delivery' | 'rastreamento' | 'motoboy';
export type TicketMode = 'standard' | 'restaurant';
export type CrmModuleKey =
  | 'crm.resumo'
  | 'crm.clientes'
  | 'crm.campanhas'
  | 'crm.propostas'
  | 'crm.leads'
  | 'crm.pipeline'
  | 'crm.automacoes'
  | 'crm.atividades'
  | 'crm.relatorios';
export type ErpModuleKey =
  | 'erp.resumo'
  | 'erp.produtos'
  | 'erp.servicos'
  | 'erp.estoque'
  | 'erp.vendas'
  | 'erp.compras'
  | 'erp.financeiro'
  | 'erp.fiscal'
  | 'erp.relatorios'
  | 'erp.fornecedores';

export type TenantModuleKey = OperationModuleKey | DeliveryModuleKey | CrmModuleKey | ErpModuleKey;

export interface ModuleDefinition {
  key: TenantModuleKey;
  label: string;
  description: string;
  group: 'operacao' | 'delivery' | 'crm' | 'erp';
}

export const MODULE_CATALOG: ModuleDefinition[] = [
  // Geral & Atendimento
  { key: 'atendimento', label: 'Atendimento Omnichannel', description: 'Painel de conversas e chat WhatsApp', group: 'operacao' },
  { key: 'chamados', label: 'Tickets', description: 'Tickets padrão de suporte e atendimento interno/externo', group: 'operacao' },
  { key: 'assistente_ia', label: 'Assistente & Bot de IA', description: 'Roteamento e automação inteligente', group: 'operacao' },

  // Delivery, Rastreamento & Motoboy
  { key: 'chamados_restaurante', label: 'Tickets - Restaurante', description: 'Tickets de pedidos delivery, cardápio, preparo e despacho ao motoboy', group: 'delivery' },
  { key: 'delivery', label: 'Delivery & Pedidos', description: 'Fluxo de pedidos delivery, cardápio e código 4D', group: 'delivery' },
  { key: 'rastreamento', label: 'Rastreamento Ao Vivo / Pedidos', description: 'Torre de controle logística e link público /r/:token', group: 'delivery' },
  { key: 'motoboy', label: 'Portal Mobile do Motoboy', description: 'Tela mobile de entregas, GPS ao vivo e extrato', group: 'delivery' },

  // CRM
  { key: 'crm.resumo', label: 'Resumo do CRM', description: 'Painel com indicadores e atalhos do CRM', group: 'crm' },
  { key: 'crm.clientes', label: 'Carteira de Clientes', description: 'Cadastro e histórico de clientes', group: 'crm' },
  { key: 'crm.campanhas', label: 'Campanhas', description: 'Disparos segmentados (Vendas, Funil e Tickets) com mídia e cadência segura', group: 'crm' },
  { key: 'crm.propostas', label: 'Propostas Comerciais', description: 'Emissão e envio de orçamentos em PDF', group: 'crm' },
  { key: 'crm.leads', label: 'Base de Leads', description: 'Prospecção e qualificação de contatos', group: 'crm' },
  { key: 'crm.pipeline', label: 'Funil de Vendas (Pipeline)', description: 'Gestão de oportunidades e fases', group: 'crm' },
  { key: 'crm.automacoes', label: 'Automações e IA', description: 'Regras e automações inteligentes do CRM', group: 'crm' },
  { key: 'crm.atividades', label: 'Atividades e Agenda', description: 'Tarefas, follow-ups e compromissos comerciais', group: 'crm' },
  { key: 'crm.relatorios', label: 'Relatórios do CRM', description: 'Métricas de funil, conversão e desempenho', group: 'crm' },

  // ERP
  { key: 'erp.resumo', label: 'Resumo Executivo (Cockpit)', description: 'KPIs, saúde financeira e atalhos rápidos', group: 'erp' },
  { key: 'erp.produtos', label: 'Catálogo de Produtos', description: 'Cadastro de itens físicos e preços', group: 'erp' },
  { key: 'erp.servicos', label: 'Catálogo de Serviços', description: 'Precificação e gestão de serviços', group: 'erp' },
  { key: 'erp.estoque', label: 'Controle de Estoque', description: 'Movimentações, saldo mínimo e reposição', group: 'erp' },
  { key: 'erp.vendas', label: 'Pedidos de Venda', description: 'Gestão de pedidos e faturamento', group: 'erp' },
  { key: 'erp.compras', label: 'Ordens de Compra', description: 'Entrada de mercadorias e insumos', group: 'erp' },
  { key: 'erp.financeiro', label: 'Financeiro (Contas a Pagar/Receber)', description: 'Fluxo de caixa e conciliação', group: 'erp' },
  { key: 'erp.fiscal', label: 'Módulo Fiscal', description: 'Documentos fiscais e impostos', group: 'erp' },
  { key: 'erp.relatorios', label: 'Relatórios & Inteligência', description: 'Análises consolidadas e métricas', group: 'erp' },
  { key: 'erp.fornecedores', label: 'Cadastro de Fornecedores', description: 'Parceiros comerciais e compras', group: 'erp' },
];

export const ALL_MODULE_KEYS: TenantModuleKey[] = MODULE_CATALOG.map((m) => m.key);

export const NICHE_PRESETS: Record<TenantNicheProfile, TenantModuleKey[]> = {
  restaurante: [
    'atendimento',
    'chamados_restaurante',
    'assistente_ia',
    'delivery',
    'rastreamento',
    'motoboy',
    'crm.resumo',
    'crm.clientes',
    'crm.campanhas',
    'crm.propostas',
    'crm.atividades',
    'erp.resumo',
    'erp.produtos',
    'erp.vendas',
    'erp.financeiro',
    'erp.fiscal',
    'erp.relatorios',
  ],
  prestacao_servicos: [
    'atendimento',
    'chamados',
    'assistente_ia',
    'crm.resumo',
    'crm.clientes',
    'crm.campanhas',
    'crm.propostas',
    'crm.leads',
    'crm.pipeline',
    'crm.automacoes',
    'crm.atividades',
    'crm.relatorios',
    'erp.resumo',
    'erp.servicos',
    'erp.vendas',
    'erp.financeiro',
    'erp.fiscal',
    'erp.relatorios',
  ],
  ecommerce: ALL_MODULE_KEYS.filter(
    (k) => k !== 'delivery' && k !== 'motoboy' && k !== 'chamados_restaurante'
  ),
  personalizado: [...ALL_MODULE_KEYS],
};

export interface NicheProfileInfo {
  id: TenantNicheProfile;
  name: string;
  tagline: string;
  description: string;
  recommendedFor: string;
}

export const NICHE_PROFILES: NicheProfileInfo[] = [
  {
    id: 'restaurante',
    name: 'Restaurante / Delivery',
    tagline: 'Foco em pedidos rápidos e produtos',
    description: 'Atendimento ágil, produtos, vendas, financeiro e clientes. Oculta serviços, estoque detalhado e compras.',
    recommendedFor: 'Restaurantes, lanchonetes, bares e delivery.',
  },
  {
    id: 'prestacao_servicos',
    name: 'Prestação de Serviços',
    tagline: 'Foco em propostas e execução',
    description: 'CRM completo, catálogo de serviços, orçamentos e financeiro. Oculta produtos físicos e estoque.',
    recommendedFor: 'Agências, consultorias, clínicas, assistências técnicas e profissionais autônomos.',
  },
  {
    id: 'ecommerce',
    name: 'E-commerce / Comércio Geral',
    tagline: 'Operação integrada ponta a ponta',
    description: 'Todos os módulos liberados: rastreamento, CRM completo, produtos, compras, estoque e financeiro.',
    recommendedFor: 'Lojas virtuais, atacados, varejos e distribuidoras.',
  },
  {
    id: 'personalizado',
    name: 'Personalizado',
    tagline: 'Seleção livre de módulos',
    description: 'Permite selecionar manualmente cada módulo e submódulo de acordo com a necessidade do cliente.',
    recommendedFor: 'Operações sob medida ou configurações personalizadas.',
  },
];

/**
 * Normaliza uma lista arbitrária de módulos de tenant (que pode vir como Array,
 * string JSON simples ou duplamente escapada, ou valores nulos/indefinidos).
 * Retorna uma lista de chaves válidas ou null se não houver módulos configurados.
 */
export function normalizeTenantModules(modules: unknown): TenantModuleKey[] | null {
  if (modules == null) return null;

  let raw = modules;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
    try {
      raw = JSON.parse(trimmed);
      if (typeof raw === 'string') {
        try {
          raw = JSON.parse(raw);
        } catch {
          // Mantém o valor anterior se a segunda decodificação falhar
        }
      }
    } catch {
      return null;
    }
  }

  if (!Array.isArray(raw)) {
    return null;
  }

  const validKeys = new Set<string>(ALL_MODULE_KEYS);
  return raw.filter((k): k is TenantModuleKey => typeof k === 'string' && validKeys.has(k));
}

/**
 * Retrocompatibilidade: listas salvas antes da separação das abas Resumo, Atividades,
 * Automações e Relatórios do CRM só tinham crm.pipeline/leads/propostas/clientes.
 * Essas abas eram sempre visíveis (Automações dependia de assistente_ia). Se a lista tem
 * algum crm.* legado e nenhuma das chaves novas, elas são liberadas para não quebrar o acesso.
 */
const NEW_CRM_KEYS: TenantModuleKey[] = ['crm.resumo', 'crm.atividades', 'crm.automacoes', 'crm.relatorios'];

export function expandLegacyCrmModules(modules: TenantModuleKey[]): TenantModuleKey[] {
  const hasCrm = modules.some((k) => k.startsWith('crm.'));
  const hasNewCrmKey = modules.some((k) => NEW_CRM_KEYS.includes(k));
  if (!hasCrm || hasNewCrmKey) return modules;
  const extra: TenantModuleKey[] = ['crm.resumo', 'crm.atividades', 'crm.relatorios'];
  if (modules.includes('assistente_ia')) extra.push('crm.automacoes');
  return [...modules, ...extra];
}
function isUnconfiguredModulesInput(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return !trimmed || trimmed === 'null' || trimmed === 'undefined';
  }
  return false;
}

/**
 * Resolve os módulos habilitados para um tenant.
 * - Se customModules for null/undefined/vazio literal:
 *   - Nichos com preset fixo usam NICHE_PRESETS[nicheProfile].
 *   - Nicho 'personalizado' legado (nunca salvo) retorna ALL_MODULE_KEYS.
 * - Se customModules for [] (array vazio) ou inválido/corrompido:
 *   - Fail-closed: respeita exatamente [] sem nunca liberar todos os módulos.
 */
export function resolveTenantEnabledModules(
  nicheProfile?: TenantNicheProfile | string | null,
  customModules?: unknown
): TenantModuleKey[] {
  const normalizedProfile = (nicheProfile || 'personalizado') as TenantNicheProfile;

  if (isUnconfiguredModulesInput(customModules)) {
    if (normalizedProfile in NICHE_PRESETS && normalizedProfile !== 'personalizado') {
      return [...NICHE_PRESETS[normalizedProfile]];
    }
    return [...ALL_MODULE_KEYS];
  }

  const normalized = normalizeTenantModules(customModules);
  if (normalized === null || normalized.length === 0) {
    return [];
  }

  const expanded = expandLegacyCrmModules(normalized);
  if (normalizedProfile === 'restaurante') {
    const missingRestaurantKeys: TenantModuleKey[] = (
      ['chamados_restaurante', 'delivery', 'rastreamento', 'motoboy'] as const
    ).filter((key) => !expanded.includes(key));
    return missingRestaurantKeys.length > 0 ? [...expanded, ...missingRestaurantKeys] : expanded;
  }
  return expanded;
}

/**
 * Indica se o tenant/usuário possui acesso à aba "Tickets" (seja Tickets padrão ou Tickets - Restaurante).
 */
export function hasAnyTicketsEnabled(enabledModules: unknown): boolean {
  if (enabledModules == null) return true;
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized == null) return false;
  return normalized.includes('chamados') || normalized.includes('chamados_restaurante');
}

/**
 * Indica se o fluxo "Tickets - Restaurante" está habilitado para o tenant/sessão.
 * - Nicho 'restaurante' com módulos não configurados: true.
 * - Lista explícita de módulos: requer 'chamados_restaurante' (não vaza para outros nichos).
 * - Retrocompatibilidade: se o nicho for 'restaurante' e vier uma lista legada com 'delivery',
 *   também ativa 'Tickets - Restaurante' sem quebrar clientes existentes.
 */
export function hasRestaurantTicketsFeature(
  nicheProfile?: TenantNicheProfile | string | null,
  enabledModules?: unknown
): boolean {
  const profile = (nicheProfile || 'personalizado') as TenantNicheProfile;
  if (isUnconfiguredModulesInput(enabledModules)) {
    return profile === 'restaurante';
  }
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized === null || normalized.length === 0) {
    return false;
  }
  if (normalized.includes('chamados_restaurante')) {
    return true;
  }
  return profile === 'restaurante' && normalized.includes('delivery');
}

/**
 * Fonte única da verdade (frontend + backend) para verificar se os recursos completos
 * de Delivery & Motoboy (pedidos delivery, código 4D, Torre de Controle e portal mobile)
 * estão ativos para o tenant.
 */
export function hasDeliveryFeature(
  nicheProfile?: TenantNicheProfile | string | null,
  enabledModules?: unknown
): boolean {
  const profile = (nicheProfile || 'personalizado') as TenantNicheProfile;
  if (profile === 'restaurante') return true;
  const resolved = isUnconfiguredModulesInput(enabledModules)
    ? resolveTenantEnabledModules(profile, null)
    : (() => {
        const normalized = normalizeTenantModules(enabledModules);
        return normalized !== null ? expandLegacyCrmModules(normalized) : [];
      })();

  if (profile === 'ecommerce') {
    // No e-commerce padrão, 'rastreamento' representa rastreio de encomendas;
    // Delivery/Motoboy exigem ativação explícita no MegaAdmin.
    return (
      resolved.includes('delivery') ||
      resolved.includes('motoboy') ||
      resolved.includes('chamados_restaurante')
    );
  }

  return (
    resolved.includes('chamados_restaurante') ||
    resolved.includes('delivery') ||
    resolved.includes('motoboy') ||
    resolved.includes('rastreamento')
  );
}

/**
 * Regra exclusiva do nicho Restaurante para exibir o botão "+ Novo Motoboy"
 * e liberar o perfil Motoboy em Equipe & Operadores.
 * - Exclusivo para `nicheProfile === 'restaurante'` (retorna false nos demais nichos).
 * - Exige pelo menos um módulo de motoboy/delivery ('motoboy', 'delivery' ou 'rastreamento'),
 *   sem vincular ou depender de 'chamados_restaurante' (Tickets - Restaurante).
 */
export function canManageRestaurantMotoboys(
  nicheProfile?: TenantNicheProfile | string | null,
  enabledModules?: unknown
): boolean {
  const profile = (nicheProfile || 'personalizado') as TenantNicheProfile;
  if (profile !== 'restaurante') {
    return false;
  }
  if (isUnconfiguredModulesInput(enabledModules)) {
    return true;
  }
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized === null || normalized.length === 0) {
    return false;
  }
  return (
    normalized.includes('motoboy') ||
    normalized.includes('delivery') ||
    normalized.includes('rastreamento')
  );
}

const MOTOBOY_ONLY_TOKENS = new Set<string>(['motoboy', 'delivery', 'rastreamento', 'tracking']);
const MOTOBOY_BASE_TOKENS = new Set<string>(['home', 'settings', 'notifications']);

/**
 * Distingue uma conta exclusiva de Motoboy (Entregador) de um operador/admin
 * que apenas possui o módulo 'motoboy' (Portal Mobile do Motoboy) habilitado.
 */
export function isMotoboyAccount(
  role?: string | null,
  permissions?: unknown,
): boolean {
  const normalizedRole = String(role ?? '').trim().toLowerCase();
  if (normalizedRole === 'motoboy') return true;
  if (normalizedRole === 'admin' || normalizedRole === 'manager' || normalizedRole === 'viewer') {
    return false;
  }
  if (!Array.isArray(permissions) || permissions.length === 0) {
    return false;
  }
  const tokens = permissions
    .map((p) => String(p ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.includes('motoboy')) {
    return false;
  }
  return tokens.every((t) => MOTOBOY_ONLY_TOKENS.has(t) || MOTOBOY_BASE_TOKENS.has(t));
}

/**
 * Verifica se um módulo específico está habilitado na lista do tenant.
 * - undefined / null (prop omitida): assume true para não quebrar callers sem filtro.
 * - [] ou payload inválido/corrompido: fail-closed (false).
 */
export function isModuleEnabled(
  enabledModules: unknown,
  key: TenantModuleKey
): boolean {
  if (enabledModules == null) return true;
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized == null) return false;
  return normalized.includes(key);
}

export function hasAnyCrmEnabled(enabledModules: unknown): boolean {
  if (enabledModules == null) return true;
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized == null) return false;
  return normalized.some((k) => k.startsWith('crm.'));
}

export function hasAnyErpEnabled(enabledModules: unknown): boolean {
  if (enabledModules == null) return true;
  const normalized = normalizeTenantModules(enabledModules);
  if (normalized == null) return false;
  return normalized.some((k) => k.startsWith('erp.'));
}

// ─── Abas reais do CRM/ERP ↔ módulos (ordem = ordem da topbar) ─────────────────

export const CRM_SECTION_MODULES = [
  { section: 'summary', key: 'crm.resumo' },
  { section: 'clients', key: 'crm.clientes' },
  { section: 'campaigns', key: 'crm.campanhas' },
  { section: 'proposals', key: 'crm.propostas' },
  { section: 'leads', key: 'crm.leads' },
  { section: 'prospecting', key: 'crm.leads' },
  { section: 'pipeline', key: 'crm.pipeline' },
  { section: 'automations', key: 'crm.automacoes' },
  { section: 'activities', key: 'crm.atividades' },
  { section: 'reports', key: 'crm.relatorios' },
] as const satisfies ReadonlyArray<{ section: string; key: CrmModuleKey }>;

export const ERP_SECTION_MODULES = [
  { section: 'summary', key: 'erp.resumo' },
  { section: 'products', key: 'erp.produtos' },
  { section: 'services', key: 'erp.servicos' },
  { section: 'stock', key: 'erp.estoque' },
  { section: 'sales', key: 'erp.vendas' },
  { section: 'purchases', key: 'erp.compras' },
  { section: 'finance', key: 'erp.financeiro' },
  { section: 'fiscal', key: 'erp.fiscal' },
  { section: 'reports', key: 'erp.relatorios' },
  { section: 'suppliers', key: 'erp.fornecedores' },
  { section: 'clients', key: 'crm.clientes' },
] as const satisfies ReadonlyArray<{ section: string; key: TenantModuleKey }>;

export type CrmSectionId = (typeof CRM_SECTION_MODULES)[number]['section'];
export type ErpSectionId = (typeof ERP_SECTION_MODULES)[number]['section'];

export function isCrmSectionEnabled(enabledModules: unknown, section: string): boolean {
  const entry = CRM_SECTION_MODULES.find((s) => s.section === section);
  return entry ? isModuleEnabled(enabledModules, entry.key) : true;
}

export function isErpSectionEnabled(enabledModules: unknown, section: string): boolean {
  const entry = ERP_SECTION_MODULES.find((s) => s.section === section);
  return entry ? isModuleEnabled(enabledModules, entry.key) : true;
}

export function getFirstEnabledCrmSection(enabledModules: unknown): CrmSectionId | null {
  return CRM_SECTION_MODULES.find((s) => isModuleEnabled(enabledModules, s.key))?.section ?? null;
}

export function getFirstEnabledErpSection(enabledModules: unknown): ErpSectionId | null {
  return ERP_SECTION_MODULES.find((s) => isModuleEnabled(enabledModules, s.key))?.section ?? null;
}

// ─── Permissões de usuário (MegaAdmin/backend) ↔ módulos do tenant ───────────────

/** Verifica permissão aceitando tanto o nome do MegaAdmin (conversas) quanto do backend (conversations). */
export function hasUserPermission(permissions: readonly string[] | null | undefined, name: string): boolean {
  if (!permissions) return false;
  const candidates = new Set<string>([name, normalizeModuleNameToBackend(name), normalizeModuleNameToAdmin(name)]);
  return permissions.some((p) => candidates.has(p));
}

/** Verifica se uma chave pertence ao catálogo canônico de módulos/sub-páginas. */
export function isTenantModuleKey(value: string): value is TenantModuleKey {
  return ALL_MODULE_KEYS.includes(value as TenantModuleKey);
}

/** Permissões base sempre presentes para qualquer usuário autenticado do tenant. */
export const BASE_USER_PERMISSIONS = ['home', 'settings', 'notifications'] as const;

/** Módulo do tenant que bloqueia uma permissão de usuário (retorna true se a empresa liberou). */
export function isUserPermissionAllowedByTenant(permission: string, enabledModules: unknown): boolean {
  if (isTenantModuleKey(permission)) {
    return isModuleEnabled(enabledModules, permission);
  }
  switch (normalizeModuleNameToBackend(permission)) {
    case 'conversations':
    case 'active-attendance':
      return isModuleEnabled(enabledModules, 'atendimento');
    case 'tickets':
      return hasAnyTicketsEnabled(enabledModules);
    case 'tracking':
      return (
        isModuleEnabled(enabledModules, 'rastreamento') ||
        isModuleEnabled(enabledModules, 'delivery') ||
        isModuleEnabled(enabledModules, 'motoboy')
      );
    case 'ai-assistant':
      return isModuleEnabled(enabledModules, 'assistente_ia');
    case 'crm':
      return hasAnyCrmEnabled(enabledModules);
    case 'erp':
      return hasAnyErpEnabled(enabledModules);
    case 'clients':
      return isModuleEnabled(enabledModules, 'crm.clientes') || hasAnyErpEnabled(enabledModules);
    default:
      return true;
  }
}

/**
 * Converte a lista de permissões individuais do usuário (granular e/ou legada)
 * para o conjunto canônico de `TenantModuleKey`.
 *
 * Regras de compatibilidade:
 * - Se o usuário possuir chaves granulares `crm.*`, respeita APENAS essas sub-páginas (não expande `crm`).
 * - Se o usuário possuir a chave legada `crm` sem nenhuma `crm.*`, expande para todas as `CRM_SECTION_MODULES`.
 * - Mesma regra para `erp` / `erp.*` e `clients`.
 * - Nunca faz bypass por role (`admin`, `manager`, etc.).
 */
export function extractUserAllowedModules(
  userPermissions: readonly string[] | null | undefined,
): TenantModuleKey[] {
  if (!Array.isArray(userPermissions) || userPermissions.length === 0) {
    return [];
  }

  const rawTokens = userPermissions
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);

  const crmModuleKeys: TenantModuleKey[] = CRM_SECTION_MODULES.map((item) => item.key);
  const erpModuleKeys: TenantModuleKey[] = ERP_SECTION_MODULES.map((item) => item.key);

  const hasExplicitGranularCrm = rawTokens.some((token) =>
    crmModuleKeys.includes(token as TenantModuleKey),
  );
  const hasExplicitGranularErp = rawTokens.some((token) =>
    erpModuleKeys.includes(token as TenantModuleKey),
  );
  const hasExplicitGranularDelivery = rawTokens.some(
    (token) =>
      token === 'rastreamento' ||
      token === 'delivery' ||
      token === 'motoboy' ||
      token === 'chamados_restaurante',
  );
  const hasExplicitGranularTickets = rawTokens.some(
    (token) => token === 'chamados' || token === 'chamados_restaurante',
  );

  const allowed = new Set<TenantModuleKey>();

  for (const token of rawTokens) {
    if (isTenantModuleKey(token)) {
      allowed.add(token);
      continue;
    }

    const normalized = normalizeModuleNameToBackend(token);
    switch (normalized) {
      case 'conversations':
      case 'active-attendance':
        allowed.add('atendimento');
        break;
      case 'tickets':
        if (!hasExplicitGranularTickets) {
          allowed.add('chamados');
          allowed.add('chamados_restaurante');
        }
        break;
      case 'ai-assistant':
        allowed.add('assistente_ia');
        break;
      case 'tracking':
        if (!hasExplicitGranularDelivery) {
          allowed.add('rastreamento');
          allowed.add('delivery');
        }
        break;
      case 'motoboy':
        allowed.add('motoboy');
        break;
      case 'crm':
        if (!hasExplicitGranularCrm) {
          for (const key of crmModuleKeys) allowed.add(key);
        }
        break;
      case 'erp':
        if (!hasExplicitGranularErp) {
          for (const key of erpModuleKeys) allowed.add(key);
        }
        break;
      case 'clients':
        if (!hasExplicitGranularCrm) {
          allowed.add('crm.clientes');
        }
        break;
      default:
        break;
    }
  }

  return ALL_MODULE_KEYS.filter((key) => allowed.has(key));
}

/**
 * Fórmula única de acesso efetivo (Backend + Frontend):
 * `effectiveModules = companyEnabledModules ∩ userAllowedModules`
 *
 * - Se um módulo/sub-página está desabilitado na empresa, nenhum usuário vê/acessa.
 * - Se está habilitado na empresa mas desmarcado no usuário, esse usuário NÃO vê/acessa (inclusive role `admin`).
 * - Coerência pai-filho: `crm` só existe se >= 1 `crm.*` estiver na interseção; idem para `erp`.
 */
export function resolveEffectiveUserModules(
  companyEnabledModules: readonly string[] | null | undefined,
  userPermissions: readonly string[] | null | undefined,
): TenantModuleKey[] {
  if (!Array.isArray(companyEnabledModules) || companyEnabledModules.length === 0) {
    return [];
  }
  const companySet = new Set<TenantModuleKey>(
    companyEnabledModules.filter((key): key is TenantModuleKey => isTenantModuleKey(key)),
  );
  if (companySet.size === 0) return [];

  const userAllowedSet = new Set<TenantModuleKey>(extractUserAllowedModules(userPermissions));
  return ALL_MODULE_KEYS.filter((key) => companySet.has(key) && userAllowedSet.has(key));
}

/** Alias semântico para `resolveEffectiveUserModules`. */
export const resolveEffectiveUserPermissions = resolveEffectiveUserModules;

/**
 * Serializa a seleção granular de módulos de um usuário para persistência em `permissions_json`.
 * Sempre inclui `BASE_USER_PERMISSIONS` (para que seleção vazia nunca caia no fallback de role),
 * as chaves granulares selecionadas e os tokens legados derivados para compatibilidade com guardas SQL/tRPC.
 */
export function serializeUserPermissionsFromModules(
  selectedModules: readonly TenantModuleKey[],
  extraTokens?: readonly string[],
): string[] {
  const validGranular = ALL_MODULE_KEYS.filter((key) => selectedModules.includes(key));
  const legacyDerived = syncLegacyClientModules(validGranular, []).filter((token) => token !== 'clients');

  const result = new Set<string>([
    ...BASE_USER_PERMISSIONS,
    ...validGranular,
    ...legacyDerived,
  ]);

  if (validGranular.includes('motoboy')) {
    result.add('motoboy');
  }
  if (validGranular.includes('crm.clientes') || hasAnyErpEnabled(validGranular)) {
    result.add('clients');
  }

  for (const token of extraTokens ?? []) {
    const clean = String(token ?? '').trim();
    if (clean) result.add(clean);
  }

  return Array.from(result);
}

/**
 * Sincroniza as permissões legadas em `client.modules` a partir da matriz granular
 * `enabledModules` salva no MegaAdmin, preservando flags extras não mapeadas (ex: whatsapp-config).
 */
export function syncLegacyClientModules(
  enabledModules: readonly TenantModuleKey[] | unknown,
  currentLegacyModules?: readonly string[] | null
): string[] {
  const resolved = normalizeTenantModules(enabledModules);
  if (!resolved) {
    return Array.isArray(currentLegacyModules) ? [...currentLegacyModules] : [];
  }

  const mappedLegacyKeys = new Set([
    'conversations',
    'active-attendance',
    'tickets',
    'tracking',
    'ai-assistant',
    'crm',
    'erp',
    'clients',
  ]);

  const preserved = (currentLegacyModules ?? [])
    .map((m) => normalizeModuleNameToBackend(m))
    .filter((m) => !mappedLegacyKeys.has(m));

  const next = new Set<string>(preserved);
  if (resolved.includes('atendimento')) {
    next.add('conversations');
    next.add('active-attendance');
  }
  if (resolved.includes('chamados') || resolved.includes('chamados_restaurante')) {
    next.add('tickets');
  }
  if (
    resolved.includes('rastreamento') ||
    resolved.includes('delivery') ||
    resolved.includes('motoboy')
  ) {
    next.add('tracking');
  }
  if (resolved.includes('assistente_ia')) {
    next.add('ai-assistant');
  }
  if (hasAnyCrmEnabled(resolved)) {
    next.add('crm');
  }
  if (hasAnyErpEnabled(resolved)) {
    next.add('erp');
    next.add('clients');
  }
  if (resolved.includes('crm.clientes')) {
    next.add('clients');
  }

  return Array.from(next);
}