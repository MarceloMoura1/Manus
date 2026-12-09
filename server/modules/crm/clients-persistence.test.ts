import { beforeEach, describe, expect, it, vi } from "vitest";
import * as dbMod from "../../db";
import {
  createCrmClient,
  findDuplicateCrmClient,
  getCrmClientLifecycleCounts,
} from "../../db-crm";

vi.mock("../../db", () => ({
  getPool: vi.fn(),
}));

describe("MegaDesk CRM — Persistência, Restauração e Contagem de Clientes (db-crm)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cria cliente ativo com lifecycleState='active' isolado por clientId", async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([[]])
      .mockResolvedValue([{ affectedRows: 1, insertId: 1 }, []]);

    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    const created = await createCrmClient("tenant-fayers", {
      customerType: "company",
      companyName: "Cliente Novo LTDA",
      phone: "41999998888",
      status: "ativo",
      origin: "outro",
    });

    expect(created.deduplicated).toBe(false);
    expect(created.crmClientId).toMatch(/^crm-/);
    expect(queryMock).toHaveBeenCalledTimes(2);
    const [qArg, params] = queryMock.mock.calls[1];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("insert into `megadesk_crm_clients`");
    expect(params).toContain("tenant-fayers");
    expect(params).toContain("Cliente Novo LTDA");
    expect(params).toContain("ativo");
    expect(params).toContain("active");
  });

  it("restaura automaticamente registro arquivado ao recadastrar cliente com mesmo telefone/CPF", async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([
        [
          {
            crmClientId: "crm-archived-1",
            companyName: "Bryan Antigo",
            cpfCnpj: null,
            phone: "5541988159462",
            whatsapp: "5541988159462",
            email: null,
            status: "inativo",
            lifecycleState: "archived",
          },
        ],
      ])
      .mockResolvedValue([{ affectedRows: 1 }, []]);

    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    const result = await createCrmClient("tenant-fayers", {
      customerType: "person",
      companyName: "Bryan",
      phone: "41988159462",
      status: "ativo",
      origin: "outro",
    });

    expect(result.crmClientId).toBe("crm-archived-1");
    expect(result.deduplicated).toBe(false);
    expect(queryMock).toHaveBeenCalledTimes(2);
    const [qArg, params] = queryMock.mock.calls[1];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("update `megadesk_crm_clients` set");
    expect(sqlStr).toContain("`lifecycle_state` = ?");
    expect(params).toContain("active");
    expect(params).toContain("ativo");
    expect(params).toContain("Bryan");
    expect(params).toContain("crm-archived-1");
    expect(params).toContain("tenant-fayers");
  });

  it("filtra arquivados por padrão em findDuplicateCrmClient e inclui apenas quando includeArchived=true", async () => {
    const queryMock = vi.fn().mockResolvedValue([[]]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    await findDuplicateCrmClient("tenant-a", { phone: "41999998888" });
    expect(String(queryMock.mock.calls[0][0])).toContain("lifecycle_state <> 'archived'");

    await findDuplicateCrmClient("tenant-a", { phone: "41999998888" }, undefined, {
      includeArchived: true,
    });
    expect(String(queryMock.mock.calls[1][0])).not.toContain("lifecycle_state <> 'archived'");
  });

  it("retorna contagens isoladas por tenant em getCrmClientLifecycleCounts", async () => {
    const executeMock = vi.fn().mockResolvedValueOnce([
      [{ activeCount: 10, inactiveCount: 2, archivedCount: 1 }],
    ]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      execute: executeMock,
      query: vi.fn(),
    } as any);

    const counts = await getCrmClientLifecycleCounts("tenant-fayers");

    expect(executeMock).toHaveBeenCalledWith(
      expect.stringContaining("WHERE client_id = ?"),
      ["tenant-fayers"]
    );
    expect(counts).toEqual({
      active: 10,
      inactive: 2,
      archived: 1,
      all: 12,
    });
  });
});
