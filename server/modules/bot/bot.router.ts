/**
 * Bot Module — Typebot & Universal Bot Webhook & Tool Routes
 * Fornece endpoints HTTP para integração com Typebot:
 * - POST /api/bot/typebot-webhook: Recebe eventos do Typebot (transferência humana, etc.)
 * - GET  /api/bot/tools/products: Consulta produtos e estoque do ERP
 * - GET  /api/bot/tools/tickets: Consulta últimos chamados por telefone
 * - POST /api/bot/tools/leads: Cria ou atualiza leads no CRM
 */
import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, megadeskProcedure } from "../../_core/trpc";
import { getPool, validateMegaDeskClientToken } from "../../db";
import { emitOperationalTenantEvent } from "../whatsapp/socket/whatsapp.socket";
import { typebotWorkspaceService } from "./typebot-workspace.service";
import { getBotSettings, saveBotSettings } from "./bot-settings.service";
import {
  ensureTenantTypebotWorkspaceLink,
  listTenantTypebotFlows,
  summarizeTypebotFlows,
} from "./typebot-runtime.service";
import {
  deleteKeywordScript,
  listKeywordScripts,
  saveKeywordScript,
  setKeywordScriptActive,
} from "./bot-keyword-scripts.service";

/**
 * Helper para extrair clientId e autenticar tenant.
 */
export async function resolveTenantAuth(req: Request): Promise<{ clientId: string } | null> {
  const headerTenant = req.headers["x-tenant-id"] as string | undefined;
  const queryTenant = req.query.clientId as string | undefined;
  const bodyTenant = req.body?.clientId as string | undefined;
  const clientId = (headerTenant || queryTenant || bodyTenant || "").trim();

  if (!clientId) return null;

  // Se houver token fornecido, valida contra o banco
  const authHeader = req.headers.authorization;
  const xApiToken = req.headers["x-api-token"] as string | undefined;
  const queryToken = (req.query.token || req.query.apiToken) as string | undefined;
  const bodyToken = req.body?.token as string | undefined;

  let token = xApiToken || queryToken || bodyToken;
  if (!token && authHeader?.startsWith("Bearer ")) {
    token = authHeader.substring(7).trim();
  }

  if (token) {
    const client = await validateMegaDeskClientToken(clientId, token);
    if (!client) return null;
  }

  return { clientId };
}

// ─── 1. WEBHOOK TYPEBOT ───────────────────────────────────────────────────
export async function handleTypebotWebhook(req: Request, res: Response): Promise<Response> {
  try {
    const payload = req.body ?? {};
    const action = String(payload.action || payload.event || payload.type || "").trim();
    const clientId = String(payload.clientId || req.headers["x-tenant-id"] || req.query.clientId || "").trim();
    const conversationId = payload.conversationId ? String(payload.conversationId).trim() : null;
    const phone = payload.phone ? String(payload.phone).replace(/\D/g, "") : null;

    if (!clientId) {
      return res.status(400).json({ error: "clientId é obrigatório." });
    }

    // Ação de transbordo para atendente humano
    if (action === "transfer_to_human") {
      const pool = getPool();
      let targetConversationId = conversationId;

      if (!targetConversationId && phone) {
        const [convRows] = await pool.execute(
          `SELECT conversation_id FROM megadesk_domain_conversations
           WHERE client_id = ? AND (phone = ? OR phone LIKE ?) AND status IN ('open', 'bot', 'waiting_human')
           ORDER BY updated_at DESC LIMIT 1`,
          [clientId, phone, `%${phone.slice(-8)}`]
        ) as any[];

        if (convRows.length > 0) {
          targetConversationId = convRows[0].conversation_id;
        }
      }

      if (targetConversationId) {
        // Marca a conversa para atendimento humano e silencia o bot por 24 horas (status 'bot' com assigned_user_id NULL representa 'Aguardando')
        await pool.execute(
          `UPDATE megadesk_domain_conversations
           SET status = 'bot',
               assigned_user_id = NULL,
               assigned_user_name = NULL,
               ia_active = 0,
               bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
               updated_at = NOW()
           WHERE conversation_id = ? AND client_id = ?`,
          [targetConversationId, clientId]
        );

        // Dispara eventos em tempo real no Socket.IO (/api/ws/whatsapp)
        const eventPayload = {
          conversationId: targetConversationId,
          phone,
          status: "AGUARDANDO_HUMANO",
          reason: payload.reason || payload.note || "Transferido via Typebot",
          timestamp: new Date().toISOString(),
        };

        emitOperationalTenantEvent(clientId, "wa:transfer_to_human", eventPayload);
        emitOperationalTenantEvent(clientId, "wa:conversation_updated", {
          conversation: {
            id: targetConversationId,
            status: "waiting_human",
            assignedUserId: null,
            iaActive: 0,
          },
        });
      }

      return res.status(200).json({
        ok: true,
        action: "transfer_to_human",
        status: "waiting_human",
        conversationId: targetConversationId,
        message: "Transbordo para fila humana concluído e bot silenciado.",
      });
    }

    return res.status(200).json({ ok: true, received: true, action });
  } catch (error: any) {
    console.error("[BotWebhook] Erro ao processar typebot-webhook:", error);
    return res.status(500).json({ error: error?.message || "Erro interno ao processar webhook" });
  }
}

