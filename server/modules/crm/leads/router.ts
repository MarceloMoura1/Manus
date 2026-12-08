import { z } from "zod";
import { router, megadeskProcedure } from "../../../_core/trpc";
import { requireCrmLeadAccess } from "../../../crm-access";
import {
  leadListInputSchema,
  leadCreateInputSchema,
  leadUpdateInputSchema,
  leadConvertInputSchema,
} from "./contracts";
import * as service from "./service";
import { emitOperationalTenantEventAsync } from "../../whatsapp/socket/whatsapp.socket";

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

export const leadsRouter = router({
  list: megadeskProcedure
    .input(leadListInputSchema)
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.listLeads(tenantId, input);
    }),

  summary: megadeskProcedure
    .query(async ({ ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.getLeadsSummary(tenantId);
    }),

  getById: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1) }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const lead = await service.getLeadById(tenantId, input.crmClientId);
      return { lead };
    }),

  create: megadeskProcedure
    .input(leadCreateInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.createLead(tenantId, input, actor);
      emitLeadsUpdatedSafe(tenantId, res.crmClientId, "created");
      return res;
    }),

  update: megadeskProcedure
    .input(leadUpdateInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.updateLead(tenantId, input, actor);
      emitLeadsUpdatedSafe(tenantId, input.crmClientId, "updated");
      return res;
    }),

  convert: megadeskProcedure
    .input(leadConvertInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.convertLeadToClient(tenantId, input, actor);
      emitLeadsUpdatedSafe(tenantId, input.crmClientId, "converted");
      return res;
    }),

  timeline: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1) }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const entries = await service.getLeadTimeline(tenantId, input.crmClientId);
      return { entries };
    }),

  addNote: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1), note: z.string().min(1) }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const actor = actorName(ctx);
      return service.addLeadTimelineNote(tenantId, input.crmClientId, input.note, actor);
    }),

  discard: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1), reason: z.string().max(500).optional() }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const actor = actorName(ctx);
      const res = await service.discardLead(tenantId, input.crmClientId, actor, input.reason);
      emitLeadsUpdatedSafe(tenantId, input.crmClientId, "discarded");
      return res;
    }),

  delete: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1) }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const res = await service.deleteLead(tenantId, input.crmClientId);
      emitLeadsUpdatedSafe(tenantId, input.crmClientId, "deleted");
      return res;
    }),

  deleteMany: megadeskProcedure
    .input(z.object({ crmClientIds: z.array(z.string().min(1)).min(1).max(100) }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      const res = await service.deleteLeadsBatch(tenantId, input.crmClientIds);
      emitLeadsUpdatedSafe(tenantId, input.crmClientIds[0] ?? null, "deleted_batch");
      return res;
    }),
});
