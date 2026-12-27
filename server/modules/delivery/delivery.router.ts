import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, megadeskProcedure, publicProcedure } from "../../_core/trpc";
import { getActiveClientUser } from "../../db-chamados";
import { isTenantAdminRole } from "../ai-memory/tenant-ai-memory";
import {
  acceptDeliveryOrder,
  assertMotoboyOrAdmin,
  assignMotoboyToOrder,
  cancelDeliveryOrder,
  completeDeliveryOrder,
  confirmRestaurantOrderToKitchen,
  createDeliveryOrderForTicket,
  createRestaurantOrderWithTicket,
  ensureRestaurantTicketStatuses,
  getCustomerDeliveryOrdersHistory,
  getDeliveryLiveOverview,
  getDeliveryOrderByTicket,
  getDeliveryPayoutReport,
  getMotoboyHistory,
  getMotoboyQueue,
  getPublicDeliveryTrackByToken,
  getRestaurantMenuCatalog,
  ingestExternalDeliveryOrder,
  listTenantMotoboys,
  quickCreateTenantMotoboy,
  startDeliveryRoute,
  toggleUserMotoboyTag,
  updateDeliveryOrderDetails,
  updateDeliveryStage,
  updateMotoboyLocation,
} from "./delivery.service";

const orderSourceSchema = z.enum(["site", "whatsapp", "manual"]);
const addressTypeSchema = z.enum(["casa", "apartamento", "comercial", "outro"]);
const stageLabelSchema = z.enum([
  "Novo Pedido",
  "Em Preparo",
  "Pronto p/ Motoboy",
  "Em Rota com Motoboy",
  "Entregue",
]);
const historyPeriodSchema = z.enum(["today", "week", "month", "custom"]);
const deliveryItemSchema = z.object({
  productPublicId: z.string().max(64).nullable().optional(),
  sku: z.string().max(80).nullable().optional(),
  name: z.string().min(1).max(180),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0),
});

