import { afterEach, describe, expect, it, vi } from "vitest";
import { megadeskDomainConversations } from "../../../../drizzle/schema";
import {
  __clearWhatsappNumbersCacheForTests,
  evoCheckWhatsappNumbers,
} from "../../../evolution/client";
import {
  cleanDuplicatedCityPhrase,
  computeHumanTypingDelayMs,
  computeStaggeredScheduleDates,
  ensureOutreachConversation,
  getBrasiliaParts,
  interpolateOutreachTemplate,
  isWithinBusinessWindow,
  makeBrasiliaDate,
  MAX_OUTREACH_COOLDOWN_SECONDS,
  MIN_OUTREACH_COOLDOWN_SECONDS,
  nextBusinessWindowStart,
  processPendingProspectingQueueOnce,
  resolveCanonicalOutreachPhone,
  resolveSimpleSpintax,
} from "./prospecting-queue-worker";
import {
  cancelPendingProspectingQueue,
  clearFinishedProspectingQueue,
  getProspectingQueueStatus,
  listProspectingQueue,
  retryFailedProspectingQueueItem,
} from "./service";

describe("Phase 2 — Evolution WhatsApp Number Validation", () => {
  afterEach(() => {
    __clearWhatsappNumbersCacheForTests();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("maps Evolution API /chat/whatsappNumbers response (exists: true vs false) and normalizes BR phones", async () => {
    vi.stubEnv("EVOLUTION_API_URL", "https://evo.example.test");
    vi.stubEnv("EVOLUTION_API_KEY", "test-evo-key");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          {
            exists: true,
            jid: "5541999998888@s.whatsapp.net",
            number: "5541999998888",
          },
          {
            exists: false,
            jid: null,
            number: "554133334444",
          },
        ]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await evoCheckWhatsappNumbers("megadesk-tenant-1", [
      "(41) 99999-8888",
      "(41) 3333-4444",
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/chat/whatsappNumbers/megadesk-tenant-1");
    expect(JSON.parse(String(init.body))).toEqual({
      numbers: ["5541999998888", "554133334444"],
    });

    expect(res["5541999998888"]).toEqual({
      hasWhatsapp: true,
      jid: "5541999998888@s.whatsapp.net",
      canonicalPhone: "5541999998888",
    });
    expect(res["554133334444"]).toEqual({
      hasWhatsapp: false,
      jid: null,
      canonicalPhone: "554133334444",
    });
  });
});

describe("Phase 2 — Business Window, Jitter Schedule & Daily Limit", () => {
  it("recognizes Brasília commercial window (08:30–18:30 Mon–Fri) and defers outside hours to next 08:35", () => {
    // Terça-feira 08/12/2026 às 10:00 BRT -> dentro da janela
    const inside = makeBrasiliaDate(2026, 12, 8, 10, 0, 0);
    expect(isWithinBusinessWindow(inside)).toBe(true);

    // Terça-feira 08/12/2026 às 19:00 BRT -> fora da janela; próximo útil é quarta 09/12 às 08:35 BRT
    const afterHours = makeBrasiliaDate(2026, 12, 8, 19, 0, 0);
    expect(isWithinBusinessWindow(afterHours)).toBe(false);
    const nextStart = nextBusinessWindowStart(afterHours);
    const nextParts = getBrasiliaParts(nextStart);
    expect(nextParts.day).toBe(9);
    expect(nextParts.hour).toBe(8);
    expect(nextParts.minute).toBe(35);

    // Sábado 12/12/2026 às 10:00 BRT -> fora por padrão, dentro se allowSaturdayMorning = true
    const saturday = makeBrasiliaDate(2026, 12, 12, 10, 0, 0);
    expect(isWithinBusinessWindow(saturday, false)).toBe(false);
    expect(isWithinBusinessWindow(saturday, true)).toBe(true);
  });

  it("computes staggered schedule with jitter and rolls over to next business day when dailyLimit is reached", () => {
    const start = makeBrasiliaDate(2026, 12, 8, 14, 0, 0); // Terça 14:00 BRT
    const dates = computeStaggeredScheduleDates({
      count: 4,
      startAt: start,
      sentTodayCount: 38,
      dailyLimit: 40,
      minDelaySeconds: 60,
      maxDelaySeconds: 120,
      randomFn: () => 0.5, // jitter determinístico: 90s
    });

    expect(dates).toHaveLength(4);
    // Itens 0 e 1 cabem hoje (39º e 40º), com 90s de diferença
    expect(dates[0].getTime()).toBe(start.getTime());
    expect(dates[1].getTime() - dates[0].getTime()).toBe(90_000);

    // Itens 2 e 3 excedem dailyLimit=40 e devem ir para o dia seguinte às 08:35 BRT
    const p2 = getBrasiliaParts(dates[2]);
    expect(p2.day).toBe(9);
    expect(p2.hour).toBe(8);
    expect(p2.minute).toBe(35);
    expect(dates[3].getTime() - dates[2].getTime()).toBe(90_000);
  });

  it("interpolates {saudacao}, {empresa}, {cidade} and {nicho} based on scheduled Brasília hour", () => {
    const morning = makeBrasiliaDate(2026, 12, 8, 9, 15, 0);
    const afternoon = makeBrasiliaDate(2026, 12, 8, 15, 30, 0);
    const template = "{saudacao}, equipe da {empresa} em {cidade}! Atuam com {nicho}?";

    expect(
      interpolateOutreachTemplate(template, {
        empresa: "DM Eventos",
        cidade: "Curitiba",
        nicho: "Produtora de eventos",
        scheduledAt: morning,
      })
    ).toBe("Bom dia, equipe da DM Eventos em Curitiba! Atuam com Produtora de eventos?");

    expect(
      interpolateOutreachTemplate(template, {
        empresa: "DM Eventos",
        cidade: "Curitiba",
        nicho: "Produtora de eventos",
        scheduledAt: afternoon,
      })
    ).toBe("Boa tarde, equipe da DM Eventos em Curitiba! Atuam com Produtora de eventos?");
  });
});

describe("Phase 2 — Strict Tenant Isolation & Cancellation", () => {
  it("scopes queueStatus and cancelPendingProspectingQueue strictly by clientId", async () => {
    const executed: Array<{ sql: string; values: unknown[] }> = [];
    const fakePool = {
      async execute(sql: string, values: unknown[] = []) {
        executed.push({ sql, values });
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql) && /SUM\(/i.test(sql)) {
          return [
            [
              {
                pending: 3,
                sentTotal: 12,
                sentToday: 4,
                failed: 1,
                cancelled: 0,
                skipped: 2,
                dailyLimit: 40,
              },
            ],
            [],
          ] as any;
        }
        if (/SELECT\s+id,/i.test(sql)) {
          return [[], []] as any;
        }
        return [{ affectedRows: 3 }, []] as any;
      },
    };

    // Mock getPool dynamically
    const dbMod = await import("../../../db");
    vi.spyOn(dbMod, "getPool").mockReturnValue(fakePool as any);

    const status = await getProspectingQueueStatus("tenant-alpha");
    expect(status.pending).toBe(3);
    expect(status.sentToday).toBe(4);
    expect(status.dailyLimit).toBe(40);
    expect(executed[0].values).toContain("tenant-alpha");
    expect(executed[1].values).toContain("tenant-alpha");

    const cancelled = await cancelPendingProspectingQueue("tenant-alpha");
    expect(cancelled).toEqual({ cancelledCount: 3 });
    const cancelCall = executed.find((q) => /SET status = 'cancelled'/i.test(q.sql));
    expect(cancelCall?.sql).toContain("WHERE client_id = ? AND status = 'pending'");
    expect(cancelCall?.values).toEqual(["tenant-alpha"]);

    vi.restoreAllMocks();
  });
});

describe("Fix origin column — prospeccao_b2b conversation creation & dispatch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("permite origin='prospeccao_b2b' em megadesk_domain_conversations sem truncamento e conclui envio + atualização do lead", async () => {
    // 1. Schema Drizzle usa varchar(64) (não enum restrito inbound/outbound)
    const originCol = megadeskDomainConversations.origin as unknown as {
      columnType: string;
      length?: number;
      enumValues?: string[];
    };
    expect(originCol.columnType).toBe("MySqlVarChar");
    expect(originCol.length).toBeGreaterThanOrEqual(64);
    expect(originCol.enumValues).toBeUndefined();

    // 2. Simula pool + conexão completa durante processPendingProspectingQueueOnce
    const txQueries: Array<{ sql: string; values: unknown[] }> = [];
    const poolQueries: Array<{ sql: string; values: unknown[] }> = [];

    const fakeConnection = {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async execute(sql: string, values: unknown[] = []) {
        txQueries.push({ sql, values });
        if (/SELECT contact_id AS contactId\s+FROM megadesk_conversation_contacts/i.test(sql)) {
          return [[{ contactId: "contact-001" }], []] as any;
        }
        if (/SELECT conversation_id AS conversationId\s+FROM megadesk_domain_conversations/i.test(sql)) {
          return [[], []] as any;
        }
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const fakePool = {
      async getConnection() {
        return fakeConnection;
      },
      async execute(sql: string, values: unknown[] = []) {
        poolQueries.push({ sql, values });
        if (/SELECT\s+id,\s+client_id AS clientId/i.test(sql)) {
          return [
            [
              {
                id: "pq-origin-1",
                clientId: "tenant-alpha",
                userId: "usr-1",
                leadId: "lead-origin-1",
                companyName: "Supermercado Teste",
                phone: "5541999998888",
                messageText: "Bom dia! Tudo bem?",
                dailyLimit: 40,
                windowStart: "08:30",
                windowEnd: "18:30",
                allowSaturdayMorning: 0,
                scheduledFor: "2026-12-08 13:00:00",
              },
            ],
            [],
          ] as any;
        }
        if (/SELECT COUNT\(\*\) AS sentToday/i.test(sql)) {
          return [[{ sentToday: 0 }], []] as any;
        }
        if (/SELECT id FROM megadesk_crm_prospecting_queue/i.test(sql)) {
          return [[], []] as any;
        }
        if (/SELECT tags FROM megadesk_crm_clients/i.test(sql)) {
          return [[{ tags: "origem:prospeccao_google, whatsapp:ativo" }], []] as any;
        }
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const sessionStoreMod = await import("../../../evolution/session-store");
    vi.spyOn(sessionStoreMod, "getSession").mockResolvedValue({
      instanceName: "megadesk-tenant-alpha",
      status: "connected",
    } as any);

    const outboundMod = await import("../../../conversation-outbound");
    const outboundSpy = vi
      .spyOn(outboundMod, "executeOutboundAttempt")
      .mockResolvedValue({ messageId: "msg-out-1", externalMessageId: "evo-msg-1" } as any);

    const wsMod = await import("../../whatsapp/socket/whatsapp.socket");
    vi.spyOn(wsMod, "emitOperationalTenantEventAsync").mockResolvedValue(undefined as any);

    const nowInWindow = makeBrasiliaDate(2026, 12, 8, 10, 30, 0);
    const result = await processPendingProspectingQueueOnce(fakePool as any, nowInWindow);

    expect(result).toEqual({ sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(outboundSpy).toHaveBeenCalledTimes(1);

    // Confirma que a conversa foi criada com origin = 'prospeccao_b2b'
    const convInsert = txQueries.find((q) =>
      /INSERT INTO megadesk_domain_conversations/i.test(q.sql)
    );
    expect(convInsert).toBeDefined();
    expect(convInsert?.sql).toContain("'prospeccao_b2b'");

    // Confirma que a fila foi marcada como 'sent' e o lead recebeu tag etapa:em_qualificacao
    const queueSentUpdate = poolQueries.find((q) =>
      /UPDATE megadesk_crm_prospecting_queue\s+SET status = 'sent'/i.test(q.sql)
    );
    expect(queueSentUpdate).toBeDefined();
    expect(queueSentUpdate?.values).toEqual(["pq-origin-1", "tenant-alpha"]);

    const leadTagUpdate = poolQueries.find((q) =>
      /UPDATE megadesk_crm_clients/i.test(q.sql)
    );
    expect(leadTagUpdate?.values?.[0]).toContain("etapa:em_qualificacao");
  });

  it("paginates listProspectingQueue and returns counts by status tab", async () => {
    const dbMod = await import("../../../db");
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([
        [
          {
            totalAll: 45,
            totalScheduled: 20,
            totalSent: 15,
            totalCompleted: 6,
            totalFailed: 4,
          },
        ],
      ])
      .mockResolvedValueOnce([
        [
          {
            id: "q-sent-1",
            leadId: "lead-1",
            companyName: "Transportadora Beta",
            phone: "5541999992222",
            messageText: "Olá! Tudo bem?",
            status: "sent",
            scheduledFor: "2026-12-08 11:00:00",
            sentAt: "2026-12-08 11:01:00",
            windowStart: "08:30",
            windowEnd: "18:30",
            errorMessage: null,
            repliedAt: "2026-12-08 11:15:00",
            conversationId: "conv-1",
            opportunityId: null,
            isQualified: 0,
            isDismissed: 0,
          },
        ],
      ]);

    vi.spyOn(dbMod, "getPool").mockReturnValue({
      query: queryMock,
      execute: vi.fn(),
    } as any);

    const res = await listProspectingQueue("tenant-queue-1", {
      tab: "sent",
      search: "Beta",
      page: 2,
      pageSize: 15,
    });

    expect(res.activeTab).toBe("sent");
    expect(res.totalCount).toBe(15);
    expect(res.page).toBe(1);
    expect(res.totalPages).toBe(1);
    expect(res.counts).toEqual({
      scheduled: 20,
      sent: 15,
      completed: 6,
      failed: 4,
      all: 45,
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].effectiveStatus).toBe("replied");
    expect(res.items[0].conversationId).toBe("conv-1");

    const listSql = String(queryMock.mock.calls[1][0]);
    expect(listSql).toContain("LIMIT 15 OFFSET 0");
    expect(listSql).toContain("q.sent_at DESC");
  });

  it("requeues failed item in retryFailedProspectingQueueItem and clears finished history safely", async () => {
    const dbMod = await import("../../../db");
    const executeMock = vi
      .fn()
      .mockResolvedValueOnce([
        [
          {
            id: "q-fail-1",
            status: "failed",
            windowStart: "08:30",
            windowEnd: "18:30",
            allowSaturdayMorning: 0,
            dailyLimit: 40,
          },
        ],
      ])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 3 }])
      .mockResolvedValueOnce([{ affectedRows: 12 }]);

    vi.spyOn(dbMod, "getPool").mockReturnValue({
      execute: executeMock,
      query: vi.fn(),
    } as any);

    const retried = await retryFailedProspectingQueueItem("tenant-queue-1", "q-fail-1");
    expect(retried.requeued).toBe(true);
    expect(retried.scheduledFor).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const updateSql = String(executeMock.mock.calls[1][0]);
    expect(updateSql).toContain("SET status = 'pending'");
    expect(updateSql).toContain("error_message = NULL");

    const clearedFailed = await clearFinishedProspectingQueue("tenant-queue-1", "failed_and_cancelled");
    expect(clearedFailed.deletedCount).toBe(3);
    expect(String(executeMock.mock.calls[2][0])).toContain(
      "status IN ('failed', 'cancelled', 'skipped')"
    );

    const clearedAll = await clearFinishedProspectingQueue("tenant-queue-1", "all_finished");
    expect(clearedAll.deletedCount).toBe(12);
    expect(String(executeMock.mock.calls[3][0])).toContain("status <> 'pending'");
  });

  it("reuses pre-existing 13-digit contact without duplication when B2B outreach targets 12-digit BR phone", async () => {
    const resolved = resolveCanonicalOutreachPhone("554199926530");
    expect(resolved.canonicalPhone).toBe("5541999926530");
    expect(resolved.variants).toEqual(
      expect.arrayContaining(["5541999926530", "554199926530"])
    );

    const txQueries: Array<{ sql: string; values: unknown[] }> = [];
    const fakeConnection = {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async execute(sql: string, values: unknown[] = []) {
        txQueries.push({ sql, values });
        if (/SELECT contact_id AS contactId/i.test(sql)) {
          // Simula contato pré-existente "Cris" já cadastrado com 13 dígitos
          return [
            [
              {
                contactId: "contact-cris-existing",
                externalIdentity: "5541999926530",
                canonicalPhone: "5541999926530",
              },
            ],
            [],
          ] as any;
        }
        if (/SELECT conversation_id AS conversationId/i.test(sql)) {
          return [[], []] as any;
        }
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const fakePool = {
      async getConnection() {
        return fakeConnection;
      },
    };

    const ensured = await ensureOutreachConversation(fakePool as any, {
      clientId: "cliente-fayers",
      crmClientId: "lead-fayers-1",
      integrationId: "megadesk-fayers",
      phone: "554199926530", // 12 dígitos vindo do lead B2B
      customerName: "Aluguel Organizadores de Filas | (JC Unifilas Curitiba)",
      userId: "user-fayers-1",
    });

    expect(ensured.contactId).toBe("contact-cris-existing");
    expect(ensured.canonicalPhone).toBe("5541999926530");

    // NÃO deve criar novo contato duplicado
    const contactInsert = txQueries.find((q) =>
      /INSERT INTO megadesk_conversation_contacts/i.test(q.sql)
    );
    expect(contactInsert).toBeUndefined();

    // Deve criar a conversa com o contact_id existente, telefone canônico de 13 dígitos e origin = 'prospeccao_b2b'
    const convInsert = txQueries.find((q) =>
      /INSERT INTO megadesk_domain_conversations/i.test(q.sql)
    );
    expect(convInsert).toBeDefined();
    expect(convInsert?.sql).toContain("'prospeccao_b2b'");
    expect(convInsert?.values).toContain("contact-cris-existing");
    expect(convInsert?.values).toContain("5541999926530");
  });

  it("enforces 2-4 min real cooldown per tenant (prevents 1-second bursts) and sends composing presence", async () => {
    const deferredUpdates: Array<{ scheduledFor: string; id: string }> = [];
    const fakeConnection = {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async execute(sql: string) {
        if (/SELECT contact_id AS contactId\s+FROM megadesk_conversation_contacts/i.test(sql)) {
          return [[{ contactId: "contact-cooldown-1" }], []] as any;
        }
        if (/SELECT contact_id AS contactId/i.test(sql)) return [[], []] as any;
        if (/SELECT conversation_id AS conversationId/i.test(sql)) return [[], []] as any;
        return [{ affectedRows: 1 }, []] as any;
      },
    };
    const fakePool = {
      async getConnection() {
        return fakeConnection;
      },
      async execute(sql: string, values: unknown[] = []) {
        if (/SELECT\s+id,\s+client_id AS clientId/i.test(sql)) {
          return [
            [
              {
                id: "pq-burst-1",
                clientId: "tenant-cooldown",
                userId: "usr-1",
                leadId: "lead-1",
                companyName: "Buffet em Curitiba",
                phone: "5541999991111",
                messageText: "Boa tarde! Vi a Buffet em Curitiba em Curitiba. {Tudo bem?|Como vai?}",
                dailyLimit: 40,
                windowStart: "08:30",
                windowEnd: "18:30",
                allowSaturdayMorning: 0,
                scheduledFor: "2026-12-16 14:00:00",
              },
              {
                id: "pq-burst-2",
                clientId: "tenant-cooldown",
                userId: "usr-1",
                leadId: "lead-2",
                companyName: "Eventos Sul",
                phone: "5541999992222",
                messageText: "Boa tarde! Tudo bem?",
                dailyLimit: 40,
                windowStart: "08:30",
                windowEnd: "18:30",
                allowSaturdayMorning: 0,
                scheduledFor: "2026-12-16 14:00:05",
              },
            ],
            [],
          ] as any;
        }
        if (/SELECT COUNT\(\*\) AS sentToday/i.test(sql)) {
          return [[{ sentToday: 0, lastSentAt: null }], []] as any;
        }
        if (/UPDATE megadesk_crm_prospecting_queue\s+SET scheduled_for = \?/i.test(sql)) {
          deferredUpdates.push({ scheduledFor: String(values[0]), id: String(values[1]) });
          return [{ affectedRows: 1 }, []] as any;
        }
        if (/SELECT id FROM megadesk_crm_prospecting_queue/i.test(sql)) return [[], []] as any;
        if (/SELECT auto_greeting/i.test(sql)) return [[{ autoGreeting: 1 }], []] as any;
        if (/SELECT tags FROM megadesk_crm_clients/i.test(sql)) return [[{ tags: "" }], []] as any;
        return [{ affectedRows: 1 }, []] as any;
      },
    };

    const sessionStoreMod = await import("../../../evolution/session-store");
    vi.spyOn(sessionStoreMod, "getSession").mockResolvedValue({
      instanceName: "megadesk-tenant-cooldown",
      status: "connected",
    } as any);

    const evoMod = await import("../../../evolution/client");
    const presenceSpy = vi.spyOn(evoMod, "evoSendPresence").mockResolvedValue(undefined);

    const outboundMod = await import("../../../conversation-outbound");
    const outboundSpy = vi
      .spyOn(outboundMod, "executeOutboundAttempt")
      .mockResolvedValue({ messageId: "msg-1", externalMessageId: "evo-1" } as any);

    const wsMod = await import("../../whatsapp/socket/whatsapp.socket");
    vi.spyOn(wsMod, "emitOperationalTenantEventAsync").mockResolvedValue(undefined as any);

    const nowInWindow = makeBrasiliaDate(2026, 12, 16, 14, 0, 0);
    const stats = await processPendingProspectingQueueOnce(fakePool as any, nowInWindow);

    // 1º item enviado com composing + limpeza de cidade duplicada; 2º item adiado 2–4 min (zero rajada!)
    expect(stats).toEqual({ sent: 1, skipped: 0, deferred: 1, failed: 0 });
    expect(presenceSpy).toHaveBeenCalledTimes(1);
    expect(presenceSpy.mock.calls[0][2]).toBe("composing");
    expect(outboundSpy).toHaveBeenCalledTimes(1);
    const sentPayload = outboundSpy.mock.calls[0][1] as any;
    expect(sentPayload.text).not.toContain("em Curitiba em Curitiba");
    expect(sentPayload.text).not.toContain("|");

    expect(deferredUpdates).toHaveLength(1);
    expect(deferredUpdates[0].id).toBe("pq-burst-2");
    const nextMs = new Date(`${deferredUpdates[0].scheduledFor.replace(" ", "T")}Z`).getTime();
    const gapSec = (nextMs - nowInWindow.getTime()) / 1000;
    expect(gapSec).toBeGreaterThanOrEqual(MIN_OUTREACH_COOLDOWN_SECONDS);
    expect(gapSec).toBeLessThanOrEqual(MAX_OUTREACH_COOLDOWN_SECONDS);
  });

  it("limpa duplicação 'em Curitiba em Curitiba', resolve spintax simples e calcula tempo de digitação humano", () => {
    expect(cleanDuplicatedCityPhrase("Vi a Salgemma Buffet em Curitiba em Curitiba hoje")).toBe(
      "Vi a Salgemma Buffet em Curitiba hoje"
    );
    expect(resolveSimpleSpintax("{Olá|Oi}! {Tudo bem?|Como vai?}", () => 0)).toBe("Olá! Tudo bem?");
    expect(resolveSimpleSpintax("{Olá|Oi}! {Tudo bem?|Como vai?}", () => 0.99)).toBe("Oi! Como vai?");
    const delayMs = computeHumanTypingDelayMs("Boa tarde! Tudo bem? Podemos conversar?", () => 0.5);
    expect(delayMs).toBeGreaterThanOrEqual(2500);
    expect(delayMs).toBeLessThanOrEqual(5800);
  });

  it("valida números em lotes reduzidos de 12 e reutiliza cache de 24h por instância", async () => {
    __clearWhatsappNumbersCacheForTests();
    vi.stubEnv("EVOLUTION_API_URL", "https://evo.example.test");
    vi.stubEnv("EVOLUTION_API_KEY", "test-evo-key");

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify(
            body.numbers.map((num: string) => ({
              exists: true,
              number: num,
              jid: `${num}@s.whatsapp.net`,
            }))
          ),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const phones25 = Array.from({ length: 25 }, (_, i) => `554199990${String(i).padStart(4, "0")}`);
    const first = await evoCheckWhatsappNumbers("megadesk-tenant-cache", phones25);
    expect(Object.keys(first)).toHaveLength(25);
    // 25 números em lotes de 12 = 3 requisições (12 + 12 + 1) em vez de 1 rajada grande
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // 2ª chamada para a mesma instância e mesmos números -> 100% cache, ZERO chamadas extras à Meta!
    const second = await evoCheckWhatsappNumbers("megadesk-tenant-cache", phones25.slice(0, 10));
    expect(Object.keys(second)).toHaveLength(10);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Instância de outro tenant é isolada e faz sua própria consulta
    await evoCheckWhatsappNumbers("megadesk-tenant-outro", phones25.slice(0, 5));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
