import { getPool } from "../../db";
import { normalizeContactPhone } from "../../../shared/contact-phone";

export type QueryExecutor = {
  execute(sql: string, params?: any[]): Promise<any>;
};

export type ClientChannelKind = "whatsapp" | "instagram" | "facebook" | "olx";

export interface LinkedClientChannel {
  contactId: string;
  channel: ClientChannelKind;
  provider: string;
  displayName: string;
  handle: string | null;
  externalIdentity: string | null;
  canonicalPhone: string | null;
  avatarUrl: string | null;
  conversationCount: number;
  lastConversationId: string | null;
  lastConversationAt: string | Date | null;
}

export interface ClientLinkedConversation {
  id: string;
  publicCode: string | null;
  channel: ClientChannelKind;
  provider: string;
  customerName: string;
  phone: string;
  company: string;
  status: string;
  lastMessage: string | null;
  timeLabel: string | null;
  createdAt: string | Date;
  contactId: string | null;
  contactDisplayName: string | null;
  externalIdentity: string | null;
  avatarUrl: string | null;
}

export interface SuggestedCrmClient {
  id: string;
  name: string;
  responsibleName: string | null;
  document: string | null;
  customerType: string | null;
  phone: string | null;
  whatsapp: string | null;
  matchReason: "phone" | "name";
}

export function normalizeClientChannelKind(
  channel: unknown,
  provider?: unknown
): ClientChannelKind {
  const candidates = [channel, provider].map((v) => String(v ?? "").trim().toLowerCase());
  for (const c of candidates) {
    if (c === "instagram" || c.startsWith("instagram")) return "instagram";
    if (c === "facebook" || c === "messenger") return "facebook";
    if (c === "olx") return "olx";
  }
  return "whatsapp";
}

export function extractInstagramHandle(
  displayName?: string | null,
  conversationPhone?: string | null
): string | null {
  const phoneStr = String(conversationPhone ?? "").trim();
  if (phoneStr.startsWith("@") && phoneStr.length > 1) {
    return phoneStr;
  }
  const nameStr = String(displayName ?? "").trim();
  const parenMatch = /\(@([a-zA-Z0-9._]+)\)/.exec(nameStr);
  if (parenMatch?.[1]) return `@${parenMatch[1]}`;
  if (nameStr.startsWith("@") && !/\s/.test(nameStr) && nameStr.length > 1) {
    return nameStr;
  }
  return null;
}

export function extractNameSearchTermsForSuggestion(
  contactName?: string | null,
  rawHandle?: string | null
): string[] {
  const terms = new Set<string>();
  const rawName = String(contactName ?? "").trim();
  if (rawName) {
    // Ex.: "Marcelo Moura (@marceelom_)" -> "Marcelo Moura" e "marceelom_"
    const withoutParenHandle = rawName.replace(/\s*\(@[^)]+\)\s*/g, " ").trim();
    if (
      withoutParenHandle.length >= 3 &&
      !/^(instagram|facebook|olx|contato|cliente)\s*\d*$/i.test(withoutParenHandle)
    ) {
      terms.add(withoutParenHandle);
    }
    const handleInName = /\(@([a-zA-Z0-9._]{3,})\)/.exec(rawName)?.[1];
    if (handleInName) terms.add(handleInName);
  }
  const cleanHandle = String(rawHandle ?? "").trim().replace(/^@+/, "");
  if (
    cleanHandle.length >= 3 &&
    !/^\d+$/.test(cleanHandle) &&
    !/^(instagram|facebook|olx)$/i.test(cleanHandle)
  ) {
    terms.add(cleanHandle);
  }
  return Array.from(terms).slice(0, 3);
}

/**
 * Lista todos os canais de atendimento vinculados a um Cliente CRM (`megadesk_conversation_contacts`),
 * estritamente isolados por `client_id` e sem tocar em `wa_*`.
 */
