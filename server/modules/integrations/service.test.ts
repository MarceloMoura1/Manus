import { beforeEach, describe, expect, it } from "vitest";
import {
  clearTenantIntegration,
  encryptIntegrationCredential,
  enqueueIntegrationSync,
  executeIntegrationSyncJob,
  listIntegrationSyncHistory,
  listTenantIntegrations,
  recheckAllTenantIntegrations,
  resetEnsureIntegrationTablesCacheForTests,
  saveTenantIntegration,
  testTenantIntegrationConnection,
  toggleTenantIntegration,
  verifyEncryptedIntegrationCredential,
  type QueryExecutor,
} from "./service";
import { runIntegrationSyncQueueTick } from "./sync-queue-worker";
import { resetEnsureProductPublicationChannelsCacheForTests } from "../erp/product-channels";

/**
 * In-memory SQL mock tailored to the exact queries executed by `server/modules/integrations/service.ts`
 * so we can assert strict multi-tenant (`client_id`) isolation, encryption, queue & history end-to-end.
 */
function createInMemoryIntegrationsPool(): {
  pool: QueryExecutor;
  integrations: Map<string, any>;
  queue: any[];
  history: any[];
  products: any[];
  productChannels: Array<{ client_id: string; product_id: number; channel: string }>;
} {
  const integrations = new Map<string, any>();
  const queue: any[] = [];
  const history: any[] = [];
  const products: any[] = [];
  const productChannels: Array<{ client_id: string; product_id: number; channel: string }> = [];
  let seq = 1;

  const pool: QueryExecutor = {
    async execute(sql: string, params: any[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.startsWith("CREATE TABLE IF NOT EXISTS")) {
        return [[] as any, [] as any];
      }

      // SELECT single integration by client_id & provider
      if (
        normalized.startsWith(
          "SELECT * FROM megadesk_tenant_integrations WHERE client_id = ? AND provider = ?"
        )
      ) {
        const [clientId, provider] = params;
        const found = integrations.get(`${clientId}::${provider}`);
        return [found ? [{ ...found }] : [], []] as any;
      }

      // SELECT all integrations by client_id
      if (
        normalized.startsWith(
          "SELECT * FROM megadesk_tenant_integrations WHERE client_id = ?"
        )
      ) {
        const [clientId] = params;
        const rows = Array.from(integrations.values())
          .filter((r) => r.client_id === clientId)
          .map((r) => ({ ...r }));
        return [rows, []] as any;
      }

      // INSERT ... ON DUPLICATE KEY UPDATE megadesk_tenant_integrations
      if (normalized.startsWith("INSERT INTO megadesk_tenant_integrations")) {
        const isClear = normalized.includes("VALUES (?, ?, 0, 'disconnected'");
        if (isClear) {
          const [clientId, provider, configJson, lastCheckedAt, updatedBy] = params;
          const key = `${clientId}::${provider}`;
          const prev = integrations.get(key);
          integrations.set(key, {
            id: prev?.id ?? seq++,
            client_id: clientId,
            provider,
            enabled: 0,
            status: "disconnected",
            status_message: "Nenhuma conexão configurada.",
            identifier: "",
            credential_encrypted: null,
            credential_preview: "",
            config_json: configJson,
            last_checked_at: lastCheckedAt,
            last_synced_at: prev?.last_synced_at ?? null,
            updated_by: updatedBy,
            updated_at: lastCheckedAt,
          });
          return [{ affectedRows: 1 }, []] as any;
        }

        const [
          clientId,
          provider,
          enabled,
          status,
          statusMessage,
          identifier,
          credEnc,
          credPreview,
          configJson,
          lastCheckedAt,
          updatedBy,
        ] = params;
        const key = `${clientId}::${provider}`;
        const prev = integrations.get(key);
        const isToggleOnly =
          normalized.includes("ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)") &&
          !normalized.includes("identifier = VALUES(identifier)");
        integrations.set(key, {
          id: prev?.id ?? seq++,
          client_id: clientId,
          provider,
          enabled,
          status,
          status_message: statusMessage,
          identifier: isToggleOnly && prev ? prev.identifier : identifier,
          credential_encrypted: isToggleOnly && prev ? prev.credential_encrypted : credEnc,
          credential_preview: isToggleOnly && prev ? prev.credential_preview : credPreview,
          config_json: isToggleOnly && prev ? prev.config_json : configJson,
          last_checked_at: lastCheckedAt,
          last_synced_at: prev?.last_synced_at ?? null,
          updated_by: updatedBy,
          updated_at: lastCheckedAt,
        });
        return [{ affectedRows: 1 }, []] as any;
      }

      // UPDATE megadesk_tenant_integrations
      if (normalized.startsWith("UPDATE megadesk_tenant_integrations")) {
        if (normalized.includes("last_synced_at = ?")) {
          const [statusMessage, lastCheckedAt, lastSyncedAt, clientId, provider] = params;
          const key = `${clientId}::${provider}`;
          const prev = integrations.get(key);
          if (prev) {
            prev.status = "active";
            prev.status_message = statusMessage;
            prev.last_checked_at = lastCheckedAt;
            prev.last_synced_at = lastSyncedAt;
            prev.updated_at = lastCheckedAt;
          }
          return [{ affectedRows: prev ? 1 : 0 }, []] as any;
        }
        if (normalized.includes("updated_by = COALESCE(?, updated_by)")) {
          const [status, statusMessage, lastCheckedAt, actor, clientId, provider] = params;
          const key = `${clientId}::${provider}`;
          const prev = integrations.get(key);
          if (prev) {
            prev.status = status;
            prev.status_message = statusMessage;
            prev.last_checked_at = lastCheckedAt;
            if (actor) prev.updated_by = actor;
            prev.updated_at = lastCheckedAt;
          }
          return [{ affectedRows: prev ? 1 : 0 }, []] as any;
        }
        if (normalized.includes("SET status = ?")) {
          const [status, statusMessage, lastCheckedAt, clientId, provider] = params;
          const key = `${clientId}::${provider}`;
          const prev = integrations.get(key);
          if (prev) {
            prev.status = status;
            prev.status_message = statusMessage;
            prev.last_checked_at = lastCheckedAt;
            prev.updated_at = lastCheckedAt;
          }
          return [{ affectedRows: prev ? 1 : 0 }, []] as any;
        }
        // literal status = 'attention' | 'disconnected'
        const statusMatch = /SET status = '(\w+)'/.exec(normalized);
        const [statusMessage, lastCheckedAt, clientId, provider] = params;
        const key = `${clientId}::${provider}`;
        const prev = integrations.get(key);
        if (prev && statusMatch) {
          prev.status = statusMatch[1];
          prev.status_message = statusMessage;
          prev.last_checked_at = lastCheckedAt;
          prev.updated_at = lastCheckedAt;
        }
        return [{ affectedRows: prev ? 1 : 0 }, []] as any;
      }

      // Queue queries
      if (normalized.startsWith("SELECT job_id, client_id FROM megadesk_integration_sync_queue")) {
        const pending = queue
          .filter((j) => j.status === "pending")
          .map((j) => ({ job_id: j.job_id, client_id: j.client_id }));
        return [pending, []] as any;
      }

      if (normalized.startsWith("SELECT * FROM megadesk_integration_sync_queue")) {
        if (normalized.includes("WHERE job_id = ? AND client_id = ?")) {
          const [jobId, clientId] = params;
          const found = queue.find((j) => j.job_id === jobId && j.client_id === clientId);
          return [found ? [{ ...found }] : [], []] as any;
        }
        if (normalized.includes("WHERE job_id = ?")) {
          const [jobId] = params;
          const found = queue.find((j) => j.job_id === jobId);
          return [found ? [{ ...found }] : [], []] as any;
        }
        if (normalized.includes("status IN ('pending', 'running')")) {
          const [clientId, provider] = params;
          const found = queue.find(
            (j) =>
              j.client_id === clientId &&
              j.provider === provider &&
              (j.status === "pending" || j.status === "running")
          );
          return [found ? [{ ...found }] : [], []] as any;
        }
        if (normalized.includes("WHERE client_id = ? AND provider = ?")) {
          const [clientId, provider] = params;
          const rows = queue
            .filter((j) => j.client_id === clientId && j.provider === provider)
            .slice()
            .reverse()
            .map((j) => ({ ...j }));
          return [rows, []] as any;
        }
        const [clientId] = params;
        const rows = queue
          .filter((j) => j.client_id === clientId)
          .slice()
          .reverse()
          .map((j) => ({ ...j }));
        return [rows, []] as any;
      }

      if (normalized.startsWith("INSERT INTO megadesk_integration_sync_queue")) {
        const [jobId, clientId, provider, action, requestedBy, scheduledFor, createdAt] = params;
        queue.push({
          id: seq++,
          job_id: jobId,
          client_id: clientId,
          provider,
          action,
          status: "pending",
          attempts: 0,
          max_attempts: 3,
          requested_by: requestedBy,
          result_status: null,
          result_summary: null,
          scheduled_for: scheduledFor,
          started_at: null,
          finished_at: null,
          created_at: createdAt,
        });
        return [{ affectedRows: 1 }, []] as any;
      }

      if (normalized.startsWith("UPDATE megadesk_integration_sync_queue")) {
        if (normalized.includes("SET status = 'running'")) {
          const [attempts, startedAt, jobId, clientId] = params;
          const job = queue.find((j) => j.job_id === jobId && j.client_id === clientId);
          if (job) {
            job.status = "running";
            job.attempts = attempts;
            job.started_at = startedAt;
          }
          return [{ affectedRows: job ? 1 : 0 }, []] as any;
        }
        if (normalized.includes("SET status = 'failed'")) {
          const [resultSummary, finishedAt, jobId, clientId] = params;
          const job = queue.find((j) => j.job_id === jobId && j.client_id === clientId);
          if (job) {
            job.status = "failed";
            job.result_status = "error";
            job.result_summary = resultSummary;
            job.finished_at = finishedAt;
          }
          return [{ affectedRows: job ? 1 : 0 }, []] as any;
        }
        const [status, resultStatus, resultSummary, finishedAt, jobId, clientId] = params;
        const job = queue.find((j) => j.job_id === jobId && j.client_id === clientId);
        if (job) {
          job.status = status;
          job.result_status = resultStatus;
          job.result_summary = resultSummary;
          job.finished_at = finishedAt;
        }
        return [{ affectedRows: job ? 1 : 0 }, []] as any;
      }

      // History queries
      if (normalized.startsWith("INSERT INTO megadesk_integration_sync_history")) {
        const [
          eventId,
          clientId,
          provider,
          jobId,
          action,
          status,
          summary,
          triggeredBy,
          durationMs,
          createdAt,
        ] = params;
        history.push({
          id: seq++,
          event_id: eventId,
          client_id: clientId,
          provider,
          job_id: jobId,
          action,
          status,
          summary,
          triggered_by: triggeredBy,
          duration_ms: durationMs,
          created_at: createdAt,
        });
        return [{ affectedRows: 1 }, []] as any;
      }

      if (normalized.startsWith("SELECT * FROM megadesk_integration_sync_history")) {
        if (normalized.includes("WHERE client_id = ? AND provider = ?")) {
          const [clientId, provider] = params;
          const rows = history
            .filter((h) => h.client_id === clientId && h.provider === provider)
            .slice()
            .reverse()
            .map((h) => ({ ...h }));
          return [rows, []] as any;
        }
        const [clientId] = params;
        const rows = history
          .filter((h) => h.client_id === clientId)
          .slice()
          .reverse()
          .map((h) => ({ ...h }));
        return [rows, []] as any;
      }

      // Contagem de produtos ativos marcados por canal
      if (normalized.startsWith("SELECT epc.channel, COUNT(DISTINCT p.id) AS total")) {
        const [clientId] = params;
        const counts = new Map<string, Set<number>>();
        for (const ch of productChannels) {
          if (ch.client_id !== clientId) continue;
          const prod = products.find(
            (p) => p.client_id === clientId && p.id === ch.product_id && p.active === 1
          );
          if (!prod) continue;
          const set = counts.get(ch.channel) ?? new Set<number>();
          set.add(prod.id);
          counts.set(ch.channel, set);
        }
        const out = Array.from(counts.entries()).map(([channel, set]) => ({
          channel,
          total: set.size,
        }));
        return [out, []] as any;
      }

      // ERP Products lookup isolated by client_id & publication channel
      if (normalized.includes("FROM erp_products p")) {
        const [clientId, channel] = params;
        const rows = products
          .filter((p) => {
            if (p.client_id !== clientId || p.active === -1) return false;
            if (!channel) return true;
            return productChannels.some(
              (ch) =>
                ch.client_id === clientId &&
                ch.product_id === p.id &&
                ch.channel === channel
            );
          })
          .map((p) => ({ ...p }));
        return [rows, []] as any;
      }

      throw new Error(`Unhandled SQL in test mock: ${normalized}`);
    },
  };

  return { pool, integrations, queue, history, products, productChannels };
}

