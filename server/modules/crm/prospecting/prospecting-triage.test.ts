import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_B2B_HANDOFF_MESSAGE,
  executeDismissB2bProspect,
  executeQualifyB2bProspect,
  executeRecordB2bInterestProgress,
  formatB2bHandoffMessage,
  loadB2bProspectingContext,
} from "./prospecting-triage";
import { extractCityAndStateFromAddress } from "./service";

const mockGenerateText = vi.fn();
let mockActivePoolExecute: ((sql: string, values?: unknown[]) => Promise<any>) | null = null;
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: (...args: any[]) => mockGenerateText(...args),
  };
});

vi.mock("../../bot/bot-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../bot/bot-runtime")>();
  return {
    ...actual,
    checkBotEligibility: vi.fn().mockResolvedValue({ eligible: true, reason: "ok" }),
    deliverBotMessage: vi.fn().mockResolvedValue(undefined),
    transferConversationToHuman: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../../../db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../db")>();
  return {
    ...actual,
    getPool: () => ({
      execute: (sql: string, values?: unknown[]) =>
        mockActivePoolExecute ? mockActivePoolExecute(sql, values) : Promise.resolve([[], []]),
      query: (sql: string, values?: unknown[]) =>
        mockActivePoolExecute ? mockActivePoolExecute(sql, values) : Promise.resolve([[], []]),
    }),
  };
});

vi.mock("../../../gemini-client", () => ({
  getClientGeminiToken: vi.fn().mockResolvedValue("test-gemini-token"),
}));