export async function listLinkedChannelsForCrmClient(
  clientId: string,
  crmClientId: string,
  pool: QueryExecutor = getPool()
): Promise<LinkedClientChannel[]> {
  const safeClientId = clientId.trim();
  const safeCrmClientId = crmClientId.trim();
  if (!safeClientId || !safeCrmClientId) return [];

  const [rows] = (await pool.execute(
    `SELECT ct.contact_id,
            ct.channel,
            ct.provider,
            ct.display_name,
            ct.external_identity,
            ct.canonical_phone,
            ct.avatar_url,
            COUNT(c.conversation_id) AS conversation_count,
            MAX(c.updated_at) AS last_conversation_at,
            SUBSTRING_INDEX(GROUP_CONCAT(c.conversation_id ORDER BY c.updated_at DESC SEPARATOR ','), ',', 1) AS last_conversation_id,
            SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(c.phone, '') ORDER BY c.updated_at DESC SEPARATOR ','), ',', 1) AS latest_conv_phone
     FROM megadesk_conversation_contacts ct
     LEFT JOIN megadesk_domain_conversations c
       ON c.client_id = ct.client_id AND c.contact_id = ct.contact_id
     WHERE ct.client_id = ? AND ct.crm_client_id = ?
     GROUP BY ct.contact_id, ct.channel, ct.provider, ct.display_name, ct.external_identity, ct.canonical_phone, ct.avatar_url
     ORDER BY FIELD(ct.channel, 'instagram', 'facebook', 'olx', 'whatsapp'), last_conversation_at DESC`,
    [safeClientId, safeCrmClientId]
  )) as any[];

  return (Array.isArray(rows) ? rows : []).map((row: any) => {
    const channel = normalizeClientChannelKind(row.channel, row.provider);
    const displayName = String(row.display_name ?? "").trim();
    const externalIdentity =
      typeof row.external_identity === "string" && row.external_identity.trim()
        ? row.external_identity.trim()
        : null;
    const canonicalPhone =
      typeof row.canonical_phone === "string" && row.canonical_phone.trim()
        ? row.canonical_phone.trim()
        : null;
    const latestConvPhone =
      typeof row.latest_conv_phone === "string" && row.latest_conv_phone.trim()
        ? row.latest_conv_phone.trim()
        : null;

    const handle =
      channel === "instagram"
        ? extractInstagramHandle(displayName, latestConvPhone) || externalIdentity
        : channel === "whatsapp"
          ? canonicalPhone || latestConvPhone || externalIdentity
          : latestConvPhone || externalIdentity;

    return {
      contactId: String(row.contact_id),
      channel,
      provider: String(row.provider ?? channel),
      displayName: displayName || handle || "Contato",
      handle,
      externalIdentity,
      canonicalPhone,
      avatarUrl:
        typeof row.avatar_url === "string" && row.avatar_url.trim()
          ? row.avatar_url.trim()
          : null,
      conversationCount: Number(row.conversation_count ?? 0),
      lastConversationId:
        typeof row.last_conversation_id === "string" && row.last_conversation_id.trim()
          ? row.last_conversation_id.trim()
          : null,
      lastConversationAt: row.last_conversation_at ?? null,
    };
  });
}

/**
 * Lista todas as conversas (WhatsApp, Instagram, Facebook, OLX) vinculadas a um Cliente CRM,
 * filtradas estritamente por `client_id` (sem tocar em `wa_*`).
 */
export async function listConversationsForCrmClient(
  clientId: string,
  crmClientId: string,
  pool: QueryExecutor = getPool()
): Promise<ClientLinkedConversation[]> {
  const safeClientId = clientId.trim();
  const safeCrmClientId = crmClientId.trim();
  if (!safeClientId || !safeCrmClientId) return [];

  const [rows] = (await pool.execute(
    `SELECT c.conversation_id,
            c.public_code,
            c.channel,
            c.provider,
            c.customer_name,
            c.phone,
            c.company,
            c.status,
            c.last_message,
            c.time_label,
            c.created_at,
            contact.contact_id,
            contact.display_name AS contact_display_name,
            contact.external_identity,
            contact.avatar_url
     FROM megadesk_domain_conversations c
     LEFT JOIN megadesk_conversation_contacts contact
       ON contact.client_id = c.client_id AND contact.contact_id = c.contact_id
     WHERE c.client_id = ? AND (contact.crm_client_id = ? OR c.crm_client_id = ?)
     ORDER BY c.created_at DESC
     LIMIT 50`,
    [safeClientId, safeCrmClientId, safeCrmClientId]
  )) as any[];

  return (Array.isArray(rows) ? rows : []).map((r: any) => {
    const channel = normalizeClientChannelKind(r.channel, r.provider);
    return {
      id: String(r.conversation_id),
      publicCode: typeof r.public_code === "string" ? r.public_code : null,
      channel,
      provider: String(r.provider ?? channel),
      customerName: String(r.customer_name ?? ""),
      phone: String(r.phone ?? ""),
      company: String(r.company ?? ""),
      status: String(r.status ?? "open"),
      lastMessage: r.last_message ?? null,
      timeLabel: r.time_label ?? null,
      createdAt: r.created_at,
      contactId: typeof r.contact_id === "string" ? r.contact_id : null,
      contactDisplayName:
        typeof r.contact_display_name === "string" ? r.contact_display_name : null,
      externalIdentity:
        typeof r.external_identity === "string" ? r.external_identity : null,
      avatarUrl: typeof r.avatar_url === "string" ? r.avatar_url : null,
    };
  });
}

