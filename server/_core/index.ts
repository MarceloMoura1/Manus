import "dotenv/config";
import dns from "node:dns";
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {}

import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { appRouter } from "../routers";
import { registerMetricWebhook } from "../metricWebhook";
import { registerIntegrationApi } from "../integrationApi";
import { createContext } from "./context";
import { serveStatic } from "./static";
import { initWhatsAppSocket, handleWebhookVerify, handleWebhookEvent } from "../modules/whatsapp";
import { prepareMetaWebhookSpool } from "../modules/whatsapp/webhooks/webhook.handler";
import { handleEvolutionWebhook, ensureSessionTable } from "../evolution";
import { prepareEvolutionWebhookSpool } from "../evolution/webhook";
import { operationalAllowedOrigins } from "./megadesk-session";
import { registerConversationMediaBridge } from "../conversation-media-bridge";
import { registerProductMediaRoutes } from "../product-media";
import { registerUserPersonalizationRoutes } from "../user-personalization";
import { registerTicketAttachmentRoutes } from "../chamados-attachments";
import { registerSupplierFileRoutes } from "../modules/erp/suppliers/files-router";
import { registerClientFileRoutes } from "../modules/crm/client-files/files-router";
import { registerProposalTemplateRoutes } from "../modules/crm/proposals/router";
import { registerProspectingPortfolioRoutes } from "../modules/crm/prospecting/portfolio-storage";
import { registerSaleDocumentRoutes } from "../modules/erp/sales/documents-http";
import { registerCrmWebhookIngressRoutes } from "../modules/crm/automations/webhook-ingress";
import { registerBotRoutes } from "../modules/bot/bot.router";
import { registerVoiceShortcutRoutes } from "../routes/voice-shortcut";
import { registerAiTokenUsageRoutes } from "../routes/ai-token-usage";
import { registerCampaignRoutes } from "../modules/crm/campaigns/http-router";
import {
  startCampaignQueueWorker,
  stopCampaignQueueWorker,
} from "../modules/crm/campaigns/campaign-queue-worker";
import {
  startIntegrationSyncQueueWorker,
  stopIntegrationSyncQueueWorker,
} from "../modules/integrations/sync-queue-worker";
import { registerChannelMessagingWebhookRoutes } from "../modules/integrations/channel-messaging";
import { createLegacyTypebotPathRedirect, createTypebotHostProxy } from "../modules/bot/typebot-proxy";
import { createTypebotStorageProxy } from "../modules/bot/typebot-storage-proxy";
export { typebotWorkspaceService } from "../modules/bot/typebot-workspace.service";
import { startTicketAttachmentReconciler } from "../chamados-attachment-reconciler";
import { startRoutineScheduler, stopRoutineScheduler } from "../modules/assistant";
import {
  startProspectingQueueWorker,
  stopProspectingQueueWorker,
} from "../modules/crm/prospecting/prospecting-queue-worker";
import { createSupplierUploadIngressMiddleware } from "./media-ingress";
import {
  assertDisposableRuntimeConfig,
  isDisposableRuntimeEnabled,
  shouldStartTicketAttachmentReconciler,
} from "./disposable-runtime";
import {
  createFreezeAwareWebhookHandler,
  createWriteFreezeHttpMiddleware,
  getWriteFreezeCoordinator,
  registerWriteFreezeControlRoutes,
} from "../write-freeze";
import { closePool } from "../db";
import { clearTenantConnections } from "./tenant-db-manager";

// ─── Domínios permitidos (CORS) ───────────────────────────────────────────────
const ALLOWED_ORIGINS = [
  "https://app.megadesk.online",
  "https://admin.megadesk.online",
  "https://api.megadesk.online",
  "http://localhost:3000",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
];

export const MEGADESK_CORS_ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "x-tenant-id",
  "x-user-role",
  "x-trpc-source",
  "Cookie",
  "x-client-attempt-id",
  "x-megadesk-incoming-bubble-color",
  "x-megadesk-outgoing-bubble-color",
] as const;

