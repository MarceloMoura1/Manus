import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_INTEGRATION_CATALOG,
  applyIntegrationConfigUpdate,
  clearIntegrationRecord,
  createDefaultTenantIntegrations,
  deriveIntegrationStatus,
  filterAdminIntegrations,
  maskCredentialPreview,
  readTenantIntegrations,
  summarizeTenantIntegrations,
  toggleIntegrationEnabled,
  writeTenantIntegrations,
} from "@/lib/admin-integrations";
import { AdminIntegrationsTab } from "@/components/AdminIntegrationsTab";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("Administração > Integrações (Passo 1)", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
      },
      configurable: true,
    });
  });

  it("expõe todas as plataformas previstas no catálogo com categorias claras e estado inicial Sem conexão", () => {
    const names = ADMIN_INTEGRATION_CATALOG.map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "iFood",
        "99Food",
        "Mercado Livre",
        "Shopee",
        "Amazon",
        "Bling",
        "Site do Cliente",
        "Facebook / Instagram",
      ])
    );

    const defaults = createDefaultTenantIntegrations();
    const summary = summarizeTenantIntegrations(defaults);
    expect(summary.total).toBe(ADMIN_INTEGRATION_CATALOG.length);
    expect(summary.active).toBe(0);
    expect(summary.attention).toBe(0);
    expect(summary.disconnected).toBe(ADMIN_INTEGRATION_CATALOG.length);
  });

  it("alterna status entre Sem conexão, Atenção e Ativo e isola persistência por client_id", () => {
    expect(maskCredentialPreview("secret-token-9876")).toBe("••••9876");
    expect(
      deriveIntegrationStatus({ enabled: false, identifier: "", credentialConfigured: false }).status
    ).toBe("disconnected");
    expect(
      deriveIntegrationStatus({ enabled: true, identifier: "", credentialConfigured: false }).status
    ).toBe("attention");
    expect(
      deriveIntegrationStatus({ enabled: true, identifier: "merchant-1", credentialConfigured: true }).status
    ).toBe("active");

    const tenantA = readTenantIntegrations("tenant-a");
    // Ativar sem credencial -> Atenção
    tenantA.ifood = toggleIntegrationEnabled(tenantA.ifood, true, "2026-12-28T07:00:00.000Z");
    expect(tenantA.ifood.status).toBe("attention");

    // Salvar identificador + credencial -> Ativo
    tenantA.ifood = applyIntegrationConfigUpdate(
      tenantA.ifood,
      {
        enabled: true,
        identifier: "loja-fayers-01",
        credential: "ifood-key-4321",
        notes: "Unidade principal",
      },
      "2026-12-28T07:05:00.000Z"
    );
    expect(tenantA.ifood.status).toBe("active");
    expect(tenantA.ifood.credentialPreview).toBe("••••4321");

    writeTenantIntegrations("tenant-a", tenantA);

    // Tenant B permanece completamente isolado
    const tenantB = readTenantIntegrations("tenant-b");
    expect(tenantB.ifood.status).toBe("disconnected");
    expect(tenantB.ifood.identifier).toBe("");

    // Limpar configuração volta para Sem conexão
    const cleared = clearIntegrationRecord("ifood", "2026-12-28T07:10:00.000Z");
    expect(cleared.status).toBe("disconnected");
    expect(cleared.credentialConfigured).toBe(false);
  });

  it("filtra integrações por categoria, status e termo de busca", () => {
    const records = createDefaultTenantIntegrations();
    records.bling = applyIntegrationConfigUpdate(records.bling, {
      enabled: true,
      identifier: "conta-bling-01",
      credential: "token-bling-9999",
      notes: "",
    });
    records["99food"] = toggleIntegrationEnabled(records["99food"], true);

    const onlyDelivery = filterAdminIntegrations({
      records,
      category: "delivery",
      status: "all",
      search: "",
    });
    expect(onlyDelivery.map((i) => i.definition.id)).toEqual(["ifood", "99food"]);

    const onlyActive = filterAdminIntegrations({
      records,
      category: "all",
      status: "active",
      search: "",
    });
    expect(onlyActive.map((i) => i.definition.id)).toEqual(["bling"]);

    const onlyAttention = filterAdminIntegrations({
      records,
      category: "all",
      status: "attention",
      search: "",
    });
    expect(onlyAttention.map((i) => i.definition.id)).toEqual(["99food"]);

    const searchShopee = filterAdminIntegrations({
      records,
      category: "all",
      status: "all",
      search: "shopee",
    });
    expect(searchShopee.map((i) => i.definition.id)).toEqual(["shopee"]);
  });

  it("renderiza a tela Integrações na Administração com KPIs, busca, plataformas e botão de revalidação", () => {
    const html = renderToStaticMarkup(
      createElement(AdminIntegrationsTab, {
        tenantKey: "cliente-teste-1",
        companyName: "Empresa Demo",
        availableTenants: [
          { clientId: "cliente-teste-1", company: "Empresa Demo" },
          { clientId: "cliente-teste-2", company: "Filial Sul" },
        ],
      })
    );

    expect(html).toContain('data-testid="admin-integrations-page"');
    expect(html).toContain("Central de Integrações");
    expect(html).toContain("Atualizar / Verificar status");
    expect(html).toContain('data-testid="integrations-tenant-selector"');
    expect(html).toContain('data-testid="integrations-search-input"');
    expect(html).toContain("iFood");
    expect(html).toContain("99Food");
    expect(html).toContain("Mercado Livre");
    expect(html).toContain("Shopee");
    expect(html).toContain("Amazon");
    expect(html).toContain("Bling");
    expect(html).toContain("Site do Cliente");
    expect(html).toContain("Facebook / Instagram");
    expect(html).toContain("Sem conexão");
    expect(html).toContain("Configurar");
  });

  it("expõe a aba Integrações no AdminUnifiedHub e no MegaAdmin, removendo a aba inativa do ERPWorkspace", () => {
    const erpSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/erp/ERPWorkspace.tsx"),
      "utf8"
    );
    expect(erpSource).not.toContain('const planned = ["Integrações"]');
    expect(erpSource).not.toContain("planned-");

    const hubSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/AdminUnifiedHub.tsx"),
      "utf8"
    );
    expect(hubSource).toContain('"integracoes"');
    expect(hubSource).toContain('label: "Integrações"');
    expect(hubSource).toContain("<AdminIntegrationsTab");

    const adminPanelSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/AdminPanel.tsx"),
      "utf8"
    );
    expect(adminPanelSource).toContain('key: "integrations"');
    expect(adminPanelSource).toContain("<AdminIntegrationsTab");
  });
});

