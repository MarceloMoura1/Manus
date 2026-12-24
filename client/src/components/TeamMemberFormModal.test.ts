import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_MODULE_KEYS,
  canManageRestaurantMotoboys,
  extractUserAllowedModules,
  isMotoboyAccount,
  NICHE_PRESETS,
  serializeUserPermissionsFromModules,
} from "@shared/tenant-modules";
import { buildExclusiveMotoboyPermissions, getPresetModulesForRole } from "./TeamMemberFormModal";

describe("Regra de exibição + Novo Motoboy (exclusivo nicho Restaurante) e modal dedicado", () => {
  it("restringe + Novo Motoboy ao nicho Restaurante com pelo menos um módulo de motoboy/delivery (sem depender de Tickets - Restaurante)", () => {
    // Outros nichos nunca exibem + Novo Motoboy
    expect(canManageRestaurantMotoboys("prestacao_servicos", ALL_MODULE_KEYS)).toBe(false);
    expect(canManageRestaurantMotoboys("ecommerce", ["motoboy", "delivery", "rastreamento"])).toBe(false);
    expect(canManageRestaurantMotoboys("personalizado", ["motoboy", "delivery"])).toBe(false);

    // Restaurante com APENAS Tickets - Restaurante NÃO força + Novo Motoboy
    expect(canManageRestaurantMotoboys("restaurante", ["atendimento", "chamados_restaurante"])).toBe(false);
    expect(canManageRestaurantMotoboys("restaurante", [])).toBe(false);

    // Restaurante com qualquer módulo de entrega/motoboy exibe + Novo Motoboy mesmo sem Tickets - Restaurante
    expect(canManageRestaurantMotoboys("restaurante", ["motoboy"])).toBe(true);
    expect(canManageRestaurantMotoboys("restaurante", ["delivery"])).toBe(true);
    expect(canManageRestaurantMotoboys("restaurante", ["rastreamento"])).toBe(true);
    expect(canManageRestaurantMotoboys("restaurante", ["atendimento", "motoboy"])).toBe(true);

    // Restaurante sem lista explícita (preset padrão) também habilita
    expect(canManageRestaurantMotoboys("restaurante", null)).toBe(true);
  });

  it("gera permissões exclusivas do Portal do Motoboy sem vazar atendimento, tickets, CRM ou ERP", () => {
    const result = buildExclusiveMotoboyPermissions(ALL_MODULE_KEYS);
    expect(result.selectedModules).toEqual(["delivery", "rastreamento", "motoboy"]);
    expect(result.permissions).toContain("motoboy");

    const allowed = extractUserAllowedModules(result.permissions);
    expect(allowed).toEqual(["delivery", "rastreamento", "motoboy"]);
    expect(allowed).not.toContain("atendimento");
    expect(allowed).not.toContain("chamados");
    expect(allowed).not.toContain("chamados_restaurante");
    expect(allowed).not.toContain("assistente_ia");
    expect(allowed.some((k) => k.startsWith("crm.") || k.startsWith("erp."))).toBe(false);

    // Fallback mínimo quando nenhum dos 3 módulos está na lista da empresa
    const minimal = buildExclusiveMotoboyPermissions(["atendimento"]);
    expect(minimal.selectedModules).toEqual(["motoboy"]);
    expect(minimal.permissions).toContain("motoboy");
  });

  it("renderiza modal dedicado Cadastrar Novo Motoboy sem placeholders de exemplo e sem grade de 22 módulos", () => {
    const modalSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/TeamMemberFormModal.tsx"),
      "utf8"
    );
    const start = modalSource.indexOf("if (isDedicatedMotoboyCreate)");
    expect(start).toBeGreaterThan(-1);
    const end = modalSource.indexOf("  return (\n    <Dialog open={open}", start);
    const motoboyCreateBlock = modalSource.slice(start, end > start ? end : start + 6500);

    // Sem placeholders de exemplo nos campos do modal de motoboy
    expect(motoboyCreateBlock).not.toContain("placeholder=");
    expect(motoboyCreateBlock).not.toContain("Ex: Carlos Silva");
    expect(motoboyCreateBlock).not.toContain("operador@empresa.com.br");
    expect(motoboyCreateBlock).not.toContain("(41) 99999-0000");
    expect(motoboyCreateBlock).not.toContain("Mínimo 6 caracteres");

    // Sem grade de permissões de operador
    expect(motoboyCreateBlock).not.toContain("Permissões de Acesso");
    expect(motoboyCreateBlock).not.toContain("módulos liberados");

    // Campos essenciais + resumo fixo exclusivo do Portal do Motoboy
    expect(motoboyCreateBlock).toContain("Nome completo *");
    expect(motoboyCreateBlock).toContain("E-mail de acesso *");
    expect(motoboyCreateBlock).toContain("Telefone (opcional)");
    expect(motoboyCreateBlock).toContain("Senha provisória *");
    expect(motoboyCreateBlock).toContain("Acesso exclusivo do Portal do Motoboy");

    // AdminUnifiedHub usa canManageRestaurantMotoboys e isMotoboyAccount (nunca permissions.includes("motoboy"))
    const hubSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/AdminUnifiedHub.tsx"),
      "utf8"
    );
    expect(hubSource).toContain("canManageRestaurantMotoboys(");
    expect(hubSource).toContain("isMotoboyAccount(user.role, user.permissions)");
    expect(hubSource).not.toContain('user.permissions?.includes("motoboy")');
    expect(hubSource).toContain("{canManageMotoboys && (");
    expect(hubSource).not.toContain("const isRestaurantNiche = hasDeliveryFeature");
  });

  it("não classifica admin/manager/agent/viewer com módulo motoboy como Motoboy e preserva troca de cargo", () => {
    const restaurantModules = NICHE_PRESETS.restaurante;
    const allAdminPerms = serializeUserPermissionsFromModules(restaurantModules);

    // Admin com todos os 16 módulos (incluindo 'motoboy') NÃO é motoboy
    expect(isMotoboyAccount("admin", allAdminPerms)).toBe(false);
    // Gerente com módulo 'motoboy' NÃO é motoboy
    expect(isMotoboyAccount("manager", allAdminPerms)).toBe(false);
    // Atendente com módulo 'atendimento' + 'motoboy' NÃO é motoboy
    expect(isMotoboyAccount("agent", ["home", "settings", "notifications", "atendimento", "motoboy"])).toBe(false);
    // Visualizador com módulo 'motoboy' NÃO é motoboy
    expect(isMotoboyAccount("viewer", ["home", "settings", "notifications", "motoboy"])).toBe(false);

    // Conta exclusiva de motoboy É motoboy
    const motoboyAccount = buildExclusiveMotoboyPermissions(restaurantModules);
    expect(isMotoboyAccount("agent", motoboyAccount.permissions)).toBe(true);
    expect(isMotoboyAccount("motoboy", [])).toBe(true);

    // Ao trocar o cargo de motoboy para admin/manager/agent/viewer, o usuário deixa de ser classificado como motoboy
    for (const nextRole of ["admin", "manager", "agent", "viewer"] as const) {
      const nextModules = getPresetModulesForRole(nextRole, restaurantModules);
      const nextPermissions = serializeUserPermissionsFromModules(nextModules);
      expect(isMotoboyAccount(nextRole, nextPermissions)).toBe(false);
    }
  });
});

