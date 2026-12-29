import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "mysql2/promise";
import { getPool } from "../../db";
import {
  ADMIN_INTEGRATION_CATALOG,
  INTEGRATION_CATALOG_BY_ID,
  deriveIntegrationStatus,
  isAttendanceMessagingIntegrationId,
  isIntegrationPlatformId,
  isProductPublicationChannelId,
  maskCredentialPreview,
  normalizeClientWebsiteSyncConfig,
  resolveClientWebsiteEndpointUrl,
  type ClientWebsiteCatalogItem,
  type ClientWebsiteSiteEntry,
  type ClientWebsiteSyncConfig,
  type IntegrationConnectionStatus,
  type IntegrationPlatformId,
  type IntegrationSyncAction,
  type IntegrationSyncHistoryRecord,
  type IntegrationSyncJobRecord,
  type IntegrationSyncResultStatus,
  type ProductPublicationChannelId,
  type TenantIntegrationRecord,
} from "../../../shared/integrations-catalog";
import {
  countPublishedActiveProductsByChannel,
  ensureProductPublicationChannelsTable,
} from "../erp/product-channels";
import {
  dispatchClientWebsiteCatalogSync,
  mapErpProductRowToWebsiteItem,
  probeClientWebsiteConnection,
  type FetchLike,
} from "./client-website-connector";

export type QueryExecutor = Pick<Pool, "execute">;

let ensuredPools = new WeakSet<QueryExecutor>();

function toIsoOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized =
      trimmed.includes("T") || trimmed.endsWith("Z")
        ? trimmed
        : `${trimmed.replace(" ", "T")}Z`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function toMysqlDateTime(date: Date = new Date()): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function resolveEncryptionKey(): Buffer {
  const seed =
    process.env.MEGADESK_INTEGRATIONS_SECRET ||
    process.env.JWT_SECRET ||
    process.env.COOKIE_SECRET ||
    "megadesk-tenant-integrations-fallback-key";
  return createHash("sha256").update(seed).digest();
}

export function encryptIntegrationCredential(plainText: string): string {
  const trimmed = plainText.trim();
  if (!trimmed) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", resolveEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptIntegrationCredential(
  encryptedPayload: string | null | undefined
): string | null {
  if (!encryptedPayload || typeof encryptedPayload !== "string") return null;
  const parts = encryptedPayload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const iv = Buffer.from(parts[1], "base64");
    const authTag = Buffer.from(parts[2], "base64");
    const ciphertext = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv("aes-256-gcm", resolveEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const trimmed = decrypted.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function verifyEncryptedIntegrationCredential(encryptedPayload: string | null | undefined): boolean {
  return decryptIntegrationCredential(encryptedPayload) !== null;
}

export function parseConfigJson(raw: unknown): {
  notes: string;
  websiteConfig: ClientWebsiteSyncConfig | null;
  siteCredentialsEncrypted: Record<string, string>;
  siteCredentialsPreview: Record<string, string>;
  extraConfig: Record<string, unknown>;
} {
  if (!raw) {
    return {
      notes: "",
      websiteConfig: null,
      siteCredentialsEncrypted: {},
      siteCredentialsPreview: {},
      extraConfig: {},
    };
  }
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const siteCredentialsEncrypted: Record<string, string> = {};
      if (obj.siteCredentialsEncrypted && typeof obj.siteCredentialsEncrypted === "object") {
        for (const [k, v] of Object.entries(obj.siteCredentialsEncrypted as Record<string, unknown>)) {
          if (typeof v === "string" && v.trim()) {
            siteCredentialsEncrypted[k] = v.trim();
          }
        }
      }
      const siteCredentialsPreview: Record<string, string> = {};
      if (obj.siteCredentialsPreview && typeof obj.siteCredentialsPreview === "object") {
        for (const [k, v] of Object.entries(obj.siteCredentialsPreview as Record<string, unknown>)) {
          if (typeof v === "string" && v.trim()) {
            siteCredentialsPreview[k] = v.trim();
          }
        }
      }

      const rawWebsite =
        obj.websiteConfig && typeof obj.websiteConfig === "object"
          ? normalizeClientWebsiteSyncConfig(obj.websiteConfig as Partial<ClientWebsiteSyncConfig>)
          : null;

      if (rawWebsite?.sites) {
        rawWebsite.sites = rawWebsite.sites.map((site) => {
          const hasSiteCred = Boolean(siteCredentialsEncrypted[site.id]);
          const preview = siteCredentialsPreview[site.id] || (hasSiteCred ? "••••" : "");
          return {
            id: site.id,
            label: site.label,
            siteUrl: site.siteUrl,
            syncEndpointUrl: site.syncEndpointUrl,
            enabled: site.enabled,
            credentialConfigured: hasSiteCred,
            credentialPreview: preview,
          };
        });
      }

      const {
        notes: _notes,
        websiteConfig: _websiteConfig,
        siteCredentialsEncrypted: _siteCredsEnc,
        siteCredentialsPreview: _siteCredsPrev,
        ...extraConfig
      } = obj;

      return {
        notes: typeof obj.notes === "string" ? obj.notes : "",
        websiteConfig: rawWebsite,
        siteCredentialsEncrypted,
        siteCredentialsPreview,
        extraConfig,
      };
    }
  } catch {
    // ignore malformed json
  }
  return {
    notes: "",
    websiteConfig: null,
    siteCredentialsEncrypted: {},
    siteCredentialsPreview: {},
    extraConfig: {},
  };
}

