import { TRPCError } from "@trpc/server";
import type {
  OpportunityCreateInput,
  OpportunityUpdateInput,
  OpportunityStageTransitionInput,
  OpportunityListInput,
  OpportunityMetricsFilterInput,
  ActivityCreateInput,
  ActivityUpdateInput,
  ClassifyFromConversationInput,
  OpportunityView,
  ActivityView,
  OpportunityHistoryView,
} from "./contracts";
import * as repository from "./repository";
import { ensureDefaultPipeline } from "../pipeline/repository";
import { createLead } from "../leads/repository";
import { leadCreateInputSchema } from "../leads/contracts";
import { getPool } from "../../../db";

export async function listOpportunities(
  clientId: string,
  input: OpportunityListInput
): Promise<{
  opportunities: OpportunityView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  try {
    return await repository.listOpportunities(clientId, input);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao listar oportunidades:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao consultar oportunidades comerciais.",
    });
  }
}

export async function getOpportunityMetrics(
  clientId: string,
  filter?: OpportunityMetricsFilterInput
) {
  try {
    return await repository.getOpportunityMetrics(clientId, filter);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao calcular métricas:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao calcular indicadores do funil.",
    });
  }
}

export async function getOpportunityById(
  clientId: string,
  opportunityPublicId: string
): Promise<{ opportunity: OpportunityView }> {
  try {
    const opportunity = await repository.getOpportunityByPublicId(
      clientId,
      opportunityPublicId
    );
    if (!opportunity) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Oportunidade comercial não encontrada.",
      });
    }
    return { opportunity };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao buscar oportunidade por id:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao carregar dados da oportunidade.",
    });
  }
}

export async function createOpportunity(
  clientId: string,
  input: OpportunityCreateInput,
  actor: string
): Promise<{ opportunity: OpportunityView }> {
  try {
    const opportunity = await repository.createOpportunity(clientId, input, actor);
    return { opportunity };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrado") || msg.includes("não encontrada")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    if (error.code === "ER_DUP_ENTRY") {
      throw new TRPCError({
        code: "CONFLICT",
        message: "Oportunidade já cadastrada com este identificador.",
      });
    }
    console.error("[CRM Opportunities] Erro ao criar oportunidade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível cadastrar a oportunidade comercial.",
    });
  }
}

export async function transitionStage(
  clientId: string,
  input: OpportunityStageTransitionInput,
  actor: string
): Promise<{ opportunity: OpportunityView }> {
  try {
    const opportunity = await repository.transitionStage(clientId, input, actor);
    return { opportunity };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada") || msg.includes("não encontrado")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    if (msg.includes("não pertence ao funil")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro na transição de estágio:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao mover oportunidade de estágio.",
    });
  }
}

export async function updateOpportunity(
  clientId: string,
  input: OpportunityUpdateInput,
  actor: string
): Promise<{ opportunity: OpportunityView }> {
  try {
    const opportunity = await repository.updateOpportunity(clientId, input, actor);
    return { opportunity };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada") || msg.includes("não encontrado")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    if (msg.includes("não pertence ao funil")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro ao atualizar oportunidade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível atualizar os dados da oportunidade.",
    });
  }
}

export async function listOpportunityHistory(
  clientId: string,
  opportunityPublicId: string
): Promise<{ history: OpportunityHistoryView[] }> {
  try {
    const history = await repository.listOpportunityHistory(
      clientId,
      opportunityPublicId
    );
    return { history };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao consultar histórico:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao carregar histórico da oportunidade.",
    });
  }
}

export async function createActivity(
  clientId: string,
  input: ActivityCreateInput,
  actor: string
): Promise<{ activity: ActivityView }> {
  try {
    const activity = await repository.createActivity(clientId, input, actor);
    return { activity };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada") || msg.includes("não encontrado")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro ao criar atividade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível registrar a atividade comercial.",
    });
  }
}

export async function listActivities(
  clientId: string,
  filter: {
    opportunityPublicId?: string;
    crmClientId?: string;
    status?: string;
    type?: string;
    search?: string;
  }
): Promise<{ activities: ActivityView[] }> {
  try {
    const activities = await repository.listActivities(clientId, filter);
    return { activities };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao listar atividades:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao carregar atividades comerciais.",
    });
  }
}

export async function updateActivity(
  clientId: string,
  input: ActivityUpdateInput
): Promise<{ activity: ActivityView }> {
  try {
    const activity = await repository.updateActivity(clientId, input);
    return { activity };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro ao atualizar atividade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível atualizar a atividade.",
    });
  }
}

export async function deleteActivity(
  clientId: string,
  activityPublicId: string
): Promise<{ success: boolean }> {
  try {
    return await repository.deleteActivity(clientId, activityPublicId);
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro ao excluir atividade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível excluir a atividade.",
    });
  }
}