export const deliveryRouter = router({
  getStatuses: megadeskProcedure.query(async ({ ctx }) => {
    const statuses = await ensureRestaurantTicketStatuses(ctx.tenantId);
    return { statuses };
  }),

  menuCatalog: megadeskProcedure
    .input(z.object({ search: z.string().max(120).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const items = await getRestaurantMenuCatalog(ctx.tenantId, input?.search);
      return { items };
    }),

  getByTicket: megadeskProcedure
    .input(z.object({ ticketId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const order = await getDeliveryOrderByTicket(ctx.tenantId, input.ticketId);
      return { order };
    }),

  createOrder: megadeskProcedure
    .input(
      z.object({
        customerId: z.string().min(1).max(80),
        customerName: z.string().min(1).max(180),
        customerPhone: z.string().min(4).max(40),
        company: z.string().max(180).optional(),
        title: z.string().max(200).optional(),
        observations: z.string().max(2000).optional(),
        priority: z.enum(["baixa", "media", "alta", "critica"]).default("media"),
        orderSource: orderSourceSchema.default("manual"),
        items: z.array(deliveryItemSchema).optional(),
        itemsSummary: z.string().max(4000).default(""),
        orderTotal: z.number().min(0).default(0),
        deliveryFee: z.number().min(0).default(0),
        paymentMethod: z.string().min(1).max(80).default("A combinar"),
        deliveryAddress: z.string().min(3).max(1000),
        addressType: addressTypeSchema.default("casa"),
        addressComplement: z.string().max(255).nullable().optional(),
        destinationLat: z.number().nullable().optional(),
        destinationLng: z.number().nullable().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = (await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "")) ?? {
        userId: ctx.operationalUserId || ctx.userEmail || "system",
        userName: ctx.userEmail || "Operador",
      };
      return createRestaurantOrderWithTicket({
        ...input,
        clientId: ctx.tenantId,
        actor,
      });
    }),

  ingestSiteOrder: megadeskProcedure
    .input(
      z.object({
        customerName: z.string().max(180).optional(),
        customerPhone: z.string().max(40).optional(),
        customerEmail: z.string().email().optional().or(z.literal("")),
        customerCpf: z.string().max(24).optional(),
        deliveryAddress: z.string().max(1000).optional(),
        addressType: addressTypeSchema.default("casa"),
        addressComplement: z.string().max(255).nullable().optional(),
        destinationLat: z.number().nullable().optional(),
        destinationLng: z.number().nullable().optional(),
        paymentMethod: z.string().min(1).max(80).default("Pago online"),
        deliveryFee: z.number().min(0).default(0),
        observations: z.string().max(2000).optional(),
        items: z
          .array(
            z.object({
              productPublicId: z.string().max(64).nullable().optional(),
              sku: z.string().max(80).nullable().optional(),
              name: z.string().min(1).max(180),
              quantity: z.number().positive(),
              unitPrice: z.number().min(0).optional(),
            })
          )
          .min(1),
      })
    )
    .mutation(async ({ input, ctx }) => {
      return ingestExternalDeliveryOrder({
        ...input,
        clientId: ctx.tenantId,
        orderSource: "site",
      });
    }),

  upsertForTicket: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        orderSource: orderSourceSchema.default("manual"),
        items: z.array(deliveryItemSchema).optional(),
        itemsSummary: z.string().max(4000).default(""),
        orderTotal: z.number().min(0).default(0),
        deliveryFee: z.number().min(0).default(0),
        paymentMethod: z.string().min(1).max(80).default("A combinar"),
        customerName: z.string().min(1).max(180),
        customerPhone: z.string().min(4).max(40),
        deliveryAddress: z.string().min(3).max(1000),
        addressType: addressTypeSchema.default("casa"),
        addressComplement: z.string().max(255).nullable().optional(),
        destinationLat: z.number().nullable().optional(),
        destinationLng: z.number().nullable().optional(),
        motoboyUserId: z.string().max(128).nullable().optional(),
        routeSequence: z.number().int().min(1).default(1),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const existing = await getDeliveryOrderByTicket(ctx.tenantId, input.ticketId);
      if (existing) {
        return {
          order: await assignMotoboyToOrder({
            clientId: ctx.tenantId,
            ticketId: input.ticketId,
            motoboyUserId: input.motoboyUserId ?? existing.motoboyUserId,
            routeSequence: input.routeSequence,
            deliveryFee: input.deliveryFee,
            actorUserId: actor?.userId || ctx.operationalUserId,
            actorUserName: actor?.userName || ctx.userEmail || "Operador",
          }),
        };
      }
      const order = await createDeliveryOrderForTicket({
        ...input,
        clientId: ctx.tenantId,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
      return { order };
    }),

  updateOrderDetails: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        customerName: z.string().max(180).optional(),
        customerPhone: z.string().max(40).optional(),
        items: z.array(deliveryItemSchema).optional(),
        deliveryFee: z.number().min(0).optional(),
        paymentMethod: z.string().max(80).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const order = await updateDeliveryOrderDetails({
        ...input,
        clientId: ctx.tenantId,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
      return { ok: true, order };
    }),

  assignMotoboy: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        motoboyUserId: z.string().max(128).nullable(),
        routeSequence: z.number().int().min(1).optional(),
        deliveryFee: z.number().min(0).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const order = await assignMotoboyToOrder({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        motoboyUserId: input.motoboyUserId,
        routeSequence: input.routeSequence,
        deliveryFee: input.deliveryFee,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
      return { ok: true, order };
    }),

  acceptOrder: megadeskProcedure
    .input(z.object({ ticketId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const auth = await assertMotoboyOrAdmin({
        clientId: ctx.tenantId,
        userId: ctx.operationalUserId,
        role: ctx.operationalUserRole || ctx.user?.role,
        permissions: ctx.operationalPermissions,
      });
      const actor = await getActiveClientUser(ctx.tenantId, auth.userId);
      const order = await acceptDeliveryOrder({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        motoboyUserId: auth.userId,
        actorUserName: actor?.userName || ctx.userEmail || "Motoboy",
        isAdmin: auth.isAdmin,
      });
      return { ok: true, order };
    }),

  confirmOrderToKitchen: megadeskProcedure
    .input(z.object({ ticketId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      return confirmRestaurantOrderToKitchen({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
    }),

  updateStage: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        stageLabel: stageLabelSchema,
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const order = await updateDeliveryStage({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        stageLabel: input.stageLabel,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
      return { ok: true, order };
    }),

  cancelOrder: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        reason: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const order = await cancelDeliveryOrder({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        reason: input.reason,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Operador",
      });
      return { ok: true, order };
    }),

  quickCreateMotoboy: megadeskProcedure
    .input(
      z.object({
        name: z.string().min(2).max(180),
        email: z.string().email(),
        password: z.string().min(6),
        phone: z.string().max(40).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (!isTenantAdminRole(ctx.operationalUserRole) && !isTenantAdminRole(ctx.user?.role)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem cadastrar motoboys.",
        });
      }
      return quickCreateTenantMotoboy({
        clientId: ctx.tenantId,
        ...input,
      });
    }),

  startRoute: megadeskProcedure
    .input(z.object({ ticketId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const actor = await getActiveClientUser(ctx.tenantId, ctx.operationalUserId ?? "");
      const isAdmin = isTenantAdminRole(ctx.operationalUserRole) || isTenantAdminRole(ctx.user?.role);
      return startDeliveryRoute({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        actorUserId: actor?.userId || ctx.operationalUserId,
        actorUserName: actor?.userName || ctx.userEmail || "Motoboy",
        isAdmin,
      });
    }),

  myQueue: megadeskProcedure.query(async ({ ctx }) => {
    const auth = await assertMotoboyOrAdmin({
      clientId: ctx.tenantId,
      userId: ctx.operationalUserId,
      role: ctx.operationalUserRole || ctx.user?.role,
      permissions: ctx.operationalPermissions,
    });
    const orders = await getMotoboyQueue({
      clientId: ctx.tenantId,
      motoboyUserId: auth.userId,
    });
    return { orders };
  }),

  myHistory: megadeskProcedure
    .input(
      z
        .object({
          period: historyPeriodSchema.default("today"),
          startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .default({ period: "today" })
    )
    .query(async ({ input, ctx }) => {
      const auth = await assertMotoboyOrAdmin({
        clientId: ctx.tenantId,
        userId: ctx.operationalUserId,
        role: ctx.operationalUserRole || ctx.user?.role,
        permissions: ctx.operationalPermissions,
      });
      return getMotoboyHistory({
        clientId: ctx.tenantId,
        motoboyUserId: auth.userId,
        period: input.period,
        startDate: input.startDate,
        endDate: input.endDate,
      });
    }),

  updateMotoboyLocation: megadeskProcedure
    .input(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        speed: z.number().nullable().optional(),
        heading: z.number().nullable().optional(),
        activeOrderId: z.string().max(64).nullable().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const auth = await assertMotoboyOrAdmin({
        clientId: ctx.tenantId,
        userId: ctx.operationalUserId,
        role: ctx.operationalUserRole || ctx.user?.role,
        permissions: ctx.operationalPermissions,
      });
      return updateMotoboyLocation({
        clientId: ctx.tenantId,
        motoboyUserId: auth.userId,
        lat: input.lat,
        lng: input.lng,
        speed: input.speed ?? null,
        heading: input.heading ?? null,
        activeOrderId: input.activeOrderId ?? null,
      });
    }),

  completeDelivery: megadeskProcedure
    .input(
      z.object({
        ticketId: z.string().min(1),
        deliveryCode: z.string().min(4).max(8),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const auth = await assertMotoboyOrAdmin({
        clientId: ctx.tenantId,
        userId: ctx.operationalUserId,
        role: ctx.operationalUserRole || ctx.user?.role,
        permissions: ctx.operationalPermissions,
      });
      const actor = await getActiveClientUser(ctx.tenantId, auth.userId);
      return completeDeliveryOrder({
        clientId: ctx.tenantId,
        ticketId: input.ticketId,
        deliveryCode: input.deliveryCode,
        motoboyUserId: auth.userId,
        isAdmin: auth.isAdmin,
        actorUserName: actor?.userName || ctx.userEmail || "Motoboy",
      });
    }),

  listMotoboys: megadeskProcedure.query(async ({ ctx }) => {
    return listTenantMotoboys(ctx.tenantId);
  }),

  liveOverview: megadeskProcedure.query(async ({ ctx }) => {
    return getDeliveryLiveOverview(ctx.tenantId);
  }),

  customerOrders: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      return getCustomerDeliveryOrdersHistory({
        clientId: ctx.tenantId,
        crmClientId: input.crmClientId,
      });
    }),

  payoutReport: megadeskProcedure
    .input(
      z
        .object({
          motoboyUserId: z.string().optional(),
          preset: historyPeriodSchema.default("today"),
          startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .default({ preset: "today" })
    )
    .query(async ({ input, ctx }) => {
      return getDeliveryPayoutReport({
        clientId: ctx.tenantId,
        motoboyUserId: input.motoboyUserId,
        preset: input.preset,
        startDate: input.startDate,
        endDate: input.endDate,
      });
    }),

  publicTrackByToken: publicProcedure
    .input(z.object({ token: z.string().trim().min(16).max(64) }))
    .query(async ({ input }) => {
      return getPublicDeliveryTrackByToken(input.token);
    }),

  toggleMotoboyTag: megadeskProcedure
    .input(
      z.object({
        userId: z.string().min(1),
        enabled: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (!isTenantAdminRole(ctx.operationalUserRole) && !isTenantAdminRole(ctx.user?.role)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem marcar usuários como motoboy.",
        });
      }
      return toggleUserMotoboyTag({
        clientId: ctx.tenantId,
        userId: input.userId,
        enabled: input.enabled,
      });
    }),
});
