import { randomUUID } from "node:crypto";
import type { Pool } from "mysql2/promise";
import { getPool } from "../../../db";
import { normalizeContactPhone } from "../../../../shared/contact-phone";
import {
  getBrasiliaParts,
  makeBrasiliaDate,
  parseWindowMinutes,
} from "../prospecting/prospecting-queue-worker";
import {
  campaignFilterSchema,
  type CampaignAudienceContact,
  type CampaignDetailResponse,
  type CampaignFilterInput,
  type CampaignFilterOptionsResponse,
  type CampaignPeriod,
  type CampaignPreviewRequest,
  type CampaignPreviewResponse,
  type CampaignRecipientItem,
  type CampaignStatus,
  type CampaignSummaryItem,
  type CampaignUpsertInput,
} from "./contracts";

let tablesEnsured = false;

export function resetCampaignTablesEnsuredForTest(): void {
  tablesEnsured = false;
}

export async function ensureCampaignTables(
  pool: Pick<Pool, "execute"> = getPool()
): Promise<void> {
  if (tablesEnsured) return;
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_crm_campaigns (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      public_id VARCHAR(36) NOT NULL UNIQUE,
      client_id VARCHAR(80) NOT NULL,
      name VARCHAR(180) NOT NULL,
      objective ENUM('reactivation','quote_rescue','custom_segment') NOT NULL DEFAULT 'reactivation',
      status ENUM('draft','scheduled','running','paused','completed','cancelled') NOT NULL DEFAULT 'draft',
      source ENUM('clients','sales','funnel','tickets') NOT NULL DEFAULT 'clients',
      filters_json JSON NOT NULL,
      message_template TEXT NOT NULL,
      media_url LONGTEXT NULL,
      media_mime_type VARCHAR(100) NULL,
      media_file_name VARCHAR(255) NULL,
      schedule_mode ENUM('now','scheduled') NOT NULL DEFAULT 'scheduled',
      scheduled_for TIMESTAMP NULL,
      window_start VARCHAR(5) NOT NULL DEFAULT '08:30',
      window_end VARCHAR(5) NOT NULL DEFAULT '18:30',
      allow_saturday TINYINT(1) NOT NULL DEFAULT 0,
      min_interval_seconds INT NOT NULL DEFAULT 45,
      max_interval_seconds INT NOT NULL DEFAULT 90,
      daily_limit INT NOT NULL DEFAULT 100,
      total_recipients INT NOT NULL DEFAULT 0,
      sent_count INT NOT NULL DEFAULT 0,
      failed_count INT NOT NULL DEFAULT 0,
      replied_count INT NOT NULL DEFAULT 0,
      skipped_count INT NOT NULL DEFAULT 0,
      created_by VARCHAR(120) NULL,
      updated_by VARCHAR(120) NULL,
      started_at TIMESTAMP NULL,
      paused_at TIMESTAMP NULL,
      completed_at TIMESTAMP NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_mccamp_client_status (client_id, status, created_at)
    )
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_crm_campaign_recipients (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      campaign_id BIGINT NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      crm_client_id VARCHAR(80) NULL,
      contact_name VARCHAR(255) NOT NULL DEFAULT '',
      phone_normalized VARCHAR(32) NOT NULL,
      source_record_id VARCHAR(80) NULL,
      last_service_label VARCHAR(255) NULL,
      last_purchase_date VARCHAR(32) NULL,
      rendered_message TEXT NOT NULL,
      status ENUM('pending','sending','sent','failed','replied','skipped','cancelled') NOT NULL DEFAULT 'pending',
      scheduled_for TIMESTAMP NULL,
      sent_at TIMESTAMP NULL,
      replied_at TIMESTAMP NULL,
      last_error VARCHAR(500) NULL,
      provider_message_id VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mccamp_rec_campaign_phone (campaign_id, phone_normalized),
      INDEX idx_mccamp_rec_client_status (client_id, status, scheduled_for),
      INDEX idx_mccamp_rec_client_phone_sent (client_id, phone_normalized, sent_at)
    )
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_crm_campaign_opt_outs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      client_id VARCHAR(80) NOT NULL,
      phone_normalized VARCHAR(32) NOT NULL,
      reason VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mccamp_optout_client_phone (client_id, phone_normalized)
    )
  `);

  // Garante idempotentemente que a coluna source aceite 'clients' em bancos já migrados na 0062
  await pool
    .execute(
      `ALTER TABLE megadesk_crm_campaigns MODIFY COLUMN source ENUM('clients','sales','funnel','tickets') NOT NULL DEFAULT 'clients'`
    )
    .catch(() => {});

  tablesEnsured = true;
}

export interface PeriodDateBounds {
  startDate: Date | null;
  endDate: Date | null;
}

/**
 * Converte presets de período em limites de data [startDate, endDate] (UTC).
 * - yesterday: dia anterior (00:00 a 23:59:59)
 * - 7d: últimos 7 dias até agora
 * - 15_30d: entre 30 dias atrás e 15 dias atrás (janela de reativação)
 * - 30d_plus: mais de 30 dias atrás (<= now - 30d)
 * - 60d_plus: mais de 60 dias atrás (<= now - 60d)
 * - custom: intervalo informado em customStart / customEnd
 */
export function resolvePeriodBounds(
  period: CampaignPeriod,
  customStart?: string | null,
  customEnd?: string | null,
  now: Date = new Date()
): PeriodDateBounds {
  const DAY_MS = 24 * 60 * 60 * 1000;
  switch (period) {
    case "all":
      return { startDate: null, endDate: null };
    case "yesterday": {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 0, 0, 0));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 23, 59, 59));
      return { startDate: start, endDate: end };
    }
    case "7d":
      return { startDate: new Date(now.getTime() - 7 * DAY_MS), endDate: now };
    case "15_30d":
      return {
        startDate: new Date(now.getTime() - 30 * DAY_MS),
        endDate: new Date(now.getTime() - 15 * DAY_MS),
      };
    case "30d_plus":
      return { startDate: null, endDate: new Date(now.getTime() - 30 * DAY_MS) };
    case "60d_plus":
      return { startDate: null, endDate: new Date(now.getTime() - 60 * DAY_MS) };
    case "custom": {
      const parsedStart = customStart ? new Date(customStart) : null;
      const parsedEnd = customEnd ? new Date(customEnd) : null;
      const startDate = parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : null;
      let endDate = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
      if (endDate && customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd.trim())) {
        endDate = new Date(endDate.getTime() + DAY_MS - 1000);
      }
      return { startDate, endDate };
    }
  }
}

export function formatPtBrDate(raw: unknown): string | null {
  if (!raw) return null;
  const d = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function renderCampaignTemplate(
  template: string,
  vars: {
    nome?: string | null;
    ultimoServico?: string | null;
    dataUltimaCompra?: string | null;
  }
): string {
  const firstName = String(vars.nome || "").trim().split(/\s+/)[0] || "cliente";
  const ultimoServico = String(vars.ultimoServico || "").trim() || "seu último atendimento";
  const dataUltimaCompra = String(vars.dataUltimaCompra || "").trim() || "recentemente";

  return String(template || "")
    .replace(/\{\s*nome\s*\}/gi, firstName)
    .replace(/\{\s*ultimo_servico\s*\}/gi, ultimoServico)
    .replace(/\{\s*data_ultima_compra\s*\}/gi, dataUltimaCompra)
    .trim();
}

const OPT_OUT_PATTERN = /\b(opt[\s_-]?out|n[aã]o[\s_-]?perturbe|descadastrad[oa]|bloquear[\s_-]?campanha|sem[\s_-]?marketing)\b/i;

export function isContactOptedOut(input: {
  tags?: string | null;
  observations?: string | null;
  lifecycleState?: string | null;
  clientStatus?: string | null;
  phoneNormalized?: string | null;
  optOutPhones?: Set<string>;
}): boolean {
  if (input.phoneNormalized && input.optOutPhones?.has(input.phoneNormalized)) {
    return true;
  }
  if (input.lifecycleState && input.lifecycleState !== "active") {
    return true;
  }
  if (input.clientStatus && String(input.clientStatus).toLowerCase() === "cancelado") {
    return true;
  }
  const combined = `${input.tags || ""} ${input.observations || ""}`;
  return OPT_OUT_PATTERN.test(combined);
}

interface RawCandidateRow {
  crmClientId: string | null;
  sourceRecordId: string;
  contactName: string;
  rawPhone: string;
  lastService: string;
  activityDate: string | Date | null;
  valueCents: number;
  stageOrStatus: string;
  tags: string | null;
  observations: string | null;
  lifecycleState: string | null;
  clientStatus: string | null;
}

function toMysqlDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

async function fetchRawCandidates(
  clientId: string,
  filter: CampaignFilterInput,
  pool: Pick<Pool, "execute">,
  now: Date = new Date()
): Promise<RawCandidateRow[]> {
  const bounds = resolvePeriodBounds(filter.period, filter.customStart, filter.customEnd, now);

  if (filter.source === "clients") {
    const where: string[] = ["c.client_id = ?"];
    const params: unknown[] = [clientId];

    if (filter.status && filter.status !== "all") {
      where.push("c.status = ?");
      params.push(filter.status);
    }
    if (bounds.startDate) {
      where.push("COALESCE(c.last_interaction_at, c.updated_at, c.created_at) >= ?");
      params.push(toMysqlDateTime(bounds.startDate));
    }
    if (bounds.endDate) {
      where.push("COALESCE(c.last_interaction_at, c.updated_at, c.created_at) <= ?");
      params.push(toMysqlDateTime(bounds.endDate));
    }

    const [rows] = (await pool.execute(
      `SELECT
         c.crm_client_id AS crmClientId,
         c.crm_client_id AS sourceRecordId,
         COALESCE(NULLIF(TRIM(c.responsible_name), ''), NULLIF(TRIM(c.company_name), ''), 'Cliente') AS contactName,
         COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.phone), ''), '') AS rawPhone,
         COALESCE(
           NULLIF(TRIM(c.company_name), ''),
           'Cliente cadastrado'
         ) AS lastService,
         COALESCE(c.last_interaction_at, c.updated_at, c.created_at) AS activityDate,
         0 AS valueCents,
         c.status AS stageOrStatus,
         c.tags AS tags,
         c.observations AS observations,
         c.lifecycle_state AS lifecycleState,
         c.status AS clientStatus
       FROM megadesk_crm_clients c
       WHERE ${where.join(" AND ")}
       ORDER BY COALESCE(c.last_interaction_at, c.updated_at, c.created_at) DESC
       LIMIT 1000`,
      params
    )) as any[];

    return (rows || []).map((r: any) => ({
      crmClientId: r.crmClientId ? String(r.crmClientId) : null,
      sourceRecordId: String(r.sourceRecordId || ""),
      contactName: String(r.contactName || "Cliente").trim(),
      rawPhone: String(r.rawPhone || "").trim(),
      lastService: String(r.lastService || "Cliente cadastrado").trim().slice(0, 180),
      activityDate: r.activityDate ?? null,
      valueCents: Number(r.valueCents || 0),
      stageOrStatus: String(r.stageOrStatus || "ativo"),
      tags: r.tags ?? null,
      observations: r.observations ?? null,
      lifecycleState: r.lifecycleState ?? "active",
      clientStatus: r.clientStatus ?? "ativo",
    }));
  }

  if (filter.source === "sales") {
    const where: string[] = ["o.client_id = ?", "o.archived_at IS NULL"];
    const params: unknown[] = [clientId];

    if (filter.status && filter.status !== "all") {
      where.push("(o.commercial_status = ? OR o.status = ?)");
      params.push(filter.status, filter.status);
    } else {
      where.push("o.status <> 'cancelled' AND o.commercial_status NOT IN ('cancelled','lost')");
    }

    if (bounds.startDate) {
      where.push("COALESCE(o.confirmed_at, o.created_at) >= ?");
      params.push(toMysqlDateTime(bounds.startDate));
    }
    if (bounds.endDate) {
      where.push("COALESCE(o.confirmed_at, o.created_at) <= ?");
      params.push(toMysqlDateTime(bounds.endDate));
    }
    if (filter.productId) {
      where.push(
        "EXISTS (SELECT 1 FROM erp_sale_order_items si WHERE si.sale_order_id = o.id AND si.product_id = ?)"
      );
      params.push(filter.productId);
    }

    const [rows] = (await pool.execute(
      `SELECT
         o.crm_client_id AS crmClientId,
         o.public_id AS sourceRecordId,
         COALESCE(NULLIF(TRIM(c.responsible_name), ''), NULLIF(TRIM(c.company_name), ''), o.customer_name_snapshot) AS contactName,
         COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.phone), ''), '') AS rawPhone,
         COALESCE(
           (SELECT GROUP_CONCAT(si.product_name_snapshot SEPARATOR ', ')
              FROM erp_sale_order_items si
             WHERE si.sale_order_id = o.id
             LIMIT 3),
           o.document_custom_name,
           CONCAT('Pedido ', o.order_number)
         ) AS lastService,
         COALESCE(o.confirmed_at, o.created_at) AS activityDate,
         o.total_cents AS valueCents,
         o.commercial_status AS stageOrStatus,
         c.tags AS tags,
         c.observations AS observations,
         c.lifecycle_state AS lifecycleState,
         c.status AS clientStatus
       FROM erp_sale_orders o
       LEFT JOIN megadesk_crm_clients c
         ON c.client_id = o.client_id AND c.crm_client_id = o.crm_client_id
       WHERE ${where.join(" AND ")}
       ORDER BY COALESCE(o.confirmed_at, o.created_at) DESC
       LIMIT 1000`,
      params
    )) as any[];

    return (rows || []).map((r: any) => ({
      crmClientId: r.crmClientId ? String(r.crmClientId) : null,
      sourceRecordId: String(r.sourceRecordId || ""),
      contactName: String(r.contactName || "Cliente").trim(),
      rawPhone: String(r.rawPhone || "").trim(),
      lastService: String(r.lastService || "Pedido").trim().slice(0, 180),
      activityDate: r.activityDate ?? null,
      valueCents: Number(r.valueCents || 0),
      stageOrStatus: String(r.stageOrStatus || "active"),
      tags: r.tags ?? null,
      observations: r.observations ?? null,
      lifecycleState: r.lifecycleState ?? "active",
      clientStatus: r.clientStatus ?? "ativo",
    }));
  }

  if (filter.source === "funnel") {
    const where: string[] = ["opp.client_id = ?"];
    const params: unknown[] = [clientId];

    if (filter.stageId) {
      where.push("opp.stage_id = ?");
      params.push(filter.stageId);
    }
    if (filter.status && filter.status !== "all") {
      where.push("opp.status = ?");
      params.push(filter.status);
    }
    if (bounds.startDate) {
      where.push("opp.updated_at >= ?");
      params.push(toMysqlDateTime(bounds.startDate));
    }
    if (bounds.endDate) {
      where.push("opp.updated_at <= ?");
      params.push(toMysqlDateTime(bounds.endDate));
    }

    const [rows] = (await pool.execute(
      `SELECT
         opp.crm_client_id AS crmClientId,
         opp.public_id AS sourceRecordId,
         COALESCE(NULLIF(TRIM(c.responsible_name), ''), NULLIF(TRIM(c.company_name), ''), opp.title) AS contactName,
         COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.phone), ''), '') AS rawPhone,
         opp.title AS lastService,
         opp.updated_at AS activityDate,
         opp.value_cents AS valueCents,
         COALESCE(s.name, opp.status) AS stageOrStatus,
         c.tags AS tags,
         c.observations AS observations,
         c.lifecycle_state AS lifecycleState,
         c.status AS clientStatus
       FROM megadesk_crm_opportunities opp
       LEFT JOIN megadesk_crm_stages s
         ON s.client_id = opp.client_id AND s.id = opp.stage_id
       LEFT JOIN megadesk_crm_clients c
         ON c.client_id = opp.client_id AND c.crm_client_id = opp.crm_client_id
       WHERE ${where.join(" AND ")}
       ORDER BY opp.updated_at DESC
       LIMIT 1000`,
      params
    )) as any[];

    return (rows || []).map((r: any) => ({
      crmClientId: r.crmClientId ? String(r.crmClientId) : null,
      sourceRecordId: String(r.sourceRecordId || ""),
      contactName: String(r.contactName || "Lead").trim(),
      rawPhone: String(r.rawPhone || "").trim(),
      lastService: String(r.lastService || "Oportunidade").trim().slice(0, 180),
      activityDate: r.activityDate ?? null,
      valueCents: Number(r.valueCents || 0),
      stageOrStatus: String(r.stageOrStatus || "open"),
      tags: r.tags ?? null,
      observations: r.observations ?? null,
      lifecycleState: r.lifecycleState ?? "active",
      clientStatus: r.clientStatus ?? "lead",
    }));
  }

  // source === "tickets"
  const where: string[] = ["t.clientId = ?"];
  const params: unknown[] = [clientId];

  if (filter.status && filter.status !== "all") {
    where.push("t.status = ?");
    params.push(filter.status);
  }
  if (bounds.startDate) {
    where.push("t.updatedAt >= ?");
    params.push(toMysqlDateTime(bounds.startDate));
  }
  if (bounds.endDate) {
    where.push("t.updatedAt <= ?");
    params.push(toMysqlDateTime(bounds.endDate));
  }

  const [rows] = (await pool.execute(
    `SELECT
       t.customerId AS crmClientId,
       t.chamadoId AS sourceRecordId,
       COALESCE(NULLIF(TRIM(t.customerName), ''), NULLIF(TRIM(c.responsible_name), ''), NULLIF(TRIM(c.company_name), ''), 'Cliente') AS contactName,
       COALESCE(NULLIF(TRIM(t.customer_phone), ''), NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.phone), ''), '') AS rawPhone,
       COALESCE(NULLIF(TRIM(t.title), ''), CONCAT('Ticket #', t.chamadoNumber)) AS lastService,
       t.updatedAt AS activityDate,
       0 AS valueCents,
       t.status AS stageOrStatus,
       c.tags AS tags,
       c.observations AS observations,
       c.lifecycle_state AS lifecycleState,
       c.status AS clientStatus
     FROM megadesk_domain_chamados t
     LEFT JOIN megadesk_crm_clients c
       ON c.client_id = t.clientId AND c.crm_client_id = t.customerId
     WHERE ${where.join(" AND ")}
     ORDER BY t.updatedAt DESC
     LIMIT 1000`,
    params
  )) as any[];

  return (rows || []).map((r: any) => ({
    crmClientId: r.crmClientId ? String(r.crmClientId) : null,
    sourceRecordId: String(r.sourceRecordId || ""),
    contactName: String(r.contactName || "Cliente").trim(),
    rawPhone: String(r.rawPhone || "").trim(),
    lastService: String(r.lastService || "Atendimento").trim().slice(0, 180),
    activityDate: r.activityDate ?? null,
    valueCents: Number(r.valueCents || 0),
    stageOrStatus: String(r.stageOrStatus || "open"),
    tags: r.tags ?? null,
    observations: r.observations ?? null,
    lifecycleState: r.lifecycleState ?? "active",
    clientStatus: r.clientStatus ?? "ativo",
  }));
}

async function loadOptOutAndCooldownPhones(
  clientId: string,
  cooldownDays: number,
  pool: Pick<Pool, "execute">,
  now: Date = new Date()
): Promise<{ optOutPhones: Set<string>; cooldownPhones: Set<string> }> {
  const optOutPhones = new Set<string>();
  const cooldownPhones = new Set<string>();

  try {
    const [optRows] = (await pool.execute(
      `SELECT phone_normalized FROM megadesk_crm_campaign_opt_outs WHERE client_id = ?`,
      [clientId]
    )) as any[];
    for (const r of optRows || []) {
      if (r.phone_normalized) optOutPhones.add(String(r.phone_normalized));
    }
  } catch {
    // Tabela opcional em mocks
  }

  if (cooldownDays > 0) {
    try {
      const cutoff = new Date(now.getTime() - cooldownDays * 24 * 60 * 60 * 1000);
      const [recentRows] = (await pool.execute(
        `SELECT DISTINCT phone_normalized
         FROM megadesk_crm_campaign_recipients
         WHERE client_id = ?
           AND status IN ('sent','replied','sending')
           AND COALESCE(sent_at, updated_at) >= ?`,
        [clientId, toMysqlDateTime(cutoff)]
      )) as any[];
      for (const r of recentRows || []) {
        if (r.phone_normalized) cooldownPhones.add(String(r.phone_normalized));
      }
    } catch {
      // Tabela opcional em mocks
    }
  }

  return { optOutPhones, cooldownPhones };
}

function normalizeSearchTerm(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function matchesAudienceSearch(
  contact: Pick<CampaignAudienceContact, "name" | "phone" | "phoneNormalized" | "lastService">,
  rawSearch: string | null | undefined
): boolean {
  const term = normalizeSearchTerm(String(rawSearch || ""));
  if (!term) return true;
  const digitsTerm = term.replace(/\D/g, "");
  if (normalizeSearchTerm(contact.name).includes(term)) return true;
  if (normalizeSearchTerm(contact.lastService).includes(term)) return true;
  if (digitsTerm.length >= 2) {
    const rawDigits = String(contact.phone || "").replace(/\D/g, "");
    const normDigits = String(contact.phoneNormalized || "").replace(/\D/g, "");
    if (rawDigits.includes(digitsTerm) || normDigits.includes(digitsTerm)) return true;
  }
  return false;
}

export function filterSelectedAudienceContacts(
  validContacts: CampaignAudienceContact[],
  selectedPhones?: string[] | null
): CampaignAudienceContact[] {
  if (!Array.isArray(selectedPhones)) {
    return validContacts;
  }
  const allowed = new Set<string>();
  for (const raw of selectedPhones) {
    const res = normalizeContactPhone(raw);
    if (res.status === "valid" && res.value) {
      allowed.add(res.value);
    } else {
      const digits = String(raw || "").replace(/\D/g, "");
      if (digits.length >= 8) allowed.add(digits);
    }
  }
  return validContacts.filter((c) => allowed.has(c.phoneNormalized));
}

export async function evaluateCampaignAudience(
  clientId: string,
  filter: CampaignFilterInput,
  pool: Pick<Pool, "execute"> = getPool(),
  now: Date = new Date()
): Promise<{
  summary: CampaignPreviewResponse["summary"];
  validContacts: CampaignAudienceContact[];
}> {
  await ensureCampaignTables(pool);
  const rawRows = await fetchRawCandidates(clientId, filter, pool, now);
  const { optOutPhones, cooldownPhones } = await loadOptOutAndCooldownPhones(
    clientId,
    filter.cooldownDays,
    pool,
    now
  );

  const seenPhones = new Set<string>();
  const validContacts: CampaignAudienceContact[] = [];
  let excludedNoPhone = 0;
  let excludedOptOut = 0;
  let excludedCooldown = 0;
  let excludedDuplicate = 0;
  let matchedBySearch = 0;

  for (const row of rawRows) {
    const phoneResult = normalizeContactPhone(row.rawPhone);
    const candidateForSearch = {
      name: row.contactName,
      phone: row.rawPhone,
      phoneNormalized: phoneResult.status === "valid" && phoneResult.value ? phoneResult.value : "",
      lastService: row.lastService,
    };
    if (filter.search && !matchesAudienceSearch(candidateForSearch, filter.search)) {
      continue;
    }
    matchedBySearch += 1;

    if (phoneResult.status !== "valid" || !phoneResult.value) {
      excludedNoPhone += 1;
      continue;
    }
    const phoneNormalized = phoneResult.value;

    if (seenPhones.has(phoneNormalized)) {
      excludedDuplicate += 1;
      continue;
    }
    seenPhones.add(phoneNormalized);

    if (
      filter.excludeOptOut &&
      isContactOptedOut({
        tags: row.tags,
        observations: row.observations,
        lifecycleState: row.lifecycleState,
        clientStatus: row.clientStatus,
        phoneNormalized,
        optOutPhones,
      })
    ) {
      excludedOptOut += 1;
      continue;
    }

    if (filter.cooldownDays > 0 && cooldownPhones.has(phoneNormalized)) {
      excludedCooldown += 1;
      continue;
    }

    validContacts.push({
      crmClientId: row.crmClientId,
      sourceRecordId: row.sourceRecordId,
      name: row.contactName,
      phone: row.rawPhone,
      phoneNormalized,
      source: filter.source,
      lastService: row.lastService,
      lastPurchaseDate: formatPtBrDate(row.activityDate),
      valueCents: row.valueCents,
      stageOrStatus: row.stageOrStatus,
    });
  }

  return {
    summary: {
      totalMatched: matchedBySearch,
      validCount: validContacts.length,
      excludedOptOut,
      excludedNoPhone,
      excludedCooldown,
      excludedDuplicate,
    },
    validContacts,
  };
}

export async function previewCampaignAudience(
  clientId: string,
  input: CampaignPreviewRequest,
  pool: Pick<Pool, "execute"> = getPool(),
  now: Date = new Date()
): Promise<CampaignPreviewResponse> {
  const { summary, validContacts } = await evaluateCampaignAudience(clientId, input, pool, now);
  const totalPages = Math.max(1, Math.ceil(validContacts.length / input.pageSize));
  const safePage = Math.min(input.page, totalPages);
  const start = (safePage - 1) * input.pageSize;
  return {
    summary,
    page: safePage,
    pageSize: input.pageSize,
    totalPages,
    items: validContacts.slice(start, start + input.pageSize),
  };
}

export async function listCampaignFilterOptions(
  clientId: string,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignFilterOptionsResponse> {
  const [stageRows] = (await pool
    .execute(
      `SELECT id, name, color FROM megadesk_crm_stages WHERE client_id = ? ORDER BY display_order ASC, id ASC`,
      [clientId]
    )
    .catch(() => [[]])) as any[];

  const [productRows] = (await pool
    .execute(
      `SELECT id, name, category FROM erp_products WHERE client_id = ? AND active = 1 ORDER BY name ASC LIMIT 200`,
      [clientId]
    )
    .catch(() => [[]])) as any[];

  return {
    stages: (stageRows || []).map((r: any) => ({
      id: Number(r.id),
      name: String(r.name || "Etapa"),
      color: String(r.color || "#6366F1"),
    })),
    products: (productRows || []).map((r: any) => ({
      id: Number(r.id),
      name: String(r.name || "Produto"),
      category: r.category ? String(r.category) : null,
    })),
    ticketStatuses: [
      { value: "all", label: "Todos os status" },
      { value: "open", label: "Aberto" },
      { value: "in_progress", label: "Em andamento" },
      { value: "waiting", label: "Aguardando" },
      { value: "closed", label: "Encerrado" },
    ],
    saleStatuses: [
      { value: "all", label: "Vendas ativas / concluídas" },
      { value: "completed", label: "Concluída" },
      { value: "active", label: "Ativa / Confirmada" },
      { value: "negotiation", label: "Em negociação / Orçamento" },
      { value: "approved", label: "Aprovada" },
    ],
    clientStatuses: [
      { value: "all", label: "Todos os clientes" },
      { value: "ativo", label: "Ativo" },
      { value: "lead", label: "Lead" },
      { value: "inativo", label: "Inativo" },
    ],
  };
}

export interface CampaignWindowOptions {
  windowStart: string;
  windowEnd: string;
  allowWeekends?: boolean;
  allowSaturday?: boolean;
  ignoreBusinessWindow?: boolean;
}

/**
 * Avalia se um instante está dentro da janela configurada para campanhas CRM (Brasília UTC-3).
 * Diferente da prospecção fria B2B (seg-sex estrito), campanhas CRM permitem sábados e domingos
 * quando `allowWeekends` estiver ativo, e disparo imediato fora da janela quando `ignoreBusinessWindow` estiver ativo.
 */
export function isWithinCampaignWindow(
  date: Date,
  options: CampaignWindowOptions
): boolean {
  if (options.ignoreBusinessWindow) {
    return true;
  }
  const p = getBrasiliaParts(date);
  const minutesOfDay = p.hour * 60 + p.minute;
  const openMin = parseWindowMinutes(options.windowStart, 8 * 60 + 30);
  const closeMin = Math.max(openMin + 15, parseWindowMinutes(options.windowEnd, 18 * 60 + 30));

  const isAllowedDay =
    (p.weekday >= 1 && p.weekday <= 5) ||
    Boolean(options.allowWeekends) ||
    (Boolean(options.allowSaturday) && p.weekday === 6);

  if (!isAllowedDay) return false;

  // Quando apenas allowSaturday legado está ativo (sem allowWeekends), sábado respeita até 12:00 ou closeMin
  if (!options.allowWeekends && options.allowSaturday && p.weekday === 6) {
    const satClose = Math.min(closeMin, 12 * 60);
    return minutesOfDay >= openMin && minutesOfDay <= Math.max(openMin, satClose);
  }

  return minutesOfDay >= openMin && minutesOfDay <= closeMin;
}

/**
 * Retorna o próximo instante válido dentro da janela de campanhas CRM (Brasília UTC-3).
 */
export function nextCampaignWindowStart(
  date: Date,
  options: CampaignWindowOptions
): Date {
  if (options.ignoreBusinessWindow) {
    return new Date(date.getTime());
  }
  const p = getBrasiliaParts(date);
  const minutesOfDay = p.hour * 60 + p.minute;
  const openMin = parseWindowMinutes(options.windowStart, 8 * 60 + 30);
  const closeMin = Math.max(openMin + 15, parseWindowMinutes(options.windowEnd, 18 * 60 + 30));
  const openHour = Math.floor(openMin / 60);
  const openMinute = openMin % 60;

  const dayAllowed = (weekday: number) =>
    (weekday >= 1 && weekday <= 5) ||
    Boolean(options.allowWeekends) ||
    (Boolean(options.allowSaturday) && weekday === 6);

  if (dayAllowed(p.weekday) && minutesOfDay < openMin && openMin <= closeMin) {
    return makeBrasiliaDate(p.year, p.month, p.day, openHour, openMinute, 0);
  }

  for (let offset = 1; offset <= 7; offset++) {
    const probe = new Date(date.getTime() + offset * 24 * 60 * 60 * 1000);
    const np = getBrasiliaParts(probe);
    if (dayAllowed(np.weekday)) {
      return makeBrasiliaDate(np.year, np.month, np.day, openHour, openMinute, 0);
    }
  }

  return makeBrasiliaDate(p.year, p.month, p.day + 1, openHour, openMinute, 0);
}

/**
 * Calcula horários escalonados com cadência segura dentro da janela configurada de Brasília.
 */
export function buildSafeRecipientSchedule(
  count: number,
  options: {
    startAt: Date;
    windowStart: string;
    windowEnd: string;
    allowSaturday: boolean;
    allowWeekends?: boolean;
    ignoreBusinessWindow?: boolean;
    minIntervalSeconds: number;
    maxIntervalSeconds: number;
    dailyLimit: number;
    randomFn?: () => number;
  }
): Date[] {
  const schedule: Date[] = [];
  const randomFn = options.randomFn ?? Math.random;
  const minSec = Math.max(20, Math.min(options.minIntervalSeconds, options.maxIntervalSeconds));
  const maxSec = Math.max(minSec, options.maxIntervalSeconds);
  const dailyLimit = Math.max(1, options.dailyLimit);
  const winOpts: CampaignWindowOptions = {
    windowStart: options.windowStart,
    windowEnd: options.windowEnd,
    allowSaturday: options.allowSaturday,
    allowWeekends: options.allowWeekends ?? options.allowSaturday,
    ignoreBusinessWindow: Boolean(options.ignoreBusinessWindow),
  };

  let cursor = new Date(options.startAt.getTime());
  if (!isWithinCampaignWindow(cursor, winOpts)) {
    cursor = nextCampaignWindowStart(cursor, winOpts);
  }

  let sentInCurrentDay = 0;
  let currentDayKey = cursor.toISOString().slice(0, 10);

  for (let i = 0; i < count; i++) {
    if (i > 0) {
      const gapSec = minSec + Math.floor(randomFn() * (maxSec - minSec + 1));
      cursor = new Date(cursor.getTime() + gapSec * 1000);
    }

    if (sentInCurrentDay >= dailyLimit) {
      const nextDay = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
      cursor = nextCampaignWindowStart(
        new Date(Date.UTC(nextDay.getUTCFullYear(), nextDay.getUTCMonth(), nextDay.getUTCDate(), 3, 0, 0)),
        winOpts
      );
      sentInCurrentDay = 0;
    }

    if (!isWithinCampaignWindow(cursor, winOpts)) {
      cursor = nextCampaignWindowStart(cursor, winOpts);
    }

    const dayKey = cursor.toISOString().slice(0, 10);
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      sentInCurrentDay = 0;
    }

    schedule.push(new Date(cursor.getTime()));
    sentInCurrentDay += 1;
  }

  return schedule;
}

function mapCampaignRow(row: any): CampaignSummaryItem {
  let rawFilterObj: Record<string, unknown> = {};
  let parsedFilter: CampaignFilterInput;
  try {
    const raw = typeof row.filters_json === "string" ? JSON.parse(row.filters_json) : row.filters_json;
    if (raw && typeof raw === "object") rawFilterObj = raw as Record<string, unknown>;
    parsedFilter = campaignFilterSchema.parse(raw || { source: row.source || "clients" });
  } catch {
    parsedFilter = campaignFilterSchema.parse({ source: row.source || "clients" });
  }

  const allowWeekends =
    typeof rawFilterObj.allowWeekends === "boolean"
      ? rawFilterObj.allowWeekends
      : Boolean(row.allow_saturday);
  const ignoreBusinessWindow = Boolean(rawFilterObj.ignoreBusinessWindow);

  const totalRecipients = Number(row.total_recipients || 0);
  const sent = Number(row.sent_count || 0);
  const failed = Number(row.failed_count || 0);
  const replied = Number(row.replied_count || 0);
  const skipped = Number(row.skipped_count || 0);
  const pending = Math.max(0, totalRecipients - sent - failed - skipped);

  return {
    id: Number(row.id),
    publicId: String(row.public_id),
    clientId: String(row.client_id),
    name: String(row.name),
    objective: row.objective,
    status: row.status,
    source: row.source,
    filter: {
      ...parsedFilter,
      allowWeekends,
      ignoreBusinessWindow,
    },
    messageTemplate: String(row.message_template || ""),
    mediaUrl: row.media_url ? String(row.media_url) : null,
    mediaMimeType: row.media_mime_type ? String(row.media_mime_type) : null,
    mediaFileName: row.media_file_name ? String(row.media_file_name) : null,
    scheduleMode: row.schedule_mode || "scheduled",
    scheduledFor: row.scheduled_for ? new Date(row.scheduled_for).toISOString() : null,
    windowStart: String(row.window_start || "08:30"),
    windowEnd: String(row.window_end || "18:30"),
    allowSaturday: Boolean(row.allow_saturday),
    allowWeekends,
    ignoreBusinessWindow,
    minIntervalSeconds: Number(row.min_interval_seconds || 45),
    maxIntervalSeconds: Number(row.max_interval_seconds || 90),
    dailyLimit: Number(row.daily_limit || 100),
    metrics: {
      totalRecipients,
      sent,
      failed,
      replied,
      skipped,
      pending,
    },
    createdBy: row.created_by ? String(row.created_by) : null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    pausedAt: row.paused_at ? new Date(row.paused_at).toISOString() : null,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

async function findCampaignRowById(
  clientId: string,
  idOrPublicId: string,
  pool: Pick<Pool, "execute">
): Promise<any | null> {
  const numericId = /^\d+$/.test(idOrPublicId) ? Number(idOrPublicId) : null;
  const [rows] = (await pool.execute(
    numericId !== null
      ? `SELECT * FROM megadesk_crm_campaigns WHERE client_id = ? AND (id = ? OR public_id = ?) LIMIT 1`
      : `SELECT * FROM megadesk_crm_campaigns WHERE client_id = ? AND public_id = ? LIMIT 1`,
    numericId !== null ? [clientId, numericId, idOrPublicId] : [clientId, idOrPublicId]
  )) as any[];
  return rows?.[0] ?? null;
}

async function materializeCampaignRecipients(
  clientId: string,
  campaignId: number,
  input: CampaignUpsertInput,
  pool: Pick<Pool, "execute">,
  now: Date = new Date()
): Promise<{ totalRecipients: number; nextStatus: CampaignStatus; scheduledFor: Date | null }> {
  const { validContacts: allValidContacts } = await evaluateCampaignAudience(
    clientId,
    input.filter,
    pool,
    now
  );
  const validContacts = filterSelectedAudienceContacts(
    allValidContacts,
    input.filter.selectedPhones
  );

  if (Array.isArray(input.filter.selectedPhones) && validContacts.length === 0) {
    throw new Error("Selecione ao menos 1 contato válido para iniciar ou agendar a campanha.");
  }

  const requestedStart =
    input.scheduleMode === "scheduled" && input.scheduledFor
      ? new Date(input.scheduledFor)
      : now;
  const baseStart = Number.isNaN(requestedStart.getTime()) || requestedStart < now ? now : requestedStart;

  const allowWeekends = input.allowWeekends ?? input.filter.allowWeekends ?? input.allowSaturday;
  const ignoreBusinessWindow = Boolean(input.ignoreBusinessWindow ?? input.filter.ignoreBusinessWindow);

  const scheduleDates = buildSafeRecipientSchedule(validContacts.length, {
    startAt: baseStart,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    allowSaturday: input.allowSaturday || allowWeekends,
    allowWeekends,
    ignoreBusinessWindow,
    minIntervalSeconds: input.minIntervalSeconds,
    maxIntervalSeconds: input.maxIntervalSeconds,
    dailyLimit: input.dailyLimit,
  });

  await pool.execute(
    `DELETE FROM megadesk_crm_campaign_recipients WHERE client_id = ? AND campaign_id = ? AND status = 'pending'`,
    [clientId, campaignId]
  );

  for (let i = 0; i < validContacts.length; i++) {
    const c = validContacts[i];
    const rendered = renderCampaignTemplate(input.messageTemplate, {
      nome: c.name,
      ultimoServico: c.lastService,
      dataUltimaCompra: c.lastPurchaseDate,
    });
    const sendAt = scheduleDates[i] ?? baseStart;
    await pool.execute(
      `INSERT INTO megadesk_crm_campaign_recipients (
         campaign_id, client_id, crm_client_id, contact_name, phone_normalized,
         source_record_id, last_service_label, last_purchase_date,
         rendered_message, status, scheduled_for
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
       ON DUPLICATE KEY UPDATE
         contact_name = VALUES(contact_name),
         rendered_message = VALUES(rendered_message),
         scheduled_for = VALUES(scheduled_for),
         status = IF(status IN ('sent','replied'), status, 'pending')`,
      [
        campaignId,
        clientId,
        c.crmClientId,
        c.name,
        c.phoneNormalized,
        c.sourceRecordId,
        c.lastService,
        c.lastPurchaseDate,
        rendered,
        toMysqlDateTime(sendAt),
      ]
    );
  }

  const nextStatus: CampaignStatus =
    validContacts.length === 0
      ? "draft"
      : input.scheduleMode === "now"
        ? "running"
        : "scheduled";

  return {
    totalRecipients: validContacts.length,
    nextStatus,
    scheduledFor: validContacts.length > 0 ? scheduleDates[0] ?? baseStart : null,
  };
}

export async function createCampaign(
  clientId: string,
  actor: string,
  input: CampaignUpsertInput,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignDetailResponse> {
  await ensureCampaignTables(pool);
  const publicId = randomUUID();
  const minSec = Math.min(input.minIntervalSeconds, input.maxIntervalSeconds);
  const maxSec = Math.max(input.minIntervalSeconds, input.maxIntervalSeconds);
  const parsedScheduled =
    input.scheduleMode === "scheduled" && input.scheduledFor && !Number.isNaN(new Date(input.scheduledFor).getTime())
      ? toMysqlDateTime(new Date(input.scheduledFor))
      : null;

  const allowWeekends = input.allowWeekends ?? input.filter.allowWeekends ?? input.allowSaturday;
  const ignoreBusinessWindow = Boolean(input.ignoreBusinessWindow ?? input.filter.ignoreBusinessWindow);
  const filterToPersist = {
    ...input.filter,
    allowWeekends,
    ignoreBusinessWindow,
  };

  const [insertRes] = (await pool.execute(
    `INSERT INTO megadesk_crm_campaigns (
       public_id, client_id, name, objective, status, source, filters_json,
       message_template, media_url, media_mime_type, media_file_name,
       schedule_mode, scheduled_for, window_start, window_end, allow_saturday,
       min_interval_seconds, max_interval_seconds, daily_limit, created_by, updated_by
     ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      publicId,
      clientId,
      input.name,
      input.objective,
      input.filter.source,
      JSON.stringify(filterToPersist),
      input.messageTemplate,
      input.mediaUrl || null,
      input.mediaMimeType || null,
      input.mediaFileName || null,
      input.scheduleMode,
      parsedScheduled,
      input.windowStart,
      input.windowEnd,
      input.allowSaturday || allowWeekends ? 1 : 0,
      minSec,
      maxSec,
      input.dailyLimit,
      actor,
      actor,
    ]
  )) as any[];

  const campaignId = Number(insertRes?.insertId || 0);

  if (input.launch && campaignId > 0) {
    const mat = await materializeCampaignRecipients(clientId, campaignId, input, pool);
    await pool.execute(
      `UPDATE megadesk_crm_campaigns
       SET status = ?, total_recipients = ?, scheduled_for = ?,
           started_at = IF(? = 'running', CURRENT_TIMESTAMP, started_at)
       WHERE client_id = ? AND id = ?`,
      [
        mat.nextStatus,
        mat.totalRecipients,
        mat.scheduledFor ? toMysqlDateTime(mat.scheduledFor) : parsedScheduled,
        mat.nextStatus,
        clientId,
        campaignId,
      ]
    );
  }

  const detail = await getCampaignDetail(clientId, publicId, pool);
  if (!detail) {
    throw new Error("Campanha criada mas não localizada para retorno.");
  }
  return detail;
}

