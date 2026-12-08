import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeStaggeredScheduleDates,
  getBrasiliaParts,
  isWithinBusinessWindow,
  makeBrasiliaDate,
  nextBusinessWindowStart,
  processPendingProspectingQueueOnce,
} from "./prospecting-queue-worker";
import {
  enqueueOutreachCampaign,
  getSavedProspectingSearch,
  listSavedProspectingSearches,
} from "./service";

const mockQuery = vi.fn();
const mockExecute = vi.fn();

vi.mock("../../../db", () => ({
  getPool: () => ({
    query: mockQuery,
    execute: mockExecute,
  }),
}));

const mockGetSession = vi.fn();
vi.mock("../../../evolution/session-store", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
  instanceNameFor: (clientId: string) => `megadesk-${clientId}`,
}));

describe("CRM Prospecção B2B — Pesquisas Salvas, Janela Personalizada & Mensagem Individual", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      instanceName: "megadesk-tenant-1",
      status: "connected",
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lista e recupera pesquisa salva marcando alreadyImported, existingLeadId e alreadyQueued em tempo real", async () => {
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("FROM megadesk_crm_prospecting_searches") && sql.includes("LIMIT 20")) {
        expect(params).toEqual(["tenant-alpha"]);
        return [
          [
            {
              id: "ps-1",
              niche: "Supermercado, Mercado",
              searched_terms_json: JSON.stringify(["Supermercado", "Mercado"]),
              city: "Curitiba",
              state: "PR",
              results_count: 2,
              credits_used: 4,
              created_at: "2026-12-08T15:00:00.000Z",
              updated_at: "2026-12-08T15:00:00.000Z",
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_crm_prospecting_searches") && sql.includes("LIMIT 1")) {
        expect(params?.[0]).toBe("tenant-alpha");
        return [
          [
            {
              id: "ps-1",
              niche: "Supermercado, Mercado",
              searched_terms_json: JSON.stringify(["Supermercado", "Mercado"]),
              city: "Curitiba",
              state: "PR",
              results_json: JSON.stringify([
                {
                  placeId: "cid-1",
                  name: "Mercado Central",
                  category: "Supermercado",
                  phone: "5541999991111",
                  formattedPhone: "(41) 99999-1111",
                  isProbableMobile: true,
                  website: "https://mercadocentral.com.br",
                  address: "Rua XV, 10 - Curitiba",
                  rating: 4.7,
                  userRatingCount: 120,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Supermercado",
                  leadScore: 100,
                },
                {
                  placeId: "cid-2",
                  name: "Minimercado Bairro",
                  category: "Minimercado",
                  phone: "5541999992222",
                  formattedPhone: "(41) 99999-2222",
                  isProbableMobile: true,
                  website: "",
                  address: "Rua Y, 20 - Curitiba",
                  rating: 4.1,
                  userRatingCount: 18,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Mercado",
                  leadScore: 80,
                },
              ]),
              results_count: 2,
              credits_used: 4,
              created_at: "2026-12-08T15:00:00.000Z",
              updated_at: "2026-12-08T15:00:00.000Z",
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [
          [
            {
              crm_client_id: "lead-99",
              company_name: "Mercado Central",
              phone: "5541999991111",
              whatsapp: "5541999991111",
              city: "Curitiba",
              tags: "origem:prospeccao_google, whatsapp:ativo",
              contacts_json: null,
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_crm_prospecting_queue")) {
        return [
          [
            {
              lead_id: "lead-99",
              phone: "5541999991111",
              status: "sent",
            },
          ],
        ];
      }
      return [[]];
    });

    const list = await listSavedProspectingSearches("tenant-alpha");
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe("ps-1");
    expect(list[0]?.searchedTerms).toEqual(["Supermercado", "Mercado"]);

    const detail = await getSavedProspectingSearch("tenant-alpha");
    expect(detail?.id).toBe("ps-1");
    expect(detail?.items).toHaveLength(2);
    expect(detail?.items[0]).toMatchObject({
      placeId: "cid-1",
      alreadyImported: true,
      alreadyInCrm: true,
      existingLeadId: "lead-99",
      alreadyQueued: true,
      queuedStatus: "sent",
      whatsappStatus: "active",
    });
    expect(detail?.items[1]).toMatchObject({
      placeId: "cid-2",
      alreadyImported: false,
      alreadyInCrm: false,
      existingLeadId: null,
      alreadyQueued: false,
      queuedStatus: null,
    });
  });

  it("distribui 50 leads ao longo da janela personalizada 08:00–15:00 e respeita windowStart/windowEnd no worker", async () => {
    const start = makeBrasiliaDate(2026, 12, 8, 8, 0, 0); // Terça 08:00 BRT
    const dates = computeStaggeredScheduleDates({
      count: 50,
      startAt: start,
      sentTodayCount: 0,
      dailyLimit: 50,
      minDelaySeconds: 60,
      maxDelaySeconds: 150,
      windowStart: "08:00",
      windowEnd: "15:00",
      cadenceMode: "distribute_window",
      randomFn: () => 0.5, // determinístico: média exata ~504s (~8,4 min)
    });

    expect(dates).toHaveLength(50);
    // Primeiro envio às 08:00 BRT
    expect(getBrasiliaParts(dates[0])).toMatchObject({ day: 8, hour: 8, minute: 0 });
    // Espaçamento médio próximo de 420min / 50 = 8.4min (~504s)
    const gapSeconds = (dates[1].getTime() - dates[0].getTime()) / 1000;
    expect(gapSeconds).toBeGreaterThanOrEqual(400);
    expect(gapSeconds).toBeLessThanOrEqual(610);
    // Todos dentro da janela 08:00–15:00 BRT
    for (const d of dates) {
      expect(isWithinBusinessWindow(d, false, "08:00", "15:00")).toBe(true);
    }

    // Worker às 15:10 BRT para item com janela 08:00–15:00 deve adiar para 08:00 do dia seguinte
    const afterCustomClose = makeBrasiliaDate(2026, 12, 8, 15, 10, 0);
    expect(isWithinBusinessWindow(afterCustomClose, false, "08:00", "15:00")).toBe(false);
    const nextSlot = nextBusinessWindowStart(afterCustomClose, false, "08:00", "15:00");
    expect(getBrasiliaParts(nextSlot)).toMatchObject({ day: 9, hour: 8, minute: 0 });

    const deferredUpdates: Array<{ sql: string; values: unknown[] }> = [];
    const fakePool = {
      async execute(sql: string, values: unknown[] = []) {
        if (sql.includes("SELECT") && sql.includes("FROM megadesk_crm_prospecting_queue")) {
          return [
            [
              {
                id: "pq-custom-1",
                clientId: "tenant-alpha",
                userId: "usr-1",
                leadId: "lead-1",
                companyName: "Empresa X",
                phone: "5541999991111",
                messageText: "Olá!",
                dailyLimit: 40,
                windowStart: "08:00",
                windowEnd: "15:00",
                allowSaturdayMorning: 0,
                scheduledFor: "2026-12-08 18:00:00",
              },
            ],
            [],
          ] as any;
        }
        deferredUpdates.push({ sql, values });
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const tick = await processPendingProspectingQueueOnce(fakePool as any, afterCustomClose);
    expect(tick.deferred).toBe(1);
    expect(tick.sent).toBe(0);
    expect(deferredUpdates).toHaveLength(1);
    // 09/12 às 08:00 BRT = 09/12 às 11:00:00 UTC
    expect(deferredUpdates[0].values[0]).toBe("2026-12-09 11:00:00");
  });

  it("aplica customMessagesByLeadId individualmente sem alterar o template padrão dos demais leads", async () => {
    const insertedRows: Array<any[]> = [];

    mockExecute.mockImplementation(async (sql: string, values: any[] = []) => {
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [
          [
            {
              crmClientId: "lead-1",
              companyName: "Mercado Alpha",
              phone: "5541999991111",
              whatsapp: "5541999991111",
              city: "Curitiba",
              tags: "origem:prospeccao_google, prospeccao:supermercado, whatsapp:ativo",
            },
            {
              crmClientId: "lead-2",
              companyName: "Mercado Beta",
              phone: "5541999992222",
              whatsapp: "5541999992222",
              city: "Curitiba",
              tags: "origem:prospeccao_google, prospeccao:supermercado, whatsapp:ativo",
            },
          ],
          [],
        ];
      }
      if (sql.includes("SELECT phone FROM megadesk_crm_prospecting_queue")) {
        return [[], []];
      }
      if (sql.includes("SELECT COUNT(*) AS sentToday")) {
        return [[{ sentToday: 0 }], []];
      }
      if (sql.includes("INSERT INTO megadesk_crm_prospecting_queue")) {
        insertedRows.push(values);
        return [{ affectedRows: 1 }, []];
      }
      return [[], []];
    });

    const res = await enqueueOutreachCampaign("tenant-alpha", "usr-1", {
      leadIds: ["lead-1", "lead-2"],
      messageTemplate: "Olá {empresa}, mensagem padrão para {nicho}.",
      minDelaySeconds: 60,
      maxDelaySeconds: 150,
      dailyLimit: 40,
      allowSaturdayMorning: false,
      windowStart: "08:00",
      windowEnd: "15:00",
      cadenceMode: "distribute_window",
      customMessagesByLeadId: {
        "lead-1": "Oi {empresa}, proposta VIP exclusiva!",
      },
    });

    expect(res.queuedCount).toBe(2);
    expect(insertedRows).toHaveLength(2);
    // values: [id, clientId, userId, leadId, companyName, phone, messageText, dailyLimit, windowStart, windowEnd, allowSat, scheduledFor]
    expect(insertedRows[0][3]).toBe("lead-1");
    expect(insertedRows[0][6]).toBe("Oi Mercado Alpha, proposta VIP exclusiva!");
    expect(insertedRows[0][8]).toBe("08:00");
    expect(insertedRows[0][9]).toBe("15:00");

    expect(insertedRows[1][3]).toBe("lead-2");
    expect(insertedRows[1][6]).toBe("Olá Mercado Beta, mensagem padrão para supermercado.");
  });
});
