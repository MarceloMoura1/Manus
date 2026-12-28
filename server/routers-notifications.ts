import { router, megadeskProcedure } from "./_core/trpc";
import { z } from "zod";
import * as dbModule from "./db";
import { megadeskNotifications } from "../drizzle/schema";
import { eq, and, desc, count, or, like } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  getUserSettings,
  updateUserNotificationSettings,
} from "./db-user-settings";

const notificationTypes = [
  "info",
  "success",
  "warning",
  "error",
  "system",
] as const;

const listV2CategoryValues = [
  "all",
  "messages",
  "leads",
  "tickets",
  "ai",
  "system",
  "info",
  "success",
  "warning",
  "error",
] as const;

export type NotificationFeedCategory =
  | "messages"
  | "leads"
  | "tickets"
  | "ai"
  | "system";

export interface NotificationFeedItemDto {
  id: string;
  source:
    | "persisted"
    | "conversation"
    | "ticket"
    | "opportunity"
    | "lead"
    | "sale"
    | "campaign"
    | "ai_routine"
    | "ai_usage";
  persistedNotificationId: string | null;
  category: NotificationFeedCategory;
  type: "info" | "success" | "warning" | "error" | "system";
  title: string;
  message: string;
  isRead: boolean;
  actionUrl: string | null;
  metaLabel: string | null;
  createdAt: string;
  eventEpochMs: number;
}

const safeActionUrl = (value: string | null): string | null => {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  if (/%2f/i.test(value)) return null;
  const path = value.split("?")[0].replace(/\/+$/, "") || "/";
  const allowed = [
    "/",
    "/chamados",
    "/tickets",
    "/tickets-restaurante",
    "/conversas",
    "/notificacoes",
    "/crm",
    "/crm/leads",
    "/crm/funil",
    "/crm/quotes",
    "/crm/propostas",
    "/crm/campanhas",
    "/crm/clientes",
    "/crm/prospeccao",
    "/crm/atividades",
    "/erp",
    "/erp/produtos",
    "/erp/estoque",
    "/erp/fornecedores",
    "/erp/compras",
    "/erp/vendas",
    "/erp/financeiro",
    "/erp/fiscal",
    "/erp/relatorios",
    "/erp/clientes",
    "/assistente-ia",
    "/settings",
  ];
  return allowed.includes(path) ||
    path.startsWith("/conversas/") ||
    path.startsWith("/chamados/")
    ? value
    : null;
};

function inferPersistedCategory(item: {
  title?: string | null;
  actionUrl?: string | null;
  type?: string | null;
}): NotificationFeedCategory {
  const title = String(item.title ?? "").toLowerCase();
  const url = String(item.actionUrl ?? "").toLowerCase();
  if (
    title.includes("whatsapp") ||
    title.includes("mensagem") ||
    url.includes("/conversas")
  ) {
    return "messages";
  }
  if (
    title.includes("lead") ||
    title.includes("orçamento") ||
    title.includes("orcamento") ||
    title.includes("venda") ||
    title.includes("campanha") ||
    url.includes("/crm") ||
    url.includes("/erp/vendas")
  ) {
    return "leads";
  }
  if (
    title.includes("chamado") ||
    title.includes("ticket") ||
    title.includes("sla") ||
    title.includes("pedido") ||
    url.includes("/chamados") ||
    url.includes("/tickets")
  ) {
    return "tickets";
  }
  if (
    title.includes("rotina") ||
    title.includes("ia") ||
    title.includes("assistente") ||
    url.includes("/assistente-ia")
  ) {
    return "ai";
  }
  return "system";
}

function toIsoAndEpoch(raw: unknown): { iso: string; epoch: number } {
  if (!raw) {
    const now = new Date();
    return { iso: now.toISOString(), epoch: now.getTime() };
  }
  const d = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return { iso: now.toISOString(), epoch: now.getTime() };
  }
  return { iso: d.toISOString(), epoch: d.getTime() };
}

