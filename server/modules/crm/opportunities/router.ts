import { z } from "zod";
import { router, megadeskProcedure } from "../../../_core/trpc";
import { requireCrmOpportunityAccess } from "../../../crm-access";
import {
  opportunityPublicIdSchema,
  opportunityCreateInput,
  opportunityUpdateInput,
  opportunityStageTransitionInput,
  opportunityListInput,
  opportunityMetricsFilterInput,
  activityCreateInput,
  activityUpdateInput,
  activityDeleteInput,
  activityListInput,
  classifyFromConversationInput,
} from "./contracts";
import * as service from "./service";
import { emitOperationalTenantEventAsync } from "../../whatsapp/socket/whatsapp.socket";

function emitPipelineUpdatedSafe(
  tenantId: string,
  payload: { opportunityId: string | null; stageId: string | number | null; action: string }
) {
  Promise.resolve(
    emitOperationalTenantEventAsync(tenantId, "crm:pipeline_updated", {
      clientId: tenantId,
      opportunityId: payload.opportunityId,
      stageId: payload.stageId,
      action: payload.action,
    })
  ).catch(() => {});
}

function emitLeadsUpdatedSafe(tenantId: string, leadId: string | null, action: string) {
  Promise.resolve(
    emitOperationalTenantEventAsync(tenantId, "crm:leads_updated", {
      clientId: tenantId,
      leadId,
      action,
    })
  ).catch(() => {});
}

function actorName(ctx: { userName?: string; userEmail?: string }): string {
  return ctx.userName?.trim() || ctx.userEmail?.trim() || "Operador";
}

