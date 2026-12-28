import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/trpc", () => {
  const emptyQuery = () => ({
    data: undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  });
  const emptyMutation = () => ({
    isPending: false,
    mutateAsync: vi.fn(),
  });
  const integrationsMocks = {
    list: { useQuery: emptyQuery },
    saveConfig: { useMutation: emptyMutation },
    toggleEnabled: { useMutation: emptyMutation },
    clearConfig: { useMutation: emptyMutation },
    testConnection: { useMutation: emptyMutation },
    recheckAll: { useMutation: emptyMutation },
    enqueueSync: { useMutation: emptyMutation },
    history: { useQuery: emptyQuery },
    listWebsiteCatalogPreview: { useQuery: emptyQuery },
  };
  return {
    trpc: {
      integrations: integrationsMocks,
      admin: {
        integrations: integrationsMocks,
      },
    },
  };
});

import {
  ADMIN_INTEGRATION_CATALOG,
  applyIntegrationConfigUpdate,
  clearIntegrationRecord,
  createDefaultTenantIntegrations,
  deriveIntegrationStatus,
  filterAdminIntegrations,
  formatIntegrationJobStatusLabel,
  formatIntegrationSyncActionLabel,
  maskCredentialPreview,
  readTenantIntegrations,
  summarizeTenantIntegrations,
  toggleIntegrationEnabled,
  writeTenantIntegrations,
} from "@/lib/admin-integrations";
import { AdminIntegrationsTab, getIntegrationStatusLabel } from "@/components/AdminIntegrationsTab";
import { getConversationChannelPresentation } from "@/lib/conversation-list-presentation";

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

