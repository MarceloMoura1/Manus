import { beforeEach, describe, expect, it, vi } from "vitest";
import { classifyFromConversation } from "./service";

const mockQuery = vi.fn();
const mockExecute = vi.fn();

vi.mock("../../../db", () => ({
  getPool: () => ({
    query: mockQuery,
    execute: mockExecute,
  }),
}));

const mockEnsureDefaultPipeline = vi.fn();
vi.mock("../pipeline/repository", () => ({
  ensureDefaultPipeline: (...args: unknown[]) => mockEnsureDefaultPipeline(...args),
}));

const mockCreateLead = vi.fn();
vi.mock("../leads/repository", () => ({
  createLead: (...args: unknown[]) => mockCreateLead(...args),
}));

const mockCreateOpportunity = vi.fn();
const mockGetOpportunityByPublicId = vi.fn();
vi.mock("./repository", () => ({
  createOpportunity: (...args: unknown[]) => mockCreateOpportunity(...args),
  getOpportunityByPublicId: (...args: unknown[]) => mockGetOpportunityByPublicId(...args),
}));

describe("classifyFromConversation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reaproveita oportunidade aberta existente sem duplicar e respeita client_id", async () => {
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM megadesk_domain_conversations")) {
        expect(params).toEqual(["tenant-1", "conv-1"]);
        return [[{
          conversation_id: "conv-1",
          crm_client_id: "crm-1",
          customer_name: "Maria",
          company: "Empresa Teste",
          phone: "5541999991111",
        }]];
      }
      if (sql.includes("FROM megadesk_crm_clients")) {
        expect(params).toEqual(["tenant-1", "crm-1"]);
        return [[{ crm_client_id: "crm-1", status: "lead" }]];
      }
      if (sql.includes("FROM megadesk_crm_opportunities")) {
        expect(params).toEqual(["tenant-1", "crm-1"]);
        return [[{ public_id: "opp-existing-1" }]];
      }
      return [[]];
    });
    mockExecute.mockResolvedValue([{ affectedRows: 1 }]);
    mockGetOpportunityByPublicId.mockResolvedValue({
      publicId: "opp-existing-1",
      pipelinePublicId: "pipe-1",
      stagePublicId: "stage-1",
      crmClientId: "crm-1",
      companyName: "Empresa Teste",
      customerStatus: "lead",
      stageName: "Qualificação",
      stageColor: "#3B82F6",
      title: "Empresa Teste",
      valueCents: 0,
      currency: "BRL",
      expectedCloseDate: null,
      status: "open",
      lossReason: null,
      internalResponsible: "Operador",
      observations: null,
      wonAt: null,
      lostAt: null,
      closedAt: null,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });

    const res = await classifyFromConversation(
      "tenant-1",
      { conversationId: "conv-1" },
      "Operador"
    );

    expect(res.alreadyExisted).toBe(true);
    expect(res.crmClientId).toBe("crm-1");
    expect(res.opportunity.publicId).toBe("opp-existing-1");
    expect(mockCreateOpportunity).not.toHaveBeenCalled();
    expect(mockCreateLead).not.toHaveBeenCalled();
  });

  it("cria lead e oportunidade na etapa Qualificação quando conversa ainda não possui vínculo", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM megadesk_domain_conversations")) {
        return [[{
          conversation_id: "conv-2",
          crm_client_id: null,
          customer_name: "João",
          company: null,
          phone: "5541988887777",
        }]];
      }
      if (sql.includes("FROM megadesk_crm_opportunities")) {
        return [[]];
      }
      return [[]];
    });
    mockExecute.mockResolvedValue([{ affectedRows: 1 }]);
    mockCreateLead.mockResolvedValue({ crmClientId: "crm-new-2" });
    mockEnsureDefaultPipeline.mockResolvedValue({
      publicId: "pipe-default",
      stages: [
        { publicId: "stage-novo", name: "Novo" },
        { publicId: "stage-qual", name: "Qualificação" },
      ],
    });
    mockCreateOpportunity.mockResolvedValue({
      publicId: "opp-new-2",
      pipelinePublicId: "pipe-default",
      stagePublicId: "stage-qual",
      crmClientId: "crm-new-2",
      companyName: "João",
      customerStatus: "lead",
      stageName: "Qualificação",
      stageColor: "#3B82F6",
      title: "João",
      valueCents: 0,
      currency: "BRL",
      expectedCloseDate: null,
      status: "open",
      lossReason: null,
      internalResponsible: "Operador",
      observations: null,
      wonAt: null,
      lostAt: null,
      closedAt: null,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });

    const res = await classifyFromConversation(
      "tenant-1",
      { conversationId: "conv-2" },
      "Operador"
    );

    expect(res.alreadyExisted).toBe(false);
    expect(res.crmClientId).toBe("crm-new-2");
    expect(res.opportunity.publicId).toBe("opp-new-2");
    expect(mockCreateLead).toHaveBeenCalledTimes(1);
    expect(mockCreateLead).toHaveBeenCalledWith(
      "tenant-1",
      expect.objectContaining({
        companyName: "João",
        tags: "atendimento, etapa:qualificado",
      }),
      "Operador"
    );
    // Garante que nunca tenta atualizar coluna inexistente lead_stage em megadesk_crm_clients
    const executedSqls = mockExecute.mock.calls.map((c) => String(c[0] ?? ""));
    expect(executedSqls.some((s) => s.includes("lead_stage"))).toBe(false);
    expect(mockCreateOpportunity).toHaveBeenCalledWith(
      "tenant-1",
      expect.objectContaining({
        pipelinePublicId: "pipe-default",
        stagePublicId: "stage-qual",
        crmClientId: "crm-new-2",
        title: "João",
      }),
      "Operador"
    );
  });
});

