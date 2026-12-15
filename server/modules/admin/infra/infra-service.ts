import { readFile, readdir, statfs, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/* ───────────────────────── parsers puros (testáveis) ───────────────────────── */

export function parseMeminfo(text: string): { totalBytes: number; availableBytes: number } | null {
  const total = text.match(/^MemTotal:\s+(\d+)\s+kB/m);
  const available = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  if (!total || !available) return null;
  return { totalBytes: Number(total[1]) * 1024, availableBytes: Number(available[1]) * 1024 };
}

export function parseLoadavg(text: string): [number, number, number] | null {
  const parts = text.trim().split(/\s+/).slice(0, 3).map(Number);
  if (parts.length < 3 || parts.some((value) => !Number.isFinite(value))) return null;
  return [parts[0], parts[1], parts[2]];
}

export function parseProcStat(text: string): { idle: number; total: number } | null {
  const line = text.split("\n").find((row) => row.startsWith("cpu "));
  if (!line) return null;
  const values = line.trim().split(/\s+/).slice(1).map(Number);
  if (values.length < 5 || values.some((value) => !Number.isFinite(value))) return null;
  const idle = values[3] + (values[4] ?? 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  return { idle, total };
}

export function computeCpuPercent(a: { idle: number; total: number }, b: { idle: number; total: number }): number | null {
  const totalDelta = b.total - a.total;
  const idleDelta = b.idle - a.idle;
  if (totalDelta <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10));
}

export function pct(used: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / total) * 1000) / 10));
}

export type UsageLevel = "ok" | "warning" | "critical" | "blocked";

export function quotaLevel(limit: number, used: number): UsageLevel {
  if (limit <= 0) return "blocked";
  const ratio = used / limit;
  if (ratio >= 1) return "critical";
  if (ratio >= 0.8) return "warning";
  return "ok";
}

export const PRESENCE_ONLINE_WINDOW_MS = 10 * 60 * 1000; // heartbeat grava a cada 5 min → janela de 2 ciclos

export interface PresenceSessionRow {
  userId: string;
  clientId: string;
  lastUsedAt: Date | string | null;
}

export function computePresence(rows: PresenceSessionRow[], now = Date.now(), windowMs = PRESENCE_ONLINE_WINDOW_MS) {
  const map: Record<string, { online: boolean; lastActivityAt: string | null }> = {};
  for (const row of rows) {
    const ts = row.lastUsedAt ? new Date(row.lastUsedAt).getTime() : NaN;
    const key = row.userId;
    const iso = Number.isFinite(ts) ? new Date(ts).toISOString() : null;
    const online = Number.isFinite(ts) && now - ts <= windowMs;
    const current = map[key];
    if (!current || (iso && (!current.lastActivityAt || iso > current.lastActivityAt))) {
      map[key] = { online: online || Boolean(current?.online), lastActivityAt: iso ?? current?.lastActivityAt ?? null };
    } else if (online) {
      current.online = true;
    }
  }
  return map;
}

/* ───────────────────────────── coleta do host ───────────────────────────── */