export async function ensureIntegrationTables(
  pool?: QueryExecutor,
  force = false
): Promise<void> {
  const executor = pool ?? getPool();
  if (ensuredPools.has(executor) && !force) return;

  await executor.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_tenant_integrations (
      id BIGINT AUTO_INCREMENT NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      provider VARCHAR(48) NOT NULL,
      enabled TINYINT(1) NOT NULL DEFAULT 0,
      status ENUM('active','attention','disconnected') NOT NULL DEFAULT 'disconnected',
      status_message VARCHAR(320) NOT NULL DEFAULT 'Nenhuma conexão configurada.',
      identifier VARCHAR(255) NOT NULL DEFAULT '',
      credential_encrypted TEXT NULL,
      credential_preview VARCHAR(32) NOT NULL DEFAULT '',
      config_json JSON NULL,
      last_checked_at TIMESTAMP NULL,
      last_synced_at TIMESTAMP NULL,
      updated_by VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_mti_client_provider (client_id, provider),
      INDEX idx_mti_client_status (client_id, status)
    )
  `);

  await executor.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_integration_sync_queue (
      id BIGINT AUTO_INCREMENT NOT NULL,
      job_id VARCHAR(36) NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      provider VARCHAR(48) NOT NULL,
      action ENUM('health_check','manual_sync','scheduled_sync') NOT NULL DEFAULT 'manual_sync',
      status ENUM('pending','running','completed','failed','cancelled') NOT NULL DEFAULT 'pending',
      attempts INT NOT NULL DEFAULT 0,
      max_attempts INT NOT NULL DEFAULT 3,
      requested_by VARCHAR(120) NULL,
      result_status ENUM('success','warning','error') NULL,
      result_summary VARCHAR(500) NULL,
      scheduled_for TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TIMESTAMP NULL,
      finished_at TIMESTAMP NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_misq_job_id (job_id),
      INDEX idx_misq_client_provider (client_id, provider, created_at),
      INDEX idx_misq_status_sched (status, scheduled_for)
    )
  `);

  await executor.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_integration_sync_history (
      id BIGINT AUTO_INCREMENT NOT NULL,
      event_id VARCHAR(36) NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      provider VARCHAR(48) NOT NULL,
      job_id VARCHAR(36) NULL,
      action ENUM('config_saved','status_toggle','health_check','manual_sync','scheduled_sync','cleared') NOT NULL,
      status ENUM('success','warning','error') NOT NULL,
      summary VARCHAR(500) NOT NULL,
      triggered_by VARCHAR(120) NULL,
      duration_ms INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_mish_event_id (event_id),
      INDEX idx_mish_client_created (client_id, created_at),
      INDEX idx_mish_client_provider (client_id, provider, created_at)
    )
  `);

  ensuredPools.add(executor);
}

export function resetEnsureIntegrationTablesCacheForTests(): void {
  ensuredPools = new WeakSet<QueryExecutor>();
}

function defaultRecord(platformId: IntegrationPlatformId): TenantIntegrationRecord {
  return {
    platformId,
    enabled: false,
    identifier: "",
    credentialConfigured: false,
    credentialPreview: "",
    notes: "",
    websiteConfig:
      platformId === "client_website" ? normalizeClientWebsiteSyncConfig(null) : null,
    status: "disconnected",
    statusMessage: "Nenhuma conexão configurada.",
    lastCheckedAt: null,
    lastSyncedAt: null,
    updatedAt: null,
    pendingJobsCount: 0,
  };
}

function mapIntegrationRow(
  row: any,
  pendingJobsCount = 0
): TenantIntegrationRecord | null {
  if (!row || !isIntegrationPlatformId(row.provider)) return null;
  const enabled = Boolean(row.enabled);
  const identifier = typeof row.identifier === "string" ? row.identifier.trim() : "";
  const credentialConfigured = Boolean(row.credential_encrypted);
  const credentialPreview =
    typeof row.credential_preview === "string" ? row.credential_preview : "";
  const { notes, websiteConfig } = parseConfigJson(row.config_json);
  const normalizedWebsiteConfig =
    row.provider === "client_website"
      ? normalizeClientWebsiteSyncConfig(websiteConfig, identifier)
      : null;
  const derived = deriveIntegrationStatus({
    provider: row.provider,
    enabled,
    identifier,
    credentialConfigured,
    websiteConfig: normalizedWebsiteConfig,
  });

  return {
    platformId: row.provider,
    enabled,
    identifier,
    credentialConfigured,
    credentialPreview,
    notes,
    websiteConfig: normalizedWebsiteConfig,
    status: (row.status as IntegrationConnectionStatus) || derived.status,
    statusMessage:
      typeof row.status_message === "string" && row.status_message.trim()
        ? row.status_message
        : derived.statusMessage,
    lastCheckedAt: toIsoOrNull(row.last_checked_at),
    lastSyncedAt: toIsoOrNull(row.last_synced_at),
    updatedAt: toIsoOrNull(row.updated_at),
    pendingJobsCount,
  };
}

function mapQueueRow(row: any): IntegrationSyncJobRecord | null {
  if (!row || !isIntegrationPlatformId(row.provider)) return null;
  return {
    jobId: String(row.job_id),
    clientId: String(row.client_id),
    provider: row.provider,
    action: row.action,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    requestedBy: row.requested_by ? String(row.requested_by) : null,
    resultStatus: row.result_status ?? null,
    resultSummary: row.result_summary ? String(row.result_summary) : null,
    scheduledFor: toIsoOrNull(row.scheduled_for),
    startedAt: toIsoOrNull(row.started_at),
    finishedAt: toIsoOrNull(row.finished_at),
    createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
  };
}

function mapHistoryRow(row: any): IntegrationSyncHistoryRecord | null {
  if (!row || !isIntegrationPlatformId(row.provider)) return null;
  return {
    eventId: String(row.event_id),
    clientId: String(row.client_id),
    provider: row.provider,
    jobId: row.job_id ? String(row.job_id) : null,
    action: row.action,
    status: row.status,
    summary: String(row.summary ?? ""),
    triggeredBy: row.triggered_by ? String(row.triggered_by) : null,
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
  };
}

async function recordSyncHistory(
  pool: QueryExecutor,
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    jobId?: string | null;
    action: IntegrationSyncAction;
    status: IntegrationSyncResultStatus;
    summary: string;
    triggeredBy?: string | null;
    durationMs?: number | null;
  }
): Promise<IntegrationSyncHistoryRecord> {
  const eventId = randomUUID();
  const now = new Date();
  const summary = params.summary.slice(0, 495);
  const triggeredBy = params.triggeredBy ? params.triggeredBy.slice(0, 120) : null;

  await pool.execute(
    `INSERT INTO megadesk_integration_sync_history
      (event_id, client_id, provider, job_id, action, status, summary, triggered_by, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      eventId,
      params.clientId,
      params.provider,
      params.jobId ?? null,
      params.action,
      params.status,
      summary,
      triggeredBy,
      params.durationMs ?? null,
      toMysqlDateTime(now),
    ]
  );

  return {
    eventId,
    clientId: params.clientId,
    provider: params.provider,
    jobId: params.jobId ?? null,
    action: params.action,
    status: params.status,
    summary,
    triggeredBy,
    durationMs: params.durationMs ?? null,
    createdAt: now.toISOString(),
  };
}

async function readSingleRow(
  pool: QueryExecutor,
  clientId: string,
  provider: IntegrationPlatformId
): Promise<any | null> {
  const [rows] = (await pool.execute(
    `SELECT * FROM megadesk_tenant_integrations WHERE client_id = ? AND provider = ? LIMIT 1`,
    [clientId, provider]
  )) as any[];
  return rows?.[0] ?? null;
}