export const opportunitiesRouter = router({
  list: megadeskProcedure
    .input(opportunityListInput)
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      return service.listOpportunities(tenantId, input);
    }),

  metrics: megadeskProcedure
    .input(opportunityMetricsFilterInput.optional())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      return service.getOpportunityMetrics(tenantId, input);
    }),

  getById: megadeskProcedure
    .input(z.object({ opportunityPublicId: opportunityPublicIdSchema }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      return service.getOpportunityById(tenantId, input.opportunityPublicId);
    }),

  create: megadeskProcedure
    .input(opportunityCreateInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.createOpportunity(tenantId, input, actor);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: res.opportunity.publicId,
        stageId: res.opportunity.stagePublicId,
        action: "created",
      });
      if (input.crmClientId) {
        emitLeadsUpdatedSafe(tenantId, input.crmClientId, input.convertLead ? "converted" : "linked");
      }
      return res;
    }),

  update: megadeskProcedure
    .input(opportunityUpdateInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.updateOpportunity(tenantId, input, actor);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: res.opportunity.publicId,
        stageId: res.opportunity.stagePublicId,
        action: "updated",
      });
      return res;
    }),

  transitionStage: megadeskProcedure
    .input(opportunityStageTransitionInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.transitionStage(tenantId, input, actor);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: res.opportunity.publicId,
        stageId: res.opportunity.stagePublicId,
        action: "stage_transition",
      });
      return res;
    }),

  history: megadeskProcedure
    .input(z.object({ opportunityPublicId: opportunityPublicIdSchema }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      return service.listOpportunityHistory(tenantId, input.opportunityPublicId);
    }),

  createActivity: megadeskProcedure
    .input(activityCreateInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.createActivity(tenantId, input, actor);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: input.opportunityPublicId ?? null,
        stageId: null,
        action: "activity_created",
      });
      return res;
    }),

  listActivities: megadeskProcedure
    .input(activityListInput.optional())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      return service.listActivities(tenantId, input || {});
    }),

  updateActivity: megadeskProcedure
    .input(activityUpdateInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const res = await service.updateActivity(tenantId, input);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: null,
        stageId: null,
        action: "activity_updated",
      });
      return res;
    }),

  deleteActivity: megadeskProcedure
    .input(activityDeleteInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const res = await service.deleteActivity(tenantId, input.activityPublicId);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: null,
        stageId: null,
        action: "activity_deleted",
      });
      return res;
    }),

  delete: megadeskProcedure
    .input(z.object({ opportunityPublicId: opportunityPublicIdSchema }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const res = await service.deleteOpportunity(tenantId, input.opportunityPublicId);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: input.opportunityPublicId,
        stageId: null,
        action: "deleted",
      });
      return res;
    }),

  classifyFromConversation: megadeskProcedure
    .input(classifyFromConversationInput)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmOpportunityAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.classifyFromConversation(tenantId, input, actor);
      emitPipelineUpdatedSafe(tenantId, {
        opportunityId: res.opportunity.publicId,
        stageId: res.opportunity.stagePublicId,
        action: res.alreadyExisted ? "viewed" : "created",
      });
      emitLeadsUpdatedSafe(tenantId, res.crmClientId, "classified");
      return res;
    }),

  radar: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmOpportunityAccess(ctx);
    const pool = (await import("../../../db")).getPool();

    // 1. Stalled deals (abertos sem atualização há 7+ dias)
    const [stalledRows] = await pool.query<any[]>(
      `SELECT o.public_id, o.title, o.value_cents, c.company_name, s.name as stage_name,
              DATEDIFF(NOW(), o.updated_at) as days_stalled, o.internal_responsible, o.crm_client_id
       FROM megadesk_crm_opportunities o
       INNER JOIN megadesk_crm_stages s ON s.client_id = o.client_id AND s.id = o.stage_id
       LEFT JOIN megadesk_crm_clients c ON c.client_id = o.client_id AND c.crm_client_id = o.crm_client_id
       WHERE o.client_id = ? AND o.status = 'open' AND DATEDIFF(NOW(), o.updated_at) >= 7
       ORDER BY days_stalled DESC LIMIT 20`,
      [tenantId]
    );

    // 2. Overdue activities
    const [overdueRows] = await pool.query<any[]>(
      `SELECT a.public_id, a.title, a.type, a.due_at,
              DATEDIFF(NOW(), a.due_at) as days_overdue, a.assigned_to,
              c.company_name, o.title as opportunity_title, a.crm_client_id, o.public_id as opportunity_public_id
       FROM megadesk_crm_activities a
       LEFT JOIN megadesk_crm_opportunities o ON o.client_id = a.client_id AND o.id = a.opportunity_id
       LEFT JOIN megadesk_crm_clients c ON c.client_id = a.client_id AND c.crm_client_id = a.crm_client_id
       WHERE a.client_id = ? AND a.status = 'pending' AND a.due_at < NOW()
       ORDER BY a.due_at ASC LIMIT 20`,
      [tenantId]
    );

    // 3. Deals without next step
    const [noStepRows] = await pool.query<any[]>(
      `SELECT o.public_id, o.title, o.value_cents, c.company_name, s.name as stage_name, o.crm_client_id
       FROM megadesk_crm_opportunities o
       INNER JOIN megadesk_crm_stages s ON s.client_id = o.client_id AND s.id = o.stage_id
       LEFT JOIN megadesk_crm_clients c ON c.client_id = o.client_id AND c.crm_client_id = o.crm_client_id
       WHERE o.client_id = ? AND o.status = 'open'
         AND NOT EXISTS (
           SELECT 1 FROM megadesk_crm_activities a
           WHERE a.client_id = o.client_id AND a.opportunity_id = o.id AND a.status = 'pending'
         )
       ORDER BY o.updated_at ASC LIMIT 20`,
      [tenantId]
    );

    const stalledDeals = stalledRows.map(r => ({
      publicId: r.public_id,
      title: r.title,
      valueCents: Number(r.value_cents || 0),
      companyName: r.company_name || null,
      stageName: r.stage_name,
      daysStalled: Number(r.days_stalled || 0),
      internalResponsible: r.internal_responsible || "",
      crmClientId: r.crm_client_id || null,
    }));

    const overdueActivities = overdueRows.map(r => ({
      publicId: r.public_id,
      title: r.title,
      type: r.type,
      dueAt: r.due_at ? new Date(r.due_at).toISOString() : "",
      daysOverdue: Number(r.days_overdue || 0),
      assignedTo: r.assigned_to || "",
      companyName: r.company_name || null,
      opportunityTitle: r.opportunity_title || null,
      opportunityPublicId: r.opportunity_public_id || null,
      crmClientId: r.crm_client_id || null,
    }));

    const dealsWithoutNextStep = noStepRows.map(r => ({
      publicId: r.public_id,
      title: r.title,
      valueCents: Number(r.value_cents || 0),
      companyName: r.company_name || null,
      stageName: r.stage_name,
      crmClientId: r.crm_client_id || null,
    }));

    const totalAtRisk = stalledDeals.length + overdueActivities.length + dealsWithoutNextStep.length;

    return {
      stalledDeals,
      overdueActivities,
      dealsWithoutNextStep,
      totalAtRisk,
    };
  }),
});