function formatBrlFromCents(cents: unknown): string | null {
  const num = Number(cents);
  if (!Number.isFinite(num) || num <= 0) return null;
  return (num / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function normalizeTicketStatusLabel(rawStatus: unknown): string {
  const s = String(rawStatus ?? "").trim().toLowerCase();
  if (s === "open" || s === "aberto") return "Aberto";
  if (s === "novo" || s === "novo_pedido") return "Novo Pedido";
  if (s === "in_progress" || s === "em_andamento" || s === "em_preparo")
    return s === "em_preparo" ? "Em preparo" : "Em andamento";
  if (s === "waiting" || s === "aguardando") return "Aguardando";
  if (s === "em_rota" || s === "out_for_delivery") return "Em rota";
  if (s === "delivered" || s === "entregue") return "Entregue";
  if (s === "closed" || s === "fechado" || s === "resolvido" || s === "concluido")
    return "Concluído";
  return String(rawStatus ?? "Atualizado");
}

function isOpenTicketStatus(rawStatus: unknown): boolean {
  const s = String(rawStatus ?? "").trim().toLowerCase();
  return !["closed", "fechado", "resolvido", "concluido", "concluído", "entregue", "delivered", "cancelled", "cancelado"].includes(s);
}

function authoritativeIdentity(ctx: {
  tenantId?: string;
  operationalUserId?: string;
}) {
  if (!ctx.tenantId || !ctx.operationalUserId)
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Identidade operacional ausente",
    });
  return { clientId: ctx.tenantId, userId: ctx.operationalUserId };
}