export async function listTenantIntegrations(
  clientId: string,
  pool: QueryExecutor = getPool()
): Promise<{
  clientId: string;
  items: Record<IntegrationPlatformId, TenantIntegrationRecord>;
  summary: {
    total: number;
    active: number;
    attention: number;
    disconnected: number;
    pendingQueueJobs: number;
  };
  queue: IntegrationSyncJobRecord[];
  history: IntegrationSyncHistoryRecord[];
  checkedAt: string;
}> {
  const safeClientId = clientId.trim();
  await ensureIntegrationTables(pool);

  const [rows] = (await pool.execute(
    `SELECT * FROM megadesk_tenant_integrations WHERE client_id = ?`,
    [safeClientId]
  )) as any[];

  const [queueRows] = (await pool.execute(
    `SELECT * FROM megadesk_integration_sync_queue
     WHERE client_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 30`,
    [safeClientId]
  )) as any[];

  const [historyRows] = (await pool.execute(
    `SELECT * FROM megadesk_integration_sync_history
     WHERE client_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 40`,
    [safeClientId]
  )) as any[];

  const queue = (queueRows || [])
    .map(mapQueueRow)
    .filter((item: IntegrationSyncJobRecord | null): item is IntegrationSyncJobRecord => Boolean(item));

  const history = (historyRows || [])
    .map(mapHistoryRow)
    .filter((item: IntegrationSyncHistoryRecord | null): item is IntegrationSyncHistoryRecord => Boolean(item));

  const pendingByProvider = new Map<IntegrationPlatformId, number>();
  let pendingQueueJobs = 0;
  for (const job of queue) {
    if (job.status === "pending" || job.status === "running") {
      pendingQueueJobs += 1;
      pendingByProvider.set(job.provider, (pendingByProvider.get(job.provider) ?? 0) + 1);
    }
  }

  const items = {} as Record<IntegrationPlatformId, TenantIntegrationRecord>;
  let publishedCountsByChannel: Record<string, number> = {};
  try {
    publishedCountsByChannel = await countPublishedActiveProductsByChannel(safeClientId, pool);
  } catch {
    publishedCountsByChannel = {};
  }

  for (const def of ADMIN_INTEGRATION_CATALOG) {
    items[def.id] = {
      ...defaultRecord(def.id),
      pendingJobsCount: pendingByProvider.get(def.id) ?? 0,
      ...(isProductPublicationChannelId(def.id)
        ? { publishedProductsCount: publishedCountsByChannel[def.id] ?? 0 }
        : {}),
    };
  }

  for (const row of rows || []) {
    const mapped = mapIntegrationRow(
      row,
      isIntegrationPlatformId(row?.provider) ? pendingByProvider.get(row.provider) ?? 0 : 0
    );
    if (mapped) {
      items[mapped.platformId] = {
        ...mapped,
        ...(isProductPublicationChannelId(mapped.platformId)
          ? { publishedProductsCount: publishedCountsByChannel[mapped.platformId] ?? 0 }
          : {}),
      };
    }
  }

  let active = 0;
  let attention = 0;
  let disconnected = 0;
  for (const def of ADMIN_INTEGRATION_CATALOG) {
    const status = items[def.id].status;
    if (status === "active") active += 1;
    else if (status === "attention") attention += 1;
    else disconnected += 1;
  }

  return {
    clientId: safeClientId,
    items,
    summary: {
      total: ADMIN_INTEGRATION_CATALOG.length,
      active,
      attention,
      disconnected,
      pendingQueueJobs,
    },
    queue,
    history,
    checkedAt: new Date().toISOString(),
  };
}

export async function loadChannelCatalogItems(
  clientId: string,
  channel: ProductPublicationChannelId,
  options?: { includeInactive?: boolean } | null,
  pool: QueryExecutor = getPool()
): Promise<ClientWebsiteCatalogItem[]> {
  const safeClientId = clientId.trim();
  const includeInactive = Boolean(options?.includeInactive);
  const mediaBaseUrl =
    process.env.PUBLIC_APP_URL?.trim() ||
    process.env.MEGADESK_PUBLIC_URL?.trim() ||
    "https://app.megadesk.online";

  try {
    await ensureProductPublicationChannelsTable(pool);
    const [rows] = (await pool.execute(
      `SELECT p.public_id, p.sku, p.name, p.description, p.category, c.name AS category_name,
              p.sale_price_cents, p.active, p.primary_media_id, p.updated_at
       FROM erp_products p
       INNER JOIN erp_product_publication_channels epc
         ON epc.client_id = p.client_id AND epc.product_id = p.id
       LEFT JOIN erp_product_categories c
         ON c.client_id = p.client_id AND c.id = p.category_id
       WHERE p.client_id = ? AND epc.channel = ? AND p.active <> -1
       ORDER BY p.active DESC, p.name ASC
       LIMIT 200`,
      [safeClientId, channel]
    )) as any[];

    let items = (rows || []).map((row: any) =>
      mapErpProductRowToWebsiteItem(row, mediaBaseUrl)
    );

    if (!includeInactive) {
      items = items.filter((item: ClientWebsiteCatalogItem) => item.active);
    }

    return items;
  } catch {
    return [];
  }
}

export async function loadClientWebsiteCatalogItems(
  clientId: string,
  websiteConfig?: Partial<ClientWebsiteSyncConfig> | null,
  pool: QueryExecutor = getPool()
): Promise<ClientWebsiteCatalogItem[]> {
  const cfg = normalizeClientWebsiteSyncConfig(websiteConfig);
  return loadChannelCatalogItems(
    clientId,
    "client_website",
    { includeInactive: cfg.includeInactive },
    pool
  );
}

export async function listClientWebsiteCatalogPreview(
  clientId: string,
  pool: QueryExecutor = getPool()
): Promise<ClientWebsiteCatalogItem[]> {
  return loadClientWebsiteCatalogItems(
    clientId,
    { includeInactive: false },
    pool
  );
}

