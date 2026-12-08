import { describe, expect, it, vi } from "vitest";
import {
  executeDismissB2bProspect,
  executeQualifyB2bProspect,
  loadB2bProspectingContext,
} from "./prospecting-triage";

function createTriageFakePool(options: {
  tenantId: string;
  conversationId: string;
  leadId: string;
  companyName: string;
}) {
  const executed: Array<{ sql: string; values: unknown[] }> = [];
  const pool = {
    executed,
    async execute(sql: string, values: unknown[] = []) {
      executed.push({ sql, values });

      if (/FROM megadesk_domain_conversations c/i.test(sql)) {
        const [reqTenant, reqConv] = values;
        if (reqTenant !== options.tenantId || reqConv !== options.conversationId) {
          return [[], []] as any;
        }
        return [
          [
            {
              origin: "prospeccao_b2b",
              crmClientId: options.leadId,
              phone: "5541999998888",
              company: options.companyName,
              customerName: options.companyName,
            },
          ],
          [],
        ] as any;
      }

      if (/FROM megadesk_crm_clients/i.test(sql) && /SELECT crm_client_id/i.test(sql)) {
        const [reqTenant, reqLead] = values;
        if (reqTenant !== options.tenantId || reqLead !== options.leadId) {
          return [[], []] as any;
        }
        return [
          [
            {
              crmClientId: options.leadId,
              companyName: options.companyName,
              city: "Curitiba",
              state: "PR",
              tags: "origem:prospeccao_google, prospeccao:produtora_de_eventos, whatsapp:ativo, etapa:em_qualificacao",
              origin: "prospeccao_google",
            },
          ],
          [],
        ] as any;
      }

      if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) {
        return [
          [
            {
              leadId: options.leadId,
              companyName: options.companyName,
              messageText: "Bom dia! Vi a DM Eventos em Curitiba...",
            },
          ],
          [],
        ] as any;
      }

      if (/SELECT tags, observations, responsible_name/i.test(sql)) {
        return [
          [
            {
              tags: "origem:prospeccao_google, prospeccao:produtora_de_eventos, etapa:em_qualificacao",
              observations: "[Prospecção B2B • Google]",
              responsibleName: "",
            },
          ],
          [],
        ] as any;
      }

      if (/SELECT tags, observations\b/i.test(sql)) {
        return [
          [
            {
              tags: "origem:prospeccao_google, prospeccao:produtora_de_eventos, etapa:em_qualificacao",
              observations: "[Prospecção B2B • Google]",
            },
          ],
          [],
        ] as any;
      }

      if (/FROM megadesk_crm_stages s/i.test(sql)) {
        return [[{ stageId: 10, pipelineId: 1 }], []] as any;
      }

      if (/INSERT INTO megadesk_crm_opportunities/i.test(sql)) {
        return [{ insertId: 777, affectedRows: 1 }, []] as any;
      }

      return [{ affectedRows: 1 }, []] as any;
    },
  };
  return pool;
}

