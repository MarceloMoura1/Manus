import { describe, it, expect, beforeEach } from "vitest";
import {
  parseMeminfo,
  parseLoadavg,
  parseProcStat,
  computeCpuPercent,
  quotaLevel,
  computePresence,
  collectInfraSnapshot,
  collectProspectingTokens,
  PRESENCE_ONLINE_WINDOW_MS,
} from "./infra-service";
import {
  parseAuthLogLines,
  recordSecurityEvent,
  listSecurityEvents,
  clearSecurityEventsForTests,
} from "./security-events";

describe("infra-service parsers", () => {
  it("lê /proc/meminfo, /proc/loadavg e /proc/stat reais", () => {
    expect(parseMeminfo("MemTotal:       24548100 kB\nMemFree: 1 kB\nMemAvailable:   20354328 kB\n")).toEqual({
      totalBytes: 24548100 * 1024,
      availableBytes: 20354328 * 1024,
    });
    expect(parseMeminfo("lixo")).toBeNull();
    expect(parseLoadavg("0.52 0.40 0.33 1/200 1234")).toEqual([0.52, 0.4, 0.33]);
    expect(parseLoadavg("x y")).toBeNull();
    const a = parseProcStat("cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 1 1 1");
    const b = parseProcStat("cpu  150 0 150 900 0 0 0 0 0 0\ncpu0 1 1 1 1");
    expect(a).toEqual({ idle: 800, total: 1000 });
    expect(computeCpuPercent(a!, b!)).toBe(50);
    expect(computeCpuPercent(a!, a!)).toBeNull();
  });

  it("classifica o nível de cota de prospecção", () => {
    expect(quotaLevel(0, 0)).toBe("blocked");
    expect(quotaLevel(100, 10)).toBe("ok");
    expect(quotaLevel(100, 80)).toBe("warning");
    expect(quotaLevel(100, 100)).toBe("critical");
  });

  it("calcula presença online/offline pela janela do heartbeat", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    const recent = new Date(now - 4 * 60 * 1000).toISOString();
    const old = new Date(now - PRESENCE_ONLINE_WINDOW_MS - 60_000).toISOString();
    const presence = computePresence(
      [
        { userId: "u1", clientId: "c1", lastUsedAt: recent },
        { userId: "u2", clientId: "c1", lastUsedAt: old },
        { userId: "u3", clientId: "c1", lastUsedAt: null },
        { userId: "u2", clientId: "c2", lastUsedAt: recent },
      ],
      now,
    );
    expect(presence.u1.online).toBe(true);
    expect(presence.u2.online).toBe(true); // outra sessão recente do mesmo usuário
    expect(presence.u3).toEqual({ online: false, lastActivityAt: null });
  });
});

describe("collectInfraSnapshot", () => {
  it("usa os dados lidos do host sem inventar valores e sinaliza indisponibilidade", async () => {
    const files: Record<string, string> = {
      "/proc/meminfo": "MemTotal: 1000 kB\nMemAvailable: 250 kB\n",
      "/proc/loadavg": "1.00 0.50 0.25 1/1 1",
      "/proc/uptime": "3600.55 100.0",
    };
    let statCalls = 0;
    const snapshot = await collectInfraSnapshot({
      readText: async (file) => {
        if (file === "/proc/stat") return statCalls++ === 0 ? "cpu 100 0 100 800 0 0 0 0" : "cpu 150 0 150 900 0 0 0 0";
        return files[file] ?? null;
      },
      dbPing: async () => null,
      evolutionPing: async () => ({ configured: false, reachable: false, status: null, latencyMs: null }),
      sleep: async () => undefined,
    });
    expect(snapshot.memory.usedPercent).toBe(75);
    expect(snapshot.cpu.usagePercent).toBe(50);
    expect(snapshot.cpu.loadAverage.one).toBe(1);
    expect(snapshot.uptime.hostSeconds).toBe(3600);
    expect(snapshot.services.find((s) => s.key === "mysql-main")?.status).toBe("down");
    expect(snapshot.services.find((s) => s.key === "evolution-api")?.status).toBe("not_configured");
    expect(snapshot.perClientMemory.available).toBe(false);
  });
});

