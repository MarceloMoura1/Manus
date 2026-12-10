import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), getConnection: vi.fn() }));
vi.mock("./db", () => ({ getPool: () => ({ execute: mocks.execute, getConnection: mocks.getConnection }) }));

import { conversationsRouter } from "./routers-conversations";

function context(userId = "user-a", tenantId = "tenant-a", role = "agent", permissions = ["conversations"]) {
  return { tenantId, operationalUserId: userId, operationalUserRole: role,
    operationalPermissions: permissions, userEmail: `${userId}@example.invalid`, req: { headers: {} } } as any;
}

function connection(sequence: unknown[]) {
  return { beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(),
    execute: vi.fn().mockImplementation(() => Promise.resolve(sequence.shift())) };
}

describe("Conversations authorization, filters and lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());

  it("derives tenant, pagination and all/mine/waiting filters exclusively on the backend", async () => {
    mocks.execute.mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({ viewMode: "mine", status: "active", search: "CV-1", limit: 20, offset: 5 });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("c.client_id = ?");
    expect(sql).toContain("c.status = 'open' AND c.assigned_user_id IS NOT NULL");
    expect(sql).toContain("u.client_id = c.client_id");
    expect(sql).toContain("JSON_CONTAINS(u.permissions_json");
    expect(sql).toContain("c.assigned_user_id = ?");
    expect(sql).toContain("LIMIT 20 OFFSET 5");
    expect(values[0]).toBe("tenant-a");
    expect(values).toContain("user-a");
    expect(values).not.toContain("tenant-b");

    mocks.execute.mockClear().mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({ viewMode: "waiting", status: "active", search: "", limit: 30, offset: 0 });
    expect(mocks.execute.mock.calls[0][0]).toContain("c.status IN ('bot', 'waiting_human') AND (c.assigned_user_id IS NULL OR c.assigned_user_id = 'bot_system')");

    mocks.execute.mockClear().mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({ viewMode: "bot", status: "active", search: "", limit: 30, offset: 0 });
    expect(mocks.execute.mock.calls[0][0]).toContain("c.status = 'bot'");

    mocks.execute.mockClear().mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({ viewMode: "mine", status: "closed", search: "", limit: 30, offset: 0 });
    expect(mocks.execute.mock.calls[0][0]).toContain("c.status = 'closed'");
    expect(mocks.execute.mock.calls[0][0]).not.toContain("c.assigned_user_id = ?");
  });

  it("filters canonical identity, CRM context, equivalent phones and local calendar dates in SQL", async () => {
    mocks.execute.mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({
      viewMode: "all", status: "active", search: "+55 (41) 99999-9999",
      dateFrom: "2026-08-01", dateTo: "2026-08-31", limit: 30, offset: 0,
    });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("contact.display_name LIKE ?");
    expect(sql).toContain("crm.company_name LIKE ?");
    expect(sql).toContain("crm.responsible_name LIKE ?");
    expect(sql).toContain("REGEXP_REPLACE(COALESCE(c.phone, ''), '[^0-9]', '')");
    expect(sql).toContain("REGEXP_REPLACE(COALESCE(crm.whatsapp, ''), '[^0-9]', '')");
    expect(sql).toContain("COALESCE(c.opened_at, c.created_at) >= CAST(? AS DATETIME)");
    expect(sql).toContain("COALESCE(c.opened_at, c.created_at) < DATE_ADD(CAST(? AS DATETIME), INTERVAL 1 DAY)");
    expect(values).toContain("5541999999999");
    expect(values).toContain("2026-08-01 00:00:00");
    expect(values).toContain("2026-08-31 00:00:00");
    expect(values[0]).toBe("tenant-a");
  });

  it("rejects an inverted local calendar period before accessing the database", async () => {
    await expect(conversationsRouter.createCaller(context()).list({
      viewMode: "all", status: "active", search: "", dateFrom: "2026-09-02", dateTo: "2026-09-01", limit: 30, offset: 0,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("counts the same disjoint open, mine, bot and closed inboxes used by listing", async () => {
    mocks.execute.mockResolvedValue([[{ active: 3, mine: 1, waiting: 2, bot: 2, closed: 4 }]]);
    const result = await conversationsRouter.createCaller(context()).counts();
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("c.status = 'open' AND c.assigned_user_id IS NOT NULL");
    expect(sql).toContain("u.client_id = c.client_id");
    expect(sql).toContain("c.status = 'open' AND c.assigned_user_id = ?");
    expect(sql).toContain("c.status IN ('bot', 'waiting_human') AND (c.assigned_user_id IS NULL OR c.assigned_user_id = 'bot_system')");
    expect(sql).toContain("SUM(c.status = 'bot') AS bot");
    expect(sql).toContain("c.status = 'closed'");
    expect(values).toEqual(["user-a", "tenant-a"]);
    expect(result).toEqual({ active: 3, mine: 1, waiting: 2, bot: 2, closed: 4 });
  });

  it.each([
    ["viewer", ["conversations"]],
    ["agent", []],
  ])("refuses an ineligible role or missing permission", async (role, permissions) => {
    await expect(conversationsRouter.createCaller(context("user-a", "tenant-a", role as string, permissions as string[])).counts())
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("transfers within the tenant, records the event and uses optimistic ownership", async () => {
    mocks.execute.mockResolvedValueOnce([[{ user_id: "user-b", name: "B" }]]);
    const db = connection([
      [[{ assigned_user_id: "user-a" }]],
      [{ affectedRows: 1 }],
      [[{ message_id: "message-a" }]],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValue(db);
    const result = await conversationsRouter.createCaller(context()).transfer({
      conversationId: "conv-a", targetUserId: "user-b", expectedAssignedUserId: "user-a",
    });
    expect(result).toMatchObject({ assignedUserId: "user-b" });
    expect(db.execute.mock.calls[1][0]).toContain("assigned_user_id <=> ?");
    expect(db.execute.mock.calls[1][1]).toEqual(expect.arrayContaining(["tenant-a", "user-a"]));
    expect(db.execute.mock.calls[2][0]).toContain("FROM megadesk_domain_conversations_messages");
    expect(db.execute.mock.calls[2][0]).toContain("client_id = ? AND conversation_id = ?");
    expect(db.execute.mock.calls[2][1]).toEqual(["tenant-a", "conv-a"]);
    expect(db.execute.mock.calls[3][1][5]).toBe("message-a");
    expect(db.execute.mock.calls[3][1][6]).toBe("message");
    expect(db.execute.mock.calls[3][1][7]).toContain('"fromUserId":"user-a"');
    expect(db.commit).toHaveBeenCalledOnce();
  });

  it("records before_first only when this tenant conversation has no canonical message", async () => {
    mocks.execute.mockResolvedValueOnce([[{ user_id: "user-a", name: "A" }]]);
    const db = connection([
      [{ affectedRows: 1 }],
      [[]],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValue(db);

    await conversationsRouter.createCaller(context()).claim({ conversationId: "conv-without-message" });

    expect(db.execute.mock.calls[1][0]).toContain("WHERE client_id = ? AND conversation_id = ?");
    expect(db.execute.mock.calls[1][1]).toEqual(["tenant-a", "conv-without-message"]);
    expect(db.execute.mock.calls[2][1][5]).toBeNull();
    expect(db.execute.mock.calls[2][1][6]).toBe("before_first");
  });

  it("rejects stale concurrent transfer and never writes the new owner", async () => {
    mocks.execute.mockResolvedValueOnce([[{ user_id: "user-b", name: "B" }]]);
    const db = connection([[[{ assigned_user_id: "user-c" }]]]);
    mocks.getConnection.mockResolvedValue(db);
    await expect(conversationsRouter.createCaller(context()).transfer({
      conversationId: "conv-a", targetUserId: "user-b", expectedAssignedUserId: "user-a",
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.execute).toHaveBeenCalledOnce();
    expect(db.rollback).toHaveBeenCalledOnce();
  });

  it("blocks manual reopen when another active attendance has the same canonical key", async () => {
    mocks.execute.mockResolvedValueOnce([[{ user_id: "user-a", name: "A" }]]);
    const db = connection([
      [[{ conversation_id: "closed-a", requested_active_key: "key-a" }]],
      [[{ conversation_id: "open-a" }]],
    ]);
    mocks.getConnection.mockResolvedValue(db);
    await expect(conversationsRouter.createCaller(context()).reopen({ conversationId: "closed-a" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.rollback).toHaveBeenCalledOnce();
  });

  it("keeps the explicit reopen lifecycle authoritative", async () => {
    mocks.execute.mockResolvedValueOnce([[{ user_id: "user-a", name: "A" }]]);
    const db = connection([
      [[{ conversation_id: "closed-a", requested_active_key: "key-a" }]],
      [[]],
      [{ affectedRows: 1 }],
      [[]],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValue(db);

    await expect(conversationsRouter.createCaller(context()).reopen({ conversationId: "closed-a" }))
      .resolves.toEqual({ ok: true });

    expect(db.execute.mock.calls[2][0]).toContain("SET status = 'open'");
    expect(db.execute.mock.calls[2][0]).toContain("reopened_at = NOW()");
    expect(db.execute.mock.calls[2][0]).toContain("closed_at = NULL");
    expect(db.execute.mock.calls[4][1][3]).toBe("reopened");
    expect(db.commit).toHaveBeenCalledOnce();
  });

  it("reads the canonical contact name and free-text company without conflating the CRM company", async () => {
    mocks.execute.mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).list({ viewMode: "all", status: "active", search: "", limit: 30, offset: 0 });
    const sql = mocks.execute.mock.calls[0][0] as string;
    expect(sql).toContain("LEFT JOIN megadesk_conversation_contacts contact");
    expect(sql).toContain("contact.contact_id = c.contact_id AND contact.client_id = c.client_id");
    expect(sql).toContain("contact.company_text AS companyText");
    expect(sql).toContain("crm.company_name AS companyName");
    expect(sql).toContain("crm.crm_client_id AS crmClientId");
    expect(sql).toContain("crm.crm_client_id = contact.crm_client_id");
    expect(sql).toContain("NULLIF(TRIM(contact.display_name), '')");
    expect(sql).toContain("NULLIF(TRIM(crm.responsible_name), '')");
    expect(sql.indexOf("contact.display_name")).toBeLessThan(sql.indexOf("crm.responsible_name"));
  });

  it("keeps Pedro as the canonical attendance identity when a linked company has Marcelo as responsible", async () => {
    mocks.execute.mockResolvedValue([[{ id: "conv-pedro", customerName: "Pedro Ferrari", companyName: "Empresa Exemplo", crmResponsibleName: "Marcelo Moura", customerType: "company" }]]);
    const result = await conversationsRouter.createCaller(context()).list({ viewMode: "all", status: "active", search: "", limit: 30, offset: 0 });
    expect(result).toMatchObject([{ customerName: "Pedro Ferrari", companyName: "Empresa Exemplo", crmResponsibleName: "Marcelo Moura" }]);
    expect(mocks.execute.mock.calls[0][1][0]).toBe("tenant-a");
  });

  it("exposes the stored channel metadata without changing tenant-scoped listing semantics", async () => {
    mocks.execute.mockResolvedValue([[{
      id: "conv-a", customerName: "Contato", provider: "evolution", channel: "whatsapp", unreadCount: 2,
    }, {
      id: "conv-b", customerName: "Sem provider", provider: null, channel: null, unreadCount: 0,
    }]]);
    const result = await conversationsRouter.createCaller(context()).list({ viewMode: "all", status: "active", search: "", limit: 30, offset: 0 });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("c.provider AS provider");
    expect(sql).toContain("c.channel AS channel");
    expect(sql).toContain("c.client_id = ?");
    expect(values[0]).toBe("tenant-a");
    expect(result).toEqual([
      { id: "conv-a", customerName: "Contato", provider: "evolution", channel: "whatsapp", unreadCount: 2 },
      { id: "conv-b", customerName: "Sem provider", provider: null, channel: null, unreadCount: 0 },
    ]);
  });

  it("lists tenant-scoped person, company and legacy CRM candidates with bounded pagination", async () => {
    mocks.execute.mockResolvedValue([[{ id: "crm-a", name: "Empresa A", document: "1234", customerType: "company" }]]);
    const result = await conversationsRouter.createCaller(context()).companyCandidates({ search: "Empresa", limit: 10, offset: 20 });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("client_id = ?");
    expect(sql).toContain("company_name LIKE ? OR responsible_name LIKE ? OR cpf_cnpj LIKE ?");
    expect(sql).toContain("phone LIKE ? OR whatsapp LIKE ?");
    expect(sql).toContain("LIMIT 10 OFFSET 20");
    expect(values).toEqual(["tenant-a", "%Empresa%", "%Empresa%", "%Empresa%", "%Empresa%", "%%", "%%", "%%"]);
    expect(result).toMatchObject({ hasMore: false, items: [{ id: "crm-a" }] });
  });

  it.each(["", "   ", "a", " a "])("returns no broad CRM listing for an invalid search term (%j)", async search => {
    const result = await conversationsRouter.createCaller(context()).companyCandidates({ search, limit: 10, offset: 0 });
    expect(result).toEqual({ items: [], hasMore: false });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("resolves exact normalized phone candidates in the authenticated tenant", async () => {
    mocks.execute.mockResolvedValue([[{ id: "crm-p", name: "Pessoa", customerType: "person" }]]);
    const result = await conversationsRouter.createCaller(context()).phoneCandidates({ phone: "(11) 99999-9999" });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("client_id = ? AND lifecycle_state = 'active' AND (phone = ? OR whatsapp = ?)");
    expect(values[0]).toBe("tenant-a");
    expect(values[1]).toBe(values[2]);
    expect(result.items).toHaveLength(1);
  });

  it("reads tickets only through explicit links or the contact's canonical CRM company", async () => {
    mocks.execute.mockResolvedValue([[]]);
    await conversationsRouter.createCaller(context()).linkedTickets({ conversationId: "conv-a" });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("megadesk_conversation_tickets l");
    expect(sql).toContain("t.customerId = contact.crm_client_id");
    expect(sql).not.toMatch(/phone|company_text|customer_name|LIKE/i);
    expect(values).toEqual(["tenant-a", "conv-a"]);
  });

  it("reads historical messages scoped to the same tenant and contact without lifecycle writes", async () => {
    mocks.execute
      .mockResolvedValueOnce([[{ id: "conv-old", publicCode: "CV-9", messagesJson: "[]" }]])
      .mockResolvedValueOnce([[{ id: "msg-1", text: "Histórico", mediaReference: null }]])
      .mockResolvedValueOnce([[{ id: "event-1", eventType: "closed", actorName: "Agent", timestamp: "2026-08-30T12:00:00.000Z", anchorMessageId: "msg-1", timelineAnchorKind: "message" }]]);
    const result = await conversationsRouter.createCaller(context()).historyDetail({ contactId: "contact-a", conversationId: "conv-old" });
    expect(mocks.execute.mock.calls).toHaveLength(3);
    expect(mocks.execute.mock.calls[0][1]).toEqual(["tenant-a", "contact-a", "conv-old"]);
    expect(mocks.execute.mock.calls[1][1]).toEqual(["tenant-a", "conv-old"]);
    expect(mocks.execute.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql as string))).toBe(true);
    expect(result.messages).toHaveLength(1);
    expect(result.events).toEqual([{ id: "event-1", eventType: "closed", actorName: "Agent", timestamp: "2026-08-30T12:00:00.000Z", anchorMessageId: "msg-1", timelineAnchorKind: "message" }]);
    expect(mocks.execute.mock.calls[2][0]).toContain("megadesk_conversation_events e");
    expect(mocks.execute.mock.calls[2][0]).toContain("e.anchor_message_id AS anchorMessageId");
    expect(mocks.execute.mock.calls[2][0]).toContain("e.timeline_anchor_kind AS timelineAnchorKind");
    expect(mocks.execute.mock.calls[2][1]).toEqual(["tenant-a", "conv-old"]);
  });

  it("reads normalized messages and activity in two tenant-scoped queries without per-event lookups", async () => {
    mocks.execute
      .mockResolvedValueOnce([[{ id: "msg-1", text: "Olá", mediaReference: null }]])
      .mockResolvedValueOnce([[{ messages_json: "[]" }]])
      .mockResolvedValueOnce([[{ id: "event-transfer", eventType: "transferred", actorName: "Ana", fromUserName: "Ana", toUserName: "Bia" }]]);
    const result = await conversationsRouter.createCaller(context()).messages({ conversationId: "conv-a", limit: 100 });
    expect(result).toMatchObject({
      source: "normalized",
      messages: [{ id: "msg-1", text: "Olá" }],
      events: [{ id: "event-transfer", eventType: "transferred", actorName: "Ana", fromUserName: "Ana", toUserName: "Bia" }],
    });
    expect(mocks.execute).toHaveBeenCalledTimes(3);
    expect(mocks.execute.mock.calls[1][1]).toEqual(["tenant-a", "conv-a"]);
    expect(mocks.execute.mock.calls[0][0]).toContain("JOIN megadesk_domain_conversations c ON c.conversation_id = m.conversation_id AND c.client_id = ?");
    const [eventsSql, eventsValues] = mocks.execute.mock.calls[2];
    expect(eventsSql).toContain("LEFT JOIN megadesk_domain_client_users actor");
    expect(eventsSql).toContain("LEFT JOIN megadesk_domain_client_users target");
    expect(eventsValues).toEqual(["tenant-a", "conv-a"]);
  });

  it.each([0, 1, 2, 3, 4, 10])("limits the sidebar history preview for %i prior attendances", async count => {
    const rows = Array.from({ length: Math.min(count, 4) }, (_, index) => ({ id: `conv-${index}`, publicCode: `CV-${10 - index}`, startedAt: `2026-01-0${4 - index}T00:00:00.000Z` }));
    mocks.execute.mockResolvedValueOnce([rows]);
    const result = await conversationsRouter.createCaller(context()).history({ contactId: "contact-pedro", currentConversationId: "conv-current" });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("contact_id = ? AND conversation_id <> ?");
    expect(sql).toContain("ORDER BY created_at DESC, conversation_id DESC LIMIT 4");
    expect(values).toEqual(["tenant-a", "contact-pedro", "conv-current"]);
    expect(result.items).toHaveLength(Math.min(count, 3));
    expect(result.hasMore).toBe(count > 3);
    expect(result.items).toEqual(rows.slice(0, 3));
  });

  it("pages complete contact history in batches of twenty with metadata only", async () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({ id: `conv-${index}`, publicCode: `CV-${index}`, status: "closed", startedAt: "2026-01-01T00:00:00.000Z", assignedUserName: "Agent" }));
    mocks.execute.mockResolvedValueOnce([rows]);
    const result = await conversationsRouter.createCaller(context()).historyPage({ contactId: "contact-pedro", currentConversationId: "conv-current", offset: 20 });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("LIMIT 21 OFFSET 20");
    expect(sql).toContain("contact_id = ? AND conversation_id <> ?");
    expect(sql).not.toContain("messages_json");
    expect(values).toEqual(["tenant-a", "contact-pedro", "conv-current"]);
    expect(result.items).toHaveLength(20);
    expect(result.hasMore).toBe(true);
  });

  it("links a company and atomically adds the canonical contact phone without inventing a person name", async () => {
    const linked = connection([
      [[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]],
      [[{ crm_client_id: "crm-a", customerType: "company", contactsJson: "[]" }]],
      [{ affectedRows: 1 }],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValueOnce(linked);
    await conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: "crm-a" });
    const [contactsSql, contactsValues] = linked.execute.mock.calls[2];
    expect(contactsSql).toContain("UPDATE megadesk_crm_clients SET contacts_json = ?");
    expect(contactsValues.slice(1)).toEqual(["crm-a", "tenant-a"]);
    expect(JSON.parse(contactsValues[0])).toEqual([{ phone: "5511999999999", whatsapp: "5511999999999" }]);
    expect(contactsValues[0]).not.toContain("description");
    const [writeSql, writeValues] = linked.execute.mock.calls[3];
    expect(writeSql).toContain("SET crm_client_id = ?, updated_at = NOW()");
    expect(writeSql).not.toMatch(/display_name|canonical_phone|company_text|megadesk_domain_conversations/i);
    expect(writeValues).toEqual(["crm-a", "contact-a", "tenant-a"]);
    expect(linked.commit).toHaveBeenCalledOnce();

    const unlinked = connection([[[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]], [{ affectedRows: 1 }]]);
    mocks.getConnection.mockResolvedValueOnce(unlinked);
    await conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: null });
    expect(unlinked.execute.mock.calls[1][1]).toEqual([null, "contact-a", "tenant-a"]);
    expect(unlinked.execute).toHaveBeenCalledTimes(2);
  });

  it("reuses an equivalent formatted additional phone and keeps person links out of contacts_json", async () => {
    const company = connection([
      [[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]],
      [[{ crm_client_id: "crm-a", customerType: "company", contactsJson: '[{"whatsapp":"+55 (11) 99999-9999"}]' }]],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValueOnce(company);
    await conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: "crm-a" });
    expect(company.execute).toHaveBeenCalledTimes(3);
    expect(company.execute.mock.calls[2][0]).toContain("UPDATE megadesk_conversation_contacts");

    const person = connection([
      [[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]],
      [[{ crm_client_id: "crm-person", customerType: "person", contactsJson: "[]" }]],
      [{ affectedRows: 1 }],
    ]);
    mocks.getConnection.mockResolvedValueOnce(person);
    await conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: "crm-person" });
    expect(person.execute).toHaveBeenCalledTimes(3);
    expect(person.execute.mock.calls[2][0]).toContain("UPDATE megadesk_conversation_contacts");
  });

  it("refuses a malformed company contacts_json before any link write", async () => {
    const db = connection([
      [[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]],
      [[{ crm_client_id: "crm-a", customerType: "company", contactsJson: "{}" }]],
    ]);
    mocks.getConnection.mockResolvedValueOnce(db);
    await expect(conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: "crm-a" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.execute).toHaveBeenCalledTimes(2);
    expect(db.rollback).toHaveBeenCalledOnce();
  });

  it("rejects a missing or cross-tenant CRM candidate without updating the contact", async () => {
    const db = connection([[[{ contact_id: "contact-a", canonicalPhone: "5511999999999" }]], [[]]]);
    mocks.getConnection.mockResolvedValue(db);
    await expect(conversationsRouter.createCaller(context()).linkCrm({ contactId: "contact-a", crmClientId: "crm-b" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.execute).toHaveBeenCalledTimes(2);
    expect(db.rollback).toHaveBeenCalledOnce();
  });

  it("updates only provided contact fields in the authenticated tenant and returns the canonical contact", async () => {
    mocks.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ contactId: "contact-a", displayName: "Maria", companyText: "Árvore Ltda", canonicalPhone: "5511999999999", crmClientId: "crm-a" }]]);
    const result = await conversationsRouter.createCaller(context()).updateContact({
      contactId: "contact-a", displayName: "  Maria  ", companyText: "  Árvore Ltda  ",
    });
    const [writeSql, values] = mocks.execute.mock.calls[0];
    expect(writeSql).toContain("UPDATE megadesk_conversation_contacts");
    expect(writeSql).toContain("display_name = ?");
    expect(writeSql).toContain("company_text = ?");
    expect(writeSql).not.toMatch(/canonical_phone|crm_client_id|wa_/i);
    expect(values).toEqual(["Maria", "Árvore Ltda", "contact-a", "tenant-a"]);
    expect(result).toMatchObject({ displayName: "Maria", companyText: "Árvore Ltda", canonicalPhone: "5511999999999", crmClientId: "crm-a" });
    expect(mocks.execute.mock.calls[1][1]).toEqual(["contact-a", "tenant-a"]);
  });

  it.each([
    ["empty", "   ", null],
    ["null", null, null],
    ["limit", "x".repeat(255), "x".repeat(255)],
  ])("normalizes companyText %s without changing the name", async (_case, companyText, expected) => {
    mocks.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ contactId: "contact-a", displayName: "Original", companyText: expected, canonicalPhone: "5511", crmClientId: "crm-a" }]]);
    await conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-a", companyText });
    const [sql, values] = mocks.execute.mock.calls[0];
    expect(sql).toContain("company_text = ?");
    expect(sql).not.toContain("display_name = ?");
    expect(values).toEqual([expected, "contact-a", "tenant-a"]);
  });

  it("preserves companyText when omitted and rejects values above 255 characters", async () => {
    mocks.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ contactId: "contact-a", displayName: "Novo", companyText: "Preservada", canonicalPhone: "5511", crmClientId: "crm-a" }]]);
    await conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-a", displayName: "Novo" });
    expect(mocks.execute.mock.calls[0][0]).not.toContain("company_text = ?");
    await expect(conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-a", companyText: "x".repeat(256) }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-a", companyText: "<b>Empresa</b>" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-a", companyText: '{"name":"Empresa"}' }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("blocks cross-tenant contacts and callers without conversation permission", async () => {
    mocks.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);
    await expect(conversationsRouter.createCaller(context()).updateContact({ contactId: "contact-b", displayName: "Outro" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.execute.mock.calls[0][1]).toEqual(["Outro", "contact-b", "tenant-a"]);
    mocks.execute.mockClear();
    await expect(conversationsRouter.createCaller(context("user-a", "tenant-a", "agent", [])).updateContact({ contactId: "contact-a", displayName: "Novo" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});


describe("B2B qualified unassigned conversations visibility", () => {
  it("includes unassigned open B2B qualified conversations in both 'all' and 'waiting' views", async () => {
    mocks.execute.mockReset();
    mocks.execute.mockResolvedValue([
      [
        {
          id: "conv-b2b-qualified-1",
          publicCode: "CV-261210010600-8BJ6",
          status: "open",
          assignedUserId: null,
          origin: "prospeccao_b2b",
        },
      ],
    ]);

    const allRows = await conversationsRouter.createCaller(context()).list({
      viewMode: "all",
      status: "active",
      search: "",
      limit: 30,
      offset: 0,
    });
    expect(allRows).toHaveLength(1);
    expect(mocks.execute.mock.calls[0][0]).toContain("(c.status = 'open' AND c.assigned_user_id IS NULL)");

    const waitingRows = await conversationsRouter.createCaller(context()).list({
      viewMode: "waiting",
      status: "active",
      search: "",
      limit: 30,
      offset: 0,
    });
    expect(waitingRows).toHaveLength(1);
    expect(mocks.execute.mock.calls[1][0]).toContain("(c.status = 'open' AND c.assigned_user_id IS NULL)");
  });
});