export async function saveTenantIntegration(
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    enabled: boolean;
    identifier: string;
    credential?: string;
    notes?: string;
    websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
    actor?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  record: TenantIntegrationRecord;
  historyEntry: IntegrationSyncHistoryRecord;
}> {
  const safeClientId = params.clientId.trim();
  await ensureIntegrationTables(pool);

  const existing = await readSingleRow(pool, safeClientId, params.provider);
  const existingParsedConfig = parseConfigJson(existing?.config_json);
  let identifier = params.identifier.trim().slice(0, 255);
  const rawCredential = (params.credential ?? "").trim();
  const notes = (params.notes ?? "").trim().slice(0, 1000);

  let normalizedWebsiteConfig: ClientWebsiteSyncConfig | null = null;
  const nextSiteCredsEnc: Record<string, string> = {};
  const nextSiteCredsPrev: Record<string, string> = {};

  if (params.provider === "client_website") {
    const rawSiteConfig =
      params.websiteConfig !== undefined
        ? params.websiteConfig
        : existingParsedConfig.websiteConfig;
    const normalized = normalizeClientWebsiteSyncConfig(rawSiteConfig, identifier);
    const sanitizedSites: ClientWebsiteSiteEntry[] = (normalized.sites ?? []).map((site) => {
      const incomingCred = typeof site.credential === "string" ? site.credential.trim() : "";
      const existingEnc = existingParsedConfig.siteCredentialsEncrypted[site.id];
      const existingPrev = existingParsedConfig.siteCredentialsPreview[site.id] || "";
      if (incomingCred) {
        nextSiteCredsEnc[site.id] = encryptIntegrationCredential(incomingCred);
        nextSiteCredsPrev[site.id] = maskCredentialPreview(incomingCred);
      } else if (existingEnc) {
        nextSiteCredsEnc[site.id] = existingEnc;
        nextSiteCredsPrev[site.id] = existingPrev || "••••";
      }
      return {
        id: site.id,
        label: site.label,
        siteUrl: site.siteUrl,
        syncEndpointUrl: resolveClientWebsiteEndpointUrl(site.siteUrl, site.syncEndpointUrl),
        enabled: site.enabled,
        credentialConfigured: Boolean(nextSiteCredsEnc[site.id]),
        credentialPreview: nextSiteCredsPrev[site.id] || "",
      };
    });

    const primaryActive = sanitizedSites.find((s) => s.enabled && s.siteUrl) ?? sanitizedSites[0];
    if (primaryActive?.siteUrl) {
      identifier = primaryActive.siteUrl.slice(0, 255);
    }

    normalizedWebsiteConfig = {
      syncEndpointUrl: primaryActive?.syncEndpointUrl || normalized.syncEndpointUrl,
      includeInactive: normalized.includeInactive,
      sites: sanitizedSites,
    };
  }

  const nextEncrypted =
    rawCredential.length > 0
      ? encryptIntegrationCredential(rawCredential)
      : existing?.credential_encrypted ?? null;

  const nextPreview =
    rawCredential.length > 0
      ? maskCredentialPreview(rawCredential)
      : typeof existing?.credential_preview === "string"
        ? existing.credential_preview
        : "";

  const credentialConfigured = Boolean(nextEncrypted);
  const derived = deriveIntegrationStatus({
    provider: params.provider,
    enabled: params.enabled,
    identifier,
    credentialConfigured,
    websiteConfig: normalizedWebsiteConfig,
  });

  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);
  const actor = params.actor ? params.actor.slice(0, 120) : null;
  const configJson = JSON.stringify(
    normalizedWebsiteConfig
      ? {
          ...existingParsedConfig.extraConfig,
          notes,
          websiteConfig: normalizedWebsiteConfig,
          siteCredentialsEncrypted: nextSiteCredsEnc,
          siteCredentialsPreview: nextSiteCredsPrev,
        }
      : { ...existingParsedConfig.extraConfig, notes }
  );

  await pool.execute(
    `INSERT INTO megadesk_tenant_integrations
      (client_id, provider, enabled, status, status_message, identifier, credential_encrypted, credential_preview, config_json, last_checked_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      enabled = VALUES(enabled),
      status = VALUES(status),
      status_message = VALUES(status_message),
      identifier = VALUES(identifier),
      credential_encrypted = VALUES(credential_encrypted),
      credential_preview = VALUES(credential_preview),
      config_json = VALUES(config_json),
      last_checked_at = VALUES(last_checked_at),
      updated_by = VALUES(updated_by)`,
    [
      safeClientId,
      params.provider,
      params.enabled ? 1 : 0,
      derived.status,
      derived.statusMessage,
      identifier,
      nextEncrypted,
      nextPreview,
      configJson,
      mysqlNow,
      actor,
    ]
  );

  const platformName = INTEGRATION_CATALOG_BY_ID[params.provider]?.name ?? params.provider;
  const historyStatus: IntegrationSyncResultStatus =
    derived.status === "active"
      ? "success"
      : derived.status === "attention"
        ? "warning"
        : "success";

  const summary =
    derived.status === "active"
      ? `Configuração de ${platformName} salva e validada como Ativa.`
      : derived.status === "attention"
        ? `Configuração de ${platformName} salva em Atenção: ${derived.statusMessage}`
        : `Configuração de ${platformName} salva (integração desativada).`;

  const historyEntry = await recordSyncHistory(pool, {
    clientId: safeClientId,
    provider: params.provider,
    action: "config_saved",
    status: historyStatus,
    summary,
    triggeredBy: actor,
  });

  const record: TenantIntegrationRecord = {
    platformId: params.provider,
    enabled: params.enabled,
    identifier,
    credentialConfigured,
    credentialPreview: nextPreview,
    notes,
    websiteConfig: normalizedWebsiteConfig,
    status: derived.status,
    statusMessage: derived.statusMessage,
    lastCheckedAt: now.toISOString(),
    lastSyncedAt: toIsoOrNull(existing?.last_synced_at),
    updatedAt: now.toISOString(),
  };

  return { record, historyEntry };
}

export async function toggleTenantIntegration(
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    enabled: boolean;
    actor?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  record: TenantIntegrationRecord;
  historyEntry: IntegrationSyncHistoryRecord;
}> {
  const safeClientId = params.clientId.trim();
  await ensureIntegrationTables(pool);

  const existing = await readSingleRow(pool, safeClientId, params.provider);
  const identifier = typeof existing?.identifier === "string" ? existing.identifier.trim() : "";
  const encrypted = existing?.credential_encrypted ?? null;
  const preview = typeof existing?.credential_preview === "string" ? existing.credential_preview : "";
  const { notes, websiteConfig } = parseConfigJson(existing?.config_json);
  const normalizedWebsiteConfig =
    params.provider === "client_website"
      ? normalizeClientWebsiteSyncConfig(websiteConfig)
      : null;

  const derived = deriveIntegrationStatus({
    provider: params.provider,
    enabled: params.enabled,
    identifier,
    credentialConfigured: Boolean(encrypted),
    websiteConfig: normalizedWebsiteConfig,
  });

  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);
  const actor = params.actor ? params.actor.slice(0, 120) : null;

  await pool.execute(
    `INSERT INTO megadesk_tenant_integrations
      (client_id, provider, enabled, status, status_message, identifier, credential_encrypted, credential_preview, config_json, last_checked_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      enabled = VALUES(enabled),
      status = VALUES(status),
      status_message = VALUES(status_message),
      last_checked_at = VALUES(last_checked_at),
      updated_by = VALUES(updated_by)`,
    [
      safeClientId,
      params.provider,
      params.enabled ? 1 : 0,
      derived.status,
      derived.statusMessage,
      identifier,
      encrypted,
      preview,
      JSON.stringify(
        normalizedWebsiteConfig ? { notes, websiteConfig: normalizedWebsiteConfig } : { notes }
      ),
      mysqlNow,
      actor,
    ]
  );

  const platformName = INTEGRATION_CATALOG_BY_ID[params.provider]?.name ?? params.provider;
  const historyEntry = await recordSyncHistory(pool, {
    clientId: safeClientId,
    provider: params.provider,
    action: "status_toggle",
    status: derived.status === "attention" ? "warning" : "success",
    summary: params.enabled
      ? derived.status === "active"
        ? `${platformName} ativada com sucesso.`
        : `${platformName} ativada com pendência: ${derived.statusMessage}`
      : `${platformName} desativada pelo administrador.`,
    triggeredBy: actor,
  });

  return {
    record: {
      platformId: params.provider,
      enabled: params.enabled,
      identifier,
      credentialConfigured: Boolean(encrypted),
      credentialPreview: preview,
      notes,
      websiteConfig: normalizedWebsiteConfig,
      status: derived.status,
      statusMessage: derived.statusMessage,
      lastCheckedAt: now.toISOString(),
      lastSyncedAt: toIsoOrNull(existing?.last_synced_at),
      updatedAt: now.toISOString(),
    },
    historyEntry,
  };
}

export async function clearTenantIntegration(
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    actor?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  record: TenantIntegrationRecord;
  historyEntry: IntegrationSyncHistoryRecord;
}> {
  const safeClientId = params.clientId.trim();
  await ensureIntegrationTables(pool);

  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);
  const actor = params.actor ? params.actor.slice(0, 120) : null;

  await pool.execute(
    `INSERT INTO megadesk_tenant_integrations
      (client_id, provider, enabled, status, status_message, identifier, credential_encrypted, credential_preview, config_json, last_checked_at, updated_by)
     VALUES (?, ?, 0, 'disconnected', 'Nenhuma conexão configurada.', '', NULL, '', ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      enabled = 0,
      status = 'disconnected',
      status_message = 'Nenhuma conexão configurada.',
      identifier = '',
      credential_encrypted = NULL,
      credential_preview = '',
      config_json = VALUES(config_json),
      last_checked_at = VALUES(last_checked_at),
      updated_by = VALUES(updated_by)`,
    [safeClientId, params.provider, JSON.stringify({ notes: "" }), mysqlNow, actor]
  );

  const platformName = INTEGRATION_CATALOG_BY_ID[params.provider]?.name ?? params.provider;
  const historyEntry = await recordSyncHistory(pool, {
    clientId: safeClientId,
    provider: params.provider,
    action: "cleared",
    status: "success",
    summary: `Credenciais e vínculo de ${platformName} removidos com segurança.`,
    triggeredBy: actor,
  });

  return {
    record: {
      ...defaultRecord(params.provider),
      lastCheckedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
    historyEntry,
  };
}