export async function deleteOpportunity(
  clientId: string,
  opportunityPublicId: string
): Promise<{ success: boolean }> {
  try {
    return await repository.deleteOpportunity(clientId, opportunityPublicId);
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    const msg = error.message || "";
    if (msg.includes("não encontrada")) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: msg,
      });
    }
    console.error("[CRM Opportunities] Erro ao excluir oportunidade:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível excluir a oportunidade comercial.",
    });
  }
}

export async function classifyFromConversation(
  clientId: string,
  input: ClassifyFromConversationInput,
  actor: string
): Promise<{
  opportunity: OpportunityView;
  crmClientId: string;
  alreadyExisted: boolean;
}> {
  try {
    const pool = getPool();
    const [convRows] = await pool.query<any[]>(
      `SELECT conversation_id, crm_client_id, customer_name, company, phone
       FROM megadesk_domain_conversations
       WHERE client_id = ? AND conversation_id = ?
       LIMIT 1`,
      [clientId, input.conversationId]
    );

    const conv = convRows?.[0] ?? null;
    const candidateCrmClientId = String(conv?.crm_client_id || input.crmClientId || "").trim();
    const rawPhone = String(conv?.phone || input.phone || "").trim();
    const displayName =
      String(
        input.companyName ||
          conv?.company ||
          input.contactName ||
          conv?.customer_name ||
          rawPhone ||
          "Lead do Atendimento"
      ).trim() || "Lead do Atendimento";

    let resolvedCrmClientId = "";
    if (candidateCrmClientId) {
      const [existingClientRows] = await pool.query<any[]>(
        `SELECT crm_client_id, status
         FROM megadesk_crm_clients
         WHERE client_id = ? AND crm_client_id = ? AND lifecycle_state = 'active'
         LIMIT 1`,
        [clientId, candidateCrmClientId]
      );
      if (existingClientRows?.[0]?.crm_client_id) {
        resolvedCrmClientId = String(existingClientRows[0].crm_client_id);
        if (existingClientRows[0].status === "lead") {
          await pool.execute(
            `UPDATE megadesk_crm_clients
             SET lead_stage = 'qualificado', updated_at = NOW()
             WHERE client_id = ? AND crm_client_id = ? AND status = 'lead'`,
            [clientId, resolvedCrmClientId]
          );
        }
      }
    }

    if (!resolvedCrmClientId) {
      const created = await createLead(
        clientId,
        leadCreateInputSchema.parse({
          customerType: "person",
          companyName: displayName,
          phone: rawPhone,
          whatsapp: rawPhone,
          origin: "whatsapp",
          internalResponsible: actor,
          tags: "atendimento, lead_classificado",
          observations: `Lead classificado manualmente a partir da conversa ${input.conversationId}.`,
          contacts: [],
        }),
        actor
      );
      resolvedCrmClientId = created.crmClientId;
      await pool.execute(
        `UPDATE megadesk_crm_clients
         SET lead_stage = 'qualificado', updated_at = NOW()
         WHERE client_id = ? AND crm_client_id = ? AND status = 'lead'`,
        [clientId, resolvedCrmClientId]
      );
    }

    if (conv && String(conv.crm_client_id || "").trim() !== resolvedCrmClientId) {
      await pool.execute(
        `UPDATE megadesk_domain_conversations
         SET crm_client_id = ?, updated_at = NOW()
         WHERE client_id = ? AND conversation_id = ?`,
        [resolvedCrmClientId, clientId, input.conversationId]
      );
    }

    const [openOppRows] = await pool.query<any[]>(
      `SELECT public_id
       FROM megadesk_crm_opportunities
       WHERE client_id = ? AND crm_client_id = ? AND status = 'open'
       ORDER BY created_at DESC
       LIMIT 1`,
      [clientId, resolvedCrmClientId]
    );

    if (openOppRows?.[0]?.public_id) {
      const existing = await repository.getOpportunityByPublicId(
        clientId,
        String(openOppRows[0].public_id)
      );
      if (existing) {
        return {
          opportunity: existing,
          crmClientId: resolvedCrmClientId,
          alreadyExisted: true,
        };
      }
    }

    const pipeline = await ensureDefaultPipeline(clientId);
    const stages = pipeline.stages || [];
    const targetStage =
      stages.find((s) => s.name.toLowerCase().includes("qualifica")) ?? stages[0];
    if (!targetStage) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Nenhum estágio disponível no funil de vendas.",
      });
    }

    const opportunity = await repository.createOpportunity(
      clientId,
      {
        pipelinePublicId: pipeline.publicId,
        stagePublicId: targetStage.publicId,
        crmClientId: resolvedCrmClientId,
        title: displayName,
        valueCents: 0,
        currency: "BRL",
        convertLead: false,
        internalResponsible: actor,
        observations: `Classificado como lead a partir do Atendimento (${input.conversationId}).`,
      },
      actor
    );

    return {
      opportunity,
      crmClientId: resolvedCrmClientId,
      alreadyExisted: false,
    };
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    console.error("[CRM Opportunities] Erro ao classificar lead da conversa:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível classificar o lead no Funil de Vendas.",
    });
  }
}