/**
 * Desvincula um contato/canal específico de um Cliente CRM preservando conversas e histórico,
 * com filtro estrito por `client_id` e `crm_client_id`.
 */
export async function unlinkChannelFromCrmClient(
  clientId: string,
  crmClientId: string,
  contactId: string,
  pool: QueryExecutor = getPool()
): Promise<{ unlinked: boolean }> {
  const [res] = (await pool.execute(
    `UPDATE megadesk_conversation_contacts
     SET crm_client_id = NULL, updated_at = NOW()
     WHERE client_id = ? AND crm_client_id = ? AND contact_id = ?`,
    [clientId.trim(), crmClientId.trim(), contactId.trim()]
  )) as any[];
  return { unlinked: Number(res?.affectedRows ?? 0) > 0 };
}

/**
 * Sugere cadastros de Cliente CRM existentes para um contato de atendimento (por telefone quando
 * válido, ou por nome/@username no caso de Instagram/Facebook), SEM vincular automaticamente.
 * Estritamente isolado por `client_id`.
 */
export async function suggestCrmClientsForContact(
  params: {
    clientId: string;
    phone?: string | null;
    contactName?: string | null;
    channel?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<SuggestedCrmClient[]> {
  const safeClientId = params.clientId.trim();
  if (!safeClientId) return [];

  const normalizedPhone = normalizeContactPhone(params.phone);
  if (normalizedPhone.status === "valid" && normalizedPhone.value) {
    const [phoneRows] = (await pool.execute(
      `SELECT crm_client_id AS id, company_name AS name, responsible_name AS responsibleName,
              cpf_cnpj AS document, customer_type AS customerType, phone, whatsapp
       FROM megadesk_crm_clients
       WHERE client_id = ? AND lifecycle_state = 'active' AND (phone = ? OR whatsapp = ?)
       ORDER BY company_name, crm_client_id
       LIMIT 10`,
      [safeClientId, normalizedPhone.value, normalizedPhone.value]
    )) as any[];
    if (Array.isArray(phoneRows) && phoneRows.length > 0) {
      return phoneRows.map((row: any) => ({
        id: String(row.id),
        name: String(row.name ?? ""),
        responsibleName: row.responsibleName ?? null,
        document: row.document ?? null,
        customerType: row.customerType ?? null,
        phone: row.phone ?? null,
        whatsapp: row.whatsapp ?? null,
        matchReason: "phone" as const,
      }));
    }
  }

  const terms = extractNameSearchTermsForSuggestion(params.contactName, params.phone);
  if (terms.length === 0) return [];

  const likeConditions: string[] = [];
  const likeParams: string[] = [safeClientId];
  for (const term of terms) {
    const pattern = `%${term}%`;
    likeConditions.push(
      "(c.company_name LIKE ? OR c.responsible_name LIKE ? OR EXISTS (SELECT 1 FROM megadesk_conversation_contacts ct WHERE ct.client_id = c.client_id AND ct.crm_client_id = c.crm_client_id AND ct.display_name LIKE ?))"
    );
    likeParams.push(pattern, pattern, pattern);
  }

  const [nameRows] = (await pool.execute(
    `SELECT c.crm_client_id AS id, c.company_name AS name, c.responsible_name AS responsibleName,
            c.cpf_cnpj AS document, c.customer_type AS customerType, c.phone, c.whatsapp
     FROM megadesk_crm_clients c
     WHERE c.client_id = ? AND c.lifecycle_state = 'active' AND (${likeConditions.join(" OR ")})
     ORDER BY c.company_name, c.crm_client_id
     LIMIT 5`,
    likeParams
  )) as any[];

  return (Array.isArray(nameRows) ? nameRows : []).map((row: any) => ({
    id: String(row.id),
    name: String(row.name ?? ""),
    responsibleName: row.responsibleName ?? null,
    document: row.document ?? null,
    customerType: row.customerType ?? null,
    phone: row.phone ?? null,
    whatsapp: row.whatsapp ?? null,
    matchReason: "name" as const,
  }));
}

