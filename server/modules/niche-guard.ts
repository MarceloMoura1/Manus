import { TRPCError } from "@trpc/server";
import type mysql from "mysql2/promise";
import { getPool } from "../db";
import {
  hasDeliveryFeature,
  isModuleEnabled,
  resolveTenantEnabledModules,
  type TenantModuleKey,
  type TenantNicheProfile,
} from "../../shared/tenant-modules";

export interface TenantNicheContext {
  clientId: string;
  nicheProfile: TenantNicheProfile;
  enabledModules: TenantModuleKey[];
}

export type NicheQueryExecutor = Pick<mysql.Pool, "execute">;

/**
 * Consulta niche_profile e enabled_modules diretamente do banco MySQL
 * para o tenant informado. Nunca confia em valores enviados pelo cliente/browser.
 */
export async function getTenantNicheContext(
  clientId: string,
  pool: NicheQueryExecutor = getPool()
): Promise<TenantNicheContext | null> {
  const normalizedId = String(clientId ?? "").trim();
  if (!normalizedId) return null;

  const [rows] = (await pool.execute(
    "SELECT niche_profile, enabled_modules FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1",
    [normalizedId]
  )) as any[];

  const row = rows?.[0];
  if (!row) return null;

  const rawProfile = String(row.niche_profile || "personalizado").trim();
  const nicheProfile = (
    ["restaurante", "prestacao_servicos", "ecommerce", "personalizado"].includes(rawProfile)
      ? rawProfile
      : "personalizado"
  ) as TenantNicheProfile;

  const enabledModules = resolveTenantEnabledModules(nicheProfile, row.enabled_modules);
  return {
    clientId: normalizedId,
    nicheProfile,
    enabledModules,
  };
}

/**
 * Indica se o tenant possui os recursos completos de Delivery & Motoboy liberados
 * (nicho restaurante nativo, personalizado ou ativação explícita de Delivery/Motoboy no MegaAdmin).
 */
export function hasTenantDeliveryAccess(ctx: TenantNicheContext | null | undefined): boolean {
  if (!ctx) return false;
  return hasDeliveryFeature(ctx.nicheProfile, ctx.enabledModules);
}

/**
 * Garante isolamento estrito de nicho no backend.
 * Quando o recurso exige o fluxo de `restaurante` (Delivery/Motoboy), permite também
 * tenants em `personalizado` (ou outro nicho) que possuam Delivery/Rastreamento liberado no MegaAdmin.
 * Lança TRPCError FORBIDDEN caso o tenant não exista ou não tenha acesso permitido.
 */
export async function assertTenantNiche(
  clientId: string,
  allowedNiches: readonly TenantNicheProfile[],
  pool: NicheQueryExecutor = getPool()
): Promise<TenantNicheContext> {
  const ctx = await getTenantNicheContext(clientId, pool);
  if (!ctx) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Tenant não encontrado ou sem permissão para acessar este recurso.",
    });
  }

  const allowsRestaurantDelivery =
    allowedNiches.includes("restaurante") && hasTenantDeliveryAccess(ctx);

  if (!allowedNiches.includes(ctx.nicheProfile) && !allowsRestaurantDelivery) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Recurso exclusivo para o nicho ${allowedNiches.join(", ")} (ou módulo Delivery habilitado). Acesso bloqueado para o perfil "${ctx.nicheProfile}".`,
    });
  }

  return ctx;
}

/**
 * Garante explicitamente que o tenant tem acesso aos recursos de Delivery / Motoboy / Rastreamento ao Vivo.
 */
export async function assertDeliveryAccess(
  clientId: string,
  pool: NicheQueryExecutor = getPool()
): Promise<TenantNicheContext> {
  return assertTenantNiche(clientId, ["restaurante"], pool);
}

/**
 * Garante no backend que um módulo específico está habilitado para o tenant.
 * Lança TRPCError FORBIDDEN caso o módulo esteja desabilitado.
 */
export async function assertTenantModule(
  clientId: string,
  moduleKey: TenantModuleKey,
  pool: NicheQueryExecutor = getPool()
): Promise<TenantNicheContext> {
  const ctx = await getTenantNicheContext(clientId, pool);
  if (!ctx) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Tenant não encontrado ou sem permissão para acessar este módulo.",
    });
  }

  if (!isModuleEnabled(ctx.enabledModules, moduleKey)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Módulo "${moduleKey}" não está habilitado para este tenant.`,
    });
  }

  return ctx;
}