export async function updateCampaign(
  clientId: string,
  idOrPublicId: string,
  actor: string,
  input: CampaignUpsertInput,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignDetailResponse | null> {
  await ensureCampaignTables(pool);
  const existing = await findCampaignRowById(clientId, idOrPublicId, pool);
  if (!existing) return null;

  if (existing.status === "completed" || existing.status === "cancelled") {
    throw new Error("Campanhas concluídas ou canceladas não podem ser editadas.");
  }

  const minSec = Math.min(input.minIntervalSeconds, input.maxIntervalSeconds);
  const maxSec = Math.max(input.minIntervalSeconds, input.maxIntervalSeconds);
  const parsedScheduled =
    input.scheduleMode === "scheduled" && input.scheduledFor && !Number.isNaN(new Date(input.scheduledFor).getTime())
      ? toMysqlDateTime(new Date(input.scheduledFor))
      : null;

  const allowWeekends = input.allowWeekends ?? input.filter.allowWeekends ?? input.allowSaturday;
  const ignoreBusinessWindow = Boolean(input.ignoreBusinessWindow ?? input.filter.ignoreBusinessWindow);
  const filterToPersist = {
    ...input.filter,
    allowWeekends,
    ignoreBusinessWindow,
  };

  await pool.execute(
    `UPDATE megadesk_crm_campaigns
     SET name = ?, objective = ?, source = ?, filters_json = ?,
         message_template = ?, media_url = ?, media_mime_type = ?, media_file_name = ?,
         schedule_mode = ?, scheduled_for = ?, window_start = ?, window_end = ?, allow_saturday = ?,
         min_interval_seconds = ?, max_interval_seconds = ?, daily_limit = ?, updated_by = ?
     WHERE client_id = ? AND id = ?`,
    [
      input.name,
      input.objective,
      input.filter.source,
      JSON.stringify(filterToPersist),
      input.messageTemplate,
      input.mediaUrl || null,
      input.mediaMimeType || null,
      input.mediaFileName || null,
      input.scheduleMode,
      parsedScheduled,
      input.windowStart,
      input.windowEnd,
      input.allowSaturday || allowWeekends ? 1 : 0,
      minSec,
      maxSec,
      input.dailyLimit,
      actor,
      clientId,
      existing.id,
    ]
  );

  const shouldResyncQueue =
    Boolean(input.launch) || ["scheduled", "running", "paused"].includes(String(existing.status));

  if (shouldResyncQueue) {
    const mat = await materializeCampaignRecipients(clientId, Number(existing.id), input, pool);
    const effectiveStatus: CampaignStatus = input.launch
      ? mat.nextStatus
      : existing.status === "paused"
        ? "paused"
        : mat.nextStatus;
    await pool.execute(
      `UPDATE megadesk_crm_campaigns
       SET status = ?, total_recipients = ?, scheduled_for = ?,
           paused_at = IF(? = 'paused', paused_at, NULL),
           started_at = IF(? = 'running' AND started_at IS NULL, CURRENT_TIMESTAMP, started_at)
       WHERE client_id = ? AND id = ?`,
      [
        effectiveStatus,
        mat.totalRecipients,
        mat.scheduledFor ? toMysqlDateTime(mat.scheduledFor) : parsedScheduled,
        effectiveStatus,
        effectiveStatus,
        clientId,
        existing.id,
      ]
    );
  }

  return getCampaignDetail(clientId, String(existing.public_id), pool);
}

export async function listCampaigns(
  clientId: string,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignSummaryItem[]> {
  await ensureCampaignTables(pool);
  const [rows] = (await pool.execute(
    `SELECT * FROM megadesk_crm_campaigns WHERE client_id = ? ORDER BY created_at DESC LIMIT 100`,
    [clientId]
  )) as any[];
  return (rows || []).map(mapCampaignRow);
}

export async function getCampaignDetail(
  clientId: string,
  idOrPublicId: string,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignDetailResponse | null> {
  await ensureCampaignTables(pool);
  const row = await findCampaignRowById(clientId, idOrPublicId, pool);
  if (!row) return null;

  const [recRows] = (await pool.execute(
    `SELECT id, crm_client_id, contact_name, phone_normalized, last_service_label,
            last_purchase_date, rendered_message, status, scheduled_for, sent_at, replied_at, last_error
     FROM megadesk_crm_campaign_recipients
     WHERE client_id = ? AND campaign_id = ?
     ORDER BY id ASC
     LIMIT 200`,
    [clientId, row.id]
  )) as any[];

  const recipients: CampaignRecipientItem[] = (recRows || []).map((r: any) => ({
    id: Number(r.id),
    crmClientId: r.crm_client_id ? String(r.crm_client_id) : null,
    contactName: String(r.contact_name || ""),
    phoneNormalized: String(r.phone_normalized || ""),
    lastServiceLabel: r.last_service_label ? String(r.last_service_label) : null,
    lastPurchaseDate: r.last_purchase_date ? String(r.last_purchase_date) : null,
    renderedMessage: String(r.rendered_message || ""),
    status: r.status,
    scheduledFor: r.scheduled_for ? new Date(r.scheduled_for).toISOString() : null,
    sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
    repliedAt: r.replied_at ? new Date(r.replied_at).toISOString() : null,
    lastError: r.last_error ? String(r.last_error) : null,
  }));

  return {
    ...mapCampaignRow(row),
    recipients,
  };
}

export async function pauseCampaign(
  clientId: string,
  idOrPublicId: string,
  actor: string,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignDetailResponse | null> {
  await ensureCampaignTables(pool);
  const existing = await findCampaignRowById(clientId, idOrPublicId, pool);
  if (!existing) return null;

  if (!["running", "scheduled"].includes(String(existing.status))) {
    throw new Error("Apenas campanhas em disparo ou agendadas podem ser pausadas.");
  }

  await pool.execute(
    `UPDATE megadesk_crm_campaigns
     SET status = 'paused', paused_at = CURRENT_TIMESTAMP, updated_by = ?
     WHERE client_id = ? AND id = ?`,
    [actor, clientId, existing.id]
  );

  return getCampaignDetail(clientId, String(existing.public_id), pool);
}

export async function resumeCampaign(
  clientId: string,
  idOrPublicId: string,
  actor: string,
  pool: Pick<Pool, "execute"> = getPool()
): Promise<CampaignDetailResponse | null> {
  await ensureCampaignTables(pool);
  const existing = await findCampaignRowById(clientId, idOrPublicId, pool);
  if (!existing) return null;

  if (!["paused", "draft"].includes(String(existing.status))) {
    throw new Error("Apenas campanhas pausadas ou rascunhos prontos podem ser retomados.");
  }

  const mapped = mapCampaignRow(existing);
  const [pendingCountRows] = (await pool.execute(
    `SELECT COUNT(*) AS total FROM megadesk_crm_campaign_recipients
     WHERE client_id = ? AND campaign_id = ? AND status = 'pending'`,
    [clientId, existing.id]
  )) as any[];
  const pendingCount = Number(pendingCountRows?.[0]?.total || 0);

  if (pendingCount === 0 && existing.status === "draft") {
    const mat = await materializeCampaignRecipients(
      clientId,
      Number(existing.id),
      {
        name: mapped.name,
        objective: mapped.objective,
        filter: mapped.filter,
        messageTemplate: mapped.messageTemplate,
        mediaUrl: mapped.mediaUrl,
        mediaMimeType: mapped.mediaMimeType,
        mediaFileName: mapped.mediaFileName,
        scheduleMode: "now",
        scheduledFor: null,
        windowStart: mapped.windowStart,
        windowEnd: mapped.windowEnd,
        allowSaturday: mapped.allowSaturday,
        allowWeekends: mapped.allowWeekends,
        ignoreBusinessWindow: mapped.ignoreBusinessWindow,
        minIntervalSeconds: mapped.minIntervalSeconds,
        maxIntervalSeconds: mapped.maxIntervalSeconds,
        dailyLimit: mapped.dailyLimit,
        launch: true,
      },
      pool
    );
    if (mat.totalRecipients === 0) {
      throw new Error("Nenhum contato válido encontrado para iniciar a campanha.");
    }
    await pool.execute(
      `UPDATE megadesk_crm_campaigns
       SET status = 'running', total_recipients = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
           paused_at = NULL, updated_by = ?
       WHERE client_id = ? AND id = ?`,
      [mat.totalRecipients, actor, clientId, existing.id]
    );
    return getCampaignDetail(clientId, String(existing.public_id), pool);
  }

  if (pendingCount === 0) {
    await pool.execute(
      `UPDATE megadesk_crm_campaigns
       SET status = 'completed', completed_at = CURRENT_TIMESTAMP, paused_at = NULL, updated_by = ?
       WHERE client_id = ? AND id = ?`,
      [actor, clientId, existing.id]
    );
    return getCampaignDetail(clientId, String(existing.public_id), pool);
  }

  // Re-escalona destinatários pendentes vencidos a partir de agora dentro da janela comercial
  const [pendingRows] = (await pool.execute(
    `SELECT id FROM megadesk_crm_campaign_recipients
     WHERE client_id = ? AND campaign_id = ? AND status = 'pending'
     ORDER BY id ASC`,
    [clientId, existing.id]
  )) as any[];

  const newDates = buildSafeRecipientSchedule((pendingRows || []).length, {
    startAt: new Date(),
    windowStart: mapped.windowStart,
    windowEnd: mapped.windowEnd,
    allowSaturday: mapped.allowSaturday,
    allowWeekends: mapped.allowWeekends,
    ignoreBusinessWindow: mapped.ignoreBusinessWindow,
    minIntervalSeconds: mapped.minIntervalSeconds,
    maxIntervalSeconds: mapped.maxIntervalSeconds,
    dailyLimit: mapped.dailyLimit,
  });

  for (let i = 0; i < (pendingRows || []).length; i++) {
    await pool.execute(
      `UPDATE megadesk_crm_campaign_recipients SET scheduled_for = ? WHERE client_id = ? AND id = ?`,
      [toMysqlDateTime(newDates[i]), clientId, pendingRows[i].id]
    );
  }

  await pool.execute(
    `UPDATE megadesk_crm_campaigns
     SET status = 'running', scheduled_for = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
         paused_at = NULL, updated_by = ?
     WHERE client_id = ? AND id = ?`,
    [newDates[0] ? toMysqlDateTime(newDates[0]) : null, actor, clientId, existing.id]
  );

  return getCampaignDetail(clientId, String(existing.public_id), pool);
}
