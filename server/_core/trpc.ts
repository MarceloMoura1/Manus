import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { assertOperationalCsrf, clearOperationalSessionCookie } from "./megadesk-session";
import { getWriteFreezeCoordinator, WriteFreezeError } from "../write-freeze";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const createCallerFactory = t.createCallerFactory;

const MARK_AS_READ_DEDUP_WINDOW_MS = 3_000;
const recentMarkAsReadByKey = new Map<string, number>();

export function isDuplicateMarkAsReadInWindow(tenantId: string, conversationId: string, now = Date.now()): boolean {
  const lastAt = recentMarkAsReadByKey.get(`${tenantId}:${conversationId}`) ?? 0;
  return now - lastAt < MARK_AS_READ_DEDUP_WINDOW_MS;
}

export function recordMarkAsReadExecution(tenantId: string, conversationId: string, now = Date.now()): void {
  recentMarkAsReadByKey.set(`${tenantId}:${conversationId}`, now);
  if (recentMarkAsReadByKey.size > 2000) {
    for (const [k, ts] of recentMarkAsReadByKey) {
      if (now - ts >= MARK_AS_READ_DEDUP_WINDOW_MS) recentMarkAsReadByKey.delete(k);
    }
  }
}

const READ_ONLY_MUTATION_PATHS = new Set<string>([
  "megadesk.refreshSession",
]);

const enforceWriteFreeze = t.middleware(async opts => {
  if (opts.type !== "mutation") return opts.next();
  // refreshSession apenas valida e devolve permissões sem gravar no banco
  if (READ_ONLY_MUTATION_PATHS.has(opts.path)) return opts.next();

  const tenantId = typeof opts.ctx.tenantId === "string" ? opts.ctx.tenantId : null;

  // Defesa contra rajadas/loops de markAsRead vindos de abas antigas em cache:
  // evita adquirir write-lease em disco no WriteFreezeCoordinator para chamadas duplicadas.
  if (opts.path === "conversations.markAsRead" && tenantId) {
    const rawInput = await opts.getRawInput();
    const convId =
      rawInput && typeof rawInput === "object" && "conversationId" in rawInput
        ? String((rawInput as { conversationId?: unknown }).conversationId ?? "")
        : "";
    if (convId && isDuplicateMarkAsReadInWindow(tenantId, convId)) {
      return opts.next();
    }
  }

  try {
    return await getWriteFreezeCoordinator().withWriteLease(`trpc:${opts.path}`, () => opts.next(), tenantId);
  } catch (error) {
    if (error instanceof WriteFreezeError) {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: error.code });
    }
    throw error;
  }
});

const writeGuardedProcedure = t.procedure.use(enforceWriteFreeze);
export const publicProcedure = writeGuardedProcedure;
export const isolatedProcedure = writeGuardedProcedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = writeGuardedProcedure.use(requireUser);

// MegaDesk procedures require an opaque server-side session.
const requireTenant = t.middleware(async opts => {
  const { ctx, next } = opts;
  const tenantId = ctx.tenantId;
  const trustedTestContext = process.env.NODE_ENV === "test"
    && !ctx.operationalSessionId
    && Boolean(ctx.operationalUserId || tenantId);
  if (!tenantId || tenantId.trim() === '' || (!ctx.operationalSessionId && !trustedTestContext)) {
    if (ctx.res && ctx.req) {
      try { clearOperationalSessionCookie(ctx.res, ctx.req); } catch {}
    }
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: ctx.operationalSessionRejected
        ? "Empresa encerrada, inativa ou sessão inválida. Faça login novamente."
        : "Sessão MegaDesk inválida. Faça login novamente.",
    });
  }
  const headers = ctx.req?.headers ?? {};
  const legacyTenant = headers["x-tenant-id"];
  const legacyEmail = headers["x-user-email"];
  const legacyRole = headers["x-user-role"];
  if ((typeof legacyTenant === "string" && legacyTenant !== tenantId)
    || (typeof legacyEmail === "string" && legacyEmail.trim().toLowerCase() !== ctx.userEmail)
    || (typeof legacyRole === "string" && legacyRole !== ctx.operationalUserRole)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acesso operacional indisponível." });
  }
  const rawInput = await opts.getRawInput();
  if (rawInput && typeof rawInput === "object" && "clientId" in rawInput) {
    const requestedTenant = (rawInput as { clientId?: unknown }).clientId;
    if (typeof requestedTenant === "string" && requestedTenant !== tenantId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acesso operacional indisponível." });
    }
  }
  if (rawInput && typeof rawInput === "object" && "userEmail" in rawInput) {
    const requestedUser = (rawInput as { userEmail?: unknown }).userEmail;
    if (typeof requestedUser === "string" && ctx.userEmail && requestedUser.trim().toLowerCase() !== ctx.userEmail) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acesso operacional indisponível." });
    }
  }
  if (opts.type === "mutation" && !trustedTestContext) {
    try { assertOperationalCsrf(ctx.req); }
    catch { throw new TRPCError({ code: "FORBIDDEN", message: "Origem da requisição não autorizada." }); }
  }
  if (trustedTestContext) return next({ ctx: {
    ...ctx,
    tenantId,
    userEmail: ctx.userEmail ?? "test@example.invalid",
    operationalUserId: ctx.operationalUserId ?? "test-operational-user",
    operationalUserRole: ctx.operationalUserRole ?? "admin",
  } });
  if (!ctx.userEmail || !ctx.operationalUserId || !ctx.operationalUserRole) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão MegaDesk inválida. Faça login novamente." });
  }
  return next({ ctx: { ...ctx, tenantId, userEmail: ctx.userEmail, operationalUserId: ctx.operationalUserId, operationalUserRole: ctx.operationalUserRole } });
});
export const megadeskProcedure = writeGuardedProcedure.use(requireTenant);

export const megadeskAdminProcedure = megadeskProcedure.use(
  t.middleware(async opts => {
    if (opts.ctx.operationalUserRole !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return opts.next({ ctx: opts.ctx });
  }),
);

export const adminProcedure = writeGuardedProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