export async function testTenantIntegrationConnection(
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    identifier?: string;
    credential?: string;
    enabled?: boolean;
    websiteConfig?: Partial<ClientWebsiteSyncConfig> | null;
    persistCheck?: boolean;
    actor?: string | null;
    fetchImpl?: FetchLike;
    allowPrivateHosts?: boolean;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  ok: boolean;
  status: IntegrationConnectionStatus;
  resultStatus: IntegrationSyncResultStatus;
  message: string;
  checkedAt: string;
  historyEntry: IntegrationSyncHistoryRecord;
  diagnostics?: {
    siteReachable?: boolean;
    siteHttpStatus?: number | null;
    endpointConfigured?: boolean;
    endpointReachable?: boolean | null;
    endpointHttpStatus?: number | null;
    siteTypeHint?: "spa_or_html" | "json_api" | "unknown";
  };
}> {
  const startedAt = Date.now();
  const safeClientId = params.clientId.trim();
  await ensureIntegrationTables(pool);

  const existing = await readSingleRow(pool, safeClientId, params.provider);
  const existingParsed = parseConfigJson(existing?.config_json);
  const identifier =
    params.identifier !== undefined
      ? params.identifier.trim()
      : typeof existing?.identifier === "string"
        ? existing.identifier.trim()
        : "";
  const rawCredential = (params.credential ?? "").trim();
  const storedEncrypted = existing?.credential_encrypted ?? null;

  const decryptedStored = storedEncrypted
    ? decryptIntegrationCredential(storedEncrypted)
    : null;
  const hasValidStoredCredential = decryptedStored !== null;
  const effectiveToken = rawCredential || decryptedStored || null;

  const effectiveEnabled =
    params.enabled !== undefined ? params.enabled : Boolean(existing?.enabled ?? true);
  const actor = params.actor ? params.actor.slice(0, 120) : null;

  // Conector piloto: Site (suporta 1 ou múltiplos sites com teste HTTPS real + validação de endpoint/webhook)
  if (params.provider === "client_website") {
    const effectiveWebsiteConfig = normalizeClientWebsiteSyncConfig(
      params.websiteConfig !== undefined
        ? params.websiteConfig
        : existingParsed.websiteConfig,
      identifier
    );

    const enabledSites = (effectiveWebsiteConfig.sites ?? []).filter(
      (s) => s.enabled && (s.siteUrl.trim() || s.syncEndpointUrl.trim())
    );
    const sitesToProbe: ClientWebsiteSiteEntry[] =
      enabledSites.length > 0
        ? enabledSites
        : [
            {
              id: "site-1",
              label: "Site Principal",
              siteUrl: identifier,
              syncEndpointUrl: effectiveWebsiteConfig.syncEndpointUrl,
              enabled: true,
            },
          ];

    const probeResults = [];
    for (const site of sitesToProbe) {
      const siteRawCred = typeof site.credential === "string" ? site.credential.trim() : "";
      const siteStoredEnc = existingParsed.siteCredentialsEncrypted[site.id];
      const siteStoredToken = siteStoredEnc ? decryptIntegrationCredential(siteStoredEnc) : null;
      const resolvedToken = siteRawCred || siteStoredToken || effectiveToken;

      const singleProbe = await probeClientWebsiteConnection({
        clientId: safeClientId,
        siteUrl: site.siteUrl || identifier,
        websiteConfig: {
          syncEndpointUrl: resolveClientWebsiteEndpointUrl(
            site.siteUrl || identifier,
            site.syncEndpointUrl
          ),
          includeInactive: effectiveWebsiteConfig.includeInactive,
        },
        token: resolvedToken,
        enabled: effectiveEnabled,
        fetchImpl: params.fetchImpl,
        allowPrivateHosts: params.allowPrivateHosts,
      });
      probeResults.push({ site, probe: singleProbe });
    }

    const firstProbe = probeResults[0].probe;
    const allOk = probeResults.every((r) => r.probe.ok);
    const anyError = probeResults.some((r) => r.probe.resultStatus === "error");
    const passedCount = probeResults.filter((r) => r.probe.ok).length;

    const aggregatedStatus: IntegrationConnectionStatus =
      !effectiveEnabled
        ? "disconnected"
        : allOk
          ? "active"
          : "attention";
    const aggregatedResultStatus: IntegrationSyncResultStatus = allOk
      ? "success"
      : anyError
        ? "error"
        : "warning";

    const aggregatedStatusMessage =
      probeResults.length === 1
        ? firstProbe.statusMessage
        : allOk
          ? `${passedCount} site(s) validado(s) e pronto(s) para sincronização.`
          : `${passedCount} de ${probeResults.length} site(s) validado(s). Verifique os endpoints pendentes.`;

    const aggregatedSummary =
      probeResults.length === 1
        ? firstProbe.summary
        : probeResults
            .map(({ site, probe }) => `${site.label}: ${probe.ok ? "OK" : probe.summary}`)
            .join(" | ");

    const now = new Date();
    const mysqlNow = toMysqlDateTime(now);
    if (params.persistCheck !== false && existing) {
      await pool.execute(
        `UPDATE megadesk_tenant_integrations
         SET status = ?, status_message = ?, last_checked_at = ?, updated_by = COALESCE(?, updated_by)
         WHERE client_id = ? AND provider = ?`,
        [
          aggregatedStatus,
          aggregatedStatusMessage,
          mysqlNow,
          actor,
          safeClientId,
          params.provider,
        ]
      );
    }

    const durationMs = Math.max(1, Date.now() - startedAt);
    const historyEntry = await recordSyncHistory(pool, {
      clientId: safeClientId,
      provider: params.provider,
      action: "health_check",
      status: aggregatedResultStatus,
      summary: aggregatedSummary,
      triggeredBy: actor,
      durationMs,
    });

    return {
      ok: allOk,
      status: aggregatedStatus,
      resultStatus: aggregatedResultStatus,
      message: aggregatedSummary,
      checkedAt: now.toISOString(),
      historyEntry,
      diagnostics: {
        siteReachable: firstProbe.siteReachable,
        siteHttpStatus: firstProbe.siteHttpStatus,
        endpointConfigured: firstProbe.endpointConfigured,
        endpointReachable: firstProbe.endpointReachable,
        endpointHttpStatus: firstProbe.endpointHttpStatus,
        siteTypeHint: firstProbe.siteTypeHint,
      },
    };
  }

  const credentialValid = rawCredential.length > 0 || hasValidStoredCredential;

  let derived = deriveIntegrationStatus({
    provider: params.provider,
    enabled: effectiveEnabled,
    identifier,
    credentialConfigured: credentialValid,
  });

  let resultStatus: IntegrationSyncResultStatus =
    derived.status === "active"
      ? "success"
      : derived.status === "attention"
        ? "warning"
        : "warning";

  const platformName = INTEGRATION_CATALOG_BY_ID[params.provider]?.name ?? params.provider;

  let message: string;
  if (storedEncrypted && !rawCredential && !hasValidStoredCredential) {
    derived = {
      status: "attention",
      statusMessage: "A credencial salva não pôde ser validada. Informe uma nova chave.",
    };
    resultStatus = "error";
    message = `Falha ao validar a credencial salva de ${platformName}. Salve uma nova chave de acesso.`;
  } else if (!effectiveEnabled) {
    message = `${platformName} está desativada. Ative a integração para habilitar a conexão.`;
  } else if (derived.status === "active") {
    message = isAttendanceMessagingIntegrationId(params.provider)
      ? `${platformName} validado e pronto para receber mensagens no Atendimento.`
      : `Conexão base de ${platformName} validada com sucesso.`;
  } else {
    message = `${platformName}: ${derived.statusMessage}`;
  }

  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);

  if (params.persistCheck !== false && existing) {
    await pool.execute(
      `UPDATE megadesk_tenant_integrations
       SET status = ?, status_message = ?, last_checked_at = ?, updated_by = COALESCE(?, updated_by)
       WHERE client_id = ? AND provider = ?`,
      [derived.status, derived.statusMessage, mysqlNow, actor, safeClientId, params.provider]
    );
  }

  const durationMs = Math.max(1, Date.now() - startedAt);
  const historyEntry = await recordSyncHistory(pool, {
    clientId: safeClientId,
    provider: params.provider,
    action: "health_check",
    status: resultStatus,
    summary: message,
    triggeredBy: actor,
    durationMs,
  });

  return {
    ok: derived.status === "active",
    status: derived.status,
    resultStatus,
    message,
    checkedAt: now.toISOString(),
    historyEntry,
  };
}

