import { readFile, stat } from "node:fs/promises";

export type SecuritySeverity = "info" | "warning" | "critical";
export type SecuritySource = "megaadmin" | "host_auth_log";

export interface SecurityEvent {
  id: string;
  at: string; // ISO
  source: SecuritySource;
  type:
    | "admin_login_success"
    | "admin_login_failed"
    | "ssh_accepted"
    | "ssh_failed_password"
    | "ssh_invalid_user"
    | "ssh_disconnect_preauth"
    | "sudo_command";
  severity: SecuritySeverity;
  actor: string | null;
  ip: string | null;
  detail: string;
}

const MAX_EVENTS = 500;
const buffer: SecurityEvent[] = [];
let counter = 0;
const bootedAt = new Date().toISOString();

export function getSecurityBufferBootTime(): string {
  return bootedAt;
}

export function recordSecurityEvent(
  event: Omit<SecurityEvent, "id" | "at" | "source"> & { at?: string; source?: SecuritySource },
): SecurityEvent {
  const full: SecurityEvent = {
    id: `evt-${Date.now()}-${++counter}`,
    at: event.at ?? new Date().toISOString(),
    source: event.source ?? "megaadmin",
    type: event.type,
    severity: event.severity,
    actor: event.actor,
    ip: event.ip,
    detail: event.detail,
  };
  buffer.unshift(full);
  if (buffer.length > MAX_EVENTS) buffer.length = MAX_EVENTS;
  return full;
}

export function clearSecurityEventsForTests() {
  buffer.length = 0;
  counter = 0;
}

/** Marca como "critical" quando há rajada de falhas do mesmo IP (>=5 em 15 min). */
export function classifyBruteForce(events: SecurityEvent[], now = Date.now()): Map<string, number> {
  const windowMs = 15 * 60 * 1000;
  const counts = new Map<string, number>();
  for (const event of events) {
    if (!event.ip) continue;
    if (event.type !== "admin_login_failed" && event.type !== "ssh_failed_password" && event.type !== "ssh_invalid_user") continue;
    if (now - Date.parse(event.at) > windowMs) continue;
    counts.set(event.ip, (counts.get(event.ip) ?? 0) + 1);
  }
  return counts;
}

/**
 * Converte linhas reais do auth.log (formato syslog ISO ou clássico) em eventos.
 * Linhas desconhecidas são ignoradas — nunca inventamos eventos.
 */
export function parseAuthLogLines(lines: string[], currentYear = new Date().getFullYear()): SecurityEvent[] {
  const events: SecurityEvent[] = [];
  lines.forEach((line, index) => {
    let timestamp: string | null = null;
    let rest = line;
    const iso = line.match(/^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:[+-]\d{2}:\d{2}|Z))\s+(.*)$/);
    if (iso) {
      timestamp = new Date(iso[1]).toISOString();
      rest = iso[2];
    } else {
      const classic = line.match(/^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}:\d{2}:\d{2})\s+(.*)$/);
      if (classic) {
        const parsed = new Date(`${classic[1]} ${classic[2]} ${currentYear} ${classic[3]} UTC`);
        if (!Number.isNaN(parsed.getTime())) timestamp = parsed.toISOString();
        rest = classic[4];
      }
    }
    if (!timestamp) return;
    const match = rest.match(/^\S+\s+(sshd|sudo)(?:\[\d+\])?:\s+(.*)$/);
    if (!match) return;
    const service = match[1] === "sudo" ? "sudo" : "sshd";
    const message = match[2] ?? "";
    const ip = message.match(/from\s+((?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]+:[0-9a-fA-F:]+)/)?.[1] ?? null;
    const base = { id: `auth-${timestamp}-${index}`, at: timestamp, source: "host_auth_log" as const, ip };

    if (service === "sshd") {
      let m = message.match(/^Failed password for (?:invalid user )?(\S+) from/);
      if (m) return void events.push({ ...base, type: "ssh_failed_password", severity: "warning", actor: m[1], detail: "Falha de senha SSH" });
      m = message.match(/^Invalid user (\S*) from/);
      if (m) return void events.push({ ...base, type: "ssh_invalid_user", severity: "warning", actor: m[1] || null, detail: "Tentativa com usuário inexistente" });
      m = message.match(/^Accepted (\S+) for (\S+) from/);
      if (m) return void events.push({ ...base, type: "ssh_accepted", severity: "info", actor: m[2], detail: `Login SSH aceito (${m[1]})` });
      m = message.match(/^(?:Connection closed by|Disconnected from) (?:invalid user (\S+) |authenticating user (\S+) )?.*\[preauth\]/);
      if (m) return void events.push({ ...base, type: "ssh_disconnect_preauth", severity: "info", actor: m[1] ?? m[2] ?? null, detail: "Conexão encerrada antes da autenticação" });
      return;
    }
    const sudo = message.match(/^\s*(\S+)\s*:.*COMMAND=(.*)$/);
    if (sudo) {
      events.push({ ...base, type: "sudo_command", severity: "info", actor: sudo[1], detail: "Comando sudo executado" });
    }
  });
  return events;
}

export interface AuthLogResult {
  available: boolean;
  path: string;
  reason?: string;
  events: SecurityEvent[];
}

export async function readHostAuthLog(path = process.env.MEGADESK_AUTH_LOG_PATH || "/var/log/auth.log", maxBytes = 256 * 1024): Promise<AuthLogResult> {
  try {
    const info = await stat(path);
    const raw = await readFile(path, "utf8");
    const slice = info.size > maxBytes ? raw.slice(-maxBytes) : raw;
    const lines = slice.split(/\r?\n/).filter(Boolean).slice(-2000);
    return { available: true, path, events: parseAuthLogLines(lines) };
  } catch (error: any) {
    const code = error?.code as string | undefined;
    const reason = code === "ENOENT"
      ? "Log de autenticação do host não está montado no container da aplicação."
      : code === "EACCES"
        ? "Sem permissão de leitura no log de autenticação do host."
        : `Falha ao ler o log de autenticação: ${error?.message ?? "erro desconhecido"}`;
    return { available: false, path, reason, events: [] };
  }
}

export interface SecurityEventFilters {
  severity?: SecuritySeverity;
  source?: SecuritySource;
  limit?: number;
}

export async function listSecurityEvents(filters: SecurityEventFilters = {}, authLog: () => Promise<AuthLogResult> = readHostAuthLog) {
  const host = await authLog();
  let events = [...buffer, ...host.events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const bruteForce = classifyBruteForce(events);
  events = events.map((event) =>
    event.ip && (bruteForce.get(event.ip) ?? 0) >= 5 && event.severity === "warning"
      ? { ...event, severity: "critical" as const, detail: `${event.detail} · rajada de ${bruteForce.get(event.ip)} falhas do mesmo IP em 15 min` }
      : event,
  );
  if (filters.severity) events = events.filter((event) => event.severity === filters.severity);
  if (filters.source) events = events.filter((event) => event.source === filters.source);
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 300);
  return {
    generatedAt: new Date().toISOString(),
    appBufferSince: bootedAt,
    hostAuthLog: { available: host.available, path: host.path, reason: host.reason ?? null },
    totals: {
      critical: events.filter((event) => event.severity === "critical").length,
      warning: events.filter((event) => event.severity === "warning").length,
      info: events.filter((event) => event.severity === "info").length,
    },
    events: events.slice(0, limit),
  };
}
