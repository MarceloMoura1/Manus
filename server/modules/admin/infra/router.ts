import { z } from "zod";
import { router, adminProcedure } from "../../../_core/trpc";
import {
  collectInfraSnapshot,
  collectProspectingTokens,
  collectTenantStorage,
  collectUserPresence,
} from "./infra-service";
import { listSecurityEvents } from "./security-events";

export const adminInfraRouter = router({
  snapshot: adminProcedure.query(() => collectInfraSnapshot()),
  prospectingTokens: adminProcedure.query(() => collectProspectingTokens()),
  tenantStorage: adminProcedure.query(() => collectTenantStorage()),
  securityEvents: adminProcedure
    .input(
      z
        .object({
          severity: z.enum(["info", "warning", "critical"]).optional(),
          source: z.enum(["megaadmin", "host_auth_log"]).optional(),
          limit: z.number().int().min(1).max(300).optional(),
        })
        .optional(),
    )
    .query(({ input }) => listSecurityEvents(input ?? {})),
  userPresence: adminProcedure.query(() => collectUserPresence()),
});

export type AdminInfraRouter = typeof adminInfraRouter;

