import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  persistedRows: [] as any[],
  poolResponses: new Map<string, any[]>(),
  poolCalls: [] as Array<{ sql: string; params: unknown[] }>,
}));

vi.mock("./db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => mocks.persistedRows,
          }),
        }),
      }),
    }),
  }),
  getPool: () => ({
    execute: async (sql: string, params: unknown[]) => {
      mocks.poolCalls.push({ sql, params });
      if (sql.includes("megadesk_domain_conversations_messages")) {
        return [mocks.poolResponses.get("inbound_messages") ?? []];
      }
      if (sql.includes("megadesk_domain_conversations")) {
        return [mocks.poolResponses.get("conversations") ?? []];
      }
      if (sql.includes("megadesk_domain_chamados")) {
        return [mocks.poolResponses.get("tickets") ?? []];
      }
      if (sql.includes("megadesk_crm_opportunities")) {
        return [mocks.poolResponses.get("opportunities") ?? []];
      }
      if (sql.includes("megadesk_crm_clients")) {
        return [mocks.poolResponses.get("leads") ?? []];
      }
      if (sql.includes("erp_sale_orders")) {
        return [mocks.poolResponses.get("sales") ?? []];
      }
      if (sql.includes("megadesk_crm_campaigns")) {
        return [mocks.poolResponses.get("campaigns") ?? []];
      }
      if (sql.includes("megadesk_ai_routine_logs")) {
        return [mocks.poolResponses.get("routines") ?? []];
      }
      if (sql.includes("megadesk_ai_usage_logs")) {
        return [mocks.poolResponses.get("ai_usage") ?? []];
      }
      return [[]];
    },
  }),
}));

import { notificationsRouter } from "./routers-notifications";

const createCaller = (tenantId: string, userId: string) =>
  notificationsRouter.createCaller({
    tenantId,
    userEmail: `${userId}@empresa.test`,
    operationalUserId: userId,
    operationalUserRole: "agent",
    user: null,
    req: {},
    res: {},
  } as never);

describe("notificationsRouter.feedV2", () => {
  beforeEach(() => {
    mocks.persistedRows = [];
    mocks.poolResponses.clear();
    mocks.poolCalls = [];
  });

  it("agrega eventos reais multi-origem com isolamento estrito por tenantId", async () => {
    const nowIso = new Date().toISOString();
    mocks.poolResponses.set("inbound_messages", [
      {
        message_id: "3EB0MSG1",
        conversation_id: "conv-1",
        customer_name: "Maria Cliente",
        phone: "5541999990001",
        status: "bot",
        message: "Quero fazer um pedido",
        message_type: "text",
        unread_count: 2,
        timestamp: nowIso,
      },
    ]);
    mocks.poolResponses.set("tickets", [
      {
        chamadoId: "t-1",
        chamadoNumber: "0012",
        customerName: "João",
        title: "X-Burger + Refri",
        status: "novo_pedido",
        priority: "alta",
        ticket_mode: "restaurant",
        updatedAt: nowIso,
        createdAt: nowIso,
      },
    ]);
    mocks.poolResponses.set("campaigns", [
      {
        public_id: "camp-1",
        name: "Reativação Dezembro",
        status: "running",
        total_recipients: 10,
        sent_count: 4,
        failed_count: 0,
        updated_at: nowIso,
        created_at: nowIso,
      },
    ]);

    const result = await createCaller("cliente-tenant-x", "user-1").feedV2({
      limit: 30,
    });

    expect(result.items).toHaveLength(3);
    expect(result.items.map((item) => item.category).sort()).toEqual([
      "leads",
      "messages",
      "tickets",
    ]);

    const msgItem = result.items.find((i) => i.id === "msg:3EB0MSG1");
    expect(msgItem?.isRead).toBe(false);
    expect(msgItem?.actionUrl).toBe("/conversas?conversationId=conv-1&inbox=bot");

    const ticketItem = result.items.find((i) => i.id === "ticket:t-1");
    expect(ticketItem?.isRead).toBe(false);
    expect(ticketItem?.type).toBe("error");
    expect(ticketItem?.actionUrl).toBe("/tickets-restaurante?ticketId=t-1");

    const campItem = result.items.find((i) => i.id === "campaign:camp-1");
    expect(campItem?.actionUrl).toBe("/crm/campanhas?campaignId=camp-1");

    // Confirma que todas as queries ao pool receberam o tenant autenticado
    expect(mocks.poolCalls.length).toBeGreaterThanOrEqual(6);
    for (const call of mocks.poolCalls) {
      expect(call.params[0]).toBe("cliente-tenant-x");
    }
  });
});