// ─── 2. TOOLS: CONSULTA DE PRODUTOS/SERVIÇOS ERP ──────────────────────────
export async function queryErpProducts(clientId: string, search = ""): Promise<Array<{ name: string; price: number; inStock: boolean }>> {
  const pool = getPool();
  const searchPattern = `%${search}%`;
  const [rows] = await pool.execute(
    `SELECT 
       p.name,
       ROUND(COALESCE(p.sale_price_cents, 0) / 100.0, 2) AS price,
       COALESCE(sb.quantity, 0) AS stock_quantity
     FROM erp_products p
     LEFT JOIN erp_stock_balances sb ON sb.client_id = p.client_id AND sb.product_id = p.id
     WHERE p.client_id = ? AND p.active = 1
       AND (? = '' OR p.name LIKE ? OR p.sku LIKE ?)
     ORDER BY p.name ASC
     LIMIT 25`,
    [clientId, search, searchPattern, searchPattern]
  ) as any[];

  return rows.map((r: any) => ({
    name: String(r.name || ""),
    price: Number(r.price || 0),
    inStock: Number(r.stock_quantity || 0) > 0,
  }));
}

export async function handleGetProducts(req: Request, res: Response): Promise<Response> {
  try {
    const auth = await resolveTenantAuth(req);
    if (!auth) {
      return res.status(401).json({ error: "Credenciais de tenant ausentes ou inválidas." });
    }

    const search = String(req.query.search || "").trim();
    const products = await queryErpProducts(auth.clientId, search);
    return res.status(200).json(products);
  } catch (error: any) {
    console.error("[BotTools] Erro ao consultar produtos:", error);
    return res.status(500).json({ error: "Falha ao consultar produtos do ERP." });
  }
}

// ─── 3. TOOLS: CONSULTA DE CHAMADOS (TICKETS) ─────────────────────────────
export async function queryTicketsByPhone(clientId: string, phoneRaw: string): Promise<Array<{ id: string; number: number; title: string; status: string; statusRaw: string; createdAt: string }>> {
  const phoneDigits = phoneRaw.replace(/\D/g, "");
  if (!phoneDigits) return [];

  const pool = getPool();
  const phoneSuffix = phoneDigits.slice(-8);

  const [rows] = await pool.execute(
    `SELECT 
       chamado_id AS id,
       chamado_number AS number,
       title,
       status,
       created_at AS createdAt
     FROM megadesk_domain_chamados
     WHERE client_id = ?
       AND (
         customer_phone = ? 
         OR customer_phone LIKE ?
         OR REPLACE(REPLACE(REPLACE(REPLACE(customer_phone, ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?
       )
     ORDER BY chamado_number DESC
     LIMIT 10`,
    [clientId, phoneRaw, `%${phoneSuffix}`, `%${phoneSuffix}%`]
  ) as any[];

  const statusMap: Record<string, string> = {
    open: "Aberto",
    in_progress: "Em Andamento",
    waiting: "Aguardando",
    closed: "Encerrado",
  };

  return rows.map((r: any) => ({
    id: String(r.id),
    number: Number(r.number),
    title: String(r.title || "Sem título"),
    status: statusMap[r.status] || r.status || "Aberto",
    statusRaw: r.status,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
  }));
}

