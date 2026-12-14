import { beforeEach, describe, expect, it, vi } from "vitest";
import * as dbMod from "../../db";
import {
  createCrmClient,
  findDuplicateCrmClient,
  getCrmClientLifecycleCounts,
  listCrmClients,
} from "../../db-crm";
import { convertLeadToClient, deleteLead } from "./leads/repository";
import { executeHermesCrmAction } from "../../hermes-crm-actions";
import {
  ensurePipelineQualificationOpportunity,
  isCommercialQualificationReason,
} from "./prospecting/prospecting-triage";

vi.mock("../../db", () => ({
  getPool: vi.fn(),
  getDb: vi.fn(() => ({})),
  getLazyDb: vi.fn(() => ({})),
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

    const executeMock = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: executeMock,
    } as any);

    const result = await createCrmClient("tenant-fayers", {
      customerType: "person",
      companyName: "Bryan",
      phone: "41988159462",
      address: "Rua XV, 100",
      city: "Curitiba",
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
    expect(sqlStr).toContain("`updated_at` = NOW()");
    expect(sqlStr).toContain("`lifecycle_changed_at` = NOW()");
    // Nunca enviar ISO-8601 com 'T'/'Z' nem objeto Date bruto para coluna TIMESTAMP do MySQL 8.0
    for (const param of params) {
      expect(param instanceof Date).toBe(false);
      if (typeof param === "string") {
        expect(param).not.toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      }
    }
    expect(params).toContain("active");
    expect(params).toContain("ativo");
    expect(params).toContain("Bryan");
    expect(params).toContain("Rua XV, 100");
    expect(params).toContain("Curitiba");
    expect(params).toContain("crm-archived-1");
    expect(params).toContain("tenant-fayers");
    // Revincula contato e conversas abertas do mesmo telefone que ficaram com crm_client_id NULL
    const executeSqls = executeMock.mock.calls.map(([s]) => String(s));
    expect(executeSqls.some((s) => s.includes("UPDATE megadesk_conversation_contacts"))).toBe(true);
    expect(executeSqls.some((s) => s.includes("UPDATE megadesk_domain_conversations"))).toBe(true);
  });

  it("impede que deleteLead em CRM > Leads arquive ou exclua um Cliente Ativo", async () => {
    const conn = {
      beginTransaction: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      rollback: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
      execute: vi.fn().mockResolvedValueOnce([
        [{ crm_client_id: "crm-marcelo", status: "ativo", lifecycle_state: "active" }],
      ]),
    };
    vi.mocked(dbMod.getPool).mockReturnValue({
      getConnection: vi.fn().mockResolvedValue(conn),
      query: vi.fn(),
      execute: vi.fn(),
    } as any);

    await expect(deleteLead("tenant-jc", "crm-marcelo")).rejects.toThrow(
      /Cliente Ativo em CRM > Clientes/i
    );
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.execute).toHaveBeenCalledTimes(1);
  });

  it("listCrmClients busca por nome, telefone formatado (+55/máscara) e whatsapp sem excluir clientes com histórico B2B", async () => {
    const queryMock = vi.fn().mockResolvedValue([[], []]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    await listCrmClients("tenant-jc", "+55 (41) 99548-4515", "active");

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [qArg, params] = queryMock.mock.calls[0];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("`megadesk_crm_clients`.`lifecycle_state` = ?");
    expect(sqlStr).toContain("`megadesk_crm_clients`.`status` <> ?");
    expect(sqlStr).toContain("`megadesk_crm_clients`.`whatsapp` like ?");
    expect(params).toContain("tenant-jc");
    expect(params).toContain("active");
    expect(params).toContain("lead");
    expect(params).toContain("%5541995484515%");
    expect(params).toContain("%554195484515%");
  });

  it("exclui estritamente leads e leads descartados de prospecção de listCrmClients e getCrmClientLifecycleCounts", async () => {
    const queryMock = vi.fn().mockResolvedValue([[], []]);
    const executeMock = vi.fn().mockResolvedValueOnce([
      [{ activeCount: 1, inactiveCount: 0, archivedCount: 0 }],
    ]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: executeMock,
    } as any);

    await listCrmClients("tenant-jc", undefined, "all");
    const [qArg, params] = queryMock.mock.calls[0];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("`megadesk_crm_clients`.`status` <> ?");
    expect(sqlStr).toContain("origem:prospeccao_google");
    expect(sqlStr).toContain("sem_demanda_atual");
    expect(params).toContain("lead");

    const counts = await getCrmClientLifecycleCounts("tenant-jc");
    const countSql = String(executeMock.mock.calls[0][0]);
    expect(countSql).toContain("AND status <> 'lead'");
    expect(countSql).toContain("origem:prospeccao_google");
    expect(counts.active).toBe(1);
  });

  it("Assistente IA (CREATE_CLIENT) cadastra cliente diretamente com status='ativo' e lifecycleState='active'", async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([[]])
      .mockResolvedValue([{ affectedRows: 1, insertId: 1 }, []]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    const res = await executeHermesCrmAction({
      tenantId: "tenant-jc",
      userId: "user-1",
      userName: "Marcelo",
      role: "admin",
      action: {
        actionType: "CREATE_CLIENT",
        args: {
          name: "Cliente via Assistente IA",
          phone: "41999887766",
          document: "",
          email: "ia@cliente.com",
          notes: "Cadastro explícito via Hermes",
        },
      },
    });

    expect(res.success).toBe(true);
    const [qArg, params] = queryMock.mock.calls[1];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("insert into `megadesk_crm_clients`");
    expect(params).toContain("Cliente via Assistente IA");
    expect(params).toContain("ativo");
    expect(params).toContain("active");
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

  it("promove lead existente para carteira de clientes mesmo quando status informado é 'inadimplente' (não deixa oculto como 'lead')", async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([
        [
          {
            crmClientId: "crm-lead-hidden-1",
            companyName: "Empresa Prospectada",
            cpfCnpj: null,
            phone: "5541998887766",
            whatsapp: "5541998887766",
            email: null,
            status: "lead",
            lifecycleState: "active",
          },
        ],
      ])
      .mockResolvedValue([{ affectedRows: 1 }, []]);

    const executeMock = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: executeMock,
    } as any);

    const res = await createCrmClient("tenant-jc-boxtruss", {
      customerType: "company",
      companyName: "Empresa Prospectada",
      phone: "41998887766",
      status: "inadimplente",
      origin: "outro",
    });

    expect(res.crmClientId).toBe("crm-lead-hidden-1");
    expect(res.deduplicated).toBe(false);
    expect(res.promotedFromLead).toBe(true);
    const [qArg, params] = queryMock.mock.calls[1];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("update `megadesk_crm_clients` set");
    expect(params).toContain("inadimplente");
    expect(params).toContain("active");
  });

  it("promove lead existente para status 'ativo' ao cadastrar cliente com mesmo WhatsApp na página Clientes sem duplicar", async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([
        [
          {
            crmClientId: "crm-lead-jessica-1",
            companyName: "Jéssica - IM Assessoria de Eventos",
            cpfCnpj: null,
            phone: "5541999725911",
            whatsapp: "5541999725911",
            email: "imfestasparatodos@gmail.com",
            status: "lead",
            lifecycleState: "active",
          },
        ],
      ])
      .mockResolvedValue([{ affectedRows: 1 }, []]);

    const executeMock = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: executeMock,
    } as any);

    const res = await createCrmClient("cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0", {
      customerType: "company",
      companyName: "Jéssica - IM Assessoria de Eventos",
      responsibleName: "Jéssica",
      phone: "(41) 99972-5911",
      email: "imfestasparatodos@gmail.com",
      status: "ativo",
      origin: "whatsapp",
    });

    expect(res.crmClientId).toBe("crm-lead-jessica-1");
    expect(res.deduplicated).toBe(false);
    expect(res.promotedFromLead).toBe(true);
    expect(queryMock).toHaveBeenCalledTimes(2);
    const [qArg, params] = queryMock.mock.calls[1];
    const sqlStr = typeof qArg === "string" ? qArg : String(qArg?.sql || "");
    expect(sqlStr).toContain("update `megadesk_crm_clients` set");
    expect(sqlStr).not.toContain("insert into");
    expect(params).toContain("ativo");
    expect(params).toContain("active");
    expect(params).toContain("whatsapp");
    expect(params).toContain("cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0");
  });

  it("findDuplicateCrmClient com walletOnly ignora leads e leads descartados para não bloquear cadastro manual em CRM > Clientes", async () => {
    const queryMock = vi.fn().mockResolvedValueOnce([[]]);
    vi.mocked(dbMod.getPool).mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    const dup = await findDuplicateCrmClient(
      "tenant-fayers",
      { phone: "41995595091" },
      undefined,
      { walletOnly: true }
    );

    expect(dup).toBeNull();
    const sqlStr = String(queryMock.mock.calls[0][0]);
    expect(sqlStr).toContain("status <> 'lead'");
    expect(sqlStr).toContain("sem_demanda_atual");
  });

  it("convertLeadToClient promove lead descartado (status='inativo', ex.: Seven Publications) para Cliente Ativo limpando tags de descarte", async () => {
    const connExecute = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT crm_client_id, company_name, status, tags")) {
        return [[{
          crm_client_id: "crm-seven-1",
          company_name: "Seven Publications Company Ltda.",
          status: "inativo",
          tags: "origem:prospeccao_google, etapa:descartado, sem_demanda_atual",
        }]];
      }
      if (sql.includes("UPDATE megadesk_crm_clients")) {
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 1 }];
    });
    const fakeConn = {
      beginTransaction: vi.fn(),
      commit: vi.fn(),
      rollback: vi.fn(),
      release: vi.fn(),
      execute: connExecute,
    };
    vi.mocked(dbMod.getPool).mockReturnValue({
      getConnection: vi.fn().mockResolvedValue(fakeConn),
    } as any);

    const converted = await convertLeadToClient(
      "tenant-fayers",
      {
        crmClientId: "crm-seven-1",
        companyName: "Seven Publications Company Ltda.",
        customerType: "company",
        responsibleName: "Carlos",
        phone: "(41) 99559-5091",
        email: "contato@seven.com.br",
        city: "Curitiba",
        state: "PR",
      },
      "Marcelo"
    );

    expect(converted.crmClientId).toBe("crm-seven-1");
    expect(converted.companyName).toBe("Seven Publications Company Ltda.");
    const updateCall = connExecute.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE megadesk_crm_clients")
    );
    expect(updateCall).toBeDefined();
    expect(String(updateCall![0])).toContain("status = 'ativo'");
    expect(String(updateCall![0])).toContain("status IN ('lead', 'inativo')");
    const updateParams = updateCall![1] as unknown[];
    expect(updateParams[0]).toBe("origem:prospeccao_google");
    expect(updateParams).toContain("5541995595091");
    expect(updateParams).toContain("Curitiba");
    expect(updateParams).toContain("PR");
  });

  it("ensurePipelineQualificationOpportunity cria pipeline/Qualificação e card isolados por client_id para qualquer tenant sem duplicar aberto", async () => {
    const emitted: Array<{ tenantId: string; event: string; payload: Record<string, unknown> }> = [];
    const executeMock = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes("FROM megadesk_crm_stages")) {
        return [[]]; // Tenant novo sem funil ainda
      }
      if (sql.includes("INSERT INTO megadesk_crm_pipelines")) {
        return [{ insertId: 50 }];
      }
      if (sql.includes("INSERT INTO megadesk_crm_stages")) {
        return [{ insertId: 501 }];
      }
      if (sql.includes("FROM megadesk_crm_opportunities")) {
        return [[]]; // Sem oportunidade aberta
      }
      if (sql.includes("INSERT INTO megadesk_crm_opportunities")) {
        return [{ insertId: 9001 }];
      }
      return [{ affectedRows: 1 }];
    });

    const created = await ensurePipelineQualificationOpportunity(
      {
        tenantId: "tenant-qualquer-novo",
        conversationId: "conv-abc",
        crmClientId: "crm-lead-1",
        title: "Empresa XYZ — Pedido de orçamento",
        summary: "Precisa de orçamento para 20 unidades",
      },
      {
        pool: { execute: executeMock } as any,
        emitEvent: async (tenantId, event, payload) => {
          emitted.push({ tenantId, event, payload });
        },
      }
    );

    expect(created.alreadyExisted).toBe(false);
    expect(created.stageId).toBe(501);
    expect(emitted.some((e) => e.tenantId === "tenant-qualquer-novo" && e.event === "crm:pipeline_updated")).toBe(true);
    expect(emitted.some((e) => e.tenantId === "tenant-qualquer-novo" && e.event === "crm:leads_updated")).toBe(true);
    expect(isCommercialQualificationReason("Cliente pediu orçamento de locação")).toBe(true);
    expect(isCommercialQualificationReason("Quero cancelar boleto antigo")).toBe(false);
  });
});
