import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, megadeskAdminProcedure, adminProcedure } from "../../_core/trpc";
import { INTEGRATION_PLATFORM_IDS } from "../../../shared/integrations-catalog";
import {
  clearTenantIntegration,
  enqueueIntegrationSync,
  listClientWebsiteCatalogPreview,
  listIntegrationSyncHistory,
  listTenantIntegrations,
  recheckAllTenantIntegrations,
  saveTenantIntegration,
  testTenantIntegrationConnection,
  toggleTenantIntegration,
} from "./service";

const providerSchema = z.enum(INTEGRATION_PLATFORM_IDS);
const syncActionSchema = z.enum(["health_check", "manual_sync", "scheduled_sync"]);
const websiteSiteEntrySchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().max(80).default(""),
  siteUrl: z.string().max(255).default(""),
  syncEndpointUrl: z.string().max(500).default(""),
  enabled: z.boolean().default(true),
  credential: z.string().max(2048).optional(),
});

const websiteConfigSchema = z
  .object({
    syncEndpointUrl: z.string().max(500).default(""),
    includeInactive: z.boolean().default(false),
    sites: z.array(websiteSiteEntrySchema).max(20).optional(),
    syncScope: z.enum(["all_active", "selected"]).optional(),
    selectedProductIds: z.array(z.string().max(80)).max(200).optional(),
  })
  .optional();

function requireTenantId(ctx: { tenantId?: string }): string {
  const tenantId = typeof ctx.tenantId === "string" ? ctx.tenantId.trim() : "";
  if (!tenantId) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Sessão MegaDesk inválida. Faça login novamente.",
    });
  }
  return tenantId;
}

function resolveActorLabel(ctx: any): string {
  if (typeof ctx?.userEmail === "string" && ctx.userEmail.trim()) {
    return ctx.userEmail.trim();
  }
  if (typeof ctx?.user?.email === "string" && ctx.user.email.trim()) {
    return `megaadmin:${ctx.user.email.trim()}`;
  }
  if (typeof ctx?.operationalUserId === "string" && ctx.operationalUserId.trim()) {
    return ctx.operationalUserId.trim();
  }
  return "admin";
}

/**
 * Router tRPC para Administração do cliente no MegaDesk (`trpc.integrations.*`).
 * Isolamento estrito pelo `ctx.tenantId` autenticado (nunca aceita clientId arbitrário de outro tenant).
 */
