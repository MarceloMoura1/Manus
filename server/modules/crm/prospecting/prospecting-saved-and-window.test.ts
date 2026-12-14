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
  filterProspectedPlaces,
  getSavedProspectingSearch,
  listSavedProspectingSearches,
  loadConversationHistoryIndex,
  searchBusinesses,
  updateProspectingQueueItem,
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

  it("identifica hasConversationHistory e lastConversationAt mesmo quando o lead foi excluído do CRM, preservando alreadyQueued e isolamento por tenant", async () => {
    const historyQueries: Array<{ sql: string; params: any[] }> = [];

    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("FROM megadesk_crm_prospecting_searches") && sql.includes("LIMIT 1")) {
        return [
          [
            {
              id: "ps-hist-1",
              niche: "Eventos",
              searched_terms_json: JSON.stringify(["Eventos"]),
              city: "Curitiba",
              state: "PR",
              results_json: JSON.stringify([
                {
                  placeId: "cid-deleted-lead",
                  name: "Empresa Ex-Lead",
                  category: "Eventos",
                  phone: "5541999993333",
                  formattedPhone: "(41) 99999-3333",
                  isProbableMobile: true,
                  website: "",
                  address: "Rua A, 100 - Curitiba",
                  rating: 4.5,
                  userRatingCount: 15,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Eventos",
                  leadScore: 80,
                },
                {
                  placeId: "cid-no-history",
                  name: "Empresa Nova",
                  category: "Eventos",
                  phone: "5541999994444",
                  formattedPhone: "(41) 99999-4444",
                  isProbableMobile: true,
                  website: "",
                  address: "Rua B, 200 - Curitiba",
                  rating: 4.2,
                  userRatingCount: 10,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Eventos",
                  leadScore: 80,
                },
              ]),
              results_count: 2,
              credits_used: 1,
              created_at: "2026-12-10T10:00:00.000Z",
              updated_at: "2026-12-10T10:00:00.000Z",
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        // Lead foi excluído do CRM — nenhum registro retornado
        return [[]];
      }
      if (sql.includes("FROM megadesk_crm_prospecting_queue")) {
        // Não está na fila de prospecção
        return [[]];
      }
      if (sql.includes("FROM megadesk_domain_conversations")) {
        historyQueries.push({ sql, params: params ?? [] });
        // Telefone gravado na conversa antiga sem DDI 55 e sem 9º dígito
        const tenantParam = params?.[0];
        if (tenantParam === "tenant-alpha") {
          return [
            [
              {
                phone_raw: "4199993333",
                last_at: new Date("2026-11-20T14:30:00.000Z"),
              },
            ],
          ];
        }
        return [[]];
      }
      return [[]];
    });

    const detail = await getSavedProspectingSearch("tenant-alpha", "ps-hist-1");
    expect(detail).not.toBeNull();
    expect(detail?.items).toHaveLength(2);

    const exLead = detail!.items[0];
    expect(exLead.alreadyInCrm).toBe(false);
    expect(exLead.alreadyQueued).toBe(false);
    expect(exLead.queuedStatus).toBeNull();
    expect(exLead.hasConversationHistory).toBe(true);
    expect(exLead.lastConversationAt).toBe("2026-11-20T14:30:00.000Z");

    const nova = detail!.items[1];
    expect(nova.alreadyInCrm).toBe(false);
    expect(nova.alreadyQueued).toBe(false);
    expect(nova.hasConversationHistory).toBe(false);
    expect(nova.lastConversationAt).toBeNull();

    // Verifica que a query de histórico filtrou estritamente por client_id nos dois ramos do UNION ALL
    expect(historyQueries).toHaveLength(1);
    const clientIdOccurrences = historyQueries[0].params.filter((p) => p === "tenant-alpha");
    expect(clientIdOccurrences).toHaveLength(2);

    // Verifica isolamento multi-tenant: outro tenant não enxerga histórico de tenant-alpha
    const otherTenantIndex = await loadConversationHistoryIndex("tenant-beta", ["5541999993333"]);
    expect(otherTenantIndex.size).toBe(0);
  });

  it("permite editar scheduledFor e message de item pendente da fila respeitando client_id", async () => {
    const executedSql: Array<{ sql: string; params: any[] }> = [];

    mockExecute.mockImplementation(async (sql: string, params?: any[]) => {
      executedSql.push({ sql, params: params ?? [] });
      if (sql.includes("SELECT id, status, message_text")) {
        expect(params).toEqual(["tenant-alpha", "queue-item-1"]);
        return [
          [
            {
              id: "queue-item-1",
              status: "pending",
              messageText: "Mensagem antiga",
              windowStart: "08:30",
              windowEnd: "18:30",
            },
          ],
          [],
        ];
      }
      if (sql.includes("UPDATE megadesk_crm_prospecting_queue")) {
        return [{ affectedRows: 1 }, []];
      }
      return [[], []];
    });

    const res = await updateProspectingQueueItem("tenant-alpha", {
      id: "queue-item-1",
      scheduledFor: "2026-12-10T18:05:00.000Z", // 15:05 Brasília
      message: "Olá! Mensagem personalizada atualizada.",
    });

    expect(res.id).toBe("queue-item-1");
    expect(res.scheduledFor).toBe("2026-12-10 18:05:00");
    expect(res.messageText).toBe("Olá! Mensagem personalizada atualizada.");
    expect(res.status).toBe("pending");

    const updateCall = executedSql.find((c) => c.sql.includes("UPDATE megadesk_crm_prospecting_queue"));
    expect(updateCall).toBeDefined();
    expect(updateCall!.params[0]).toBe("2026-12-10 18:05:00");
    expect(updateCall!.params[1]).toBe("Olá! Mensagem personalizada atualizada.");
    expect(updateCall!.params[4]).toBe("tenant-alpha");
    expect(updateCall!.params[5]).toBe("queue-item-1");
  });

  it("rejeita edição de item da fila pertencente a outro client_id ou já enviado (sent)", async () => {
    // 1. Item pertence a outro tenant -> SELECT filtrado por client_id retorna vazio -> NOT_FOUND
    mockExecute.mockResolvedValueOnce([[], []]);

    await expect(
      updateProspectingQueueItem("tenant-beta", {
        id: "queue-item-1",
        scheduledFor: "2026-12-10T18:05:00.000Z",
        message: "Tentativa indevida",
      })
    ).rejects.toThrow("Item da fila não encontrado.");

    // 2. Item já enviado (status = 'sent') -> BAD_REQUEST
    mockExecute.mockResolvedValueOnce([
      [
        {
          id: "queue-item-sent",
          status: "sent",
          messageText: "Já enviada",
          windowStart: "08:30",
          windowEnd: "18:30",
        },
      ],
      [],
    ]);

    await expect(
      updateProspectingQueueItem("tenant-alpha", {
        id: "queue-item-sent",
        scheduledFor: "2026-12-10T18:05:00.000Z",
        message: "Tentativa após envio",
      })
    ).rejects.toThrow("Não é possível editar um disparo que já foi enviado");
  });

  it("filtra pesquisa salva por histórico de conversa ('without_history' e 'with_history') preservando isolamento por tenant", async () => {
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("FROM megadesk_crm_prospecting_searches") && sql.includes("LIMIT 1")) {
        expect(params?.[0]).toBe("tenant-alpha");
        return [
          [
            {
              id: "ps-filter-1",
              niche: "Eventos",
              searched_terms_json: JSON.stringify(["Eventos"]),
              city: "Curitiba",
              state: "PR",
              results_json: JSON.stringify([
                {
                  placeId: "cid-com-hist",
                  name: "Empresa Já Conversada",
                  category: "Eventos",
                  phone: "5541999993333",
                  formattedPhone: "(41) 99999-3333",
                  isProbableMobile: true,
                  website: "",
                  address: "Rua A, 100",
                  rating: 4.5,
                  userRatingCount: 12,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Eventos",
                  leadScore: 80,
                },
                {
                  placeId: "cid-sem-hist",
                  name: "Empresa Inédita",
                  category: "Eventos",
                  phone: "5541999994444",
                  formattedPhone: "(41) 99999-4444",
                  isProbableMobile: true,
                  website: "",
                  address: "Rua B, 200",
                  rating: 4.2,
                  userRatingCount: 10,
                  googleMapsUri: "",
                  alreadyInCrm: false,
                  matchedTerm: "Eventos",
                  leadScore: 80,
                },
              ]),
              results_count: 2,
              credits_used: 1,
              created_at: "2026-12-10T10:00:00.000Z",
              updated_at: "2026-12-10T10:00:00.000Z",
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_domain_conversations")) {
        return [
          [
            {
              phone_raw: "4199993333",
              last_at: new Date("2026-12-01T12:00:00.000Z"),
            },
          ],
        ];
      }
      return [[]];
    });

    const withoutHistory = await getSavedProspectingSearch(
      "tenant-alpha",
      "ps-filter-1",
      "without_history"
    );
    expect(withoutHistory?.items.map((i) => i.placeId)).toEqual(["cid-sem-hist"]);
    expect(withoutHistory?.resultsCount).toBe(1);

    const withHistory = await getSavedProspectingSearch(
      "tenant-alpha",
      "ps-filter-1",
      "with_history"
    );
    expect(withHistory?.items.map((i) => i.placeId)).toEqual(["cid-com-hist"]);
    expect(withHistory?.resultsCount).toBe(1);
  });

  it("exclui empresas com histórico de conversa DURANTE a busca pré-pesquisa (excludeWithConversationHistory=true) e continua paginando para trazer novas empresas", async () => {
    const prevSerper = process.env.SERPER_API_KEY;
    const prevGoogle = process.env.GOOGLE_PLACES_API_KEY;
    process.env.SERPER_API_KEY = "test-serper-key";
    delete process.env.GOOGLE_PLACES_API_KEY;

    const historyParams: any[][] = [];
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 100 }]];
      }
      if (sql.includes("megadesk_crm_prospecting_usage_logs") && sql.includes("SUM")) {
        return [[{ used_credits: 0 }]];
      }
      if (sql.includes("FROM megadesk_domain_conversations")) {
        historyParams.push(params ?? []);
        // Empresa 1 (4199993333 sem 55/9º dígito) já tem histórico no tenant-alpha
        return [
          [
            {
              phone_raw: "4199993333",
              last_at: new Date("2026-12-01T12:00:00.000Z"),
            },
          ],
        ];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[]];
      }
      return [{ affectedRows: 1 }];
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          places: [
            {
              cid: "cid-old-1",
              title: "Empresa Já Conversada",
              phoneNumber: "(41) 99999-3333",
              address: "Rua A, 10 - Curitiba, PR",
            },
            {
              cid: "cid-new-1",
              title: "Empresa Nova 1",
              phoneNumber: "(41) 99888-1111",
              address: "Rua B, 20 - Curitiba, PR",
            },
          ],
        }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          places: [
            {
              cid: "cid-new-2",
              title: "Empresa Nova 2",
              phoneNumber: "(41) 99888-2222",
              address: "Rua C, 30 - Curitiba, PR",
            },
          ],
        }),
      } as any);

    try {
      const result = await searchBusinesses("tenant-alpha", {
        niche: "Eventos",
        extraTerms: [],
        city: "Curitiba",
        state: "PR",
        limit: 2,
        websiteFilter: "all",
        onlyWithPhone: true,
        excludeWithConversationHistory: true,
        conversationHistoryFilter: "all",
      });

      // Como Empresa 1 foi pulada na página 1, o motor buscou a página 2 e completou 2 empresas NOVAS
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(result.items.map((i) => i.placeId)).toEqual(["cid-new-1", "cid-new-2"]);
      expect(result.items.every((i) => !i.hasConversationHistory)).toBe(true);
      expect(historyParams[0]).toEqual(["tenant-alpha", "tenant-alpha"]);
    } finally {
      fetchSpy.mockRestore();
      if (prevSerper === undefined) delete process.env.SERPER_API_KEY;
      else process.env.SERPER_API_KEY = prevSerper;
      if (prevGoogle === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
      else process.env.GOOGLE_PLACES_API_KEY = prevGoogle;
    }
  });

  it("aplica filtro estrito onlyWithPhone e preserva telefone principal sem campos de 2º telefone", () => {
    const filtered = filterProspectedPlaces(
      [
        { placeId: "1", name: "Válida", website: "", phone: "5541999991111" },
        { placeId: "2", name: "Curto", website: "", phone: "12345" },
        { placeId: "3", name: "Vazio", website: "", phone: "" },
      ],
      { websiteFilter: "all", onlyWithPhone: true }
    );

    expect(filtered).toHaveLength(1);
    expect(filtered[0].placeId).toBe("1");
    expect(filtered[0].phone).toBe("5541999991111");
  });

  it("bloqueia envio na fila para leads marcados com whatsapp:inativo e preserva whatsappStatus inactive na pesquisa salva", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM megadesk_crm_prospecting_searches") && sql.includes("LIMIT 1")) {
        return [[{
          id: "ps-wa-1",
          niche: "Eventos",
          searched_terms_json: JSON.stringify(["Eventos"]),
          city: "Curitiba",
          state: "PR",
          results_json: JSON.stringify([
            {
              placeId: "cid-wa-inactive",
              name: "Empresa Fixo Sem WA",
              category: "Eventos",
              phone: "554133334444",
              formattedPhone: "",
              isProbableMobile: false,
              website: "",
              address: "Rua X, 10 - Curitiba",
              rating: 4.5,
              userRatingCount: 10,
              googleMapsUri: "",
              whatsappStatus: "unknown",
            },
          ]),
          results_count: 1,
          credits_used: 1,
          created_at: "2026-12-10T10:00:00.000Z",
          updated_at: "2026-12-10T10:00:00.000Z",
        }]];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[{
          crm_client_id: "lead-wa-inactive",
          company_name: "Empresa Fixo Sem WA",
          phone: "554133334444",
          whatsapp: "554133334444",
          tags: "origem:prospeccao_google, whatsapp:inativo",
        }]];
      }
      return [[]];
    });

    const saved = await getSavedProspectingSearch("tenant-alpha", "ps-wa-1");
    expect(saved?.items[0].phone).toBe("554133334444");
    expect(saved?.items[0].formattedPhone).toBe("(41) 3333-4444");
    expect(saved?.items[0].whatsappStatus).toBe("inactive");
    expect((saved?.items[0] as any).secondaryPhone).toBeUndefined();

    mockExecute.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[{
          crmClientId: "lead-wa-inactive",
          companyName: "Empresa Fixo Sem WA",
          phone: "554133334444",
          whatsapp: "554133334444",
          city: "Curitiba",
          tags: "origem:prospeccao_google, whatsapp:inativo",
        }], []];
      }
      return [[], []];
    });

    const enqueued = await enqueueOutreachCampaign("tenant-alpha", "usr-1", {
      leadIds: ["lead-wa-inactive"],
      messageTemplate: "Olá {empresa}, tudo bem?",
      minDelaySeconds: 60,
      maxDelaySeconds: 150,
      dailyLimit: 40,
      allowSaturdayMorning: false,
      windowStart: "08:30",
      windowEnd: "18:30",
      cadenceMode: "distribute_window",
      customMessagesByLeadId: {},
    });

    expect(enqueued.queuedCount).toBe(0);
    expect(enqueued.skippedCount).toBe(1);
  });

  it("expande automaticamente sinônimos comerciais e Região Metropolitana para 'Produtoras de Eventos' em Fazenda Rio Grande - PR sem duplicar empresas", async () => {
    const prevSerper = process.env.SERPER_API_KEY;
    const prevGoogle = process.env.GOOGLE_PLACES_API_KEY;
    process.env.SERPER_API_KEY = "test-serper-key";
    delete process.env.GOOGLE_PLACES_API_KEY;

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("monthly_prospecting_limit")) return [[{ monthly_prospecting_limit: 100 }]];
      if (sql.includes("SUM(credits_used)")) return [[{ used_credits: 0 }]];
      if (sql.includes("FROM megadesk_crm_clients")) return [[]];
      if (sql.includes("FROM megadesk_domain_conversations")) return [[]];
      return [{ affectedRows: 1 }];
    });

    const queriedBodies: Array<{ q: string; page: number }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      queriedBodies.push({ q: body.q, page: body.page });
      const qLower = String(body.q || "").toLowerCase();

      if (qLower.includes("produtoras de eventos em fazenda rio grande") && body.page === 1) {
        return {
          ok: true,
          json: async () => ({
            places: [
              {
                cid: "cid-frg-1",
                title: "FRG Produções",
                phoneNumber: "(41) 99111-0001",
                address: "Centro, Fazenda Rio Grande - PR",
              },
            ],
          }),
        } as any;
      }
      if (qLower.includes("produtora de eventos em fazenda rio grande") && body.page === 1) {
        return {
          ok: true,
          json: async () => ({
            places: [
              // Duplicata da Fase A — não deve ser contada duas vezes
              {
                cid: "cid-frg-1",
                title: "FRG Produções",
                phoneNumber: "(41) 99111-0001",
                address: "Centro, Fazenda Rio Grande - PR",
              },
              {
                cid: "cid-frg-2",
                title: "Alpha Eventos FRG",
                phoneNumber: "(41) 99111-0002",
                address: "Eucaliptos, Fazenda Rio Grande - PR",
              },
            ],
          }),
        } as any;
      }
      if (qLower.includes("região metropolitana") && body.page === 1) {
        return {
          ok: true,
          json: async () => ({
            places: [
              {
                cid: "cid-frg-3",
                title: "Metropolitana Eventos",
                phoneNumber: "(41) 99111-0003",
                address: "Região Metropolitana de Curitiba - PR",
              },
            ],
          }),
        } as any;
      }
      return { ok: true, json: async () => ({ places: [] }) } as any;
    });

    try {
      const result = await searchBusinesses("tenant-alpha", {
        niche: "Produtoras de Eventos",
        extraTerms: [],
        city: "Fazenda Rio Grande",
        state: "PR",
        limit: 5,
        maxCreditsPerSearch: 15,
        websiteFilter: "all",
        onlyWithPhone: true,
        excludeWithConversationHistory: false,
        conversationHistoryFilter: "all",
      });

      expect(result.items.map((i) => i.placeId)).toEqual(["cid-frg-1", "cid-frg-2", "cid-frg-3"]);
      expect(result.meta?.uniqueFound).toBe(3);
      expect(result.meta?.expandedTerms?.length).toBeGreaterThan(0);
      expect(result.meta?.searchedRegions).toContain("Fazenda Rio Grande/PR");
      expect(
        result.meta?.searchedRegions?.some((r) => r.includes("Região Metropolitana"))
      ).toBe(true);
      // Em município menor (< 15 resultados na Fase A), não deve desperdiçar créditos em Zona Norte/Sul/Leste/Oeste
      expect(queriedBodies.some((b) => /zona (norte|sul|leste|oeste)/i.test(b.q))).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      if (prevSerper === undefined) delete process.env.SERPER_API_KEY;
      else process.env.SERPER_API_KEY = prevSerper;
      if (prevGoogle === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
      else process.env.GOOGLE_PLACES_API_KEY = prevGoogle;
    }
  });
});