describe("Phase 3 — B2B Prospecting AI Triage", () => {
  it("qualify_b2b_prospect updates lead to Qualificado, creates opportunity & activity, and transfers to human", async () => {
    const pool = createTriageFakePool({
      tenantId: "tenant-1",
      conversationId: "conv-b2b-1",
      leadId: "lead-dm-1",
      companyName: "DM Eventos",
    });
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    const res = await executeQualifyB2bProspect(
      {
        tenantId: "tenant-1",
        conversationId: "conv-b2b-1",
        phone: "5541999998888",
        summary: "Orçamento para evento corporativo de 300 pessoas em 20/01 em Curitiba",
        estimatedValue: 18500,
        contactName: "Daniel",
      },
      { pool: pool as any, emitEvent }
    );

    expect(res.success).toBe(true);
    expect(res.leadId).toBe("lead-dm-1");
    expect(res.title).toContain("[Prospecção B2B] DM Eventos —");

    // Lead atualizado com etapa:qualificado e responsible_name
    const leadUpdate = pool.executed.find((q) =>
      /UPDATE megadesk_crm_clients/i.test(q.sql)
    );
    expect(leadUpdate).toBeDefined();
    expect(String(leadUpdate?.values[0])).toContain("etapa:qualificado");
    expect(leadUpdate?.values[1]).toBe("Daniel");
    expect(leadUpdate?.values[3]).toBe("tenant-1");

    // Oportunidade criada na etapa Qualificação
    const oppInsert = pool.executed.find((q) =>
      /INSERT INTO megadesk_crm_opportunities/i.test(q.sql)
    );
    expect(oppInsert).toBeDefined();
    expect(oppInsert?.values[1]).toBe("tenant-1");
    expect(oppInsert?.values[2]).toBe(1);
    expect(oppInsert?.values[3]).toBe(10);
    expect(oppInsert?.values[6]).toBe(1850000);

    // Atividade de retorno criada
    const actInsert = pool.executed.find((q) =>
      /INSERT INTO megadesk_crm_activities/i.test(q.sql)
    );
    expect(actInsert).toBeDefined();
    expect(actInsert?.values[1]).toBe("tenant-1");
    expect(actInsert?.values[2]).toBe(777);
    expect(actInsert?.values[3]).toBe("lead-dm-1");

    // Transbordo para humano (ia_active = 0 + bot_suspended_at)
    const convUpdate = pool.executed.find((q) =>
      /UPDATE megadesk_domain_conversations/i.test(q.sql)
    );
    expect(convUpdate?.sql).toContain("ia_active = 0");
    expect(convUpdate?.sql).toContain("DATE_ADD(NOW(), INTERVAL 24 HOUR)");
    expect(convUpdate?.values).toEqual(["tenant-1", "conv-b2b-1"]);

    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-1",
      "conversation:updated",
      expect.objectContaining({ conversationId: "conv-b2b-1", status: "open" })
    );
    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-1",
      "crm:opportunity.changed",
      expect.objectContaining({ crmClientId: "lead-dm-1" })
    );
  });

  it("dismiss_b2b_prospect marks lead as Descartado / Sem Interesse and disables AI without creating Funnel card", async () => {
    const pool = createTriageFakePool({
      tenantId: "tenant-1",
      conversationId: "conv-b2b-2",
      leadId: "lead-dm-2",
      companyName: "Eventos Sul",
    });
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    const res = await executeDismissB2bProspect(
      {
        tenantId: "tenant-1",
        conversationId: "conv-b2b-2",
        reason: "Já possui fornecedor fixo para 2027",
      },
      { pool: pool as any, emitEvent }
    );

    expect(res).toEqual({ success: true, leadId: "lead-dm-2" });

    const leadUpdate = pool.executed.find((q) =>
      /UPDATE megadesk_crm_clients/i.test(q.sql)
    );
    expect(leadUpdate).toBeDefined();
    expect(leadUpdate?.sql).toContain("status = 'inativo'");
    expect(String(leadUpdate?.values[0])).toContain("etapa:descartado");
    expect(String(leadUpdate?.values[0])).toContain("sem_demanda_atual");
    expect(String(leadUpdate?.values[1])).toContain("Já possui fornecedor fixo para 2027");

    // Nunca cria oportunidade nem atividade no Funil
    expect(
      pool.executed.some((q) => /INSERT INTO megadesk_crm_opportunities/i.test(q.sql))
    ).toBe(false);
    expect(
      pool.executed.some((q) => /INSERT INTO megadesk_crm_activities/i.test(q.sql))
    ).toBe(false);

    const convUpdate = pool.executed.find((q) =>
      /UPDATE megadesk_domain_conversations/i.test(q.sql)
    );
    expect(convUpdate?.sql).toContain("ia_active = 0");
    expect(convUpdate?.values).toEqual(["tenant-1", "conv-b2b-2"]);
  });

  it("enforces strict tenant isolation when loading B2B prospecting context", async () => {
    const pool = createTriageFakePool({
      tenantId: "tenant-alpha",
      conversationId: "conv-1",
      leadId: "lead-1",
      companyName: "Alpha Eventos",
    });

    const allowed = await loadB2bProspectingContext("tenant-alpha", "conv-1", pool as any);
    expect(allowed.isB2bProspecting).toBe(true);
    expect(allowed.companyName).toBe("Alpha Eventos");
    expect(allowed.niche).toBe("produtora de eventos");
    expect(allowed.cityState).toBe("Curitiba/PR");

    const crossTenant = await loadB2bProspectingContext("tenant-beta", "conv-1", pool as any);
    expect(crossTenant.isB2bProspecting).toBe(false);
    expect(crossTenant.leadId).toBeNull();
  });
});

