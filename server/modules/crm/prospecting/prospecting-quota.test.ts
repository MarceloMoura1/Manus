import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAdminClientProspectingUsage,
  getProspectingQuotaStatus,
  searchBusinesses,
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
        limit: 20,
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
      20,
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
});

