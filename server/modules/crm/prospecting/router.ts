import { router, megadeskProcedure } from "../../../_core/trpc";
import { requireCrmLeadAccess } from "../../../crm-access";
import {
  prospectingImportInputSchema,
  prospectingSearchInputSchema,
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

  search: megadeskProcedure
    .input(prospectingSearchInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.searchBusinesses(tenantId, input);
    }),

  importLeads: megadeskProcedure
    .input(prospectingImportInputSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmLeadAccess(ctx);
      return service.importProspectedLeads(tenantId, input, actorName(ctx));
    }),
});