export async function handleGetTickets(req: Request, res: Response): Promise<Response> {
  try {
    const auth = await resolveTenantAuth(req);
    if (!auth) {
      return res.status(401).json({ error: "Credenciais de tenant ausentes ou inválidas." });
    }

    const phoneRaw = String(req.query.phone || "").trim();
    const phoneDigits = phoneRaw.replace(/\D/g, "");

    if (!phoneDigits) {
      return res.status(400).json({ error: "Parâmetro phone é obrigatório." });
    }

    const tickets = await queryTicketsByPhone(auth.clientId, phoneRaw);
    return res.status(200).json(tickets);
  } catch (error: any) {
    console.error("[BotTools] Erro ao consultar chamados:", error);
    return res.status(500).json({ error: "Falha ao consultar chamados." });
  }
}

// ─── 4. TOOLS: CRIAÇÃO / ATUALIZAÇÃO DE LEADS NO CRM ──────────────────────
export async function saveLead(
  clientId: string,
  lead: { name?: string; phone?: string; email?: string; notes?: string }
): Promise<{ ok: boolean; action: "created" | "updated"; lead: { crmClientId: string; name: string; phone: string; email: string } }> {
  const rawName = String(lead.name || "").trim();
  const genericNames = new Set(["cliente", "sem nome", "lead", "visitante", "contato", "desconhecido"]);
  const name = genericNames.has(rawName.toLowerCase()) ? "" : rawName;
  const phone = String(lead.phone || "").trim();
  const email = String(lead.email || "").trim();
  const notes = String(lead.notes || "").trim();

  if (!phone && !name) {
    throw new Error("Pelo menos o nome real ou telefone deve ser fornecido.");
  }

  const cleanPhone = phone.replace(/\D/g, "");
  const pool = getPool();

  // Verifica se lead já existe pelo telefone
  let existingLeadId: string | null = null;
  let existingNotes = "";

  if (cleanPhone) {
    const phoneSuffix = cleanPhone.slice(-8);
    const [existingRows] = await pool.execute(
      `SELECT crm_client_id, observations FROM megadesk_crm_clients
       WHERE client_id = ?
         AND (
           phone = ? OR whatsapp = ?
           OR REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?
           OR REPLACE(REPLACE(REPLACE(REPLACE(whatsapp, ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?
         )
       LIMIT 1`,
      [clientId, phone, phone, `%${phoneSuffix}%`, `%${phoneSuffix}%`]
    ) as any[];

    if (existingRows.length > 0) {
      existingLeadId = existingRows[0].crm_client_id;
      existingNotes = existingRows[0].observations || "";
    }
  }

  if (existingLeadId) {
    // Atualiza lead existente
    const updatedNotes = notes
      ? (existingNotes ? `${existingNotes}\n[Bot ${new Date().toLocaleDateString('pt-BR')}]: ${notes}` : notes)
      : existingNotes;

    await pool.execute(
      `UPDATE megadesk_crm_clients
       SET company_name = COALESCE(NULLIF(?, ''), company_name),
           responsible_name = COALESCE(NULLIF(?, ''), responsible_name),
           email = COALESCE(NULLIF(?, ''), email),
           observations = ?,
           updated_at = NOW()
       WHERE crm_client_id = ? AND client_id = ?`,
      [name, name, email, updatedNotes, existingLeadId, clientId]
    );

    return {
      ok: true,
      action: "updated",
      lead: {
        crmClientId: existingLeadId,
        name,
        phone,
        email,
      },
    };
  }

  // Cria novo lead
  const newCrmClientId = crypto.randomUUID();
  const leadName = name || (phone ? `Lead ${phone}` : "Novo Lead Bot");

  await pool.execute(
    `INSERT INTO megadesk_crm_clients (
       crm_client_id, client_id, customer_type, company_name, responsible_name,
       phone, whatsapp, email, observations, origin, status, created_at, updated_at
     ) VALUES (?, ?, 'person', ?, ?, ?, ?, ?, ?, 'whatsapp', 'lead', NOW(), NOW())`,
    [
      newCrmClientId,
      clientId,
      leadName,
      name || "",
      phone,
      phone,
      email,
      notes ? `[Bot]: ${notes}` : "",
    ]
  );

  return {
    ok: true,
    action: "created",
    lead: {
      crmClientId: newCrmClientId,
      name: leadName,
      phone,
      email,
    },
  };
}

