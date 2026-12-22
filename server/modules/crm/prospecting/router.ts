import { router, megadeskProcedure } from "../../../_core/trpc";
import { requireCrmLeadAccess } from "../../../crm-access";
import {
  clearFinishedQueueInputSchema,
  deletePortfolioPdfInputSchema,
  deleteSavedSearchInputSchema,
  enqueueOutreachInputSchema,
  getSavedSearchInputSchema,
  listQueueInputSchema,
  prepareDirectOutreachInputSchema,
  prospectingAiProfileSchema,
  prospectingImportInputSchema,
  prospectingSearchInputSchema,
  queueItemIdInputSchema,
  simulateB2bReplyInputSchema,
  suggestSynonymsInputSchema,
  updateQueueItemInputSchema,
  uploadPortfolioPdfInputSchema,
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

  listSavedSearches: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.listSavedProspectingSearches(tenantId);
  }),

  getSavedSearch: megadeskProcedure
    .input(getSavedSearchInputSchema)
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.getSavedProspectingSearch(
        tenantId,
        input?.searchId,
        input?.conversationHistoryFilter
      );
    }),

  deleteSavedSearch: megadeskProcedure
    .input(deleteSavedSearchInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.deleteSavedProspectingSearch(tenantId, input.searchId);
    }),

  prepareDirectOutreach: megadeskProcedure
    .input(prepareDirectOutreachInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.prepareDirectOutreachFromPlaces(tenantId, input, actorName(ctx));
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

  listQueue: megadeskProcedure
    .input(listQueueInputSchema)
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.listProspectingQueue(tenantId, input);
    }),

  cancelQueueItem: megadeskProcedure
    .input(queueItemIdInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.cancelProspectingQueueItem(tenantId, input.queueId);
    }),

  updateQueueItem: megadeskProcedure
    .input(updateQueueItemInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.updateProspectingQueueItem(tenantId, input);
    }),

  cancelPendingQueue: megadeskProcedure.mutation(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.cancelPendingProspectingQueue(tenantId);
  }),

  cancelAllPendingQueue: megadeskProcedure.mutation(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.cancelPendingProspectingQueue(tenantId);
  }),

  retryFailedQueueItem: megadeskProcedure
    .input(queueItemIdInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.retryFailedProspectingQueueItem(tenantId, input.queueId);
    }),

  clearFinishedQueue: megadeskProcedure
    .input(clearFinishedQueueInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.clearFinishedProspectingQueue(tenantId, input.scope);
    }),

  removeQueueItem: megadeskProcedure
    .input(queueItemIdInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.removeProspectingQueueItem(tenantId, input.queueId);
    }),

  getAiProfile: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmLeadAccess(ctx);
    return service.getProspectingAiProfile(tenantId, {
      userId: ctx.operationalUserId || null,
      email: ctx.userEmail || null,
    });
  }),

  saveAiProfile: megadeskProcedure
    .input(prospectingAiProfileSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.saveProspectingAiProfile(tenantId, input, {
        userId: ctx.operationalUserId || null,
        email: ctx.userEmail || null,
      });
    }),

  uploadPortfolioPdf: megadeskProcedure
    .input(uploadPortfolioPdfInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.uploadProspectingPortfolioPdf(tenantId, input);
    }),

  deletePortfolioPdf: megadeskProcedure
    .input(deletePortfolioPdfInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.deleteProspectingPortfolioPdf(tenantId, input.fileId);
    }),

  simulateReply: megadeskProcedure
    .input(simulateB2bReplyInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.simulateB2bProspectingReply(tenantId, input, {
        userId: ctx.operationalUserId || null,
        userName: ctx.userName || null,
        email: ctx.userEmail || null,
      });
    }),
});

