import { describe, it, expect, vi, beforeEach } from "vitest";
import * as db from "../../../db";
import * as repo from "./repository";
import { leadListInputSchema } from "./contracts";

vi.mock("../../../db", () => ({
  getPool: vi.fn(),
}));

vi.mock("../../../db-crm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../db-crm")>();
  return {
    ...actual,
    addCrmTimeline: vi.fn(),
  };
});

describe("MegaDesk CRM — Coortes (Novos vs Antigos), Paginação e KPIs de Leads", () => {
  const clientId = "tenant-leads-cohort-test";
  let queryMock: ReturnType<typeof vi.fn>;
  let executeMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    executeMock = vi.fn();
    vi.mocked(db.getPool).mockReturnValue({
      query: queryMock,
      execute: executeMock,
    } as any);
  });

  it("aceita cohort ('new' | 'old' | 'all') no contrato leadListInputSchema", () => {
    expect(leadListInputSchema.parse({ cohort: "new", page: 1, pageSize: 25 }).cohort).toBe("new");
    expect(leadListInputSchema.parse({ cohort: "old", page: 2, pageSize: 50 }).cohort).toBe("old");
    expect(leadListInputSchema.parse({ cohort: "all", page: 1, pageSize: 15 }).cohort).toBe("all");
  });

  it("filtra cohort 'new' (<=7 dias ou não qualificados) e aplica paginação real LIMIT/OFFSET", async () => {
    queryMock
      .mockResolvedValueOnce([[{ total: 42 }]])
      .mockResolvedValueOnce([
        [
          {
            crm_client_id: "lead-novo-1",
            client_id: clientId,
            customer_type: "company",
            company_name: "Transportadora Alfa",
            responsible_name: "Marcos",
            cpf_cnpj: null,
            phone: "5541999991111",
            whatsapp: "5541999991111",
            email: "contato@alfa.com",
            status: "lead",
            origin: "prospeccao_google",
            internal_responsible: "",
            tags: "origem:prospeccao_google, etapa:novo",
            observations: "",
            address: "",
            city: "Curitiba",
            state: "PR",
            contacts_json: "[]",
            created_at: new Date(),
            updated_at: new Date(),
            open_opp_count: 0,
          },
        ],
      ]);

    const res = await repo.listLeads(clientId, {
      cohort: "new",
      status: "all",
      page: 2,
      pageSize: 25,
    });

    expect(res.total).toBe(42);
    expect(res.totalCount).toBe(42);
    expect(res.page).toBe(2);
    expect(res.pageSize).toBe(25);
    expect(res.totalPages).toBe(2);
    expect(res.leads).toHaveLength(1);
    expect(res.leads[0].companyName).toBe("Transportadora Alfa");

    const countSql = String(queryMock.mock.calls[0][0]);
    const listSql = String(queryMock.mock.calls[1][0]);

    expect(countSql).toContain("DATE_SUB(NOW(), INTERVAL 7 DAY)");
    expect(countSql).not.toContain("NOT (\n  (");
    expect(listSql).toContain("ORDER BY created_at DESC, updated_at DESC");
    expect(listSql).toContain("LIMIT 25 OFFSET 25");
  });

  it("filtra cohort 'old' usando negação explícita da coorte nova e ordenação newest-first", async () => {
    queryMock
      .mockResolvedValueOnce([[{ total: 10 }]])
      .mockResolvedValueOnce([[]]);

    const res = await repo.listLeads(clientId, {
      cohort: "old",
      status: "all",
      page: 1,
      pageSize: 15,
    });

    expect(res.total).toBe(10);
    expect(res.totalCount).toBe(10);
    expect(res.totalPages).toBe(1);

    const countSql = String(queryMock.mock.calls[0][0]);
    expect(countSql).toContain("NOT ((");
    expect(countSql).toContain("DATE_SUB(NOW(), INTERVAL 7 DAY)");
  });

  it("retorna contadores de coorte e KPIs no getLeadsSummary", async () => {
    executeMock.mockResolvedValueOnce([
      [
        {
          total: 50,
          activeLeads: 35,
          convertedLeads: 10,
          inactiveLeads: 5,
          cancelledLeads: 0,
          newLeadsCohortCount: 30,
          oldLeadsCohortCount: 20,
          recent7DaysCount: 18,
          inQualificationCount: 9,
          qualifiedCount: 7,
        },
      ],
    ]);

    const summary = await repo.getLeadsSummary(clientId);

    expect(summary).toEqual({
      total: 50,
      activeLeads: 35,
      convertedLeads: 10,
      inactiveLeads: 5,
      cancelledLeads: 0,
      newLeadsCohortCount: 30,
      oldLeadsCohortCount: 20,
      recent7DaysCount: 18,
      inQualificationCount: 9,
      qualifiedCount: 7,
    });
  });
});