export async function handleCreateOrUpdateLead(req: Request, res: Response): Promise<Response> {
  try {
    const auth = await resolveTenantAuth(req);
    if (!auth) {
      return res.status(401).json({ error: "Credenciais de tenant ausentes ou inválidas." });
    }

    const name = String(req.body?.name || "").trim();
    const phone = String(req.body?.phone || "").trim();
    const email = String(req.body?.email || "").trim();
    const notes = String(req.body?.notes || req.body?.observations || "").trim();

    if (!phone && !name) {
      return res.status(400).json({ error: "Pelo menos o nome ou telefone deve ser fornecido." });
    }

    const result = await saveLead(auth.clientId, { name, phone, email, notes });
    return res.status(result.action === "created" ? 201 : 200).json(result);
  } catch (error: any) {
    console.error("[BotTools] Erro ao salvar lead:", error);
    return res.status(500).json({ error: "Falha ao registrar lead no CRM." });
  }
}

export function createBotRouter(): Router {
  const router = Router();
  router.post("/typebot-webhook", handleTypebotWebhook);
  router.get("/tools/products", handleGetProducts);
  router.get("/tools/tickets", handleGetTickets);
  router.post("/tools/leads", handleCreateOrUpdateLead);
  return router;
}

export function registerBotRoutes(app: { use: (path: string, router: Router) => void }): void {
  app.use("/api/bot", createBotRouter());
}

function hasBotAdminAccess(ctx: any): boolean {
  const opRole = String(ctx?.operationalUserRole || "").trim().toLowerCase();
  const sysRole = String(ctx?.user?.role || "").trim().toLowerCase();
  return ["admin", "manager", "owner", "superadmin"].includes(opRole) || ["admin", "superadmin"].includes(sysRole);
}