export const notificationsRouter = router({
  feedV2: megadeskProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(10).max(120).default(60),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const { clientId, userId } = authoritativeIdentity(ctx);
      const limit = input?.limit ?? 60;
      const items: NotificationFeedItemDto[] = [];
      let persistedUnreadCount = 0;

      // 1. Notificações persistidas (megadesk_notifications)
      try {
        const db = dbModule.getDb();
        const persistedRows = await db
          .select()
          .from(megadeskNotifications)
          .where(
            and(
              eq(megadeskNotifications.clientId, clientId),
              eq(megadeskNotifications.userId, userId)
            )
          )
          .orderBy(
            desc(megadeskNotifications.createdAt),
            desc(megadeskNotifications.notificationId)
          )
          .limit(30);

        for (const row of persistedRows) {
          const { iso, epoch } = toIsoAndEpoch(row.createdAt);
          if (!row.isRead) persistedUnreadCount += 1;
          items.push({
            id: `persisted:${row.notificationId}`,
            source: "persisted",
            persistedNotificationId: row.notificationId,
            category: inferPersistedCategory(row),
            type: (notificationTypes.includes(row.type as any)
              ? row.type
              : "info") as NotificationFeedItemDto["type"],
            title: row.title,
            message: row.message,
            isRead: Boolean(row.isRead),
            actionUrl: safeActionUrl(row.actionUrl),
            metaLabel: "Alerta do sistema",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }
      } catch (err) {
        console.warn("[Notifications.feedV2] persisted query warning:", err);
      }

      // 2. Feed operacional real do tenant (escopo estrito por client_id / tenant_id)
      let pool: any = null;
      try {
        if (typeof dbModule.getPool === "function") {
          pool = dbModule.getPool();
        }
      } catch {
        pool = null;
      }

      if (pool) {
        const nowMs = Date.now();
        const recent30mMs = nowMs - 30 * 60 * 1000;
        const recent48hMs = nowMs - 48 * 60 * 60 * 1000;
        const recent7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
        const altTenant = clientId.startsWith("cliente-")
          ? clientId.replace(/^cliente-/, "")
          : `cliente-${clientId}`;

        const [
          inboundMsgRes,
          convRes,
          ticketRes,
          oppRes,
          leadRes,
          saleRes,
          campaignRes,
          routineLogRes,
          aiUsageRes,
        ] = await Promise.all([
          pool
            .execute(
              `SELECT m.message_id, m.conversation_id, m.message, m.message_type, m.timestamp,
                      c.customer_name, c.phone, c.status, c.unread_count
               FROM megadesk_domain_conversations_messages m
               JOIN megadesk_domain_conversations c
                 ON c.conversation_id = m.conversation_id AND c.client_id = ?
               WHERE m.direction = 'inbound'
                 AND (m.client_id = c.client_id OR m.client_id IS NULL)
               ORDER BY m.timestamp DESC, m.message_id DESC
               LIMIT 20`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT conversation_id, customer_name, phone, status, last_message, last_message_from, unread_count, updated_at, created_at
               FROM megadesk_domain_conversations
               WHERE client_id = ? AND COALESCE(unread_count, 0) > 0
               ORDER BY COALESCE(updated_at, created_at) DESC
               LIMIT 10`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT chamadoId, chamadoNumber, customerName, title, status, priority, ticket_mode, updatedAt, createdAt
               FROM megadesk_domain_chamados
               WHERE clientId = ?
               ORDER BY COALESCE(updatedAt, createdAt) DESC
               LIMIT 12`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT id, public_id, title, status, value_cents, updated_at, created_at
               FROM megadesk_crm_opportunities
               WHERE client_id = ?
               ORDER BY COALESCE(updated_at, created_at) DESC
               LIMIT 8`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT crm_client_id, company_name, responsible_name, phone, status, origin, created_at, updated_at
               FROM megadesk_crm_clients
               WHERE client_id = ? AND status = 'lead' AND (lifecycle_state IS NULL OR lifecycle_state <> 'archived')
               ORDER BY COALESCE(updated_at, created_at) DESC
               LIMIT 6`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT public_id, order_number, document_type, customer_name_snapshot, status, current_stage, total_cents, updated_at, created_at
               FROM erp_sale_orders
               WHERE client_id = ? AND archived_at IS NULL
               ORDER BY COALESCE(updated_at, created_at) DESC
               LIMIT 8`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT public_id, name, status, total_recipients, sent_count, failed_count, updated_at, created_at
               FROM megadesk_crm_campaigns
               WHERE client_id = ?
               ORDER BY COALESCE(updated_at, created_at) DESC
               LIMIT 5`,
              [clientId]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT l.id, l.routine_id, l.status, l.output_summary, l.created_at, r.title AS routine_title
               FROM megadesk_ai_routine_logs l
               LEFT JOIN megadesk_ai_routines r ON r.id = l.routine_id
               WHERE l.tenant_id IN (?, ?)
               ORDER BY l.created_at DESC
               LIMIT 6`,
              [clientId, altTenant]
            )
            .catch(() => [[]]),
          pool
            .execute(
              `SELECT id, feature_source, activity_type, total_tokens, created_at
               FROM megadesk_ai_usage_logs
               WHERE tenant_id IN (?, ?)
               ORDER BY created_at DESC
               LIMIT 6`,
              [clientId, altTenant]
            )
            .catch(() => [[]]),
        ]);

        // Mensagens & WhatsApp — 1 entrada por mensagem inbound recente (evita colapsar novas mensagens em conversa antiga limpa/lida)
        const coveredConvIds = new Set<string>();
        for (const m of (inboundMsgRes?.[0] as any[]) || []) {
          const convId = String(m.conversation_id || "");
          const msgId = String(m.message_id || "");
          if (!convId || !msgId) continue;
          coveredConvIds.add(convId);
          const unread = Number(m.unread_count ?? 0);
          const { iso, epoch } = toIsoAndEpoch(m.timestamp);
          const contactLabel = String(m.customer_name || m.phone || "Contato");
          const rawText = String(m.message || "").trim();
          const msgType = String(m.message_type || "text").toLowerCase();
          const fallbackByType =
            msgType === "image"
              ? "Enviou uma imagem pelo WhatsApp."
              : msgType === "audio"
                ? "Enviou um áudio pelo WhatsApp."
                : msgType === "video"
                  ? "Enviou um vídeo pelo WhatsApp."
                  : msgType === "document"
                    ? "Enviou um documento pelo WhatsApp."
                    : "Nova mensagem recebida pelo WhatsApp.";
          const inboxParam =
            m.status === "closed" ? "closed" : m.status === "bot" ? "bot" : "open";
          const isRecentFresh = epoch >= recent30mMs;
          const isUnreadMsg = unread > 0 || isRecentFresh;
          items.push({
            id: `msg:${msgId}`,
            source: "conversation",
            persistedNotificationId: null,
            category: "messages",
            type: isUnreadMsg ? "warning" : "info",
            title:
              unread > 1
                ? `Nova mensagem de ${contactLabel} (${unread} não lidas)`
                : `Nova mensagem de ${contactLabel}`,
            message: rawText ? rawText.slice(0, 200) : fallbackByType,
            isRead: !isUnreadMsg,
            actionUrl: safeActionUrl(
              `/conversas?conversationId=${encodeURIComponent(convId)}&inbox=${encodeURIComponent(inboxParam)}`
            ),
            metaLabel: m.phone ? `WhatsApp • ${m.phone}` : "WhatsApp",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Conversas com não lidas sem registro correspondente na tabela normalizada (fallback seguro)
        for (const c of (convRes?.[0] as any[]) || []) {
          const convId = String(c.conversation_id || "");
          if (!convId || coveredConvIds.has(convId)) continue;
          const unread = Number(c.unread_count ?? 0);
          const { iso, epoch } = toIsoAndEpoch(c.updated_at || c.created_at);
          const contactLabel = String(c.customer_name || c.phone || "Contato");
          const preview = String(c.last_message || "").trim();
          const inboxParam =
            c.status === "closed" ? "closed" : c.status === "bot" ? "bot" : "open";
          items.push({
            id: `conv:${convId}`,
            source: "conversation",
            persistedNotificationId: null,
            category: "messages",
            type: unread > 0 ? "warning" : "info",
            title: `${contactLabel} • ${unread} mensagem${unread === 1 ? "" : "ns"} não lida${unread === 1 ? "" : "s"}`,
            message: preview
              ? preview.slice(0, 180)
              : "Nova interação recebida pelo WhatsApp.",
            isRead: unread <= 0,
            actionUrl: safeActionUrl(
              `/conversas?conversationId=${encodeURIComponent(convId)}&inbox=${encodeURIComponent(inboxParam)}`
            ),
            metaLabel: c.phone ? `WhatsApp • ${c.phone}` : "WhatsApp",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Chamados & SLA / Pedidos Restaurante
        for (const t of (ticketRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(t.updatedAt || t.createdAt);
          const priority = String(t.priority || "media").toLowerCase();
          const isUrgent = ["critica", "crítica", "urgent", "urgente", "alta", "high"].includes(priority);
          const isRestaurant = String(t.ticket_mode || "").toLowerCase() === "restaurant";
          const statusLabel = normalizeTicketStatusLabel(t.status);
          const openStatus = isOpenTicketStatus(t.status);
          const ticketBasePath = isRestaurant ? "/tickets-restaurante" : "/tickets";
          items.push({
            id: `ticket:${t.chamadoId}`,
            source: "ticket",
            persistedNotificationId: null,
            category: "tickets",
            type: isUrgent && openStatus ? "error" : openStatus ? "warning" : "success",
            title: `${isRestaurant ? "Pedido" : "Chamado"} #${t.chamadoNumber || t.chamadoId}: ${t.title || "Sem título"}`,
            message: `${t.customerName ? `${t.customerName} • ` : ""}Status: ${statusLabel} • Prioridade: ${t.priority || "média"}`,
            isRead: !openStatus || epoch < recent7dMs,
            actionUrl: safeActionUrl(
              `${ticketBasePath}?ticketId=${encodeURIComponent(String(t.chamadoId))}`
            ),
            metaLabel: isRestaurant ? "Tickets • Restaurante" : "Chamados & SLA",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Oportunidades CRM (Leads & Vendas)
        for (const o of (oppRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(o.updated_at || o.created_at);
          const valueStr = formatBrlFromCents(o.value_cents);
          const statusStr = String(o.status || "open").toLowerCase();
          const oppId = String(o.public_id || o.id || "");
          items.push({
            id: `opp:${o.id || o.public_id}`,
            source: "opportunity",
            persistedNotificationId: null,
            category: "leads",
            type: statusStr === "won" ? "success" : statusStr === "lost" ? "warning" : "info",
            title: `Oportunidade no Funil: ${o.title || "Negócio"}`,
            message: `${statusStr === "won" ? "Ganha" : statusStr === "lost" ? "Perdida" : "Em negociação"}${valueStr ? ` • ${valueStr}` : ""}`,
            isRead: epoch < recent48hMs,
            actionUrl: safeActionUrl(
              oppId ? `/crm/funil?opportunityId=${encodeURIComponent(oppId)}` : "/crm/funil"
            ),
            metaLabel: "CRM • Funil",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Leads recentes
        for (const l of (leadRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(l.updated_at || l.created_at);
          const label = String(l.company_name || l.responsible_name || l.phone || "Novo lead");
          items.push({
            id: `lead:${l.crm_client_id}`,
            source: "lead",
            persistedNotificationId: null,
            category: "leads",
            type: "info",
            title: `Lead no CRM: ${label}`,
            message: `${l.origin ? `Origem: ${l.origin}` : "Lead cadastrado no funil comercial"}${l.phone ? ` • ${l.phone}` : ""}`,
            isRead: epoch < recent48hMs,
            actionUrl: safeActionUrl(`/crm/clientes?crmClientId=${encodeURIComponent(String(l.crm_client_id))}`),
            metaLabel: "CRM • Leads",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Vendas & Orçamentos (ERP / Comercial)
        for (const s of (saleRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(s.updated_at || s.created_at);
          const isQuote = String(s.document_type || "").toLowerCase() === "quote";
          const valueStr = formatBrlFromCents(s.total_cents);
          const isCancelled = String(s.status || "").toLowerCase() === "cancelled";
          items.push({
            id: `sale:${s.public_id}`,
            source: "sale",
            persistedNotificationId: null,
            category: isQuote ? "leads" : "system",
            type: isCancelled ? "warning" : "success",
            title: `${isQuote ? "Proposta" : "Venda"} ${s.order_number || ""}`.trim(),
            message: `${s.customer_name_snapshot || "Cliente"}${valueStr ? ` • ${valueStr}` : ""} • Etapa: ${s.current_stage || s.status || "registrada"}`,
            isRead: epoch < recent48hMs,
            actionUrl: safeActionUrl(
              isQuote
                ? `/crm/propostas?salePublicId=${encodeURIComponent(String(s.public_id))}`
                : `/erp/vendas?salePublicId=${encodeURIComponent(String(s.public_id))}`
            ),
            metaLabel: isQuote ? "CRM • Propostas" : "ERP • Vendas",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Campanhas CRM
        for (const camp of (campaignRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(camp.updated_at || camp.created_at);
          const st = String(camp.status || "draft").toLowerCase();
          const stLabel =
            st === "running"
              ? "Em andamento"
              : st === "scheduled"
                ? "Agendada"
                : st === "completed"
                  ? "Concluída"
                  : st === "paused"
                    ? "Pausada"
                    : "Rascunho";
          items.push({
            id: `campaign:${camp.public_id}`,
            source: "campaign",
            persistedNotificationId: null,
            category: "leads",
            type: Number(camp.failed_count ?? 0) > 0 ? "warning" : st === "completed" ? "success" : "info",
            title: `Campanha CRM: ${camp.name || "Sem nome"}`,
            message: `Status: ${stLabel} • ${Number(camp.sent_count ?? 0)}/${Number(camp.total_recipients ?? 0)} envios`,
            isRead: epoch < recent48hMs,
            actionUrl: safeActionUrl(
              camp.public_id
                ? `/crm/campanhas?campaignId=${encodeURIComponent(String(camp.public_id))}`
                : "/crm/campanhas"
            ),
            metaLabel: "CRM • Campanhas",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Rotinas IA (logs reais)
        for (const rl of (routineLogRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(rl.created_at);
          const isError = String(rl.status || "").toLowerCase() === "error";
          items.push({
            id: `ai-routine:${rl.id}`,
            source: "ai_routine",
            persistedNotificationId: null,
            category: "ai",
            type: isError ? "error" : "success",
            title: `Rotina IA: ${rl.routine_title || "Execução automática"}`,
            message: String(rl.output_summary || (isError ? "Falha na execução da rotina." : "Rotina concluída com sucesso.")).slice(0, 180),
            isRead: !isError && epoch < recent48hMs,
            actionUrl: safeActionUrl("/assistente-ia"),
            metaLabel: "Rotinas IA",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }

        // Execuções recentes da IA (quando houver atividade de IA/Assistente)
        for (const u of (aiUsageRes?.[0] as any[]) || []) {
          const { iso, epoch } = toIsoAndEpoch(u.created_at);
          const src = String(u.feature_source || "");
          const srcLabel =
            src === "whatsapp_bot"
              ? "Triagem WhatsApp"
              : src === "assistant_chat"
                ? "Assistente IA"
                : src === "voice_shortcut"
                  ? "Atalho de Voz"
                  : src === "prospecting"
                    ? "Bot de Prospecção"
                    : "Automação IA";
          items.push({
            id: `ai-usage:${u.id}`,
            source: "ai_usage",
            persistedNotificationId: null,
            category: "ai",
            type: "info",
            title: `Atividade IA • ${srcLabel}`,
            message: `${Number(u.total_tokens ?? 0).toLocaleString("pt-BR")} tokens processados${u.activity_type ? ` (${u.activity_type})` : ""}.`,
            isRead: true,
            actionUrl: safeActionUrl("/assistente-ia"),
            metaLabel: "Assistente IA",
            createdAt: iso,
            eventEpochMs: epoch,
          });
        }
      }

      items.sort((a, b) => b.eventEpochMs - a.eventEpochMs || b.id.localeCompare(a.id));

      return {
        items: items.slice(0, limit),
        persistedUnreadCount,
        generatedAt: new Date().toISOString(),
      };
    }),

  listV2: megadeskProcedure
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(10).max(50).default(20),
        unreadOnly: z.boolean().default(false),
        category: z.enum(listV2CategoryValues).optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      try {
        const db = dbModule.getDb();
        const { clientId, userId } = authoritativeIdentity(ctx);
        const base = [
          eq(megadeskNotifications.clientId, clientId),
          eq(megadeskNotifications.userId, userId),
        ];

        const categoryFilter = (() => {
          if (!input.category || input.category === "all") return [];
          if (notificationTypes.includes(input.category as any)) {
            return [eq(megadeskNotifications.type, input.category as any)];
          }
          if (input.category === "messages") {
            return [
              or(
                like(megadeskNotifications.title, "%WhatsApp%"),
                like(megadeskNotifications.title, "%Mensagem%"),
                like(megadeskNotifications.actionUrl, "%/conversas%")
              ),
            ];
          }
          if (input.category === "leads") {
            return [
              or(
                like(megadeskNotifications.title, "%Lead%"),
                like(megadeskNotifications.title, "%Orçamento%"),
                like(megadeskNotifications.title, "%Venda%"),
                like(megadeskNotifications.actionUrl, "%/crm%"),
                like(megadeskNotifications.actionUrl, "%/erp/vendas%")
              ),
            ];
          }
          if (input.category === "tickets") {
            return [
              or(
                like(megadeskNotifications.title, "%Chamado%"),
                like(megadeskNotifications.title, "%Ticket%"),
                like(megadeskNotifications.title, "%SLA%"),
                like(megadeskNotifications.actionUrl, "%/chamados%"),
                like(megadeskNotifications.actionUrl, "%/tickets%")
              ),
            ];
          }
          if (input.category === "ai") {
            return [
              or(
                like(megadeskNotifications.title, "%Rotina%"),
                like(megadeskNotifications.title, "%IA%"),
                like(megadeskNotifications.title, "%Assistente%"),
                like(megadeskNotifications.actionUrl, "%/assistente-ia%")
              ),
            ];
          }
          return [];
        })();

        const filtered = [
          ...base,
          ...(input.unreadOnly ? [eq(megadeskNotifications.isRead, false)] : []),
          ...categoryFilter.filter(Boolean),
        ];

        const [items, totalRows, unreadRows] = await Promise.all([
          db
            .select()
            .from(megadeskNotifications)
            .where(and(...filtered))
            .orderBy(
              desc(megadeskNotifications.createdAt),
              desc(megadeskNotifications.notificationId)
            )
            .limit(input.pageSize)
            .offset((input.page - 1) * input.pageSize),
          db
            .select({ value: count() })
            .from(megadeskNotifications)
            .where(and(...filtered)),
          db
            .select({ value: count() })
            .from(megadeskNotifications)
            .where(and(...base, eq(megadeskNotifications.isRead, false))),
        ]);
        const total = Number(totalRows[0]?.value ?? 0);
        const unreadCount = Number(unreadRows[0]?.value ?? 0);
        return {
          items: items.map(item => ({
            ...item,
            actionUrl: safeActionUrl(item.actionUrl),
          })),
          total,
          unreadCount,
          page: input.page,
          pageSize: input.pageSize,
          totalPages: Math.max(1, Math.ceil(total / input.pageSize)),
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("[Notifications] list failed", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível carregar as notificações.",
        });
      }
    }),

  markAsReadV2: megadeskProcedure
    .input(z.object({ notificationId: z.string().min(1).max(80) }))
    .mutation(async ({ input, ctx }) => {
      const db = dbModule.getDb();
      const { clientId, userId } = authoritativeIdentity(ctx);
      const scoped = and(
        eq(megadeskNotifications.notificationId, input.notificationId),
        eq(megadeskNotifications.clientId, clientId),
        eq(megadeskNotifications.userId, userId)
      );
      const found = await db
        .select({ notificationId: megadeskNotifications.notificationId })
        .from(megadeskNotifications)
        .where(scoped)
        .limit(1);
      if (!found.length)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Notificação não encontrada",
        });
      await db
        .update(megadeskNotifications)
        .set({
          isRead: true,
          readAt: new Date().toISOString().slice(0, 19).replace("T", " "),
        })
        .where(scoped);
      return { success: true };
    }),

  markAllAsReadV2: megadeskProcedure.mutation(async ({ ctx }) => {
    const db = dbModule.getDb();
    const { clientId, userId } = authoritativeIdentity(ctx);
    await db
      .update(megadeskNotifications)
      .set({
        isRead: true,
        readAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      })
      .where(
        and(
          eq(megadeskNotifications.clientId, clientId),
          eq(megadeskNotifications.userId, userId),
          eq(megadeskNotifications.isRead, false)
        )
      );
    return { success: true };
  }),

  deleteReadV2: megadeskProcedure.mutation(async ({ ctx }) => {
    const db = dbModule.getDb();
    const { clientId, userId } = authoritativeIdentity(ctx);
    await db
      .delete(megadeskNotifications)
      .where(
        and(
          eq(megadeskNotifications.clientId, clientId),
          eq(megadeskNotifications.userId, userId),
          eq(megadeskNotifications.isRead, true)
        )
      );
    return { success: true };
  }),

  getPreferences: megadeskProcedure.query(async ({ ctx }) => {
    const { clientId, userId } = authoritativeIdentity(ctx);
    const settings = await getUserSettings(clientId, userId);
    return {
      notificationsEnabled: Boolean(settings?.notificationsEnabled ?? 1),
      soundEnabled: Boolean(settings?.soundEnabled ?? 1),
      soundVolume: Number(settings?.soundVolume ?? 70),
      desktopNotificationsEnabled: Boolean(
        settings?.desktopNotificationsEnabled ?? 1
      ),
      whatsappNotificationsEnabled: Boolean(
        settings?.whatsappNotificationsEnabled ?? 1
      ),
      ticketsNotificationsEnabled: Boolean(
        settings?.ticketsNotificationsEnabled ?? 1
      ),
      iaNotificationsEnabled: Boolean(settings?.iaNotificationsEnabled ?? 1),
      erpNotificationsEnabled: true,
      trackingNotificationsEnabled: true,
      showMessagePreview: Boolean(settings?.showMessagePreview ?? 1),
      muteUntil: settings?.muteUntil ?? null,
    };
  }),

  updatePreferences: megadeskProcedure
    .input(
      z.object({
        notificationsEnabled: z.boolean().optional(),
        soundEnabled: z.boolean().optional(),
        soundVolume: z.number().int().min(0).max(100).optional(),
        desktopNotificationsEnabled: z.boolean().optional(),
        whatsappNotificationsEnabled: z.boolean().optional(),
        ticketsNotificationsEnabled: z.boolean().optional(),
        iaNotificationsEnabled: z.boolean().optional(),
        erpNotificationsEnabled: z.boolean().optional(),
        trackingNotificationsEnabled: z.boolean().optional(),
        showMessagePreview: z.boolean().optional(),
        muteUntil: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const { clientId, userId } = authoritativeIdentity(ctx);
      const updates: Parameters<typeof updateUserNotificationSettings>[2] = {};
      if (input.notificationsEnabled !== undefined)
        updates.notificationsEnabled = input.notificationsEnabled ? 1 : 0;
      if (input.soundEnabled !== undefined)
        updates.soundEnabled = input.soundEnabled ? 1 : 0;
      if (input.soundVolume !== undefined)
        updates.soundVolume = input.soundVolume;
      if (input.desktopNotificationsEnabled !== undefined)
        updates.desktopNotificationsEnabled = input.desktopNotificationsEnabled
          ? 1
          : 0;
      if (input.whatsappNotificationsEnabled !== undefined)
        updates.whatsappNotificationsEnabled = input.whatsappNotificationsEnabled
          ? 1
          : 0;
      if (input.ticketsNotificationsEnabled !== undefined)
        updates.ticketsNotificationsEnabled = input.ticketsNotificationsEnabled
          ? 1
          : 0;
      if (input.iaNotificationsEnabled !== undefined)
        updates.iaNotificationsEnabled = input.iaNotificationsEnabled ? 1 : 0;
      if (input.showMessagePreview !== undefined)
        updates.showMessagePreview = input.showMessagePreview ? 1 : 0;
      if (input.muteUntil !== undefined)
        updates.muteUntil = input.muteUntil;

      await updateUserNotificationSettings(clientId, userId, updates);
      return { success: true };
    }),

  // Get all notifications for current user
  getNotifications: megadeskProcedure
    .input(
      z.object({
        clientId: z.string(),
        limit: z.number().default(50),
        offset: z.number().default(0),
        unreadOnly: z.boolean().default(false),
      })
    )
    .query(async ({ input, ctx }) => {
      try {
        const dbInstance = dbModule.getDb();
        const userId = ctx.operationalUserId;
        if (!userId)
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Identidade operacional ausente",
          });

        const whereConditions = [
          eq(megadeskNotifications.clientId, ctx.tenantId),
          eq(megadeskNotifications.userId, userId),
        ];

        if (input.unreadOnly) {
          whereConditions.push(eq(megadeskNotifications.isRead, false));
        }

        const query = dbInstance
          .select()
          .from(megadeskNotifications)
          .where(and(...whereConditions))
          .orderBy(desc(megadeskNotifications.createdAt))
          .limit(input.limit)
          .offset(input.offset);

        const notifications = await query;

        const countConditions = [
          eq(megadeskNotifications.clientId, ctx.tenantId),
          eq(megadeskNotifications.userId, userId),
        ];

        if (input.unreadOnly) {
          countConditions.push(eq(megadeskNotifications.isRead, false));
        }

        const countQuery = dbInstance
          .select()
          .from(megadeskNotifications)
          .where(and(...countConditions));

        const countResult = await countQuery;
        const total = countResult.length;

        return {
          notifications: notifications.map(notification => ({
            ...notification,
            createdAt: new Date(notification.createdAt),
            readAt: notification.readAt ? new Date(notification.readAt) : null,
          })),
          total,
          unreadCount: notifications.filter(
            notification => !notification.isRead
          ).length,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error fetching notifications:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro ao buscar notificações",
        });
      }
    }),

  // Mark notification as read
  markAsRead: megadeskProcedure
    .input(
      z.object({
        clientId: z.string(),
        notificationId: z.string(),
      })
    )
    .mutation(async () => {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Use o contrato markAsReadV2.",
      });
    }),

  // Delete notification
  deleteNotification: megadeskProcedure
    .input(
      z.object({
        clientId: z.string(),
        notificationId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        const dbInstance = dbModule.getDb();
        const userIdStr = ctx.operationalUserId;
        if (!userIdStr)
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Identidade operacional ausente",
          });

        const notification = await dbInstance
          .select()
          .from(megadeskNotifications)
          .where(
            and(
              eq(megadeskNotifications.notificationId, input.notificationId),
              eq(megadeskNotifications.clientId, ctx.tenantId),
              eq(megadeskNotifications.userId, userIdStr)
            )
          );

        if (!notification || notification.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Notificação não encontrada",
          });
        }

        await dbInstance
          .delete(megadeskNotifications)
          .where(
            and(
              eq(megadeskNotifications.notificationId, input.notificationId),
              eq(megadeskNotifications.clientId, ctx.tenantId),
              eq(megadeskNotifications.userId, userIdStr)
            )
          );

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error deleting notification:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro ao deletar notificação",
        });
      }
    }),

  // Mark all as read
  markAllAsRead: megadeskProcedure
    .input(
      z.object({
        clientId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        const dbInstance = dbModule.getDb();
        const userIdStr = ctx.operationalUserId;
        if (!userIdStr)
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Identidade operacional ausente",
          });

        const updateConditions = [
          eq(megadeskNotifications.clientId, ctx.tenantId),
          eq(megadeskNotifications.userId, userIdStr),
          eq(megadeskNotifications.isRead, false),
        ];

        await dbInstance
          .update(megadeskNotifications)
          .set({
            isRead: true,
            readAt: new Date().toISOString().slice(0, 19).replace("T", " "),
          })
          .where(and(...updateConditions));

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error marking all notifications as read:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro ao marcar todas as notificações como lidas",
        });
      }
    }),

  // Create notification (for testing)
  createNotification: megadeskProcedure
    .input(
      z.object({
        clientId: z.string(),
        title: z.string(),
        message: z.string(),
        type: z
          .enum(["info", "success", "warning", "error", "system"])
          .default("info"),
        actionUrl: z.string().optional(),
      })
    )
    .mutation(async () => {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Criação direta de notificações está desabilitada.",
      });
    }),
});