export const integrationsRouter = router({
  list: megadeskAdminProcedure.query(async ({ ctx }) => {
    return listTenantIntegrations(requireTenantId(ctx));
  }),

  saveConfig: megadeskAdminProcedure
    .input(
      z.object({
        provider: providerSchema,
        enabled: z.boolean(),
        identifier: z.string().max(255).default(""),
        credential: z.string().max(2048).optional(),
        notes: z.string().max(1000).optional(),
        websiteConfig: websiteConfigSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      return saveTenantIntegration({
        clientId: requireTenantId(ctx),
        provider: input.provider,
        enabled: input.enabled,
        identifier: input.identifier,
        credential: input.credential,
        notes: input.notes,
        websiteConfig: input.websiteConfig,
        actor: resolveActorLabel(ctx),
      });
    }),

  toggleEnabled: megadeskAdminProcedure
    .input(
      z.object({
        provider: providerSchema,
        enabled: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return toggleTenantIntegration({
        clientId: requireTenantId(ctx),
        provider: input.provider,
        enabled: input.enabled,
        actor: resolveActorLabel(ctx),
      });
    }),

  clearConfig: megadeskAdminProcedure
    .input(z.object({ provider: providerSchema }))
    .mutation(async ({ ctx, input }) => {
      return clearTenantIntegration({
        clientId: requireTenantId(ctx),
        provider: input.provider,
        actor: resolveActorLabel(ctx),
      });
    }),

  testConnection: megadeskAdminProcedure
    .input(
      z.object({
        provider: providerSchema,
        identifier: z.string().max(255).optional(),
        credential: z.string().max(2048).optional(),
        enabled: z.boolean().optional(),
        websiteConfig: websiteConfigSchema,
        persistCheck: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return testTenantIntegrationConnection({
        clientId: requireTenantId(ctx),
        provider: input.provider,
        identifier: input.identifier,
        credential: input.credential,
        enabled: input.enabled,
        websiteConfig: input.websiteConfig,
        persistCheck: input.persistCheck,
        actor: resolveActorLabel(ctx),
      });
    }),

  listWebsiteCatalogPreview: megadeskAdminProcedure.query(async ({ ctx }) => {
    return listClientWebsiteCatalogPreview(requireTenantId(ctx));
  }),

  recheckAll: megadeskAdminProcedure.mutation(async ({ ctx }) => {
    return recheckAllTenantIntegrations({
      clientId: requireTenantId(ctx),
      actor: resolveActorLabel(ctx),
    });
  }),

  enqueueSync: megadeskAdminProcedure
    .input(
      z.object({
        provider: providerSchema,
        action: syncActionSchema.default("manual_sync"),
        executeImmediately: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return enqueueIntegrationSync({
        clientId: requireTenantId(ctx),
        provider: input.provider,
        action: input.action,
        executeImmediately: input.executeImmediately,
        actor: resolveActorLabel(ctx),
      });
    }),

  history: megadeskAdminProcedure
    .input(
      z
        .object({
          provider: providerSchema.optional(),
          limit: z.number().int().min(1).max(100).default(30),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      return listIntegrationSyncHistory({
        clientId: requireTenantId(ctx),
        provider: input?.provider,
        limit: input?.limit ?? 30,
      });
    }),
});

/**
 * Router tRPC para o MegaAdmin (`trpc.admin.integrations.*`).
 * Restrito a administradores globais (`adminProcedure`) com seleção explícita de `clientId`.
 */
export const adminIntegrationsRouter = router({
  list: adminProcedure
    .input(z.object({ clientId: z.string().min(1).max(80) }))
    .query(async ({ input }) => {
      return listTenantIntegrations(input.clientId);
    }),

  saveConfig: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema,
        enabled: z.boolean(),
        identifier: z.string().max(255).default(""),
        credential: z.string().max(2048).optional(),
        notes: z.string().max(1000).optional(),
        websiteConfig: websiteConfigSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      return saveTenantIntegration({
        clientId: input.clientId,
        provider: input.provider,
        enabled: input.enabled,
        identifier: input.identifier,
        credential: input.credential,
        notes: input.notes,
        websiteConfig: input.websiteConfig,
        actor: resolveActorLabel(ctx),
      });
    }),

  toggleEnabled: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema,
        enabled: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return toggleTenantIntegration({
        clientId: input.clientId,
        provider: input.provider,
        enabled: input.enabled,
        actor: resolveActorLabel(ctx),
      });
    }),

  clearConfig: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      return clearTenantIntegration({
        clientId: input.clientId,
        provider: input.provider,
        actor: resolveActorLabel(ctx),
      });
    }),

  testConnection: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema,
        identifier: z.string().max(255).optional(),
        credential: z.string().max(2048).optional(),
        enabled: z.boolean().optional(),
        websiteConfig: websiteConfigSchema,
        persistCheck: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return testTenantIntegrationConnection({
        clientId: input.clientId,
        provider: input.provider,
        identifier: input.identifier,
        credential: input.credential,
        enabled: input.enabled,
        websiteConfig: input.websiteConfig,
        persistCheck: input.persistCheck,
        actor: resolveActorLabel(ctx),
      });
    }),

  listWebsiteCatalogPreview: adminProcedure
    .input(z.object({ clientId: z.string().min(1).max(80) }))
    .query(async ({ input }) => {
      return listClientWebsiteCatalogPreview(input.clientId);
    }),

  recheckAll: adminProcedure
    .input(z.object({ clientId: z.string().min(1).max(80) }))
    .mutation(async ({ ctx, input }) => {
      return recheckAllTenantIntegrations({
        clientId: input.clientId,
        actor: resolveActorLabel(ctx),
      });
    }),

  enqueueSync: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema,
        action: syncActionSchema.default("manual_sync"),
        executeImmediately: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return enqueueIntegrationSync({
        clientId: input.clientId,
        provider: input.provider,
        action: input.action,
        executeImmediately: input.executeImmediately,
        actor: resolveActorLabel(ctx),
      });
    }),

  history: adminProcedure
    .input(
      z.object({
        clientId: z.string().min(1).max(80),
        provider: providerSchema.optional(),
        limit: z.number().int().min(1).max(100).default(30),
      })
    )
    .query(async ({ input }) => {
      return listIntegrationSyncHistory({
        clientId: input.clientId,
        provider: input.provider,
        limit: input.limit,
      });
    }),
});