// ─── tRPC ROUTER PARA PROVISIONAMENTO E RESOLUÇÃO DE WORKSPACE ────────────────
export const botTrpcRouter = router({
  getClientWorkspaceUrl: megadeskProcedure
    .input(
      z
        .object({
          clientId: z.string().optional(),
          userRole: z.string().optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      // Validação de permissão: admin/gerente operacional do tenant ou admin master
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem acessar a configuração do bot.",
        });
      }

      const clientId = input?.clientId || ctx.tenantId;
      if (!clientId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Identificador do cliente não informado.",
        });
      }

      // Busca dados do cliente no banco MySQL
      let clientCompany = `Cliente ${clientId.slice(0, 8)}`;
      try {
        const pool = getPool();
        const [rows] = await pool.execute(
          "SELECT company FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1",
          [clientId]
        ) as any[];
        if (Array.isArray(rows) && rows.length > 0 && rows[0]?.company) {
          clientCompany = rows[0].company;
        }
      } catch (err) {
        console.warn("[BotRouter] Não foi possível consultar company de megadesk_domain_clients:", err);
      }

      const userEmail = ctx.userEmail || ctx.user?.email || `admin@${clientId}.megadesk.online`;
      const userName = ctx.operationalUserId || ctx.user?.name || "Administrador";

      const workspace = await typebotWorkspaceService.getOrCreateClientWorkspace(
        clientId,
        clientCompany,
        userEmail,
        userName
      );

      return {
        url: workspace.loginUrl,
        directUrl: workspace.directUrl,
        workspaceId: workspace.workspaceId,
        workspaceName: workspace.workspaceName,
        isNewWorkspace: workspace.isNewWorkspace,
      };
    }),

  getBotSettings: megadeskProcedure
    .input(z.object({ clientId: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const clientId = input?.clientId || ctx.tenantId;
      if (!clientId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Identificador do cliente não informado.",
        });
      }

      let companyName: string | null = null;
      try {
        const pool = getPool();
        const [rows] = (await pool.execute(
          "SELECT company FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1",
          [clientId]
        )) as any[];
        companyName = rows?.[0]?.company ? String(rows[0].company) : null;
      } catch {}

      await ensureTenantTypebotWorkspaceLink(clientId, companyName);

      const [settings, flows] = await Promise.all([
        getBotSettings(clientId),
        listTenantTypebotFlows(clientId).catch(() => []),
      ]);
      const typebotStatus = summarizeTypebotFlows(flows);
      return {
        ...settings,
        typebotStatus,
        typebotFlows: flows,
      };
    }),

  syncTypebotFlows: megadeskProcedure
    .input(z.object({ clientId: z.string().optional() }).optional())
    .mutation(async ({ input, ctx }) => {
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem sincronizar fluxos do Typebot.",
        });
      }
      const clientId = input?.clientId || ctx.tenantId;
      if (!clientId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Identificador do cliente não informado." });
      }
      let companyName: string | null = null;
      try {
        const pool = getPool();
        const [rows] = (await pool.execute(
          "SELECT company FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1",
          [clientId]
        )) as any[];
        companyName = rows?.[0]?.company ? String(rows[0].company) : null;
      } catch {}

      await ensureTenantTypebotWorkspaceLink(clientId, companyName);
      const flows = await listTenantTypebotFlows(clientId).catch(() => []);
      return {
        typebotStatus: summarizeTypebotFlows(flows),
        typebotFlows: flows,
      };
    }),

  saveBotSettings: megadeskProcedure
    .input(
      z.object({
        clientId: z.string().optional(),
        botResponseDelaySeconds: z.number().int().min(0).max(60),
        botStrictLiteralMode: z.boolean(),
        botKeepTypebotPriority: z.boolean(),
        botEnabled: z.boolean().optional(),
        botFallbackToAi: z.boolean().optional(),
        botOperationMode: z.enum(["typebot_only", "hybrid", "ai"]).optional(),
        activeTypebotId: z.string().nullable().optional(),
        botHumanPauseHours: z.number().int().min(1).max(168).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem alterar as configurações do bot.",
        });
      }
      const clientId = input.clientId || ctx.tenantId;
      if (!clientId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Identificador do cliente não informado.",
        });
      }
      const saved = await saveBotSettings(clientId, {
        botResponseDelaySeconds: input.botResponseDelaySeconds,
        botStrictLiteralMode: input.botStrictLiteralMode,
        botKeepTypebotPriority: input.botKeepTypebotPriority,
        ...(input.botEnabled !== undefined ? { botEnabled: input.botEnabled } : {}),
        ...(input.botFallbackToAi !== undefined ? { botFallbackToAi: input.botFallbackToAi } : {}),
        ...(input.botOperationMode !== undefined ? { botOperationMode: input.botOperationMode } : {}),
        ...(input.activeTypebotId !== undefined ? { activeTypebotId: input.activeTypebotId } : {}),
        ...(input.botHumanPauseHours !== undefined ? { botHumanPauseHours: input.botHumanPauseHours } : {}),
      });
      return saved;
    }),

  listKeywordScripts: megadeskProcedure
    .input(z.object({ clientId: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const clientId = input?.clientId || ctx.tenantId;
      if (!clientId) throw new TRPCError({ code: "BAD_REQUEST", message: "Identificador do cliente não informado." });
      return listKeywordScripts(clientId);
    }),

  saveKeywordScript: megadeskProcedure
    .input(
      z.object({
        clientId: z.string().optional(),
        scriptId: z.string().optional(),
        name: z.string().min(1).max(180),
        description: z.string().max(500).optional(),
        triggerKeywords: z.array(z.string()).default([]),
        responseText: z.string().min(1).max(4000),
        active: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores podem gerenciar roteiros do bot." });
      }
      const clientId = input.clientId || ctx.tenantId;
      if (!clientId) throw new TRPCError({ code: "BAD_REQUEST", message: "Identificador do cliente não informado." });
      return saveKeywordScript({
        clientId,
        scriptId: input.scriptId,
        name: input.name.trim(),
        description: input.description?.trim() ?? "",
        triggerKeywords: input.triggerKeywords,
        responseText: input.responseText.trim(),
        active: input.active,
      });
    }),

  toggleKeywordScript: megadeskProcedure
    .input(z.object({ clientId: z.string().optional(), scriptId: z.string().min(1), active: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores podem gerenciar roteiros do bot." });
      }
      const clientId = input.clientId || ctx.tenantId;
      if (!clientId) throw new TRPCError({ code: "BAD_REQUEST", message: "Identificador do cliente não informado." });
      await setKeywordScriptActive(clientId, input.scriptId, input.active);
      return { ok: true };
    }),

  deleteKeywordScript: megadeskProcedure
    .input(z.object({ clientId: z.string().optional(), scriptId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      if (!hasBotAdminAccess(ctx)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores podem gerenciar roteiros do bot." });
      }
      const clientId = input.clientId || ctx.tenantId;
      if (!clientId) throw new TRPCError({ code: "BAD_REQUEST", message: "Identificador do cliente não informado." });
      await deleteKeywordScript(clientId, input.scriptId);
      return { ok: true };
    }),
});