describe("Integrations backend service — isolamento por client_id, teste, fila e histórico", () => {
  beforeEach(() => {
    resetEnsureIntegrationTablesCacheForTests();
    resetEnsureProductPublicationChannelsCacheForTests();
  });

  it("cifra e valida credenciais sem jamais expor segredo em claro na leitura", async () => {
    const encrypted = encryptIntegrationCredential("super-secret-ifood-token-9988");
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain("super-secret");
    expect(verifyEncryptedIntegrationCredential(encrypted)).toBe(true);
    expect(verifyEncryptedIntegrationCredential("v1:bad:payload:here")).toBe(false);

    const { pool } = createInMemoryIntegrationsPool();
    const saved = await saveTenantIntegration(
      {
        clientId: "tenant-alpha",
        provider: "ifood",
        enabled: true,
        identifier: "merchant-alpha-01",
        credential: "super-secret-ifood-token-9988",
        notes: "Loja matriz",
        actor: "admin@alpha.com",
      },
      pool
    );

    expect(saved.record.status).toBe("active");
    expect(saved.record.credentialConfigured).toBe(true);
    expect(saved.record.credentialPreview).toBe("••••9988");
    expect(JSON.stringify(saved.record)).not.toContain("super-secret");

    const listed = await listTenantIntegrations("tenant-alpha", pool);
    expect(listed.items.ifood.status).toBe("active");
    expect(listed.items.ifood.credentialPreview).toBe("••••9988");
    expect(JSON.stringify(listed)).not.toContain("super-secret");
  });

  it("garante isolamento estrito por client_id em leitura, escrita, teste de conexão e histórico/fila", async () => {
    const { pool } = createInMemoryIntegrationsPool();

    // Configura e sincroniza iFood apenas no tenant-a
    await saveTenantIntegration(
      {
        clientId: "tenant-a",
        provider: "ifood",
        enabled: true,
        identifier: "merchant-a",
        credential: "token-a-1234",
        actor: "admin@a.com",
      },
      pool
    );
    await enqueueIntegrationSync(
      {
        clientId: "tenant-a",
        provider: "ifood",
        action: "manual_sync",
        executeImmediately: true,
        actor: "admin@a.com",
      },
      pool
    );

    // Configura Bling apenas no tenant-b
    await saveTenantIntegration(
      {
        clientId: "tenant-b",
        provider: "bling",
        enabled: true,
        identifier: "bling-b",
        credential: "token-b-5678",
        actor: "admin@b.com",
      },
      pool
    );

    const listA = await listTenantIntegrations("tenant-a", pool);
    const listB = await listTenantIntegrations("tenant-b", pool);

    expect(listA.items.ifood.status).toBe("active");
    expect(listA.items.bling.status).toBe("disconnected");
    expect(listA.history.every((h) => h.clientId === "tenant-a")).toBe(true);
    expect(listA.queue.every((q) => q.clientId === "tenant-a")).toBe(true);

    expect(listB.items.bling.status).toBe("active");
    expect(listB.items.ifood.status).toBe("disconnected");
    expect(listB.history.every((h) => h.clientId === "tenant-b")).toBe(true);
    expect(listB.queue).toHaveLength(0);

    // Tentar executar um job do tenant-a passando clientId = tenant-b não encontra nada
    const jobA = listA.queue[0];
    const crossTenantAttempt = await executeIntegrationSyncJob(
      { jobId: jobA.jobId, clientId: "tenant-b" },
      pool
    );
    expect(crossTenantAttempt.job).toBeNull();
  });

  it("testa conexão (incluindo URL do Site do Cliente), alterna status, revalida em lote e limpa credenciais", async () => {
    const { pool } = createInMemoryIntegrationsPool();

    // URL inválida no Site do Cliente -> warning / attention
    const invalidSiteTest = await testTenantIntegrationConnection(
      {
        clientId: "tenant-site",
        provider: "client_website",
        identifier: "dominio-sem-protocolo",
        credential: "widget-key-1234",
        enabled: true,
        actor: "admin@site.com",
      },
      pool
    );
    expect(invalidSiteTest.ok).toBe(false);
    expect(invalidSiteTest.status).toBe("attention");
    expect(invalidSiteTest.resultStatus).toBe("warning");

    // URL válida + endpoint ativo -> success / active
    const mockFetch = async (url: string | URL | Request) =>
      new Response(
        String(url).includes("/api/sync") ? JSON.stringify({ ok: true }) : "<html>OK</html>",
        {
          status: 200,
          headers: {
            "content-type": String(url).includes("/api/sync") ? "application/json" : "text/html",
          },
        }
      );

    const validSiteTest = await testTenantIntegrationConnection(
      {
        clientId: "tenant-site",
        provider: "client_website",
        identifier: "https://empresa.com.br",
        websiteConfig: { syncEndpointUrl: "https://empresa.com.br/api/sync" },
        credential: "widget-key-1234",
        enabled: true,
        actor: "admin@site.com",
        fetchImpl: mockFetch as any,
      },
      pool
    );
    expect(validSiteTest.ok).toBe(true);
    expect(validSiteTest.status).toBe("active");
    expect(validSiteTest.resultStatus).toBe("success");

    // Ativar Shopee sem credenciais -> attention
    const toggled = await toggleTenantIntegration(
      { clientId: "tenant-site", provider: "shopee", enabled: true, actor: "admin@site.com" },
      pool
    );
    expect(toggled.record.status).toBe("attention");

    const rechecked = await recheckAllTenantIntegrations(
      { clientId: "tenant-site", actor: "admin@site.com" },
      pool
    );
    expect(rechecked.summary.attention).toBe(1);

    const cleared = await clearTenantIntegration(
      { clientId: "tenant-site", provider: "shopee", actor: "admin@site.com" },
      pool
    );
    expect(cleared.record.status).toBe("disconnected");
    expect(cleared.record.credentialConfigured).toBe(false);
  });

  it("processa fila de sincronização de forma segura para integrações ativas e desconectadas sem derrubar o worker", async () => {
    const { pool } = createInMemoryIntegrationsPool();

    // 1. Integração desconectada -> finaliza com warning sem lançar erro
    const disconnectedEnqueue = await enqueueIntegrationSync(
      {
        clientId: "tenant-q",
        provider: "amazon",
        action: "manual_sync",
        executeImmediately: false,
        actor: "admin@q.com",
      },
      pool
    );
    expect(disconnectedEnqueue.job.status).toBe("pending");

    // 2. Deduplicação evita duplicar job pendente para mesmo client_id + provider
    const duplicateEnqueue = await enqueueIntegrationSync(
      {
        clientId: "tenant-q",
        provider: "amazon",
        action: "manual_sync",
        executeImmediately: false,
        actor: "admin@q.com",
      },
      pool
    );
    expect(duplicateEnqueue.deduplicated).toBe(true);
    expect(duplicateEnqueue.job.jobId).toBe(disconnectedEnqueue.job.jobId);

    // 3. Integração ativa na fila
    await saveTenantIntegration(
      {
        clientId: "tenant-q",
        provider: "mercado_livre",
        enabled: true,
        identifier: "MLB-9999",
        credential: "ml-token-7788",
        actor: "admin@q.com",
      },
      pool
    );
    await enqueueIntegrationSync(
      {
        clientId: "tenant-q",
        provider: "mercado_livre",
        action: "scheduled_sync",
        executeImmediately: false,
        actor: "worker",
      },
      pool
    );

    // Worker processa ambos com segurança
    const tickResult = await runIntegrationSyncQueueTick(pool, { allowInTest: true });
    expect(tickResult.processed).toBe(2);
    expect(tickResult.failed).toBe(0);

    const historyAmazon = await listIntegrationSyncHistory(
      { clientId: "tenant-q", provider: "amazon" },
      pool
    );
    expect(historyAmazon.queue[0].status).toBe("completed");
    expect(historyAmazon.queue[0].resultStatus).toBe("warning");
    expect(historyAmazon.history[0].status).toBe("warning");

    const listQ = await listTenantIntegrations("tenant-q", pool);
    expect(listQ.items.mercado_livre.lastSyncedAt).not.toBeNull();
    expect(listQ.items.amazon.lastSyncedAt).toBeNull();
  });

  it("sincroniza no conector client_website apenas produtos marcados para Site / Portfólio em ERP > Produtos respeitando client_id", async () => {
    const { pool, products, productChannels } = createInMemoryIntegrationsPool();

    products.push(
      {
        id: 101,
        client_id: "tenant-a",
        public_id: "prod-a1",
        sku: "SKU-A1",
        name: "Projeto 3D Palco Principal",
        description: "Render e estrutura completa",
        category_name: "Projetos 3D",
        sale_price_cents: 150000,
        active: 1,
        primary_media_id: 10,
        updated_at: "2026-12-28T11:00:00.000Z",
      },
      {
        id: 102,
        client_id: "tenant-a",
        public_id: "prod-a2",
        sku: "SKU-A2",
        name: "Produto Apenas Mercado Livre",
        description: "Não deve ir para o site",
        category_name: "Marketplace",
        sale_price_cents: 80000,
        active: 1,
        primary_media_id: null,
        updated_at: "2026-12-28T11:05:00.000Z",
      },
      {
        id: 201,
        client_id: "tenant-b",
        public_id: "prod-b1",
        sku: "SKU-B1",
        name: "Produto Confidencial Tenant B",
        description: "Não pode vazar para tenant-a",
        category_name: "Outro",
        sale_price_cents: 99900,
        active: 1,
        primary_media_id: null,
        updated_at: "2026-12-28T11:00:00.000Z",
      }
    );

    productChannels.push(
      { client_id: "tenant-a", product_id: 101, channel: "client_website" },
      { client_id: "tenant-a", product_id: 102, channel: "mercado_livre" },
      { client_id: "tenant-b", product_id: 201, channel: "client_website" }
    );

    await saveTenantIntegration(
      {
        clientId: "tenant-a",
        provider: "client_website",
        enabled: true,
        identifier: "https://site-tenant-a.com.br",
        credential: "secret-tenant-a",
        websiteConfig: {
          syncEndpointUrl: "https://site-tenant-a.com.br/api/megadesk-sync",
          includeInactive: false,
        },
        actor: "admin@a.com",
      },
      pool
    );

    const listedA = await listTenantIntegrations("tenant-a", pool);
    expect(listedA.items.client_website.publishedProductsCount).toBe(1);
    expect(listedA.items.mercado_livre.publishedProductsCount).toBe(1);
    expect(listedA.items.amazon.publishedProductsCount).toBe(0);

    let sentPayload: any = null;
    const fakeFetch = async (_url: any, init?: RequestInit) => {
      sentPayload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const syncRes = await enqueueIntegrationSync(
      {
        clientId: "tenant-a",
        provider: "client_website",
        action: "manual_sync",
        executeImmediately: true,
        actor: "admin@a.com",
        fetchImpl: fakeFetch as any,
      },
      pool
    );

    expect(syncRes.job.status).toBe("completed");
    expect(syncRes.job.resultStatus).toBe("success");
    expect(sentPayload.clientId).toBe("tenant-a");
    expect(sentPayload.items).toHaveLength(1);
    expect(sentPayload.items[0].externalId).toBe("prod-a1");
    expect(JSON.stringify(sentPayload)).not.toContain("Mercado Livre");
    expect(JSON.stringify(sentPayload)).not.toContain("Tenant B");
  });

  it("trata com segurança quando nenhum produto ativo está marcado para client_website em ERP > Produtos", async () => {
    const { pool } = createInMemoryIntegrationsPool();

    await saveTenantIntegration(
      {
        clientId: "tenant-empty",
        provider: "client_website",
        enabled: true,
        identifier: "https://site-sem-itens.com.br",
        credential: "secret-empty",
        websiteConfig: {
          syncEndpointUrl: "https://site-sem-itens.com.br/api/megadesk-sync",
          includeInactive: false,
        },
        actor: "admin@empty.com",
      },
      pool
    );

    let fetchCalled = false;
    const fakeFetch = async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const syncRes = await enqueueIntegrationSync(
      {
        clientId: "tenant-empty",
        provider: "client_website",
        action: "manual_sync",
        executeImmediately: true,
        actor: "admin@empty.com",
        fetchImpl: fakeFetch as any,
      },
      pool
    );

    expect(fetchCalled).toBe(false);
    expect(syncRes.job.status).toBe("completed");
    expect(syncRes.job.resultStatus).toBe("warning");
    expect(syncRes.job.resultSummary).toContain("ERP > Produtos");
  });

  it("suporta múltiplos sites no canal Site (client_website), cifrando tokens por site e sincronizando todos os sites ativos do client_id", async () => {
    const { pool, products, productChannels } = createInMemoryIntegrationsPool();

    products.push({
      id: 301,
      client_id: "tenant-multi",
      public_id: "prod-m1",
      sku: "SKU-M1",
      name: "Projeto Palco Multi-Site",
      description: "Publicado nos sites do tenant",
      category_name: "Projetos",
      sale_price_cents: 250000,
      active: 1,
      primary_media_id: null,
      updated_at: "2026-12-28T19:00:00.000Z",
    });
    productChannels.push({
      client_id: "tenant-multi",
      product_id: 301,
      channel: "client_website",
    });

    const saved = await saveTenantIntegration(
      {
        clientId: "tenant-multi",
        provider: "client_website",
        enabled: true,
        identifier: "https://principal.empresa.com.br",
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
              credential: "secret-site-1-aaaa",
            },
            {
              id: "site-2",
              label: "Loja B2B",
              siteUrl: "https://b2b.empresa.com.br",
              syncEndpointUrl: "https://b2b.empresa.com.br/api/catalog",
              enabled: true,
              credential: "secret-site-2-bbbb",
            },
            {
              id: "site-3",
              label: "Site Pausado",
              siteUrl: "https://pausado.empresa.com.br",
              syncEndpointUrl: "https://pausado.empresa.com.br/api/catalog",
              enabled: false,
            },
          ],
        },
        actor: "admin@multi.com",
      },
      pool
    );

    expect(saved.record.status).toBe("active");
    expect(saved.record.websiteConfig?.sites).toHaveLength(3);
    expect(saved.record.websiteConfig?.sites?.[0].credentialConfigured).toBe(true);
    expect(saved.record.websiteConfig?.sites?.[0].credentialPreview).toBe("••••aaaa");
    expect(saved.record.websiteConfig?.sites?.[1].credentialPreview).toBe("••••bbbb");
    expect(JSON.stringify(saved.record)).not.toContain("secret-site-1");
    expect(JSON.stringify(saved.record)).not.toContain("secret-site-2");

    const dispatched: Array<{ url: string; auth: string | null; itemsCount: number }> = [];
    const fakeFetch = async (url: any, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      dispatched.push({
        url: String(url),
        auth: headers["Authorization"] ?? null,
        itemsCount: Array.isArray(parsed.items) ? parsed.items.length : 0,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const syncRes = await enqueueIntegrationSync(
      {
        clientId: "tenant-multi",
        provider: "client_website",
        action: "manual_sync",
        executeImmediately: true,
        actor: "admin@multi.com",
        fetchImpl: fakeFetch as any,
      },
      pool
    );

    expect(syncRes.job.status).toBe("completed");
    expect(syncRes.job.resultStatus).toBe("success");
    expect(syncRes.job.resultSummary).toContain("2 sites sincronizados");
    expect(dispatched).toHaveLength(2);
    expect(dispatched.map((d) => d.url)).toEqual([
      "https://principal.empresa.com.br/api/catalog",
      "https://b2b.empresa.com.br/api/catalog",
    ]);
    expect(dispatched[0].auth).toBe("Bearer secret-site-1-aaaa");
    expect(dispatched[1].auth).toBe("Bearer secret-site-2-bbbb");
    expect(dispatched[0].itemsCount).toBe(1);
    expect(dispatched[1].itemsCount).toBe(1);
  });
});