export async function recheckAllTenantIntegrations(
  params: {
    clientId: string;
    actor?: string | null;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  checkedAt: string;
  summary: {
    total: number;
    active: number;
    attention: number;
    disconnected: number;
    pendingQueueJobs: number;
  };
  items: Record<IntegrationPlatformId, TenantIntegrationRecord>;
}> {
  const safeClientId = params.clientId.trim();
  await ensureIntegrationTables(pool);

  const [rows] = (await pool.execute(
    `SELECT * FROM megadesk_tenant_integrations WHERE client_id = ?`,
    [safeClientId]
  )) as any[];

  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);

  for (const row of rows || []) {
    if (!isIntegrationPlatformId(row?.provider)) continue;
    const enabled = Boolean(row.enabled);
    const identifier = typeof row.identifier === "string" ? row.identifier.trim() : "";
    const parsedCfg = parseConfigJson(row.config_json);
    const hasValidCred = row.credential_encrypted
      ? verifyEncryptedIntegrationCredential(row.credential_encrypted)
      : false;
    const derived = deriveIntegrationStatus({
      provider: row.provider,
      enabled,
      identifier,
      credentialConfigured: hasValidCred,
      websiteConfig: parsedCfg.websiteConfig,
    });

    await pool.execute(
      `UPDATE megadesk_tenant_integrations
       SET status = ?, status_message = ?, last_checked_at = ?
       WHERE client_id = ? AND provider = ?`,
      [derived.status, derived.statusMessage, mysqlNow, safeClientId, row.provider]
    );
  }

  const listed = await listTenantIntegrations(safeClientId, pool);
  return {
    checkedAt: now.toISOString(),
    summary: listed.summary,
    items: listed.items,
  };
}