vi.mock("../../ai-usage/ai-usage.service", () => ({
  checkTenantAiQuota: vi.fn().mockResolvedValue({ allowed: true }),
  recordAiTokenUsage: vi.fn().mockResolvedValue(undefined),
  recordGeminiUsage: vi.fn().mockResolvedValue(undefined),
}));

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

      if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
        return [
          [
            {
              companyPresentation: "Somos a FaYerS, distribuidora de insumos B2B.",
              outreachObjective: "Falar com setor de Compras para cotação semanal.",
              toneAndRules: "Consultivo e objetivo.",
              qualificationCriteria: "Nome do comprador e interesse em cotação.",
              handoffMessage:
                "Show, {contato}! Já passei os detalhes da {empresa} para nosso consultor montar seu orçamento agora mesmo.",
            },
          ],
          [],
        ] as any;
      }

      if (/SELECT id, public_id AS publicId, title, observations\s+FROM megadesk_crm_opportunities/i.test(sql)) {
        return [[], []] as any;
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
    expect(convUpdate?.values).toEqual(["lead-dm-1", "tenant-1", "conv-b2b-1"]);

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
    expect(leadUpdate?.sql).toContain("CASE WHEN status = 'ativo' THEN 'ativo' ELSE 'inativo' END");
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
    expect(crossTenant.aiProfile).toBeNull();
  });

  it("carrega aiProfile em loadB2bProspectingContext e injeta perfil + diretriz de menu URA no prompt do Gemini", async () => {
    const triagePool = createTriageFakePool({
      tenantId: "tenant-fayers",
      conversationId: "conv-ura-1",
      leadId: "lead-ura-1",
      companyName: "Supermercado Central",
    });

    const ctx = await loadB2bProspectingContext("tenant-fayers", "conv-ura-1", triagePool as any);
    expect(ctx.aiProfile).toMatchObject({
      companyPresentation: "Somos a FaYerS, distribuidora de insumos B2B.",
      outreachObjective: "Falar com setor de Compras para cotação semanal.",
      toneAndRules: "Consultivo e objetivo.",
      qualificationCriteria: "Nome do comprador e interesse em cotação.",
      handoffMessage:
        "Show, {contato}! Já passei os detalhes da {empresa} para nosso consultor montar seu orçamento agora mesmo.",
    });

    // Extração de cidade a partir do endereço Google Maps evita fallback genérico
    expect(
      extractCityAndStateFromAddress("Av. Sete de Setembro, 1000 - Batel, Curitiba - PR, 80250-210, Brasil", "", "")
    ).toEqual({ city: "Curitiba", state: "PR" });

    // Verifica injeção no system prompt de processCognitiveBotMessage
    const origGemini = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";
    mockGenerateText.mockResolvedValueOnce({ text: "1" });

    const botPool = {
      async execute(sql: string, values: unknown[] = []) {
        if (/FROM megadesk_domain_clients/i.test(sql)) {
          return [[{ niche_profile: "personalizado", enabled_modules: null }], []] as any;
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_whatsapp_config/i.test(sql)) {
          return [[{ bot_strict_literal_mode: 0 }], []] as any;
        }
        if (/FROM megadesk_company_settings/i.test(sql)) {
          return [[{ company_name: "FaYerS", bot_personality_prompt: "" }], []] as any;
        }
        return triagePool.execute(sql, values);
      },
      async query(sql: string, values: unknown[] = []) {
        return this.execute(sql, values);
      },
    };

    mockActivePoolExecute = (sql, values) => botPool.execute(sql, values);
    try {
      const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
      const { deliverBotMessage } = await import("../../bot/bot-runtime");

      const outcome = await processCognitiveBotMessage({
        tenantId: "tenant-fayers",
        conversationId: "conv-ura-1",
        phone: "5541999998888",
        text: "Bem-vindo!\n\n[Opções do Menu Recebido]\n1. Compras — Novos fornecedores\n2. Financeiro",
        isB2bProspecting: true,
      });

      expect(outcome.replied).toBe(true);
      expect(mockGenerateText).toHaveBeenCalledTimes(1);
      const callArgs = mockGenerateText.mock.calls[0][0];
      expect(callArgs.system).toContain("Somos a FaYerS, distribuidora de insumos B2B.");
      expect(callArgs.system).toContain("Falar com setor de Compras para cotação semanal.");
      expect(callArgs.system).toContain("NAVEGAÇÃO EM MENUS AUTOMÁTICOS");
      expect(callArgs.system).toContain("[Opções do Menu Recebido]");
      expect(deliverBotMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: "tenant-fayers",
          conversationId: "conv-ura-1",
          text: "1",
        })
      );
    } finally {
      mockActivePoolExecute = null;
      if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGemini;
    }
  });

  it("emite eventos Socket.IO crm:pipeline_updated e crm:leads_updated ao qualificar, descartar e registrar progresso", async () => {
    const fakePool = createTriageFakePool({
      tenantId: "tenant-live-1",
      conversationId: "conv-live-1",
      leadId: "lead-live-1",
      companyName: "Cliente B2B Live Ltda",
    });
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    await executeRecordB2bInterestProgress(
      {
        tenantId: "tenant-live-1",
        conversationId: "conv-live-1",
        summary: "Pediu catálogo e informou volume de compra",
      },
      { pool: fakePool as any, emitEvent }
    );

    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-live-1",
      "crm:leads_updated",
      expect.objectContaining({
        clientId: "tenant-live-1",
        leadId: "lead-live-1",
        action: "progress",
      })
    );
    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-live-1",
      "crm:pipeline_updated",
      expect.objectContaining({
        clientId: "tenant-live-1",
        action: "progress",
      })
    );

    emitEvent.mockClear();

    await executeQualifyB2bProspect(
      {
        tenantId: "tenant-live-1",
        conversationId: "conv-live-1",
        phone: "5541999998888",
        summary: "Orçamento de 12 tendas para feira em Curitiba",
        estimatedValue: 3500,
      },
      { pool: fakePool as any, emitEvent }
    );

    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-live-1",
      "crm:pipeline_updated",
      expect.objectContaining({
        clientId: "tenant-live-1",
        action: "qualified",
      })
    );
    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-live-1",
      "crm:leads_updated",
      expect.objectContaining({
        clientId: "tenant-live-1",
        leadId: "lead-live-1",
        action: "qualified",
      })
    );

    emitEvent.mockClear();

    await executeDismissB2bProspect(
      {
        tenantId: "tenant-live-1",
        conversationId: "conv-live-1",
        reason: "Já possui fornecedor fixo",
      },
      { pool: fakePool as any, emitEvent }
    );

    expect(emitEvent).toHaveBeenCalledWith(
      "tenant-live-1",
      "crm:leads_updated",
      expect.objectContaining({
        clientId: "tenant-live-1",
        leadId: "lead-live-1",
        action: "dismissed",
      })
    );
  });

  it("usa mensagem customizada de encaminhamento, cria card em Qualificação + histórico e move conversa para atendimento humano", async () => {
    expect(
      formatB2bHandoffMessage(
        "Show, {contato}! Já passei os detalhes da {empresa} para nosso consultor.",
        { empresa: "JC Unifilas", contato: "Cris" }
      )
    ).toBe("Show, Cris! Já passei os detalhes da JC Unifilas para nosso consultor.");
    expect(formatB2bHandoffMessage("")).toBeNull();
    expect(formatB2bHandoffMessage(null)).toBeNull();

    const triagePool = createTriageFakePool({
      tenantId: "tenant-fayers",
      conversationId: "conv-b2b-handoff",
      leadId: "lead-jc-1",
      companyName: "JC Unifilas",
    });

    const origGemini = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";

    // Simula a IA acionando qualify_b2b_prospect com os dados coletados
    mockGenerateText.mockImplementationOnce(async (args: any) => {
      await args.tools.qualify_b2b_prospect.execute({
        summary: "Locação de 15 organizadores de fila para evento em 15/12 em Curitiba",
        estimatedValue: 1800,
        contactName: "Cris",
      });
      return { text: "Texto genérico que deve ser substituído pela mensagem configurada" };
    });

    const botPool = {
      async execute(sql: string, values: unknown[] = []) {
        if (/FROM megadesk_domain_clients/i.test(sql)) {
          return [[{ niche_profile: "personalizado", enabled_modules: null }], []] as any;
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_whatsapp_config/i.test(sql)) {
          return [[{ bot_strict_literal_mode: 0 }], []] as any;
        }
        if (/FROM megadesk_company_settings/i.test(sql)) {
          return [[{ company_name: "FaYerS", bot_personality_prompt: "" }], []] as any;
        }
        return triagePool.execute(sql, values);
      },
      async query(sql: string, values: unknown[] = []) {
        return this.execute(sql, values);
      },
    };

    mockActivePoolExecute = (sql, values) => botPool.execute(sql, values);
    try {
      const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
      const outcome = await processCognitiveBotMessage({
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-handoff",
        phone: "5541999926530",
        text: "Preciso de 15 organizadores de fila para dia 15/12 em Curitiba",
        customerName: "Cris",
        isB2bProspecting: true,
      });

      expect(outcome.replied).toBe(true);
      expect(outcome.transferredToHuman).toBe(true);
      expect(outcome.replyText).toBe(
        "Show, Cris! Já passei os detalhes da JC Unifilas para nosso consultor montar seu orçamento agora mesmo."
      );

      // Card criado em megadesk_crm_opportunities na etapa Qualificação
      const oppInsert = triagePool.executed.find((q) =>
        /INSERT INTO megadesk_crm_opportunities\b/i.test(q.sql)
      );
      expect(oppInsert).toBeDefined();
      expect(String(oppInsert?.values[5])).toContain("[Prospecção B2B] JC Unifilas");

      // Histórico registrado em megadesk_crm_opportunity_history
      const historyInsert = triagePool.executed.find((q) =>
        /INSERT INTO megadesk_crm_opportunity_history/i.test(q.sql)
      );
      expect(historyInsert).toBeDefined();

      // Conversa movida da aba BOT para atendimento humano (status = 'open', ia_active = 0)
      const convUpdate = triagePool.executed.find((q) =>
        /UPDATE megadesk_domain_conversations/i.test(q.sql)
      );
      expect(convUpdate?.sql).toContain("status = 'open'");
      expect(convUpdate?.sql).toContain("ia_active = 0");
    } finally {
      mockActivePoolExecute = null;
      if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGemini;
    }
  });

  it("permite que o Gemini gere resposta contextualizada de encaminhamento quando handoffMessage estiver vazio", async () => {
    const triagePool = createTriageFakePool({
      tenantId: "tenant-fayers",
      conversationId: "conv-b2b-free-ai",
      leadId: "lead-jc-2",
      companyName: "JC Unifilas",
    });

    const origGemini = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";

    const contextualGeminiReply =
      "Anotado, Cris! Já registrei as 15 unidades de organizadores para o dia 15/12 em Curitiba e nosso consultor já vai te chamar com os valores.";

    mockGenerateText.mockImplementationOnce(async (args: any) => {
      await args.tools.qualify_b2b_prospect.execute({
        summary: "Locação de 15 organizadores de fila para 15/12 em Curitiba",
        contactName: "Cris",
      });
      return { text: contextualGeminiReply };
    });

    const botPool = {
      async execute(sql: string, values: unknown[] = []) {
        if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
          return [
            [
              {
                companyPresentation: "Somos a JC BoxTruss.",
                outreachObjective: "Qualificar demandas de locação de estruturas.",
                toneAndRules: "Consultivo e direto.",
                qualificationCriteria: "Item, quantidade e data.",
                handoffMessage: "",
              },
            ],
            [],
          ] as any;
        }
        if (/FROM megadesk_domain_clients/i.test(sql)) {
          return [[{ niche_profile: "personalizado", enabled_modules: null }], []] as any;
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_whatsapp_config/i.test(sql)) {
          return [[{ bot_strict_literal_mode: 0 }], []] as any;
        }
        if (/FROM megadesk_company_settings/i.test(sql)) {
          return [[{ company_name: "JC BoxTruss", bot_personality_prompt: "" }], []] as any;
        }
        return triagePool.execute(sql, values);
      },
      async query(sql: string, values: unknown[] = []) {
        return this.execute(sql, values);
      },
    };

    mockActivePoolExecute = (sql, values) => botPool.execute(sql, values);
    try {
      const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
      const outcome = await processCognitiveBotMessage({
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-free-ai",
        phone: "5541999926530",
        text: "Preciso de 15 organizadores para 15/12 em Curitiba",
        customerName: "Cris",
        isB2bProspecting: true,
      });

      expect(outcome.replied).toBe(true);
      expect(outcome.transferredToHuman).toBe(true);
      expect(outcome.replyText).toBe(contextualGeminiReply);
    } finally {
      mockActivePoolExecute = null;
      if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGemini;
    }
  });

  it("cria Funil de Vendas Padrão, lead automático (quando crm_client_id é null) e oportunidade em Qualificação para tenant novo", async () => {
    const executed: Array<{ sql: string; values: unknown[] }> = [];
    const newTenantPool = {
      async execute(sql: string, values: unknown[] = []) {
        executed.push({ sql, values });
        if (/FROM megadesk_domain_conversations c/i.test(sql)) {
          return [
            [
              {
                origin: "prospeccao_b2b",
                crmClientId: null,
                phone: "5541995484515",
                company: "Eventos Curitiba",
                customerName: "Marcelo",
              },
            ],
            [],
          ] as any;
        }
        if (/FROM megadesk_crm_clients/i.test(sql) && /LIMIT 1/i.test(sql)) {
          // Simula que ainda não existe lead cadastrado
          return [[], []] as any;
        }
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_crm_stages s/i.test(sql)) {
          // Tenant novo sem pipeline nem estágios ainda
          return [[], []] as any;
        }
        if (/INSERT INTO megadesk_crm_pipelines/i.test(sql)) {
          return [{ insertId: 44, affectedRows: 1 }, []] as any;
        }
        if (/INSERT INTO megadesk_crm_stages/i.test(sql)) {
          return [{ insertId: 160, affectedRows: 1 }, []] as any;
        }
        if (/INSERT INTO megadesk_crm_opportunities\b/i.test(sql)) {
          return [{ insertId: 901, affectedRows: 1 }, []] as any;
        }
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const emitEvent = vi.fn().mockResolvedValue(undefined);
    const res = await executeQualifyB2bProspect(
      {
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        conversationId: "conv-new-tenant-1",
        phone: "5541995484515",
        summary: "Locação de BoxTruss 3x2m para 20/12",
        contactName: "Marcelo",
      },
      { pool: newTenantPool as any, emitEvent }
    );

    expect(res.success).toBe(true);
    expect(res.leadId).toMatch(/^crm-/);

    // Garante criação automática do lead em megadesk_crm_clients
    const leadInsert = executed.find((q) => /INSERT INTO megadesk_crm_clients\b/i.test(q.sql));
    expect(leadInsert).toBeDefined();

    // Garante bootstrap completo do Funil de Vendas Padrão (pipeline + 5 estágios)
    const pipeInsert = executed.find((q) => /INSERT INTO megadesk_crm_pipelines/i.test(q.sql));
    expect(pipeInsert).toBeDefined();
    expect(pipeInsert?.sql).toContain("Funil de Vendas Padrão");

    const stageInserts = executed.filter((q) => /INSERT INTO megadesk_crm_stages/i.test(q.sql));
    expect(stageInserts).toHaveLength(5);

    // Garante criação do card em megadesk_crm_opportunities vinculado ao lead recém-criado e etapa Qualificação
    const oppInsert = executed.find((q) => /INSERT INTO megadesk_crm_opportunities\b/i.test(q.sql));
    expect(oppInsert).toBeDefined();
    expect(oppInsert?.values[2]).toBe(44);
    expect(oppInsert?.values[3]).toBe(160);
    expect(oppInsert?.values[4]).toBe(res.leadId);
  });

  it("garante que tools usam inputSchema (AI SDK v7) e histórico repetido nunca termina com turn assistant", async () => {
    const triagePool = createTriageFakePool({
      tenantId: "tenant-fayers",
      conversationId: "conv-repeat-msg",
      leadId: "lead-rep-1",
      companyName: "Empresa Repetida",
    });

    const origGemini = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";

    let capturedMessages: Array<{ role: string; content: string }> = [];
    let capturedTools: Record<string, any> = {};

    mockGenerateText.mockImplementationOnce(async (args: any) => {
      capturedMessages = args.messages;
      capturedTools = args.tools;
      return { text: "Entendido, qual equipamento você precisa?" };
    });

    const botPool = {
      async execute(sql: string, values: unknown[] = []) {
        if (/FROM megadesk_domain_clients/i.test(sql)) {
          return [[{ niche_profile: "personalizado", enabled_modules: null }], []] as any;
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) {
          // Simula histórico DESC onde o cliente já disse "Tenho interesse" antes e o bot respondeu por último
          return [
            [
              { sender: "bot", message: "Qual equipamento você precisa?", direction: "outbound" },
              { sender: "customer", message: "Tenho interesse", direction: "inbound" },
            ],
            [],
          ] as any;
        }
        if (/FROM megadesk_whatsapp_config/i.test(sql)) {
          return [[{ bot_strict_literal_mode: 0 }], []] as any;
        }
        if (/FROM megadesk_company_settings/i.test(sql)) {
          return [[{ company_name: "JC BoxTruss", bot_personality_prompt: "" }], []] as any;
        }
        return triagePool.execute(sql, values);
      },
      async query(sql: string, values: unknown[] = []) {
        return this.execute(sql, values);
      },
    };

    mockActivePoolExecute = (sql, values) => botPool.execute(sql, values);
    try {
      const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
      await processCognitiveBotMessage({
        tenantId: "tenant-fayers",
        conversationId: "conv-repeat-msg",
        phone: "5541999926530",
        text: "Tenho interesse",
        customerName: "Cris",
        isB2bProspecting: true,
      });

      // Último turno enviado ao Gemini deve SEMPRE ser "user" (evitando Requests ending with a model turn)
      expect(capturedMessages.length).toBeGreaterThan(0);
      expect(capturedMessages[capturedMessages.length - 1]).toEqual({
        role: "user",
        content: "Tenho interesse",
      });
      // Tools no AI SDK v7 devem expor inputSchema (nunca apenas parameters legado)
      expect(capturedTools.qualify_b2b_prospect?.inputSchema).toBeDefined();
      expect(capturedTools.dismiss_b2b_prospect?.inputSchema).toBeDefined();
    } finally {
      mockActivePoolExecute = null;
      if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGemini;
    }
  });

  it("nunca rebaixa nem oculta um Cliente já 'ativo' em CRM > Clientes durante qualify, dismiss ou progress B2B", async () => {
    const pool = createTriageFakePool({
      tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
      conversationId: "conv-active-client-1",
      leadId: "crm-marcelo-ativo",
      companyName: "marcelo",
    });
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    await executeRecordB2bInterestProgress(
      {
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        conversationId: "conv-active-client-1",
        summary: "Demonstrou interesse em BoxTruss",
      },
      { pool: pool as any, emitEvent }
    );

    await executeQualifyB2bProspect(
      {
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        conversationId: "conv-active-client-1",
        phone: "5541995484515",
        summary: "Orçamento de BoxTruss para 12/02",
      },
      { pool: pool as any, emitEvent }
    );

    await executeDismissB2bProspect(
      {
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        conversationId: "conv-active-client-1",
        reason: "Sem demanda agora",
      },
      { pool: pool as any, emitEvent }
    );

    const clientUpdates = pool.executed.filter((q) => /UPDATE megadesk_crm_clients/i.test(q.sql));
    expect(clientUpdates.length).toBe(3);
    for (const upd of clientUpdates) {
      expect(upd.sql).toContain("CASE WHEN status = 'ativo' THEN 'ativo'");
    }
  });

  it("auto-cria lead válido (sem public_code, origin='outro', status='lead') quando crm_client_id é NULL ou órfão em qualify e progress, criando oportunidade e atividade", async () => {
    const queries: Array<{ sql: string; values: unknown[] }> = [];
    const pool = {
      async execute(sql: string, values: unknown[] = []) {
        queries.push({ sql, values });
        if (/FROM megadesk_domain_conversations c/i.test(sql)) {
          return [[{
            origin: "prospeccao_b2b",
            crmClientId: "crm-deleted-stale-id",
            phone: "5541999725911",
            company: "IM Assessoria de Eventos",
            customerName: "IM Assessoria de Eventos",
          }], []] as any;
        }
        if (/FROM megadesk_crm_clients/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
          return [[], []] as any;
        }
        if (/FROM megadesk_crm_stages s/i.test(sql)) {
          return [[{ stageId: 16, pipelineId: 4 }], []] as any;
        }
        if (/FROM megadesk_crm_opportunities/i.test(sql)) {
          return [[], []] as any;
        }
        if (/INSERT INTO megadesk_crm_opportunities/i.test(sql)) {
          return [{ insertId: 99 }, []] as any;
        }
        return [{ affectedRows: 1 }, []] as any;
      },
    };
    const emitEvent = vi.fn().mockResolvedValue(undefined);

    const res = await executeQualifyB2bProspect(
      {
        tenantId: "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0",
        conversationId: "conv-im-assessoria",
        phone: "5541999725911",
        summary: "Pediu catálogo e tabela de preços de BoxTruss e Unifilas",
        contactName: "Jéssica",
      },
      { pool: pool as any, emitEvent }
    );

    expect(res.success).toBe(true);
    expect(res.leadId).toBe("crm-deleted-stale-id");
    const insertLead = queries.find((q) => /INSERT INTO megadesk_crm_clients/i.test(q.sql));
    expect(insertLead).toBeDefined();
    expect(insertLead!.sql).not.toContain("public_code");
    expect(insertLead!.sql).toContain("'outro'");
    expect(insertLead!.sql).not.toContain("'prospeccao_google'");
    expect(insertLead!.values).toContain("lead");

    const insertOpp = queries.find((q) => /INSERT INTO megadesk_crm_opportunities/i.test(q.sql));
    expect(insertOpp).toBeDefined();
    const insertAct = queries.find((q) => /INSERT INTO megadesk_crm_activities/i.test(q.sql));
    expect(insertAct).toBeDefined();

    const emittedEvents = emitEvent.mock.calls.map((c) => c[1]);
    expect(emittedEvents).toContain("crm:opportunity.changed");
    expect(emittedEvents).toContain("crm:pipeline_updated");
    expect(emittedEvents).toContain("crm:leads_updated");
    expect(emittedEvents).toContain("crm:activities_updated");
  });
});