/** Registers the single CORS policy shared by every MegaDesk HTTP route. */
export function registerMegaDeskCors(app: express.Express) {
  app.use((req, res, next) => {
    const origin = req.headers.origin ?? "";
    const allowedOrigins = new Set([...ALLOWED_ORIGINS, ...operationalAllowedOrigins()]);
    if ((typeof origin === "string" && allowedOrigins.has(origin)) || !origin) {
      if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,PATCH,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", MEGADESK_CORS_ALLOWED_HEADERS.join(","));
      res.setHeader("Access-Control-Expose-Headers", "Set-Cookie");
    }
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });
}

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(port, () => { s.close(() => resolve(true)); });
    s.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const disposableRuntime = isDisposableRuntimeEnabled();
  if (disposableRuntime) assertDisposableRuntimeConfig();

  // Garantir idempotentemente que as colunas de nicho e módulos existam no MySQL
  try {
    const { ensureTenantNicheColumns } = await import("../db");
    await ensureTenantNicheColumns();
  } catch (err: any) {
    console.error("[Startup] Erro ao verificar/adicionar colunas de nicho no MySQL:", err?.message || err);
  }

  const app = express();
  const server = createServer(app);
  const releaseSha = process.env.MEGADESK_RELEASE_SHA?.trim() || null;

  // ─── Typebot (subdomínios bot./viewer-bot.) ───────────────────────────────
  // Deve ser o primeiro middleware: requisições desses hosts são repassadas
  // integralmente ao Typebot e nunca chegam às rotas/SPA do MegaDesk.
  app.use(createTypebotHostProxy());

  // ─── Typebot S3 Storage Proxy & Public Media Serving ───────────────────────
  app.use(createTypebotStorageProxy());

  app.get("/healthz", (_req, res) => {
    res.status(200).json({
      status: "healthy",
      release: { sha: releaseSha },
    });
  });

  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? "0");
  if (Number.isInteger(trustedProxyHops) && trustedProxyHops > 0) app.set("trust proxy", trustedProxyHops);

  // ─── Typebot: subcaminho legado redireciona para o subdomínio dedicado ─────
  app.use("/typebot-builder", createLegacyTypebotPathRedirect());

  app.use("/api/trpc", createSupplierUploadIngressMiddleware());
  app.use(express.json({
    limit: "50mb",
    verify: (req, _res, buffer) => {
      if (
        req.url?.startsWith("/api/webhooks/meta") ||
        req.url?.startsWith("/api/webhooks/integrations/")
      ) {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      }
    },
  }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // ─── CORS ─────────────────────────────────────────────────────────────────
  registerMegaDeskCors(app);

  const writeFreeze = getWriteFreezeCoordinator();
  registerWriteFreezeControlRoutes(app, writeFreeze);
  app.use(createWriteFreezeHttpMiddleware(writeFreeze));

  registerOAuthRoutes(app);
  registerMetricWebhook(app);
  registerIntegrationApi(app);
  registerConversationMediaBridge(app);
  registerProductMediaRoutes(app);
  registerUserPersonalizationRoutes(app);
  registerTicketAttachmentRoutes(app);
  registerSupplierFileRoutes(app);
  registerClientFileRoutes(app);
  registerProposalTemplateRoutes(app);
  registerProspectingPortfolioRoutes(app);
  registerSaleDocumentRoutes(app);
  registerCrmWebhookIngressRoutes(app);
  registerBotRoutes(app);
  registerVoiceShortcutRoutes(app);
  registerAiTokenUsageRoutes(app);
  registerCampaignRoutes(app);
  registerChannelMessagingWebhookRoutes(app);

  // ─── Webhooks ─────────────────────────────────────────────────────────────
  // Meta WhatsApp Business API
  app.get("/api/webhooks/meta", handleWebhookVerify);
  app.post("/api/webhooks/meta", createFreezeAwareWebhookHandler(prepareMetaWebhookSpool, handleWebhookEvent, writeFreeze));

  // Evolution API (QR Code / Baileys)
  app.post("/webhook/evolution", createFreezeAwareWebhookHandler(prepareEvolutionWebhookSpool, handleEvolutionWebhook, writeFreeze));
  // Evolution com webhookByEvents=true envia para sub-paths
  app.post("/webhook/evolution/:event", (req, res, next) => {
    const eventSlug = req.params.event.toUpperCase().replace(/-/g, "_");
    req.body = { ...req.body, event: req.body.event ?? eventSlug };
    next();
  }, createFreezeAwareWebhookHandler(prepareEvolutionWebhookSpool, handleEvolutionWebhook, writeFreeze));

  // Endpoint diagnóstico de erros frontend
  app.post("/api/client-error", (req, res) => {
    const { message, stack, page } = req.body ?? {};
    if (process.env.NODE_ENV !== "production") {
      console.error(`[CLIENT ERROR] ${page}\n${message}\n${stack?.slice(0, 600)}`);
    }
    res.json({ received: true });
  });

  // Garantir tabela de sessões Evolution
  await ensureSessionTable();

  // ─── Socket.IO (WhatsApp em tempo real) ───────────────────────────────────
  initWhatsAppSocket(server);

  // ─── Backup agendado ──────────────────────────────────────────────────────
  app.post("/api/scheduled/backup", async (req, res) => {
    try {
      const sdk = await import("./sdk").then(m => m.sdk);
      const user = await sdk.authenticateRequest(req);
      if (!user.isCron || !user.taskUid) {
        return res.status(403).json({ error: "cron-only" });
      }
      const { loadMegaDeskStructuredState, createMegaDeskBackup, cleanupOldBackups } = await import("../db");
      const defaultState = { clients: [], conversations: [], tickets: [], botScripts: [], operationalRecords: [], auditLogs: [] };
      const state = await loadMegaDeskStructuredState(defaultState);
      if (!state) return res.status(500).json({ error: "Falha ao carregar estado" });
      const backupId = await createMegaDeskBackup(state);
      if (!backupId) return res.status(500).json({ error: "Falha ao criar backup" });
      await cleanupOldBackups(30);
      res.json({ ok: true, backupId });
    } catch (error: any) {
      console.error("[Backup Handler] Erro:", error?.message);
      res.status(500).json({ error: error?.message ?? "Erro desconhecido" });
    }
  });

  // ─── tRPC ─────────────────────────────────────────────────────────────────
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));

  // ─── Frontend ─────────────────────────────────────────────────────────────
  if (process.env.NODE_ENV === "development") {
    const viteModuleSpecifier: string = "./vite";
    const { setupVite } = await import(viteModuleSpecifier);
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT ?? "3000");
  const port = disposableRuntime ? preferredPort : await findAvailablePort(preferredPort);
  if (!disposableRuntime && port !== preferredPort) {
    console.log(`Port ${preferredPort} busy, using ${port}`);
  }

  let isShuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[Server] Recebido sinal ${signal}. Encerrando ordenadamente (graceful shutdown)...\n`);

    const forceTimer = setTimeout(() => {
      console.error("[Server] Timeout no graceful shutdown (10s excedidos). Forçando encerramento.");
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close(async (err) => {
      if (err) {
        console.error("[Server] Erro ao fechar servidor HTTP:", err);
      } else {
        console.log("[Server] Servidor HTTP fechado.");
      }

      try {
        stopRoutineScheduler();
        stopProspectingQueueWorker();
        stopCampaignQueueWorker();
        stopIntegrationSyncQueueWorker();
        clearTenantConnections();
        await closePool();
        console.log("[Server] Pool de conexões MySQL encerrado com sucesso.");
        process.exit(0);
      } catch (poolErr) {
        console.error("[Server] Erro ao encerrar pool MySQL:", poolErr);
        process.exit(1);
      }
    });
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));

  const listenHost = process.env.HOST?.trim();
  const onListening = () => {
    if (shouldStartTicketAttachmentReconciler()) startTicketAttachmentReconciler();
    startRoutineScheduler();
    startProspectingQueueWorker();
    startCampaignQueueWorker();
    startIntegrationSyncQueueWorker();
    const displayHost = listenHost || "localhost";
    console.log(`\nMegaDesk rodando em http://${displayHost}:${port}`);
    console.log(`Admin:  http://${displayHost}:${port}/admin\n`);
  };
  if (listenHost) server.listen(port, listenHost, onListening);
  else server.listen(port, onListening);
}

if (process.env.VITEST !== "true") startServer().catch(console.error);