export async function executeIntegrationSyncJob(
  params: {
    jobId: string;
    clientId?: string;
    actor?: string | null;
    fetchImpl?: FetchLike;
    allowPrivateHosts?: boolean;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  job: IntegrationSyncJobRecord | null;
  historyEntry: IntegrationSyncHistoryRecord | null;
}> {
  await ensureIntegrationTables(pool);
  const startedAtMs = Date.now();
  const startedAt = new Date();

  const whereClause = params.clientId
    ? `WHERE job_id = ? AND client_id = ? LIMIT 1`
    : `WHERE job_id = ? LIMIT 1`;
  const whereArgs = params.clientId ? [params.jobId, params.clientId.trim()] : [params.jobId];

  const [jobRows] = (await pool.execute(
    `SELECT * FROM megadesk_integration_sync_queue ${whereClause}`,
    whereArgs
  )) as any[];

  const jobRow = jobRows?.[0];
  if (!jobRow || !isIntegrationPlatformId(jobRow.provider)) {
    return { job: null, historyEntry: null };
  }

  const clientId = String(jobRow.client_id);
  const provider = jobRow.provider as IntegrationPlatformId;
  const platformName = INTEGRATION_CATALOG_BY_ID[provider]?.name ?? provider;
  const nextAttempts = Number(jobRow.attempts ?? 0) + 1;

  try {
    await pool.execute(
      `UPDATE megadesk_integration_sync_queue
       SET status = 'running', attempts = ?, started_at = ?
       WHERE job_id = ? AND client_id = ?`,
      [nextAttempts, toMysqlDateTime(startedAt), params.jobId, clientId]
    );

    const row = await readSingleRow(pool, clientId, provider);
    const enabled = Boolean(row?.enabled);
    const identifier = typeof row?.identifier === "string" ? row.identifier.trim() : "";
    const storedEncrypted = row?.credential_encrypted ?? null;
    const decryptedToken = storedEncrypted
      ? decryptIntegrationCredential(storedEncrypted)
      : null;
    const hasValidCred = decryptedToken !== null;
    const parsedCfg = parseConfigJson(row?.config_json);

    const finishedAt = new Date();
    const mysqlFinished = toMysqlDateTime(finishedAt);
    let resultStatus: IntegrationSyncResultStatus;
    let resultSummary: string;

    if (provider === "client_website") {
      const websiteCfg = normalizeClientWebsiteSyncConfig(parsedCfg.websiteConfig, identifier);
      if (!enabled) {
        resultStatus = "warning";
        resultSummary =
          "Site está desativado. Ative a integração e configure ao menos uma URL para sincronizar.";
        if (row) {
          await pool.execute(
            `UPDATE megadesk_tenant_integrations
             SET status = 'disconnected', status_message = ?, last_checked_at = ?
             WHERE client_id = ? AND provider = ?`,
            ["Configuração salva, integração desativada.", mysqlFinished, clientId, provider]
          );
        }
      } else {
        const items = await loadClientWebsiteCatalogItems(clientId, websiteCfg, pool);
        const activeSites = (websiteCfg.sites ?? []).filter(
          (s) => s.enabled && (s.siteUrl.trim() || s.syncEndpointUrl.trim())
        );
        const targets: ClientWebsiteSiteEntry[] =
          activeSites.length > 0
            ? activeSites
            : [
                {
                  id: "site-1",
                  label: "Site Principal",
                  siteUrl: identifier,
                  syncEndpointUrl: websiteCfg.syncEndpointUrl,
                  enabled: true,
                },
              ];

        const hasAnyEndpoint = targets.some((t) =>
          Boolean(resolveClientWebsiteEndpointUrl(t.siteUrl || identifier, t.syncEndpointUrl))
        );

        if (hasAnyEndpoint && items.length === 0) {
          resultStatus = "warning";
          resultSummary =
            "Nenhum produto ativo marcado para publicação em Site em ERP > Produtos. Selecione este canal no cadastro dos produtos desejados e tente novamente.";
          const doneTimestamp = toMysqlDateTime(new Date());
          if (row) {
            await pool.execute(
              `UPDATE megadesk_tenant_integrations
               SET status = 'active', status_message = ?, last_checked_at = ?
               WHERE client_id = ? AND provider = ?`,
              [
                "Endpoint configurado · marque produtos para Site em ERP > Produtos.",
                doneTimestamp,
                clientId,
                provider,
              ]
            );
          }
        } else {
          const outcomes = [];
          for (const site of targets) {
            const siteEnc = parsedCfg.siteCredentialsEncrypted[site.id];
            const siteToken = siteEnc ? decryptIntegrationCredential(siteEnc) : null;
            const effectiveSiteUrl = site.siteUrl || identifier;
            const effectiveEndpoint = resolveClientWebsiteEndpointUrl(
              effectiveSiteUrl,
              site.syncEndpointUrl
            );
            const syncOutcome = await dispatchClientWebsiteCatalogSync({
              clientId,
              siteUrl: effectiveSiteUrl,
              websiteConfig: {
                syncEndpointUrl: effectiveEndpoint,
                includeInactive: websiteCfg.includeInactive,
              },
              token: siteToken || decryptedToken,
              items,
              fetchImpl: params.fetchImpl,
              allowPrivateHosts: params.allowPrivateHosts,
            });
            outcomes.push({ site, outcome: syncOutcome });
          }

          const allOk = outcomes.every((entry) => entry.outcome.ok);
          const anyError = outcomes.some((entry) => entry.outcome.resultStatus === "error");
          const okCount = outcomes.filter((entry) => entry.outcome.ok).length;
          const doneTimestamp = toMysqlDateTime(new Date());

          if (outcomes.length === 1) {
            resultStatus = outcomes[0].outcome.resultStatus;
            resultSummary = outcomes[0].outcome.summary;
            if (outcomes[0].outcome.ok) {
              await pool.execute(
                `UPDATE megadesk_tenant_integrations
                 SET status = 'active', status_message = ?, last_checked_at = ?, last_synced_at = ?
                 WHERE client_id = ? AND provider = ?`,
                [outcomes[0].outcome.statusMessage, doneTimestamp, doneTimestamp, clientId, provider]
              );
            } else if (row) {
              await pool.execute(
                `UPDATE megadesk_tenant_integrations
                 SET status = ?, status_message = ?, last_checked_at = ?
                 WHERE client_id = ? AND provider = ?`,
                [outcomes[0].outcome.status, outcomes[0].outcome.statusMessage, doneTimestamp, clientId, provider]
              );
            }
          } else {
            resultStatus = allOk ? "success" : anyError ? "error" : "warning";
            resultSummary = allOk
              ? `${okCount} sites sincronizados com ${items.length} item(ns) do catálogo.`
              : outcomes
                  .map(({ site, outcome }) => `${site.label}: ${outcome.ok ? "OK" : outcome.summary}`)
                  .join(" | ");
            if (allOk) {
              await pool.execute(
                `UPDATE megadesk_tenant_integrations
                 SET status = 'active', status_message = ?, last_checked_at = ?, last_synced_at = ?
                 WHERE client_id = ? AND provider = ?`,
                [
                  `${okCount} sites sincronizados com sucesso.`,
                  doneTimestamp,
                  doneTimestamp,
                  clientId,
                  provider,
                ]
              );
            } else if (row) {
              await pool.execute(
                `UPDATE megadesk_tenant_integrations
                 SET status = 'attention', status_message = ?, last_checked_at = ?
                 WHERE client_id = ? AND provider = ?`,
                [
                  `${okCount} de ${outcomes.length} sites sincronizados. Verifique falhas.`,
                  doneTimestamp,
                  clientId,
                  provider,
                ]
              );
            }
          }
        }
      }
    } else {
      const derived = deriveIntegrationStatus({
        provider,
        enabled,
        identifier,
        credentialConfigured: hasValidCred,
      });

      if (storedEncrypted && !hasValidCred) {
        resultStatus = "error";
        resultSummary = `Falha ao validar credencial salva de ${platformName}. Reconfigure a chave de acesso.`;
        if (row) {
          await pool.execute(
            `UPDATE megadesk_tenant_integrations
             SET status = 'attention', status_message = ?, last_checked_at = ?
             WHERE client_id = ? AND provider = ?`,
            [
              "A credencial salva não pôde ser validada. Informe uma nova chave.",
              mysqlFinished,
              clientId,
              provider,
            ]
          );
        }
      } else if (!enabled || derived.status === "disconnected") {
        resultStatus = "warning";
        resultSummary = `${platformName} está sem conexão. Ative e configure credenciais para sincronizar.`;
        if (row) {
          await pool.execute(
            `UPDATE megadesk_tenant_integrations
             SET status = 'disconnected', status_message = ?, last_checked_at = ?
             WHERE client_id = ? AND provider = ?`,
            [derived.statusMessage, mysqlFinished, clientId, provider]
          );
        }
      } else if (derived.status === "attention") {
        resultStatus = "warning";
        resultSummary = `Sincronização de ${platformName} aguardando ajustes: ${derived.statusMessage}`;
        if (row) {
          await pool.execute(
            `UPDATE megadesk_tenant_integrations
             SET status = 'attention', status_message = ?, last_checked_at = ?
             WHERE client_id = ? AND provider = ?`,
            [derived.statusMessage, mysqlFinished, clientId, provider]
          );
        }
      } else {
        let channelProductsSuffix = "";
        if (isProductPublicationChannelId(provider)) {
          const channelItems = await loadChannelCatalogItems(clientId, provider, { includeInactive: false }, pool);
          channelProductsSuffix = ` · ${channelItems.length} produto(s) ativo(s) marcado(s) em ERP > Produtos.`;
        } else if (isAttendanceMessagingIntegrationId(provider)) {
          channelProductsSuffix = " · Canal pronto para sincronização de mensagens no Atendimento.";
        }
        resultStatus = "success";
        resultSummary = `Sincronização de ${platformName} concluída com sucesso${channelProductsSuffix || "."}`;
        await pool.execute(
          `UPDATE megadesk_tenant_integrations
           SET status = 'active', status_message = ?, last_checked_at = ?, last_synced_at = ?
           WHERE client_id = ? AND provider = ?`,
          [derived.statusMessage, mysqlFinished, mysqlFinished, clientId, provider]
        );
      }
    }

    const durationMs = Math.max(1, Date.now() - startedAtMs);
    const finalJobStatus = resultStatus === "error" ? "failed" : "completed";
    const finalFinishedSql = toMysqlDateTime(new Date());

    await pool.execute(
      `UPDATE megadesk_integration_sync_queue
       SET status = ?, result_status = ?, result_summary = ?, finished_at = ?
       WHERE job_id = ? AND client_id = ?`,
      [finalJobStatus, resultStatus, resultSummary, finalFinishedSql, params.jobId, clientId]
    );

    const historyEntry = await recordSyncHistory(pool, {
      clientId,
      provider,
      jobId: params.jobId,
      action: jobRow.action,
      status: resultStatus,
      summary: resultSummary,
      triggeredBy: params.actor ?? jobRow.requested_by ?? null,
      durationMs,
    });

    const [updatedRows] = (await pool.execute(
      `SELECT * FROM megadesk_integration_sync_queue WHERE job_id = ? AND client_id = ? LIMIT 1`,
      [params.jobId, clientId]
    )) as any[];

    return {
      job: mapQueueRow(updatedRows?.[0]),
      historyEntry,
    };
  } catch (error: any) {
    const finishedAt = new Date();
    const mysqlFinished = toMysqlDateTime(finishedAt);
    const durationMs = Math.max(1, Date.now() - startedAtMs);
    const safeErrorMsg = `Falha interna segura ao processar sincronização de ${platformName}.`;

    try {
      await pool.execute(
        `UPDATE megadesk_integration_sync_queue
         SET status = 'failed', result_status = 'error', result_summary = ?, finished_at = ?
         WHERE job_id = ? AND client_id = ?`,
        [safeErrorMsg, mysqlFinished, params.jobId, clientId]
      );
    } catch {}

    let historyEntry: IntegrationSyncHistoryRecord | null = null;
    try {
      historyEntry = await recordSyncHistory(pool, {
        clientId,
        provider,
        jobId: params.jobId,
        action: jobRow.action,
        status: "error",
        summary: safeErrorMsg,
        triggeredBy: params.actor ?? jobRow.requested_by ?? null,
        durationMs,
      });
    } catch {}

    return {
      job: {
        jobId: params.jobId,
        clientId,
        provider,
        action: jobRow.action,
        status: "failed",
        attempts: nextAttempts,
        maxAttempts: Number(jobRow.max_attempts ?? 3),
        requestedBy: jobRow.requested_by ? String(jobRow.requested_by) : null,
        resultStatus: "error",
        resultSummary: safeErrorMsg,
        scheduledFor: toIsoOrNull(jobRow.scheduled_for),
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        createdAt: toIsoOrNull(jobRow.created_at) ?? startedAt.toISOString(),
      },
      historyEntry,
    };
  }
}

export async function enqueueIntegrationSync(
  params: {
    clientId: string;
    provider: IntegrationPlatformId;
    action?: "health_check" | "manual_sync" | "scheduled_sync";
    actor?: string | null;
    executeImmediately?: boolean;
    fetchImpl?: FetchLike;
    allowPrivateHosts?: boolean;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  deduplicated: boolean;
  job: IntegrationSyncJobRecord;
  historyEntry: IntegrationSyncHistoryRecord | null;
}> {
  const safeClientId = params.clientId.trim();
  const action = params.action ?? "manual_sync";
  await ensureIntegrationTables(pool);

  // Evita enfileirar job duplicado se já existe pendente/em execução para mesmo tenant + provider
  const [existingPending] = (await pool.execute(
    `SELECT * FROM megadesk_integration_sync_queue
     WHERE client_id = ? AND provider = ? AND status IN ('pending', 'running')
     ORDER BY created_at DESC LIMIT 1`,
    [safeClientId, params.provider]
  )) as any[];

  if (existingPending?.[0]) {
    const existingJob = mapQueueRow(existingPending[0])!;
    if (params.executeImmediately && existingJob.status === "pending") {
      const executed = await executeIntegrationSyncJob(
        {
          jobId: existingJob.jobId,
          clientId: safeClientId,
          actor: params.actor,
          fetchImpl: params.fetchImpl,
          allowPrivateHosts: params.allowPrivateHosts,
        },
        pool
      );
      return {
        deduplicated: true,
        job: executed.job ?? existingJob,
        historyEntry: executed.historyEntry,
      };
    }
    return { deduplicated: true, job: existingJob, historyEntry: null };
  }

  const jobId = randomUUID();
  const now = new Date();
  const mysqlNow = toMysqlDateTime(now);
  const actor = params.actor ? params.actor.slice(0, 120) : null;

  await pool.execute(
    `INSERT INTO megadesk_integration_sync_queue
      (job_id, client_id, provider, action, status, attempts, max_attempts, requested_by, scheduled_for, created_at)
     VALUES (?, ?, ?, ?, 'pending', 0, 3, ?, ?, ?)`,
    [jobId, safeClientId, params.provider, action, actor, mysqlNow, mysqlNow]
  );

  const initialJob: IntegrationSyncJobRecord = {
    jobId,
    clientId: safeClientId,
    provider: params.provider,
    action,
    status: "pending",
    attempts: 0,
    maxAttempts: 3,
    requestedBy: actor,
    resultStatus: null,
    resultSummary: null,
    scheduledFor: now.toISOString(),
    startedAt: null,
    finishedAt: null,
    createdAt: now.toISOString(),
  };

  if (params.executeImmediately) {
    const executed = await executeIntegrationSyncJob(
      {
        jobId,
        clientId: safeClientId,
        actor,
        fetchImpl: params.fetchImpl,
        allowPrivateHosts: params.allowPrivateHosts,
      },
      pool
    );
    return {
      deduplicated: false,
      job: executed.job ?? initialJob,
      historyEntry: executed.historyEntry,
    };
  }

  return { deduplicated: false, job: initialJob, historyEntry: null };
}

export async function listIntegrationSyncHistory(
  params: {
    clientId: string;
    provider?: IntegrationPlatformId;
    limit?: number;
  },
  pool: QueryExecutor = getPool()
): Promise<{
  queue: IntegrationSyncJobRecord[];
  history: IntegrationSyncHistoryRecord[];
}> {
  const safeClientId = params.clientId.trim();
  const limit = Math.max(1, Math.min(100, Math.round(params.limit ?? 30)));
  await ensureIntegrationTables(pool);

  const queueSql = params.provider
    ? `SELECT * FROM megadesk_integration_sync_queue WHERE client_id = ? AND provider = ? ORDER BY created_at DESC, id DESC LIMIT ${limit}`
    : `SELECT * FROM megadesk_integration_sync_queue WHERE client_id = ? ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  const queueArgs = params.provider ? [safeClientId, params.provider] : [safeClientId];

  const historySql = params.provider
    ? `SELECT * FROM megadesk_integration_sync_history WHERE client_id = ? AND provider = ? ORDER BY created_at DESC, id DESC LIMIT ${limit}`
    : `SELECT * FROM megadesk_integration_sync_history WHERE client_id = ? ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  const historyArgs = params.provider ? [safeClientId, params.provider] : [safeClientId];

  const [queueRows] = (await pool.execute(queueSql, queueArgs)) as any[];
  const [historyRows] = (await pool.execute(historySql, historyArgs)) as any[];

  return {
    queue: (queueRows || [])
      .map(mapQueueRow)
      .filter((item: IntegrationSyncJobRecord | null): item is IntegrationSyncJobRecord => Boolean(item)),
    history: (historyRows || [])
      .map(mapHistoryRow)
      .filter((item: IntegrationSyncHistoryRecord | null): item is IntegrationSyncHistoryRecord => Boolean(item)),
  };
}