describe("Administração > Integrações (Passos 1 e 2)", () => {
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

  it("expõe Site (renomeado), Facebook, Instagram, OLX e demais apps sem WhatsApp API e usa status Conectado / Sem conexão", () => {
    const ids = ADMIN_INTEGRATION_CATALOG.map((item) => item.id);
    const names = ADMIN_INTEGRATION_CATALOG.map((item) => item.name);
    expect(ids).not.toContain("whatsapp_api");
    expect(names).not.toContain("WhatsApp API");
    expect(names).not.toContain("Site do Cliente");
    expect(names).not.toContain("Facebook / Instagram");
    expect(names).toEqual(
      expect.arrayContaining([
        "Site",
        "Facebook",
        "Instagram",
        "OLX",
        "Mercado Livre",
        "Amazon",
        "Shopee",
        "Bling",
        "Fiscal & Pagamentos",
        "Mercado Pago",
        "iFood",
        "99Food",
        "Google Sheets",
        "Webhook / HTTP",
      ])
    );

    expect(getIntegrationStatusLabel("active")).toBe("Conectado");
    expect(getIntegrationStatusLabel("attention")).toBe("Sem conexão");
    expect(getIntegrationStatusLabel("disconnected")).toBe("Sem conexão");

    // Apresentação de canais no Atendimento (WhatsApp, Facebook, Instagram e OLX)
    expect(getConversationChannelPresentation("whatsapp", "whatsapp")).toEqual({
      label: "WhatsApp",
      tone: "whatsapp",
    });
    expect(getConversationChannelPresentation("facebook", "facebook")).toEqual({
      label: "Facebook",
      tone: "facebook",
    });
    expect(getConversationChannelPresentation("instagram", "instagram")).toEqual({
      label: "Instagram",
      tone: "instagram",
    });
    expect(getConversationChannelPresentation("olx", "olx")).toEqual({
      label: "OLX",
      tone: "olx",
    });

    const defaults = createDefaultTenantIntegrations();
    const summary = summarizeTenantIntegrations(defaults);
    expect(summary.total).toBe(ADMIN_INTEGRATION_CATALOG.length);
    expect(summary.active).toBe(0);
    expect(summary.attention).toBe(0);
    expect(summary.disconnected).toBe(ADMIN_INTEGRATION_CATALOG.length);
  });

  it("alterna status entre Sem conexão, Atenção e Ativo e formata ações/status da fila e histórico", () => {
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

    expect(formatIntegrationSyncActionLabel("health_check")).toBe("Teste de conexão");
    expect(formatIntegrationSyncActionLabel("manual_sync")).toBe("Sincronização manual");
    expect(formatIntegrationJobStatusLabel("pending")).toBe("Na fila");
    expect(formatIntegrationJobStatusLabel("completed")).toBe("Concluído");

    const tenantA = readTenantIntegrations("tenant-a");
    tenantA.ifood = toggleIntegrationEnabled(tenantA.ifood, true, "2026-12-28T07:00:00.000Z");
    expect(tenantA.ifood.status).toBe("attention");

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

    const tenantB = readTenantIntegrations("tenant-b");
    expect(tenantB.ifood.status).toBe("disconnected");
    expect(tenantB.ifood.identifier).toBe("");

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

  it("renderiza status persistido, histórico e botão Sincronizar na tela Integrações sem quebrar quando há ou não integrações ativas", () => {
    const snapshotItems = createDefaultTenantIntegrations();
    snapshotItems.ifood = {
      ...snapshotItems.ifood,
      enabled: true,
      identifier: "loja-fayers-matriz",
      credentialConfigured: true,
      credentialPreview: "••••4321",
      status: "active",
      statusMessage: "Configuração validada e ativa · pronta para sincronização.",
      lastCheckedAt: "2026-12-28T13:10:00.000Z",
      lastSyncedAt: "2026-12-28T13:12:00.000Z",
    };

    snapshotItems.client_website = {
      ...snapshotItems.client_website,
      enabled: true,
      identifier: "https://principal.empresa.com.br",
      status: "active",
      statusMessage: "2 sites configurados e prontos para sincronização.",
      websiteConfig: {
        syncEndpointUrl: "https://principal.empresa.com.br/api/catalog",
        includeInactive: false,
        sites: [
          {
            id: "site-1",
            label: "Site Principal",
            siteUrl: "https://principal.empresa.com.br",
            syncEndpointUrl: "https://principal.empresa.com.br/api/catalog",
            enabled: true,
          },
          {
            id: "site-2",
            label: "Loja B2B",
            siteUrl: "https://b2b.empresa.com.br",
            syncEndpointUrl: "https://b2b.empresa.com.br/api/catalog",
            enabled: true,
          },
        ],
      },
    };

    const html = renderToStaticMarkup(
      createElement(AdminIntegrationsTab, {
        tenantKey: "cliente-teste-1",
        companyName: "Empresa Demo",
        availableTenants: [
          { clientId: "cliente-teste-1", company: "Empresa Demo" },
          { clientId: "cliente-teste-2", company: "Filial Sul" },
        ],
        initialSnapshot: {
          items: snapshotItems,
          checkedAt: "2026-12-28T13:12:00.000Z",
          queue: [],
          history: [],
        },
      })
    );

    expect(html).toContain('data-testid="admin-integrations-page"');
    expect(html).toContain("Integrações");
    expect(html).toContain("Verificar status");
    expect(html).toContain('data-testid="integrations-tenant-selector"');
    // Sem banner/contagem cobrando conectar "todos os apps"
    expect(html).not.toContain(`de ${ADMIN_INTEGRATION_CATALOG.length} conectado(s)`);
    expect(html).not.toContain("disponíveis");
    expect(html).toContain('data-testid="integrations-split-layout"');
    expect(html).toContain('data-testid="integrations-left-list"');
    expect(html).toContain('data-testid="integrations-two-col-list"');
    expect(html).toContain('data-testid="integration-sync-bar"');
    // Múltiplos sites visíveis no canal Site
    expect(html).toContain('data-testid="integration-sites-selector"');
    expect(html).toContain('data-testid="integration-add-site-btn"');
    expect(html).toContain("Site Principal");
    expect(html).toContain("Loja B2B");
    // Facebook, Instagram e OLX presentes; WhatsApp API ausente
    expect(html).toContain('data-testid="integration-item-facebook"');
    expect(html).toContain('data-testid="integration-item-instagram"');
    expect(html).toContain('data-testid="integration-item-olx"');
    expect(html).toContain('data-testid="integration-item-client_website"');
    expect(html).not.toContain("WhatsApp API");
    expect(html).not.toContain("whatsapp_api");
    // Sem duplicação de lista de apps e sem bloco poluído de logs/histórico
    expect(html.match(/data-testid="integration-item-ifood"/g)).toHaveLength(1);
    expect(html).not.toContain('data-testid="integrations-grid"');
    expect(html).not.toContain('data-testid="integrations-status-list"');
    expect(html).not.toContain('data-testid="integrations-sync-activity-panel"');
    expect(html).not.toContain("Fila &amp; Histórico de Sincronização");
    expect(html).toContain("Conectado");
    expect(html).toContain("Sem conexão");
    expect(html).toContain('data-testid="integration-modal-test-btn"');
    expect(html).toContain('data-testid="integration-modal-sync-btn"');
    expect(html).toContain('data-testid="integration-modal-save-btn"');
    expect(html).toContain("Sincronizar");
  });

  it("garante tela limpa estilo Typebot: 2 colunas à esquerda sem WhatsApp API, faixa horizontal sem scroll, sem bloco de logs e com blindagem anti-autofill", () => {
    const erpSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/erp/ERPWorkspace.tsx"),
      "utf8"
    );
    expect(erpSource).not.toContain('const planned = ["Integrações"]');
    expect(erpSource).not.toContain("planned-");

    const tabSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/AdminIntegrationsTab.tsx"),
      "utf8"
    );
    expect(tabSource).toContain("trpc.integrations?.list?.useQuery");
    expect(tabSource).toContain("trpc.admin?.integrations?.list?.useQuery");
    expect(tabSource).toContain("trpc.integrations?.saveConfig?.useMutation");
    expect(tabSource).toContain("trpc.integrations?.testConnection?.useMutation");
    expect(tabSource).toContain("trpc.integrations?.enqueueSync?.useMutation");
    expect(tabSource).toContain("trpc.integrations?.recheckAll?.useMutation");
    expect(tabSource).not.toContain("whatsapp_api");
    expect(tabSource).not.toContain("WhatsApp API");
    expect(tabSource).not.toContain("listWebsiteCatalogPreview");
    expect(tabSource).not.toContain("integration-website-scope-all");
    expect(tabSource).not.toContain("integration-website-scope-selected");
    expect(tabSource).not.toContain("Itens do catálogo/portfólio para sincronizar");
    // Sem modal alto com scroll interno, sem lista duplicada e sem bloco poluído de logs/histórico
    expect(tabSource).not.toContain("DialogContent");
    expect(tabSource).not.toContain("overflow-y-auto");
    expect(tabSource).not.toContain("integrations-sync-activity-panel");
    expect(tabSource).not.toContain("Fila &amp; Histórico");
    expect(tabSource).toContain('data-testid="integrations-two-col-list"');
    expect(tabSource).toContain('data-testid="integration-sync-bar"');
    expect(tabSource).toContain("overflow-visible");
    expect(tabSource).toContain('data-testid="integration-modal-website-endpoint"');
    expect(tabSource).toContain('data-testid="integration-modal-products-origin-note"');
    expect(tabSource).toContain('data-testid="integration-modal-sync-btn"');
    expect(tabSource).toContain("handleSyncBarNow");

    // Blindagem contra autofill do navegador na faixa horizontal: sem type="password", com autoComplete="off" e WebkitTextSecurity
    const barStart = tabSource.indexOf('data-testid="integration-sync-bar"');
    const barChunk = tabSource.slice(barStart);
    expect(barChunk).toContain('autoComplete="off"');
    expect(barChunk).toContain('data-lpignore="true"');
    expect(barChunk).toContain('data-1p-ignore="true"');
    expect(barChunk).toContain('WebkitTextSecurity: "disc"');
    expect(barChunk).not.toContain('type="password"');
    expect(barChunk).not.toContain(': "password"');
    expect(barChunk).not.toContain("overflow-y-auto");
    expect(barChunk).not.toContain("overflow-x-auto");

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
    expect(adminPanelSource).toContain('scope="megaadmin"');
    expect(adminPanelSource).toContain("<AdminIntegrationsTab");
  });
});
