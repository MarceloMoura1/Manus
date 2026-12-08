import { router, megadeskProcedure } from "../../../_core/trpc";
import { requireCrmLeadAccess } from "../../../crm-access";
import {
  enqueueOutreachInputSchema,
  prospectingImportInputSchema,
  prospectingSearchInputSchema,
  suggestSynonymsInputSchema,
  validateWhatsappInputSchema,
} from "./contracts";
import * as service from "./service";

function actorName(ctx: { userName?: string; userEmail?: string }): string {
  return ctx.userName?.trim() || ctx.userEmail?.trim() || "Operador";
}

export const prospectingRouter = router({
  status: megadeskProcedure.query(({ ctx }) => {
    requireCrmLeadAccess(ctx);
    const provider = service.getActiveProspectingProvider();
    return {
      configured: provider !== "none",
      provider,
    };
  }),

  quotaStatus: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.getProspectingQuotaStatus(tenantId);
  }),

  suggestSynonyms: megadeskProcedure
    .input(suggestSynonymsInputSchema)
    .mutation(async ({ input, ctx }) => {
      requireCrmLeadAccess(ctx);
      return service.suggestNicheSynonyms(input.niche, input.city);
    }),

  search: megadeskProcedure
    .input(prospectingSearchInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.searchBusinesses(tenantId, input, {
        userId: ctx.operationalUserId || ctx.userEmail || "operator",
        userName: actorName(ctx),
      });
    }),

  importLeads: megadeskProcedure
    .input(prospectingImportInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.importProspectedLeads(tenantId, input, actorName(ctx));
    }),

  validateWhatsapp: megadeskProcedure
    .input(validateWhatsappInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.validateWhatsappNumbers(tenantId, input);
    }),

  enqueueOutreach: megadeskProcedure
    .input(enqueueOutreachInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const userId = ctx.operationalUserId || ctx.userEmail || "operator";
      return service.enqueueOutreachCampaign(tenantId, userId, input);
    }),

  queueStatus: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.getProspectingQueueStatus(tenantId);
  }),

  cancelPendingQueue: megadeskProcedure.mutation(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.cancelPendingProspectingQueue(tenantId);
  }),
});

