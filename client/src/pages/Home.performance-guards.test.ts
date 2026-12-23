import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Guardas de performance contra lentidão e cascata de requisições", () => {
  it("configura QueryClient com staleTime, refetchOnWindowFocus=false e maxURLLength no httpBatchLink", () => {
    const appSource = readFileSync(
      path.resolve(process.cwd(), "client/src/App.tsx"),
      "utf8"
    );
    expect(appSource).toContain("staleTime: 30_000");
    expect(appSource).toContain("refetchOnWindowFocus: false");
    expect(appSource).toContain("maxURLLength: 2048");
    expect(appSource).toContain("failureCount < 1");
  });

  it("evita tempestade de chamadas HTTP à Evolution API em evolution.getStatus usando cache TTL por tenant", () => {
    const evoRouterSource = readFileSync(
      path.resolve(process.cwd(), "server/evolution/router.ts"),
      "utf8"
    );
    expect(evoRouterSource).toContain("EVOLUTION_LIVE_STATUS_CACHE_TTL_MS");
    expect(evoRouterSource).toContain("evolutionLiveStatusCache.get(clientId)");
    expect(evoRouterSource).toContain("evolutionLiveStatusCache.set(clientId");
  });

  it("paraleliza blocos de getOperationalCockpit e usa single-flight em hydrateSyncState", () => {
    const settingsSource = readFileSync(
      path.resolve(process.cwd(), "server/routers-megadesk-settings.ts"),
      "utf8"
    );
    const cockpitStart = settingsSource.indexOf("getOperationalCockpit:");
    const cockpitBlock = settingsSource.slice(cockpitStart, cockpitStart + 4500);
    expect(cockpitBlock).toContain("await Promise.all([");

    const routersSource = readFileSync(
      path.resolve(process.cwd(), "server/routers.ts"),
      "utf8"
    );
    expect(routersSource).toContain("let hydrateSyncInFlight: Promise<void> | null = null;");
    expect(routersSource).toContain("if (hydrateSyncInFlight) return hydrateSyncInFlight;");
  });

  it("usa polling moderado e sem refetchOnWindowFocus agressivo no AuthenticatedShell e DashboardPage", () => {
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    const waStatusIdx = homeSource.indexOf("trpc.evolution.getStatus.useQuery");
    const waStatusBlock = homeSource.slice(waStatusIdx, waStatusIdx + 300);
    expect(waStatusBlock).toContain("staleTime: 60_000");
    expect(waStatusBlock).toContain("refetchInterval: 60_000");
    expect(waStatusBlock).toContain("refetchOnWindowFocus: false");
  });

  it("evita persistSyncState no loginByEmail, evita write-lease OAuth sem cookie e protege login/logout contra 401 atrasado", () => {
    const routersSource = readFileSync(
      path.resolve(process.cwd(), "server/routers.ts"),
      "utf8"
    );
    const loginStart = routersSource.indexOf("loginByEmail: publicProcedure");
    const loginEnd = routersSource.indexOf("refreshSession: megadeskProcedure", loginStart);
    const loginBlock = routersSource.slice(loginStart, loginEnd);
    expect(loginBlock).toContain("FROM megadesk_domain_client_users u");
    expect(loginBlock).not.toContain("await persistSyncState()");

    const contextSource = readFileSync(
      path.resolve(process.cwd(), "server/_core/context.ts"),
      "utf8"
    );
    expect(contextSource).toContain('rawCookieHeader.includes("app_session_id=")');

    const appSource = readFileSync(
      path.resolve(process.cwd(), "client/src/App.tsx"),
      "utf8"
    );
    expect(appSource).toContain('urlStr.includes("megadesk.loginByEmail")');
    expect(appSource).toContain('urlStr.includes("megadesk.logout")');

    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain("lastLoginAtRef");
    expect(homeSource).toContain("void queryClient.cancelQueries();");
    expect(homeSource).toContain("markAsReadMutateRef");
    expect(homeSource).toContain("lastMarkAsReadRpcAtRef");
    expect(homeSource).not.toContain("markAsReadMutation, ownerFilter");

    const trpcSource = readFileSync(
      path.resolve(process.cwd(), "server/_core/trpc.ts"),
      "utf8"
    );
    expect(trpcSource).toContain("isDuplicateMarkAsReadInWindow");
    expect(trpcSource).toContain('"megadesk.refreshSession"');
  });
});
