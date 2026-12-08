import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calculateLeadScore,
  getAdminClientProspectingUsage,
  getProspectingQuotaStatus,
  parseSearchTerms,
  searchBusinesses,
  suggestNicheSynonyms,
} from "./service";

const mockQuery = vi.fn();
vi.mock("../../../db", () => ({
  getPool: () => ({
    query: mockQuery,
  }),
}));

describe("CRM Prospecção B2B — Cota Mensal & Auditoria de Uso", () => {
  const originalSerperKey = process.env.SERPER_API_KEY;
  const originalGoogleKey = process.env.GOOGLE_PLACES_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GOOGLE_PLACES_API_KEY;
    process.env.SERPER_API_KEY = "test-serper-key";
  });

  afterEach(() => {
    if (originalSerperKey === undefined) delete process.env.SERPER_API_KEY;
    else process.env.SERPER_API_KEY = originalSerperKey;
    if (originalGoogleKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = originalGoogleKey;
    globalThis.fetch = originalFetch;
  });

  it("grava corretamente credits_used e metadados em megadesk_crm_prospecting_usage_logs após busca bem-sucedida", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        places: [
          {
            cid: "101",
            title: "Clínica Alpha",
            category: "Clínica",
            phoneNumber: "(41) 99988-7766",
            website: "https://clinicaalpha.com.br",
            address: "Rua A, 10 - Curitiba, PR",
          },
          {
            cid: "102",
            title: "Clínica Beta",
            category: "Clínica",
            phoneNumber: "(41) 99988-1122",
            website: "",
            address: "Rua B, 20 - Curitiba, PR",
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as any;

    let insertedParams: any[] | null = null;
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 100 }]];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: 12 }]];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[]];
      }
      if (sql.includes("INSERT INTO megadesk_crm_prospecting_usage_logs")) {
        insertedParams = params ?? null;
        return [{ insertId: 1 }];
      }
      return [[]];
    });

    const result = await searchBusinesses(
      "tenant-alpha",
      {
        niche: "Clínicas",
        city: "Curitiba",
        state: "PR",
        limit: 2,
        websiteFilter: "all",
        onlyWithPhone: true,
      },
      { userId: "usr-01", userName: "Marcelo Moura" }
    );

    expect(result.configured).toBe(true);
    expect(result.total).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(insertedParams).toEqual([
      "tenant-alpha",
      "usr-01",
      "Marcelo Moura",
      "serper",
      "Clínicas",
      "Curitiba",
      "PR",
      2,
      2,
      1,
    ]);
  });

  it("bloqueia automaticamente a busca sem chamar Serper.dev quando usedThisMonth >= monthlyLimit", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 50 }]];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: 50 }]];
      }
      return [[]];
    });

    await expect(
      searchBusinesses("tenant-esgotado", {
        niche: "Construtoras",
        city: "São Paulo",
        state: "SP",
        limit: 20,
        websiteFilter: "all",
        onlyWithPhone: true,
      })
    ).rejects.toThrow(
      "Cota mensal de Prospecção B2B esgotada (50/50 créditos utilizados neste mês). Solicite ampliação de franquia ao suporte."
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bloqueia automaticamente a busca sem chamar Serper.dev quando monthlyLimit === 0", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 0 }]];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: 0 }]];
      }
      return [[]];
    });

    await expect(
      searchBusinesses("tenant-bloqueado", {
        niche: "Transportadoras",
        city: "Curitiba",
        state: "PR",
        limit: 20,
        websiteFilter: "all",
        onlyWithPhone: true,
      })
    ).rejects.toThrow(
      "Cota mensal de Prospecção B2B esgotada (0/0 créditos utilizados neste mês). Solicite ampliação de franquia ao suporte."
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calcula resumo mensal e mantém isolamento estrito por clientId", async () => {
    const queriedClientIds: string[] = [];

    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (params?.[0]) queriedClientIds.push(String(params[0]));
      const clientId = String(params?.[0] || "");

      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: clientId === "tenant-a" ? 100 : 25 }]];
      }
      if (sql.includes("searches_count_this_month")) {
        if (clientId === "tenant-a") {
          return [[{ used_this_month: 30, searches_count_this_month: 12, companies_found_this_month: 540 }]];
        }
        return [[{ used_this_month: 5, searches_count_this_month: 2, companies_found_this_month: 38 }]];
      }
      if (sql.includes("total_credits_all_time")) {
        return [[{ total_credits_all_time: clientId === "tenant-a" ? 145 : 5, total_logs: 1 }]];
      }
      if (sql.includes("ORDER BY created_at DESC")) {
        return [
          [
            {
              id: clientId === "tenant-a" ? 10 : 20,
              created_at: "2026-12-08T01:00:00.000Z",
              user_id: "usr-1",
              user_name: "Operador",
              provider: "serper",
              niche: clientId === "tenant-a" ? "Buffets" : "Clínicas",
              city: "Curitiba",
              state: "PR",
              requested_limit: 20,
              results_count: 18,
              credits_used: 1,
            },
          ],
        ];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: clientId === "tenant-a" ? 30 : 5 }]];
      }
      return [[]];
    });

    const usageA = await getAdminClientProspectingUsage({ clientId: "tenant-a", page: 1, pageSize: 10 });
    expect(usageA.monthlyLimit).toBe(100);
    expect(usageA.usedThisMonth).toBe(30);
    expect(usageA.remainingThisMonth).toBe(70);
    expect(usageA.estimatedCompaniesRemaining).toBe(1400);
    expect(usageA.searchesCountThisMonth).toBe(12);
    expect(usageA.companiesFoundThisMonth).toBe(540);
    expect(usageA.totalCreditsAllTime).toBe(145);
    expect(usageA.logs[0]?.niche).toBe("Buffets");

    const quotaB = await getProspectingQuotaStatus("tenant-b");
    expect(quotaB).toEqual({
      monthlyLimit: 25,
      usedThisMonth: 5,
      remainingThisMonth: 20,
      percentUsed: 20,
    });

    expect(queriedClientIds.every((id) => id === "tenant-a" || id === "tenant-b")).toBe(true);
  });

  it("pagina sequencialmente enviando num: 20 e expande por zonas geográficas com deduplicação até atingir o limit", async () => {
    const requestedBodies: Array<{ q: string; gl: string; hl: string; num: number; page: number }> = [];

    const makePlaces = (prefix: string, start: number, count: number) =>
      Array.from({ length: count }, (_, idx) => {
        const n = start + idx;
        return {
          cid: `${prefix}-${n}`,
          title: `Supermercado ${prefix} ${n}`,
          category: "Supermercado",
          phoneNumber: `(41) 99${String(n).padStart(7, "0")}`,
          website: "",
          address: `Rua ${prefix}, ${n} - Curitiba, PR`,
        };
      });

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      requestedBodies.push(body);

      // Query principal: retorna 10 itens nas páginas 1 e 2, e 0 na página 3 (simula teto do Google)
      if (body.q.includes(" em Curitiba")) {
        if (body.page === 1) return { ok: true, json: async () => ({ places: makePlaces("main", 1, 10) }) };
        if (body.page === 2) return { ok: true, json: async () => ({ places: makePlaces("main", 11, 10) }) };
        return { ok: true, json: async () => ({ places: [] }) };
      }

      // Expansão Centro: retorna 2 duplicados da principal + 10 novos
      if (body.q.includes("Centro")) {
        if (body.page === 1) {
          return {
            ok: true,
            json: async () => ({
              places: [
                ...makePlaces("main", 1, 2), // duplicados por cid
                ...makePlaces("centro", 21, 10),
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({ places: [] }) };
      }

      // Expansão Zona Norte: retorna 10 novos (atinge 40 -> para imediatamente)
      if (body.q.includes("Zona Norte")) {
        if (body.page === 1) {
          return {
            ok: true,
            json: async () => ({
              places: makePlaces("norte", 31, 10),
            }),
          };
        }
        return { ok: true, json: async () => ({ places: [] }) };
      }

      return { ok: true, json: async () => ({ places: [] }) };
    });
    globalThis.fetch = fetchMock as any;

    let insertedCredits: number | null = null;
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 100 }]];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: 0 }]];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[]];
      }
      if (sql.includes("INSERT INTO megadesk_crm_prospecting_usage_logs")) {
        insertedCredits = params?.[9] ?? null;
        return [{ insertId: 1 }];
      }
      return [[]];
    });

    const result = await searchBusinesses("tenant-expand", {
      niche: "supermercados",
      city: "Curitiba",
      state: "PR",
      limit: 40,
      websiteFilter: "all",
      onlyWithPhone: false,
    });

    expect(result.total).toBe(40);
    // Todos os requests enviaram num: 20, gl: "br", hl: "pt-br"
    expect(requestedBodies.every((b) => b.num === 20 && b.gl === "br" && b.hl === "pt-br")).toBe(true);
    // 3 chamadas na principal (pág 1, 2, 3 vazia) + 2 no Centro (pág 1, 2 vazia) + 1 na Zona Norte (atingiu 40!) = 6
    expect(requestedBodies).toHaveLength(6);
    expect(insertedCredits).toBe(6);
    // Confirmar que deduplicou os 2 duplicados do Centro
    const uniqueIds = new Set(result.items.map((i) => i.placeId));
    expect(uniqueIds.size).toBe(40);
  });

  it("sugere sinônimos via dicionário comercial (custo zero) e via fallback Gemini IA", async () => {
    const dictRes = await suggestNicheSynonyms("Mercado", "Curitiba");
    expect(dictRes.source).toBe("dictionary");
    expect(dictRes.suggestions).toContain("Supermercado");
    expect(dictRes.suggestions).toContain("Minimercado");
    expect(dictRes.suggestions.map((s) => s.toLowerCase())).not.toContain("mercado");

    const origGemini = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-gemini-key";
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n["Instalação de Energia Solar", "Energia Fotovoltaica", "Placas Solares", "Energia Solar"]\n```',
                },
              ],
            },
          },
        ],
      }),
    }) as any;

    try {
      const aiRes = await suggestNicheSynonyms("Energia Solar", "Curitiba");
      expect(aiRes.source).toBe("ai");
      expect(aiRes.suggestions).toEqual([
        "Instalação de Energia Solar",
        "Energia Fotovoltaica",
        "Placas Solares",
      ]);
    } finally {
      if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGemini;
    }
  });

  it("executa busca multi-termo com parada suave ao atingir maxCreditsPerSearch e calcula leadScore + matchedTerm", async () => {
    expect(parseSearchTerms("Mercado, Supermercado; mercado", ["Minimercado"])).toEqual([
      "Mercado",
      "Supermercado",
      "Minimercado",
    ]);

    expect(
      calculateLeadScore({
        phone: "5541999990000",
        website: "https://ex.com",
        rating: 4.5,
        userRatingCount: 25,
      })
    ).toBe(100);
    expect(
      calculateLeadScore({
        phone: "",
        website: "",
        rating: 3.8,
        userRatingCount: 4,
      })
    ).toBe(0);

    let callNum = 0;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init: any) => {
      callNum++;
      const body = JSON.parse(init.body);
      const isSuper = body.q.startsWith("Supermercado");
      const prefix = isSuper ? "super" : "merc";
      return {
        ok: true,
        json: async () => ({
          places: Array.from({ length: 10 }, (_, idx) => {
            const id = `${prefix}-c${callNum}-${idx}`;
            return {
              cid: id,
              title: `${isSuper ? "Super" : "Mercado"} ${callNum}-${idx}`,
              category: "Mercado",
              phoneNumber: `(41) 98${String(callNum * 100 + idx).padStart(7, "0")}`,
              website: idx % 2 === 0 ? "https://site.com.br" : "",
              address: `Rua ${callNum}, ${idx} - Curitiba, PR`,
              rating: idx % 2 === 0 ? 4.6 : 3.5,
              ratingCount: idx % 2 === 0 ? 45 : 3,
            };
          }),
        }),
      };
    }) as any;

    let loggedCredits: number | null = null;
    mockQuery.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("monthly_prospecting_limit")) {
        return [[{ monthly_prospecting_limit: 100 }]];
      }
      if (sql.includes("SUM(credits_used)")) {
        return [[{ used_credits: 10 }]];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        return [[]];
      }
      if (sql.includes("INSERT INTO megadesk_crm_prospecting_usage_logs")) {
        loggedCredits = params?.[9] ?? null;
        return [{ insertId: 1 }];
      }
      return [[]];
    });

    // Pede 200 empresas mas coloca teto de 3 créditos -> deve parar suavemente com 30 empresas e stopReason = "credit_cap_reached"
    const result = await searchBusinesses("tenant-cap", {
      niche: "Mercado",
      extraTerms: ["Supermercado"],
      city: "Curitiba",
      state: "PR",
      limit: 200,
      maxCreditsPerSearch: 3,
      websiteFilter: "all",
      onlyWithPhone: false,
    });

    expect(result.total).toBe(30);
    expect(result.meta).toEqual({
      creditsUsed: 3,
      searchedTerms: ["Mercado", "Supermercado"],
      stopReason: "credit_cap_reached",
      uniqueFound: 30,
    });
    expect(loggedCredits).toBe(3);
    expect(result.items[0]?.matchedTerm).toBe("Mercado");
    expect(result.items[0]?.leadScore).toBe(100);
    expect(result.items[1]?.leadScore).toBe(40);
  });
});

