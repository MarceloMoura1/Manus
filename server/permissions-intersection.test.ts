import { describe, expect, it } from "vitest";
import {
  ALL_MODULE_KEYS,
  CRM_SECTION_MODULES,
  ERP_SECTION_MODULES,
  extractUserAllowedModules,
  hasAnyCrmEnabled,
  hasAnyErpEnabled,
  isCrmSectionEnabled,
  isErpSectionEnabled,
  resolveEffectiveUserModules,
  serializeUserPermissionsFromModules,
  syncLegacyClientModules,
  type TenantModuleKey,
} from "@shared/tenant-modules";
import { resolveUserPermissions } from "./routers";

describe("Permissões em 2 Níveis: Empresa (Tenant) ∩ Usuário", () => {
  describe("1. Fórmula única de interseção (sem bypass para admin)", () => {
    it("bloqueia módulo ativo na empresa quando desmarcado no usuário, inclusive para role admin", () => {
      const companyModules: TenantModuleKey[] = [
        "atendimento",
        "chamados",
        "assistente_ia",
        "crm.resumo",
        "crm.clientes",
        "erp.resumo",
        "erp.vendas",
      ];
      const adminUser = {
        id: "u-admin-1",
        name: "Marcelo Moura",
        email: "marcelo@fayers.com.br",
        role: "admin" as const,
        status: "active" as const,
        permissions: serializeUserPermissionsFromModules(["atendimento", "chamados"]),
        passwordHash: "hash",
      };

      const companyLegacy = syncLegacyClientModules(companyModules, []);
      const resolvedPerms = resolveUserPermissions(adminUser, companyLegacy, companyModules);
      const effective = resolveEffectiveUserModules(companyModules, resolvedPerms);

      expect(effective).toEqual(["atendimento", "chamados"]);
      expect(effective).not.toContain("assistente_ia");
      expect(hasAnyCrmEnabled(effective)).toBe(false);
      expect(hasAnyErpEnabled(effective)).toBe(false);
    });

    it("bloqueia módulo marcado no usuário quando inativo na empresa (teto do tenant)", () => {
      const companyModules: TenantModuleKey[] = ["atendimento", "chamados"];
      const userPerms = serializeUserPermissionsFromModules([
        "atendimento",
        "chamados",
        "crm.clientes",
        "erp.vendas",
        "assistente_ia",
      ]);

      const effective = resolveEffectiveUserModules(companyModules, userPerms);
      expect(effective).toEqual(["atendimento", "chamados"]);
      expect(hasAnyCrmEnabled(effective)).toBe(false);
      expect(hasAnyErpEnabled(effective)).toBe(false);
    });

    it("permite somente sub-páginas específicas de CRM e ERP liberadas em ambos os níveis", () => {
      const companyModules: TenantModuleKey[] = [
        "atendimento",
        ...CRM_SECTION_MODULES.map((m) => m.key),
        ...ERP_SECTION_MODULES.map((m) => m.key),
      ];
      const userPerms = serializeUserPermissionsFromModules([
        "atendimento",
        "crm.clientes",
        "erp.vendas",
      ]);

      const effective = resolveEffectiveUserModules(companyModules, userPerms);
      expect(effective).toEqual(["atendimento", "crm.clientes", "erp.vendas"]);
      expect(hasAnyCrmEnabled(effective)).toBe(true);
      expect(isCrmSectionEnabled(effective, "clients")).toBe(true);
      expect(isCrmSectionEnabled(effective, "summary")).toBe(false);
      expect(isCrmSectionEnabled(effective, "pipeline")).toBe(false);

      expect(hasAnyErpEnabled(effective)).toBe(true);
      expect(isErpSectionEnabled(effective, "sales")).toBe(true);
      expect(isErpSectionEnabled(effective, "products")).toBe(false);
      expect(isErpSectionEnabled(effective, "finance")).toBe(false);
    });

    it("Desmarcar Tudo (0 módulos) para admin nunca faz fallback para rolePermissions", () => {
      const companyModules: TenantModuleKey[] = [...ALL_MODULE_KEYS];
      const companyLegacy = syncLegacyClientModules(companyModules, []);
      const adminCleared = {
        id: "u-admin-cleared",
        name: "Admin Sem Módulos",
        email: "cleared@empresa.com",
        role: "admin" as const,
        status: "active" as const,
        permissions: serializeUserPermissionsFromModules([]),
        passwordHash: "hash",
      };

      const resolvedPerms = resolveUserPermissions(adminCleared, companyLegacy, companyModules);
      const effective = resolveEffectiveUserModules(companyModules, resolvedPerms);

      expect(effective).toEqual([]);
      expect(resolvedPerms).toEqual(["home", "settings", "notifications"]);
    });
  });

  describe("2. Independência entre dois usuários da mesma empresa", () => {
    it("Usuário A (todos os módulos da empresa) e Usuário B (apenas Atendimento e Chamados) mantêm interseções independentes", () => {
      const companyModules: TenantModuleKey[] = [
        "atendimento",
        "chamados",
        "assistente_ia",
        "crm.resumo",
        "crm.clientes",
        "erp.resumo",
        "erp.vendas",
      ];
      const companyLegacy = syncLegacyClientModules(companyModules, []);

      const userA = {
        id: "u-a",
        name: "Marcelo Moura",
        email: "marcelo@fayers.com.br",
        role: "admin" as const,
        status: "active" as const,
        permissions: serializeUserPermissionsFromModules(companyModules),
        passwordHash: "hash",
      };

      const userB = {
        id: "u-b",
        name: "Christyan Camarga",
        email: "christyan@fayers.com.br",
        role: "admin" as const,
        status: "active" as const,
        permissions: serializeUserPermissionsFromModules(["atendimento", "chamados"]),
        passwordHash: "hash",
      };

      const effectiveA = resolveEffectiveUserModules(
        companyModules,
        resolveUserPermissions(userA, companyLegacy, companyModules),
      );
      const effectiveB = resolveEffectiveUserModules(
        companyModules,
        resolveUserPermissions(userB, companyLegacy, companyModules),
      );

      expect(effectiveA).toEqual(companyModules);
      expect(effectiveB).toEqual(["atendimento", "chamados"]);

      // Desabilitar CRM na empresa remove CRM de A sem alterar permissões salvas de B
      const reducedCompany: TenantModuleKey[] = ["atendimento", "chamados", "erp.resumo", "erp.vendas"];
      const reducedLegacy = syncLegacyClientModules(reducedCompany, []);
      const effectiveAAfter = resolveEffectiveUserModules(
        reducedCompany,
        resolveUserPermissions(userA, reducedLegacy, reducedCompany),
      );
      const effectiveBAfter = resolveEffectiveUserModules(
        reducedCompany,
        resolveUserPermissions(userB, reducedLegacy, reducedCompany),
      );

      expect(effectiveAAfter).toEqual(["atendimento", "chamados", "erp.resumo", "erp.vendas"]);
      expect(effectiveBAfter).toEqual(["atendimento", "chamados"]);
    });
  });

  describe("3. Compatibilidade com permissões legadas e serialização", () => {
    it("expande token legado 'crm' apenas quando não há chaves granulares crm.*", () => {
      const legacyOnly = extractUserAllowedModules(["conversations", "crm"]);
      expect(legacyOnly).toContain("atendimento");
      for (const item of CRM_SECTION_MODULES) {
        expect(legacyOnly).toContain(item.key);
      }

      const granularWithLegacy = extractUserAllowedModules(["conversations", "crm", "crm.clientes"]);
      expect(granularWithLegacy).toEqual(["atendimento", "crm.clientes"]);
    });

    it("serializa chaves granulares junto com tokens legados sincronizados sem vazar módulos desmarcados", () => {
      const serialized = serializeUserPermissionsFromModules(["atendimento", "crm.clientes"]);
      expect(serialized).toContain("home");
      expect(serialized).toContain("settings");
      expect(serialized).toContain("notifications");
      expect(serialized).toContain("atendimento");
      expect(serialized).toContain("conversations");
      expect(serialized).toContain("active-attendance");
      expect(serialized).toContain("crm.clientes");
      expect(serialized).toContain("crm");
      expect(serialized).toContain("clients");
      expect(serialized).not.toContain("erp");
      expect(serialized).not.toContain("tickets");
    });
  });
});