async function safeRead(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

async function readCgroupMemory(): Promise<{ limitBytes: number | null; usedBytes: number | null }> {
  const current = await safeRead("/sys/fs/cgroup/memory.current") ?? await safeRead("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  const max = await safeRead("/sys/fs/cgroup/memory.max") ?? await safeRead("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  const usedBytes = current && Number.isFinite(Number(current.trim())) ? Number(current.trim()) : null;
  const maxValue = max?.trim();
  const limitBytes = maxValue && maxValue !== "max" && Number.isFinite(Number(maxValue)) && Number(maxValue) < 1e15 ? Number(maxValue) : null;
  return { limitBytes, usedBytes };
}

async function disk(target: string) {
  try {
    const info = await statfs(target);
    const total = info.blocks * info.bsize;
    const free = info.bavail * info.bsize;
    const used = total - info.bfree * info.bsize;
    return { available: true as const, path: target, totalBytes: total, usedBytes: used, freeBytes: free, usedPercent: pct(used, used + free) };
  } catch (error: any) {
    return { available: false as const, path: target, reason: error?.code === "ENOENT" ? "Caminho não montado neste container." : (error?.message ?? "erro") };
  }
}

export interface InfraDeps {
  readText: (file: string) => Promise<string | null>;
  dbPing: () => Promise<number | null>;
  evolutionPing: () => Promise<{ configured: boolean; reachable: boolean; status: number | null; latencyMs: number | null }>;
  sleep: (ms: number) => Promise<void>;
}

async function defaultDbPing(): Promise<number | null> {
  try {
    const { getPool } = await import("../../../db");
    const started = Date.now();
    await getPool().query("SELECT 1");
    return Date.now() - started;
  } catch {
    return null;
  }
}

async function defaultEvolutionPing() {
  const base = process.env.EVOLUTION_API_URL?.trim();
  if (!base) return { configured: false, reachable: false, status: null, latencyMs: null };
  const started = Date.now();
  try {
    const response = await fetch(base, { method: "GET", signal: AbortSignal.timeout(3000) });
    return { configured: true, reachable: true, status: response.status, latencyMs: Date.now() - started };
  } catch {
    return { configured: true, reachable: false, status: null, latencyMs: null };
  }
}

const defaultDeps: InfraDeps = {
  readText: safeRead,
  dbPing: defaultDbPing,
  evolutionPing: defaultEvolutionPing,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function collectInfraSnapshot(deps: InfraDeps = defaultDeps) {
  const collectedAt = new Date().toISOString();
  const memText = await deps.readText("/proc/meminfo");
  const memParsed = memText ? parseMeminfo(memText) : null;
  const memory = memParsed ?? { totalBytes: os.totalmem(), availableBytes: os.freemem() };
  const cgroup = await readCgroupMemory();

  const statTextA = await deps.readText("/proc/stat");
  const statA = statTextA ? parseProcStat(statTextA) : null;
  await deps.sleep(250);
  const statTextB = await deps.readText("/proc/stat");
  const statB = statTextB ? parseProcStat(statTextB) : null;
  const cpuPercent = statA && statB ? computeCpuPercent(statA, statB) : null;

  const loadText = await deps.readText("/proc/loadavg");
  const load = (loadText ? parseLoadavg(loadText) : null) ?? (os.loadavg() as [number, number, number]);
  const uptimeText = await deps.readText("/proc/uptime");
  const hostUptimeSeconds = uptimeText ? Math.floor(Number(uptimeText.split(/\s+/)[0])) : Math.floor(os.uptime());

  const storageDir = process.env.MEGADESK_STORAGE_DIR || "/opt/megadesk/storage";
  const [rootDisk, storageDisk, dbLatency, evolution] = await Promise.all([
    disk("/"),
    disk(storageDir),
    deps.dbPing(),
    deps.evolutionPing(),
  ]);

  const mem = process.memoryUsage();
  const cores = os.cpus().length || 1;

  return {
    collectedAt,
    source: "proc/meminfo, proc/stat, proc/loadavg, statfs e probes reais executados agora",
    cpu: {
      cores,
      usagePercent: cpuPercent,
      loadAverage: { one: load[0], five: load[1], fifteen: load[2] },
      loadPerCorePercent: pct(load[0], cores),
      note: cpuPercent === null ? "Contadores de CPU indisponíveis neste ambiente." : null,
    },
    memory: {
      totalBytes: memory.totalBytes,
      availableBytes: memory.availableBytes,
      usedBytes: memory.totalBytes - memory.availableBytes,
      usedPercent: pct(memory.totalBytes - memory.availableBytes, memory.totalBytes),
      container: cgroup,
      process: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, heapTotalBytes: mem.heapTotal },
    },
    disk: { root: rootDisk, storage: storageDisk },
    uptime: { hostSeconds: hostUptimeSeconds, appSeconds: Math.floor(process.uptime()) },
    app: {
      container: "megadesk-app",
      state: "running" as const,
      stateNote: "Estado inferido: este processo está em execução dentro do container. O Docker do host não é acessível de dentro do container.",
      node: process.version,
      pid: process.pid,
    },
    services: [
      { key: "mysql-main", name: "MySQL principal", status: dbLatency === null ? "down" : "up", latencyMs: dbLatency, detail: dbLatency === null ? "Sem resposta ao SELECT 1" : "Responde a SELECT 1" },
      {
        key: "evolution-api",
        name: "Evolution API",
        status: !evolution.configured ? "not_configured" : evolution.reachable ? "up" : "down",
        latencyMs: evolution.latencyMs,
        detail: !evolution.configured ? "EVOLUTION_API_URL não configurada" : evolution.reachable ? `HTTP ${evolution.status}` : "Sem resposta em 3s",
      },
      { key: "gemini", name: "Motor IA Gemini", status: process.env.GEMINI_API_KEY?.trim() ? "configured" : "not_configured", latencyMs: null, detail: process.env.GEMINI_API_KEY?.trim() ? "Chave presente (sem chamada de teste)" : "Chave ausente" },
    ],
    perClientMemory: {
      available: false,
      reason: "A aplicação é um processo único compartilhado por todos os clientes; RAM por cliente não é mensurável sem inflar valores. Use o armazenamento por cliente abaixo.",
    },
  };
}

/* ───────────────────── tokens de prospecção e armazenamento ───────────────────── */

export async function collectProspectingTokens(poolArg?: { query: (sql: string, params?: any[]) => Promise<any> }) {
  const pool = poolArg ?? (await import("../../../db")).getPool();
  const [clientRows] = (await pool.query(
    "SELECT client_id, company, monthly_prospecting_limit FROM megadesk_domain_clients ORDER BY company ASC",
  )) as any[];
  const [monthRows] = (await pool.query(
    `SELECT client_id, COALESCE(SUM(credits_used),0) AS used, COUNT(*) AS searches
     FROM megadesk_crm_prospecting_usage_logs
     WHERE YEAR(created_at) = YEAR(NOW()) AND MONTH(created_at) = MONTH(NOW())
     GROUP BY client_id`,
  )) as any[];
  const [totalRows] = (await pool.query(
    "SELECT client_id, COALESCE(SUM(credits_used),0) AS used FROM megadesk_crm_prospecting_usage_logs GROUP BY client_id",
  )) as any[];
  const monthMap = new Map<string, { used: number; searches: number }>();
  for (const row of monthRows as any[]) monthMap.set(String(row.client_id), { used: Number(row.used) || 0, searches: Number(row.searches) || 0 });
  const totalMap = new Map<string, number>();
  for (const row of totalRows as any[]) totalMap.set(String(row.client_id), Number(row.used) || 0);

  const clients = (clientRows as any[]).map((row) => {
    const limit = row.monthly_prospecting_limit === null || row.monthly_prospecting_limit === undefined ? 100 : Math.max(0, Number(row.monthly_prospecting_limit) || 0);
    const month = monthMap.get(String(row.client_id)) ?? { used: 0, searches: 0 };
    return {
      clientId: String(row.client_id),
      company: String(row.company ?? row.client_id),
      monthlyLimit: limit,
      usedThisMonth: month.used,
      searchesThisMonth: month.searches,
      usedPercent: limit > 0 ? pct(month.used, limit) : 0,
      level: quotaLevel(limit, month.used),
      usedAllTime: totalMap.get(String(row.client_id)) ?? 0,
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    totals: {
      usedThisMonth: clients.reduce((sum, client) => sum + client.usedThisMonth, 0),
      usedAllTime: clients.reduce((sum, client) => sum + client.usedAllTime, 0),
      allocatedThisMonth: clients.reduce((sum, client) => sum + client.monthlyLimit, 0),
      clientsNearLimit: clients.filter((client) => client.level === "warning" || client.level === "critical").length,
    },
    clients: clients.sort((a, b) => b.usedThisMonth - a.usedThisMonth),
  };
}

async function directorySize(dir: string, budget = { entries: 20000 }): Promise<number | null> {
  try {
    let total = 0;
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      if (budget.entries-- <= 0) return null;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        const sub = await directorySize(full, budget);
        if (sub === null) return null;
        total += sub;
      } else if (item.isFile()) {
        total += (await stat(full)).size;
      }
    }
    return total;
  } catch {
    return null;
  }
}

export async function collectTenantStorage(poolArg?: { query: (sql: string, params?: any[]) => Promise<any> }) {
  const pool = poolArg ?? (await import("../../../db")).getPool();
  const [clientRows] = (await pool.query(
    "SELECT client_id, company, tenant_database_name FROM megadesk_domain_clients ORDER BY company ASC",
  )) as any[];
  const schemas = Array.from(new Set((clientRows as any[]).map((row) => row.tenant_database_name).filter(Boolean)));
  const sizes = new Map<string, number>();
  if (schemas.length > 0) {
    const [sizeRows] = (await pool.query(
      `SELECT table_schema AS schema_name, COALESCE(SUM(data_length + index_length),0) AS bytes
       FROM information_schema.TABLES WHERE table_schema IN (?) GROUP BY table_schema`,
      [schemas],
    )) as any[];
    for (const row of sizeRows as any[]) sizes.set(String(row.schema_name ?? row.SCHEMA_NAME), Number(row.bytes) || 0);
  }
  const storageDir = process.env.MEGADESK_STORAGE_DIR || "/opt/megadesk/storage";
  const clients = [];
  for (const row of clientRows as any[]) {
    const dbBytes = row.tenant_database_name ? (sizes.get(String(row.tenant_database_name)) ?? null) : null;
    const filesBytes = await directorySize(path.join(storageDir, String(row.client_id)));
    clients.push({
      clientId: String(row.client_id),
      company: String(row.company ?? row.client_id),
      databaseName: row.tenant_database_name ? String(row.tenant_database_name) : null,
      databaseBytes: dbBytes,
      databaseNote: row.tenant_database_name ? null : "Dados no banco principal compartilhado (sem banco físico isolado).",
      filesBytes,
      filesNote: filesBytes === null ? "Sem pasta de arquivos dedicada a este cliente." : null,
    });
  }
  return { generatedAt: new Date().toISOString(), clients };
}

export async function collectUserPresence(poolArg?: { query: (sql: string, params?: any[]) => Promise<any> }) {
  const pool = poolArg ?? (await import("../../../db")).getPool();
  const [rows] = (await pool.query(
    `SELECT user_id, client_id, MAX(last_used_at) AS last_used_at
     FROM megadesk_operational_sessions
     WHERE revoked_at IS NULL AND expires_at > NOW()
     GROUP BY user_id, client_id`,
  )) as any[];
  const presence = computePresence(
    (rows as any[]).map((row) => ({ userId: String(row.user_id), clientId: String(row.client_id), lastUsedAt: row.last_used_at })),
  );
  return {
    generatedAt: new Date().toISOString(),
    windowMinutes: PRESENCE_ONLINE_WINDOW_MS / 60000,
    source: "megadesk_operational_sessions.last_used_at (heartbeat gravado a cada 5 min)",
    presence,
  };
}

/** Resumo 100% agregado entregue ao Assistente do MegaAdmin (sem conteúdo de clientes). */
export async function collectAssistantSafeOverview() {
  const [snapshot, tokens] = await Promise.all([
    collectInfraSnapshot(),
    collectProspectingTokens().catch(() => null),
  ]);
  const { listSecurityEvents } = await import("./security-events");
  const security = await listSecurityEvents({ limit: 20 });
  return {
    collectedAt: snapshot.collectedAt,
    cpu: snapshot.cpu,
    memory: { usedPercent: snapshot.memory.usedPercent, totalBytes: snapshot.memory.totalBytes, availableBytes: snapshot.memory.availableBytes },
    disk: snapshot.disk,
    uptime: snapshot.uptime,
    services: snapshot.services,
    app: snapshot.app,
    prospectingCredits: tokens ? { ...tokens.totals, perClient: tokens.clients.map((c) => ({ company: c.company, used: c.usedThisMonth, limit: c.monthlyLimit, level: c.level })) } : null,
    security: { totals: security.totals, hostAuthLog: security.hostAuthLog, recentEvents: security.events.map((e) => ({ at: e.at, type: e.type, severity: e.severity, ip: e.ip })) },
  };
}
