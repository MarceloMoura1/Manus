import { afterEach, describe, expect, it, vi } from "vitest";
import { evoCheckWhatsappNumbers } from "../../../evolution/client";
import {
  computeStaggeredScheduleDates,
  getBrasiliaParts,
  interpolateOutreachTemplate,
  isWithinBusinessWindow,
  makeBrasiliaDate,
  nextBusinessWindowStart,
} from "./prospecting-queue-worker";
import {
  cancelPendingProspectingQueue,
  getProspectingQueueStatus,
} from "./service";

describe("Phase 2 — Evolution WhatsApp Number Validation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("maps Evolution API /chat/whatsappNumbers response (exists: true vs false) and normalizes BR phones", async () => {
    vi.stubEnv("EVOLUTION_API_URL", "https://evo.example.test");
    vi.stubEnv("EVOLUTION_API_KEY", "test-evo-key");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          {
            exists: true,
            jid: "5541999998888@s.whatsapp.net",
            number: "5541999998888",
          },
          {
            exists: false,
            jid: null,
            number: "554133334444",
          },
        ]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await evoCheckWhatsappNumbers("megadesk-tenant-1", [
      "(41) 99999-8888",
      "(41) 3333-4444",
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/chat/whatsappNumbers/megadesk-tenant-1");
    expect(JSON.parse(String(init.body))).toEqual({
      numbers: ["5541999998888", "554133334444"],
    });

    expect(res["5541999998888"]).toEqual({
      hasWhatsapp: true,
      jid: "5541999998888@s.whatsapp.net",
      canonicalPhone: "5541999998888",
    });
    expect(res["554133334444"]).toEqual({
      hasWhatsapp: false,
      jid: null,
      canonicalPhone: "554133334444",
    });
  });
});

describe("Phase 2 — Business Window, Jitter Schedule & Daily Limit", () => {
  it("recognizes Brasília commercial window (08:30–18:30 Mon–Fri) and defers outside hours to next 08:35", () => {
    // Terça-feira 08/12/2026 às 10:00 BRT -> dentro da janela
    const inside = makeBrasiliaDate(2026, 12, 8, 10, 0, 0);
    expect(isWithinBusinessWindow(inside)).toBe(true);

    // Terça-feira 08/12/2026 às 19:00 BRT -> fora da janela; próximo útil é quarta 09/12 às 08:35 BRT
    const afterHours = makeBrasiliaDate(2026, 12, 8, 19, 0, 0);
    expect(isWithinBusinessWindow(afterHours)).toBe(false);
    const nextStart = nextBusinessWindowStart(afterHours);
    const nextParts = getBrasiliaParts(nextStart);
    expect(nextParts.day).toBe(9);
    expect(nextParts.hour).toBe(8);
    expect(nextParts.minute).toBe(35);

    // Sábado 12/12/2026 às 10:00 BRT -> fora por padrão, dentro se allowSaturdayMorning = true
    const saturday = makeBrasiliaDate(2026, 12, 12, 10, 0, 0);
    expect(isWithinBusinessWindow(saturday, false)).toBe(false);
    expect(isWithinBusinessWindow(saturday, true)).toBe(true);
  });

  it("computes staggered schedule with jitter and rolls over to next business day when dailyLimit is reached", () => {
    const start = makeBrasiliaDate(2026, 12, 8, 14, 0, 0); // Terça 14:00 BRT
    const dates = computeStaggeredScheduleDates({
      count: 4,
      startAt: start,
      sentTodayCount: 38,
      dailyLimit: 40,
      minDelaySeconds: 60,
      maxDelaySeconds: 120,
      randomFn: () => 0.5, // jitter determinístico: 90s
    });

    expect(dates).toHaveLength(4);
    // Itens 0 e 1 cabem hoje (39º e 40º), com 90s de diferença
    expect(dates[0].getTime()).toBe(start.getTime());
    expect(dates[1].getTime() - dates[0].getTime()).toBe(90_000);

    // Itens 2 e 3 excedem dailyLimit=40 e devem ir para o dia seguinte às 08:35 BRT
    const p2 = getBrasiliaParts(dates[2]);
    expect(p2.day).toBe(9);
    expect(p2.hour).toBe(8);
    expect(p2.minute).toBe(35);
    expect(dates[3].getTime() - dates[2].getTime()).toBe(90_000);
  });

  it("interpolates {saudacao}, {empresa}, {cidade} and {nicho} based on scheduled Brasília hour", () => {
    const morning = makeBrasiliaDate(2026, 12, 8, 9, 15, 0);
    const afternoon = makeBrasiliaDate(2026, 12, 8, 15, 30, 0);
    const template = "{saudacao}, equipe da {empresa} em {cidade}! Atuam com {nicho}?";

    expect(
      interpolateOutreachTemplate(template, {
        empresa: "DM Eventos",
        cidade: "Curitiba",
        nicho: "Produtora de eventos",
        scheduledAt: morning,
      })
    ).toBe("Bom dia, equipe da DM Eventos em Curitiba! Atuam com Produtora de eventos?");

    expect(
      interpolateOutreachTemplate(template, {
        empresa: "DM Eventos",
        cidade: "Curitiba",
        nicho: "Produtora de eventos",
        scheduledAt: afternoon,
      })
    ).toBe("Boa tarde, equipe da DM Eventos em Curitiba! Atuam com Produtora de eventos?");
  });
});

describe("Phase 2 — Strict Tenant Isolation & Cancellation", () => {
  it("scopes queueStatus and cancelPendingProspectingQueue strictly by clientId", async () => {
    const executed: Array<{ sql: string; values: unknown[] }> = [];
    const fakePool = {
      async execute(sql: string, values: unknown[] = []) {
        executed.push({ sql, values });
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql) && /SUM\(/i.test(sql)) {
          return [
            [
              {
                pending: 3,
                sentTotal: 12,
                sentToday: 4,
                failed: 1,
                cancelled: 0,
                skipped: 2,
                dailyLimit: 40,
              },
            ],
            [],
          ] as any;
        }
        if (/SELECT\s+id,/i.test(sql)) {
          return [[], []] as any;
        }
        return [{ affectedRows: 3 }, []] as any;
      },
    };

    // Mock getPool dynamically
    const dbMod = await import("../../../db");
    vi.spyOn(dbMod, "getPool").mockReturnValue(fakePool as any);

    const status = await getProspectingQueueStatus("tenant-alpha");
    expect(status.pending).toBe(3);
    expect(status.sentToday).toBe(4);
    expect(status.dailyLimit).toBe(40);
    expect(executed[0].values).toContain("tenant-alpha");
    expect(executed[1].values).toContain("tenant-alpha");

    const cancelled = await cancelPendingProspectingQueue("tenant-alpha");
    expect(cancelled).toEqual({ cancelledCount: 3 });
    const cancelCall = executed.find((q) => /SET status = 'cancelled'/i.test(q.sql));
    expect(cancelCall?.sql).toContain("WHERE client_id = ? AND status = 'pending'");
    expect(cancelCall?.values).toEqual(["tenant-alpha"]);

    vi.restoreAllMocks();
  });
});