describe("collectProspectingTokens", () => {
  it("combina limite e uso do mês por cliente e sinaliza proximidade do teto", async () => {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes("FROM megadesk_domain_clients")) {
          return [[
            { client_id: "a", company: "Alfa", monthly_prospecting_limit: 100 },
            { client_id: "b", company: "Beta", monthly_prospecting_limit: 50 },
            { client_id: "c", company: "Gama", monthly_prospecting_limit: null },
          ]];
        }
        if (sql.includes("COUNT(*) AS searches")) return [[{ client_id: "a", used: 85, searches: 6 }, { client_id: "b", used: 50, searches: 3 }]];
        return [[{ client_id: "a", used: 400 }, { client_id: "b", used: 60 }]];
      },
    };
    const result = await collectProspectingTokens(pool);
    const byId = Object.fromEntries(result.clients.map((c) => [c.clientId, c]));
    expect(byId.a.level).toBe("warning");
    expect(byId.b.level).toBe("critical");
    expect(byId.c.monthlyLimit).toBe(100);
    expect(byId.c.usedThisMonth).toBe(0);
    expect(result.totals.usedThisMonth).toBe(135);
    expect(result.totals.clientsNearLimit).toBe(2);
  });
});

describe("security events", () => {
  beforeEach(() => clearSecurityEventsForTests());

  it("interpreta linhas reais de auth.log e ignora o que não reconhece", () => {
    const events = parseAuthLogLines([
      "2026-12-14T01:00:00.000000+00:00 host sshd[10]: Failed password for invalid user admin from 203.0.113.9 port 4444 ssh2",
      "2026-12-14T01:00:05.000000+00:00 host sshd[11]: Accepted publickey for ubuntu from 198.51.100.7 port 5555 ssh2: RSA SHA256:x",
      "2026-12-14T01:00:09.000000+00:00 host sshd[12]: Invalid user oracle from 203.0.113.9 port 1",
      "2026-12-14T01:00:10.000000+00:00 host CRON[1]: pam_unix(cron:session): session opened",
      "linha qualquer sem timestamp",
    ]);
    expect(events.map((e) => e.type)).toEqual(["ssh_failed_password", "ssh_accepted", "ssh_invalid_user"]);
    expect(events[0]).toMatchObject({ actor: "admin", ip: "203.0.113.9", severity: "warning" });
    expect(events[1]).toMatchObject({ actor: "ubuntu", ip: "198.51.100.7", severity: "info" });
  });

  it("promove a crítico rajadas de falhas do mesmo IP e aplica filtros", async () => {
    for (let i = 0; i < 5; i++) {
      recordSecurityEvent({ type: "admin_login_failed", severity: "warning", actor: "x@y.com", ip: "203.0.113.50", detail: "Falha de login no MegaAdmin (senha incorreta)" });
    }
    recordSecurityEvent({ type: "admin_login_success", severity: "info", actor: "ok@y.com", ip: "198.51.100.1", detail: "Login no MegaAdmin realizado" });
    const unavailable = async () => ({ available: false, path: "/x", reason: "não montado", events: [] });
    const all = await listSecurityEvents({}, unavailable);
    expect(all.hostAuthLog.available).toBe(false);
    expect(all.totals.critical).toBe(5);
    expect(all.totals.info).toBe(1);
    const onlyCritical = await listSecurityEvents({ severity: "critical" }, unavailable);
    expect(onlyCritical.events).toHaveLength(5);
    const none = await listSecurityEvents({ source: "host_auth_log" }, unavailable);
    expect(none.events).toHaveLength(0);
  });
});

