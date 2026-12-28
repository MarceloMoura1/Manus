import { describe, expect, it, vi } from "vitest";
import {
  resolveClientWebsiteEndpointUrl,
  deriveIntegrationStatus,
} from "../../../shared/integrations-catalog";
import {
  computeCatalogSyncIdempotencyKey,
  dispatchClientWebsiteCatalogSync,
  mapErpProductRowToWebsiteItem,
  probeClientWebsiteConnection,
  validateExternalWebsiteUrl,
} from "./client-website-connector";

function makeResponse(status: number, body: string, contentType = "application/json"): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

describe("Conector piloto client_website — validação, teste HTTPS real e sincronização", () => {
  it("valida URLs externas e bloqueia endereços locais/privados (proteção SSRF)", () => {
    expect(validateExternalWebsiteUrl("https://fayers3d-ncj3tvma.manus.space")).toEqual({
      ok: true,
      normalizedUrl: "https://fayers3d-ncj3tvma.manus.space/",
    });
    expect(validateExternalWebsiteUrl("http://localhost:3000").ok).toBe(false);
    expect(validateExternalWebsiteUrl("http://127.0.0.1/admin").ok).toBe(false);
    expect(validateExternalWebsiteUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateExternalWebsiteUrl("http://192.168.0.10/webhook").ok).toBe(false);
    expect(validateExternalWebsiteUrl("ftp://site.com.br").ok).toBe(false);
  });

  it("diagnostica claramente site SPA acessível (HTTP 200) sem endpoint/webhook configurado", async () => {
    const fetchMock = vi.fn(async () =>
      makeResponse(200, "<!doctype html><title>FaYerS 3D</title>", "text/html; charset=utf-8")
    );

    const result = await probeClientWebsiteConnection({
      clientId: "tenant-fayers",
      siteUrl: "https://fayers3d-ncj3tvma.manus.space",
      websiteConfig: { syncEndpointUrl: "" },
      enabled: true,
      fetchImpl: fetchMock as any,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("attention");
    expect(result.resultStatus).toBe("warning");
    expect(result.siteReachable).toBe(true);
    expect(result.siteHttpStatus).toBe(200);
    expect(result.endpointConfigured).toBe(false);
    expect(result.siteTypeHint).toBe("spa_or_html");
    expect(result.summary).toContain("HTTP 200");
    expect(result.summary).toContain("nenhum endpoint/webhook de sincronização");
    expect(result.statusMessage).toContain("sem endpoint/webhook");
  });

  it("valida site + endpoint ativo (HTTP 200) enviando Bearer token e assinatura HMAC", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/api/catalog/sync")) {
        return makeResponse(200, JSON.stringify({ ok: true }), "application/json");
      }
      return makeResponse(200, "<html>OK</html>", "text/html");
    });

    const result = await probeClientWebsiteConnection({
      clientId: "tenant-fayers",
      siteUrl: "https://cliente-piloto.com.br",
      websiteConfig: { syncEndpointUrl: "https://cliente-piloto.com.br/api/catalog/sync" },
      token: "segredo-piloto-999",
      enabled: true,
      fetchImpl: fetchMock as any,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("active");
    expect(result.resultStatus).toBe("success");
    expect(result.endpointReachable).toBe(true);
    expect(result.endpointHttpStatus).toBe(200);

    const endpointCall = calls.find((c) => c.url.includes("/api/catalog/sync"));
    expect(endpointCall?.init?.method).toBe("POST");
    const headers = endpointCall?.init?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer segredo-piloto-999");
    expect(headers["X-MegaDesk-Signature"]).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(headers["X-MegaDesk-Event"]).toBe("megadesk.health_check");
  });

  it("trata falha de autenticação (401) e timeout sem lançar exceção", async () => {
    const unauthorizedFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/webhook")) {
        return makeResponse(401, JSON.stringify({ error: "unauthorized" }));
      }
      return makeResponse(200, "<html>OK</html>", "text/html");
    });

    const unauthResult = await probeClientWebsiteConnection({
      clientId: "tenant-a",
      siteUrl: "https://cliente-piloto.com.br",
      websiteConfig: { syncEndpointUrl: "https://cliente-piloto.com.br/webhook" },
      enabled: true,
      fetchImpl: unauthorizedFetch as any,
    });
    expect(unauthResult.ok).toBe(false);
    expect(unauthResult.resultStatus).toBe("error");
    expect(unauthResult.endpointHttpStatus).toBe(401);

    const abortFetch = vi.fn(async () => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    });
    const timeoutResult = await probeClientWebsiteConnection({
      clientId: "tenant-a",
      siteUrl: "https://cliente-lento.com.br",
      enabled: true,
      fetchImpl: abortFetch as any,
    });
    expect(timeoutResult.ok).toBe(false);
    expect(timeoutResult.resultStatus).toBe("error");
    expect(timeoutResult.summary).toContain("timeout");
  });

  it("envia catálogo mapeado com idempotência determinística e trata ausência de endpoint ou erro 500 com segurança", async () => {
    const item = mapErpProductRowToWebsiteItem(
      {
        public_id: "prod-001",
        sku: "BOX-Q30",
        name: "Estrutura Box Truss Q30",
        description: "Treliça em alumínio reforçado 2m",
        category_name: "Estruturas",
        sale_price_cents: 45990,
        active: 1,
        primary_media_id: 77,
        updated_at: "2026-12-28T10:00:00.000Z",
      },
      "https://app.megadesk.online"
    );

    expect(item.externalId).toBe("prod-001");
    expect(item.sku).toBe("BOX-Q30");
    expect(item.category).toBe("Estruturas");
    expect(item.imageUrl).toBe(
      "https://app.megadesk.online/api/products/prod-001/image?variant=thumbnail"
    );

    const key1 = computeCatalogSyncIdempotencyKey("tenant-a", [item]);
    const key2 = computeCatalogSyncIdempotencyKey("tenant-a", [item]);
    const keyOtherTenant = computeCatalogSyncIdempotencyKey("tenant-b", [item]);
    expect(key1).toBe(key2);
    expect(key1).not.toBe(keyOtherTenant);

    // 1. Sem endpoint configurado -> warning seguro sem disparar rede
    const neverCalledFetch = vi.fn();
    const noEndpointRes = await dispatchClientWebsiteCatalogSync({
      clientId: "tenant-a",
      siteUrl: "https://fayers3d-ncj3tvma.manus.space",
      websiteConfig: { syncEndpointUrl: "" },
      items: [item],
      fetchImpl: neverCalledFetch as any,
    });
    expect(noEndpointRes.ok).toBe(false);
    expect(noEndpointRes.resultStatus).toBe("warning");
    expect(noEndpointRes.summary).toContain("1 item(ns)");
    expect(neverCalledFetch).not.toHaveBeenCalled();

    // 2. Endpoint ativo (HTTP 200) -> envia payload JSON idempotente
    let capturedBody: any = null;
    let capturedHeaders: Record<string, string> = {};
    const okFetch = vi.fn(async (_url: any, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return makeResponse(200, JSON.stringify({ imported: 1 }));
    });

    const okRes = await dispatchClientWebsiteCatalogSync({
      clientId: "tenant-a",
      siteUrl: "https://loja.cliente.com.br",
      websiteConfig: { syncEndpointUrl: "https://loja.cliente.com.br/api/sync" },
      token: "tok-123",
      items: [item],
      fetchImpl: okFetch as any,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.resultStatus).toBe("success");
    expect(okRes.syncedItemsCount).toBe(1);
    expect(capturedBody.event).toBe("catalog.sync");
    expect(capturedBody.clientId).toBe("tenant-a");
    expect(capturedBody.items).toHaveLength(1);
    expect(capturedHeaders["X-MegaDesk-Idempotency-Key"]).toBe(key1);
    expect(capturedHeaders["Authorization"]).toBe("Bearer tok-123");

    // 3. Erro 500 externo -> error seguro sem throw
    const failFetch = vi.fn(async () => makeResponse(500, "internal error", "text/plain"));
    const failRes = await dispatchClientWebsiteCatalogSync({
      clientId: "tenant-a",
      siteUrl: "https://loja.cliente.com.br",
      websiteConfig: { syncEndpointUrl: "https://loja.cliente.com.br/api/sync" },
      items: [item],
      fetchImpl: failFetch as any,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.resultStatus).toBe("error");
    expect(failRes.httpStatus).toBe(500);
  });

  it("aceita e chama corretamente o endpoint completo https://fayers3d-ncj3tvma.manus.space/api/integrations/megadesk/catalog (com trim ou caminho relativo)", async () => {
    const fullEndpoint =
      "https://fayers3d-ncj3tvma.manus.space/api/integrations/megadesk/catalog";

    expect(
      resolveClientWebsiteEndpointUrl(
        "https://fayers3d-ncj3tvma.manus.space",
        `  ${fullEndpoint}  `
      )
    ).toBe(fullEndpoint);

    expect(
      resolveClientWebsiteEndpointUrl(
        "https://fayers3d-ncj3tvma.manus.space",
        "/api/integrations/megadesk/catalog"
      )
    ).toBe(fullEndpoint);

    expect(
      deriveIntegrationStatus({
        provider: "client_website",
        enabled: true,
        identifier: "https://fayers3d-ncj3tvma.manus.space",
        credentialConfigured: false,
        websiteConfig: { syncEndpointUrl: fullEndpoint },
      }).status
    ).toBe("active");

    const calledUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      calledUrls.push(target);
      if (target === fullEndpoint) {
        return makeResponse(
          200,
          JSON.stringify({ ok: true, dryRun: true, event: "megadesk.health_check" }),
          "application/json"
        );
      }
      return makeResponse(200, "<!doctype html><title>FaYerS</title>", "text/html");
    });

    const probe = await probeClientWebsiteConnection({
      clientId: "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3",
      siteUrl: " https://fayers3d-ncj3tvma.manus.space ",
      websiteConfig: { syncEndpointUrl: ` ${fullEndpoint} ` },
      enabled: true,
      fetchImpl: fetchMock as any,
    });
    expect(probe.ok).toBe(true);
    expect(probe.status).toBe("active");
    expect(probe.endpointReachable).toBe(true);
    expect(probe.endpointHttpStatus).toBe(200);
    expect(calledUrls).toContain(fullEndpoint);

    const syncRes = await dispatchClientWebsiteCatalogSync({
      clientId: "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3",
      siteUrl: "https://fayers3d-ncj3tvma.manus.space",
      websiteConfig: { syncEndpointUrl: fullEndpoint },
      items: [
        mapErpProductRowToWebsiteItem({
          public_id: "prod-fayers-1",
          sku: "FY-3D-01",
          name: "Palco 3D Custom",
          description: "Render completo",
          sale_price_cents: 120000,
          active: 1,
        }),
      ],
      fetchImpl: fetchMock as any,
    });
    expect(syncRes.ok).toBe(true);
    expect(syncRes.resultStatus).toBe("success");
    expect(syncRes.syncedItemsCount).toBe(1);
    expect(syncRes.httpStatus).toBe(200);
  });
});
