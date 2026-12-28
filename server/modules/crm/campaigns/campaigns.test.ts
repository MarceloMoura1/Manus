import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerCampaignRoutes } from "./http-router";
import {
  buildSafeRecipientSchedule,
  createCampaign,
  filterSelectedAudienceContacts,
  isContactOptedOut,
  isWithinCampaignWindow,
  matchesAudienceSearch,
  pauseCampaign,
  previewCampaignAudience,
  renderCampaignTemplate,
  resetCampaignTablesEnsuredForTest,
  resolvePeriodBounds,
  resumeCampaign,
  updateCampaign,
} from "./service";

describe("CRM Campanhas V1 — serviço, filtros, cadência segura e ciclo de vida", () => {
  beforeEach(() => {
    resetCampaignTablesEnsuredForTest();
  });

  it("resolve presets de período (yesterday, 7d, 15_30d, 30d_plus, 60d_plus, custom) com precisão", () => {
    const now = new Date("2026-12-27T18:00:00.000Z");

    const y = resolvePeriodBounds("yesterday", null, null, now);
    expect(y.startDate?.toISOString()).toBe("2026-12-26T00:00:00.000Z");
    expect(y.endDate?.toISOString()).toBe("2026-12-26T23:59:59.000Z");

    const d7 = resolvePeriodBounds("7d", null, null, now);
    expect(d7.startDate?.toISOString()).toBe("2026-12-20T18:00:00.000Z");
    expect(d7.endDate?.toISOString()).toBe(now.toISOString());

    const d1530 = resolvePeriodBounds("15_30d", null, null, now);
    expect(d1530.startDate?.toISOString()).toBe("2026-11-27T18:00:00.000Z");
    expect(d1530.endDate?.toISOString()).toBe("2026-12-12T18:00:00.000Z");

    const d30 = resolvePeriodBounds("30d_plus", null, null, now);
    expect(d30.startDate).toBeNull();
    expect(d30.endDate?.toISOString()).toBe("2026-11-27T18:00:00.000Z");

    const d60 = resolvePeriodBounds("60d_plus", null, null, now);
    expect(d60.startDate).toBeNull();
    expect(d60.endDate?.toISOString()).toBe("2026-10-28T18:00:00.000Z");

    const custom = resolvePeriodBounds("custom", "2026-11-01", "2026-11-10", now);
    expect(custom.startDate?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(custom.endDate?.toISOString()).toBe("2026-11-10T23:59:59.000Z");
  });

  it("renderiza variáveis {nome}, {ultimo_servico} e {data_ultima_compra} com fallbacks seguros", () => {
    const rendered = renderCampaignTemplate(
      "Olá {nome}! Faz tempo desde {ultimo_servico} em {data_ultima_compra}. Temos uma condição especial hoje!",
      {
        nome: "Marcelo Moura",
        ultimoServico: "2x X-Bacon Artesanal",
        dataUltimaCompra: "10/11/2026",
      }
    );
    expect(rendered).toBe(
      "Olá Marcelo! Faz tempo desde 2x X-Bacon Artesanal em 10/11/2026. Temos uma condição especial hoje!"
    );

    const fallback = renderCampaignTemplate("Oi {nome}, sobre {ultimo_servico} ({data_ultima_compra})", {});
    expect(fallback).toBe("Oi cliente, sobre seu último atendimento (recentemente)");
  });

  it("detecta opt-out por tabela dedicada, tag/observação, ciclo inativo ou status cancelado", () => {
    const optOutSet = new Set(["5541999990001"]);
    expect(isContactOptedOut({ phoneNormalized: "5541999990001", optOutPhones: optOutSet })).toBe(true);
    expect(isContactOptedOut({ tags: "vip, opt-out" })).toBe(true);
    expect(isContactOptedOut({ observations: "Cliente pediu nao perturbe" })).toBe(true);
    expect(isContactOptedOut({ lifecycleState: "archived" })).toBe(true);
    expect(isContactOptedOut({ clientStatus: "cancelado" })).toBe(true);
    expect(
      isContactOptedOut({
        tags: "vip",
        observations: "Gosta de promoções",
        lifecycleState: "active",
        clientStatus: "ativo",
        phoneNormalized: "5541999990002",
        optOutPhones: optOutSet,
      })
    ).toBe(false);
  });

  it("previewCampaignAudience filtra Vendas, aplica deduplicação, opt-out, sem telefone e cooldown com paginação", async () => {
    const mockPool = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM erp_sale_orders")) {
          return [[
            {
              crmClientId: "cli-1",
              sourceRecordId: "sale-1",
              contactName: "Ana Paula",
              rawPhone: "(41) 99888-1111",
              lastService: "Combo Família",
              activityDate: "2026-11-05T15:00:00.000Z",
              valueCents: 12900,
              stageOrStatus: "completed",
              tags: "",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
            {
              crmClientId: "cli-1-dup",
              sourceRecordId: "sale-1b",
              contactName: "Ana Paula Duplicada",
              rawPhone: "5541998881111",
              lastService: "Combo Família",
              activityDate: "2026-11-01T15:00:00.000Z",
              valueCents: 9900,
              stageOrStatus: "completed",
              tags: "",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
            {
              crmClientId: "cli-no-phone",
              sourceRecordId: "sale-2",
              contactName: "Sem Telefone",
              rawPhone: "",
              lastService: "Item X",
              activityDate: "2026-11-05T15:00:00.000Z",
              valueCents: 5000,
              stageOrStatus: "completed",
              tags: "",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
            {
              crmClientId: "cli-optout",
              sourceRecordId: "sale-3",
              contactName: "Carlos OptOut",
              rawPhone: "41997772222",
              lastService: "Item Y",
              activityDate: "2026-11-05T15:00:00.000Z",
              valueCents: 8000,
              stageOrStatus: "completed",
              tags: "opt-out",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
            {
              crmClientId: "cli-cooldown",
              sourceRecordId: "sale-4",
              contactName: "Bruno Cooldown",
              rawPhone: "41996663333",
              lastService: "Item Z",
              activityDate: "2026-11-05T15:00:00.000Z",
              valueCents: 11000,
              stageOrStatus: "completed",
              tags: "",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
          ]];
        }
        if (sql.includes("FROM megadesk_crm_campaign_opt_outs")) {
          return [[]];
        }
        if (sql.includes("FROM megadesk_crm_campaign_recipients")) {
          return [[{ phone_normalized: "5541996663333" }]];
        }
        return [[]];
      }),
    };

    const preview = await previewCampaignAudience(
      "tenant-demo",
      {
        source: "sales",
        period: "30d_plus",
        cooldownDays: 15,
        excludeOptOut: true,
        page: 1,
        pageSize: 10,
      },
      mockPool,
      new Date("2026-12-27T18:00:00.000Z")
    );

    expect(preview.summary).toEqual({
      totalMatched: 5,
      validCount: 1,
      excludedNoPhone: 1,
      excludedDuplicate: 1,
      excludedOptOut: 1,
      excludedCooldown: 1,
    });
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0]).toMatchObject({
      name: "Ana Paula",
      phoneNormalized: "5541998881111",
      lastService: "Combo Família",
      lastPurchaseDate: "05/11/2026",
    });
  });

  it("buildSafeRecipientSchedule respeita janela comercial, intervalo mínimo/máximo e teto diário", () => {
    // Segunda-feira 28/12/2026 às 10:00 BRT (13:00 UTC)
    const startAt = new Date("2026-12-28T13:00:00.000Z");
    const slots = buildSafeRecipientSchedule(4, {
      startAt,
      windowStart: "08:30",
      windowEnd: "18:30",
      allowSaturday: false,
      minIntervalSeconds: 60,
      maxIntervalSeconds: 60,
      dailyLimit: 2,
      randomFn: () => 0,
    });

    expect(slots).toHaveLength(4);
    expect(slots[1].getTime() - slots[0].getTime()).toBe(60_000);
    // 3º envio deve rolar para o próximo dia útil (terça-feira) devido ao dailyLimit=2
    expect(slots[2].toISOString().slice(0, 10)).toBe("2026-12-29");
    expect(slots[3].getTime() - slots[2].getTime()).toBe(60_000);
  });

  it("permite disparos em domingo/fim de semana quando allowWeekends=true e envio imediato à noite quando ignoreBusinessWindow=true", () => {
    // Domingo 27/12/2026 às 18:44 BRT (21:44 UTC)
    const sundayEvening = new Date("2026-12-27T21:44:00.000Z");

    // Com allowWeekends=false (seg-sex), domingo fica fora da janela e rola para segunda 08:30 BRT (11:30 UTC)
    expect(
      isWithinCampaignWindow(sundayEvening, {
        windowStart: "08:30",
        windowEnd: "18:48",
        allowWeekends: false,
        ignoreBusinessWindow: false,
      })
    ).toBe(false);

    // Com allowWeekends=true dentro de 08:30-18:48 BRT, domingo 18:44 BRT está DENTRO da janela!
    expect(
      isWithinCampaignWindow(sundayEvening, {
        windowStart: "08:30",
        windowEnd: "18:48",
        allowWeekends: true,
        ignoreBusinessWindow: false,
      })
    ).toBe(true);

    const sundaySlot = buildSafeRecipientSchedule(1, {
      startAt: sundayEvening,
      windowStart: "08:30",
      windowEnd: "18:48",
      allowSaturday: true,
      allowWeekends: true,
      ignoreBusinessWindow: false,
      minIntervalSeconds: 45,
      maxIntervalSeconds: 45,
      dailyLimit: 100,
      randomFn: () => 0,
    });
    expect(sundaySlot[0].toISOString()).toBe(sundayEvening.toISOString());

    // Mesmo às 23:20 BRT (02:20 UTC), com ignoreBusinessWindow=true dispara imediatamente
    const lateNight = new Date("2026-12-28T02:20:00.000Z");
    expect(
      isWithinCampaignWindow(lateNight, {
        windowStart: "08:30",
        windowEnd: "18:30",
        allowWeekends: false,
        ignoreBusinessWindow: true,
      })
    ).toBe(true);
    const immediateSlot = buildSafeRecipientSchedule(1, {
      startAt: lateNight,
      windowStart: "08:30",
      windowEnd: "18:30",
      allowSaturday: false,
      allowWeekends: false,
      ignoreBusinessWindow: true,
      minIntervalSeconds: 45,
      maxIntervalSeconds: 45,
      dailyLimit: 100,
      randomFn: () => 0,
    });
    expect(immediateSlot[0].toISOString()).toBe(lateNight.toISOString());
  });

  it("cria, edita, pausa e retoma campanha com isolamento estrito por client_id sem disparar mensagens reais", async () => {
    const campaigns = new Map<number, any>();
    const recipients: any[] = [];
    let nextId = 1;

    const mockPool = {
      execute: vi.fn(async (sql: string, params: any[] = []) => {
        const q = sql.replace(/\s+/g, " ").trim();
        if (q.startsWith("CREATE TABLE")) return [[]];
        if (q.startsWith("INSERT INTO megadesk_crm_campaigns")) {
          const id = nextId++;
          const row = {
            id,
            public_id: params[0],
            client_id: params[1],
            name: params[2],
            objective: params[3],
            status: "draft",
            source: params[4],
            filters_json: params[5],
            message_template: params[6],
            media_url: params[7],
            media_mime_type: params[8],
            media_file_name: params[9],
            schedule_mode: params[10],
            scheduled_for: params[11],
            window_start: params[12],
            window_end: params[13],
            allow_saturday: params[14],
            min_interval_seconds: params[15],
            max_interval_seconds: params[16],
            daily_limit: params[17],
            total_recipients: 0,
            sent_count: 0,
            failed_count: 0,
            replied_count: 0,
            skipped_count: 0,
            created_by: params[18],
            updated_by: params[19],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          campaigns.set(id, row);
          return [{ insertId: id }];
        }
        if (q.startsWith("SELECT * FROM megadesk_crm_campaigns WHERE client_id = ?")) {
          const clientId = params[0];
          const found = [...campaigns.values()].filter((c) => {
            if (c.client_id !== clientId) return false;
            if (params.length === 3) return c.id === params[1] || c.public_id === params[2];
            if (params.length === 2) return c.public_id === params[1];
            return true;
          });
          return [found];
        }
        if (q.includes("FROM megadesk_domain_chamados")) {
          return [[
            {
              crmClientId: "cli-t1",
              sourceRecordId: "ch-1",
              contactName: "Joana Ticket",
              rawPhone: "41991112222",
              lastService: "Suporte Técnico",
              activityDate: "2026-11-10T10:00:00.000Z",
              valueCents: 0,
              stageOrStatus: "closed",
              tags: "",
              observations: "",
              lifecycleState: "active",
              clientStatus: "ativo",
            },
          ]];
        }
        if (q.includes("FROM megadesk_crm_campaign_opt_outs")) return [[]];
        if (q.includes("SELECT DISTINCT phone_normalized FROM megadesk_crm_campaign_recipients")) return [[]];
        if (q.startsWith("DELETE FROM megadesk_crm_campaign_recipients")) return [{ affectedRows: 0 }];
        if (q.startsWith("INSERT INTO megadesk_crm_campaign_recipients")) {
          recipients.push({
            id: recipients.length + 1,
            campaign_id: params[0],
            client_id: params[1],
            crm_client_id: params[2],
            contact_name: params[3],
            phone_normalized: params[4],
            source_record_id: params[5],
            last_service_label: params[6],
            last_purchase_date: params[7],
            rendered_message: params[8],
            status: "pending",
            scheduled_for: params[9],
          });
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("SELECT COUNT(*) AS total FROM megadesk_crm_campaign_recipients")) {
          const total = recipients.filter(
            (r) => r.client_id === params[0] && r.campaign_id === params[1] && r.status === "pending"
          ).length;
          return [[{ total }]];
        }
        if (q.startsWith("SELECT id FROM megadesk_crm_campaign_recipients")) {
          const rows = recipients.filter(
            (r) => r.client_id === params[0] && r.campaign_id === params[1] && r.status === "pending"
          );
          return [rows];
        }
        if (q.startsWith("SELECT id, crm_client_id, contact_name")) {
          const rows = recipients.filter(
            (r) => r.client_id === params[0] && r.campaign_id === params[1]
          );
          return [rows];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaign_recipients SET scheduled_for = ?")) {
          const rec = recipients.find((r) => r.client_id === params[1] && r.id === params[2]);
          if (rec) rec.scheduled_for = params[0];
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaigns SET status = 'paused'")) {
          const row = campaigns.get(params[2]);
          if (row && row.client_id === params[1]) row.status = "paused";
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaigns SET status = 'running'")) {
          const row = campaigns.get(params[params.length - 1]);
          if (row) row.status = "running";
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaigns SET status = ?, total_recipients = ?")) {
          const row = campaigns.get(params[params.length - 1]);
          const cid = params[params.length - 2];
          if (row && row.client_id === cid) {
            row.status = params[0];
            row.total_recipients = params[1];
            row.scheduled_for = params[2];
          }
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaigns SET name = ?")) {
          const row = campaigns.get(params[18]);
          if (row && row.client_id === params[17]) {
            row.name = params[0];
            row.message_template = params[4];
          }
          return [{ affectedRows: 1 }];
        }
        return [[]];
      }),
    };

    // 1. Cria rascunho
    const created = await createCampaign(
      "tenant-a",
      "admin@a.com",
      {
        name: "Reativação Tickets",
        objective: "reactivation",
        filter: { source: "tickets", period: "30d_plus", cooldownDays: 15, excludeOptOut: true },
        messageTemplate: "Oi {nome}, tudo bem após {ultimo_servico}?",
        scheduleMode: "now",
        windowStart: "08:30",
        windowEnd: "18:30",
        allowSaturday: false,
        minIntervalSeconds: 45,
        maxIntervalSeconds: 90,
        dailyLimit: 50,
        launch: false,
      },
      mockPool
    );
    expect(created.status).toBe("draft");
    expect(created.name).toBe("Reativação Tickets");

    // Isolamento: tenant-b não pode pausar campanha do tenant-a
    const crossTenant = await pauseCampaign("tenant-b", created.publicId, "evil@b.com", mockPool);
    expect(crossTenant).toBeNull();

    // 2. Edita e inicia (launch: true)
    const launched = await updateCampaign(
      "tenant-a",
      created.publicId,
      "admin@a.com",
      {
        name: "Reativação Tickets v2",
        objective: "reactivation",
        filter: { source: "tickets", period: "30d_plus", cooldownDays: 15, excludeOptOut: true },
        messageTemplate: "Oi {nome}, novidade especial depois de {ultimo_servico}!",
        scheduleMode: "now",
        windowStart: "08:30",
        windowEnd: "18:30",
        allowSaturday: false,
        minIntervalSeconds: 45,
        maxIntervalSeconds: 90,
        dailyLimit: 50,
        launch: true,
      },
      mockPool
    );
    expect(launched?.status).toBe("running");
    expect(launched?.metrics.totalRecipients).toBe(1);
    expect(launched?.recipients[0]?.renderedMessage).toBe(
      "Oi Joana, novidade especial depois de Suporte Técnico!"
    );

    // 3. Pausa
    const paused = await pauseCampaign("tenant-a", created.publicId, "admin@a.com", mockPool);
    expect(paused?.status).toBe("paused");

    // 4. Retoma
    const resumed = await resumeCampaign("tenant-a", created.publicId, "admin@a.com", mockPool);
    expect(resumed?.status).toBe("running");
  });

  it("rotas HTTP /api/campaigns validam sessão operacional (401), permissão crm.campanhas (403) e autorizam acesso válido (200)", async () => {
    const app = express();
    app.use(express.json());

    let mockSession: any = null;
    let mockAllowed = true;

    registerCampaignRoutes(app, {
      sessionResolver: async () => mockSession,
      accessChecker: async () => mockAllowed,
      list: async (clientId) => [
        {
          id: 1,
          publicId: "pub-1",
          clientId,
          name: "Campanha Teste",
          objective: "reactivation",
          status: "draft",
          source: "sales",
          filter: { source: "sales", period: "30d_plus", cooldownDays: 15, excludeOptOut: true, allowWeekends: true, ignoreBusinessWindow: false },
          messageTemplate: "Oi {nome}",
          mediaUrl: null,
          mediaMimeType: null,
          mediaFileName: null,
          scheduleMode: "scheduled",
          scheduledFor: null,
          windowStart: "08:30",
          windowEnd: "18:30",
          allowSaturday: false,
          allowWeekends: true,
          ignoreBusinessWindow: false,
          minIntervalSeconds: 45,
          maxIntervalSeconds: 90,
          dailyLimit: 100,
          metrics: { totalRecipients: 0, sent: 0, failed: 0, replied: 0, skipped: 0, pending: 0 },
          createdBy: "admin@a.com",
          startedAt: null,
          pausedAt: null,
          completedAt: null,
          createdAt: "2026-12-27T18:00:00.000Z",
          updatedAt: "2026-12-27T18:00:00.000Z",
        },
      ],
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1) Sem sessão -> 401
      const r401 = await fetch(`${base}/api/campaigns`);
      expect(r401.status).toBe(401);

      // 2) Sessão válida, mas módulo crm.campanhas bloqueado -> 403
      mockSession = {
        sessionId: "sess-1",
        userId: "u-1",
        tenantId: "tenant-a",
        role: "admin",
        permissions: ["crm.clientes"],
        userEmail: "admin@a.com",
      };
      mockAllowed = false;
      const r403 = await fetch(`${base}/api/campaigns`);
      expect(r403.status).toBe(403);

      // 3) Sessão válida + crm.campanhas liberado -> 200
      mockAllowed = true;
      const r200 = await fetch(`${base}/api/campaigns`);
      expect(r200.status).toBe(200);
      const body = await r200.json();
      expect(body.items).toHaveLength(1);
      expect(body.items[0].clientId).toBe("tenant-a");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("suporta origem clients (Clientes cadastrados), busca por nome/telefone e envio restrito aos selecionados", async () => {
    const clientRows = [
      {
        crmClientId: "cli-10",
        sourceRecordId: "cli-10",
        contactName: "José Henrique",
        rawPhone: "(41) 99100-0001",
        lastService: "Padaria Central",
        activityDate: "2026-12-20T12:00:00.000Z",
        valueCents: 0,
        stageOrStatus: "ativo",
        tags: "",
        observations: "",
        lifecycleState: "active",
        clientStatus: "ativo",
      },
      {
        crmClientId: "cli-11",
        sourceRecordId: "cli-11",
        contactName: "Mariana Souza",
        rawPhone: "(41) 99200-0002",
        lastService: "Studio MS",
        activityDate: "2026-12-19T12:00:00.000Z",
        valueCents: 0,
        stageOrStatus: "ativo",
        tags: "",
        observations: "",
        lifecycleState: "active",
        clientStatus: "ativo",
      },
      {
        crmClientId: "cli-12",
        sourceRecordId: "cli-12",
        contactName: "Pedro OptOut",
        rawPhone: "(41) 99300-0003",
        lastService: "Loja Sul",
        activityDate: "2026-12-18T12:00:00.000Z",
        valueCents: 0,
        stageOrStatus: "ativo",
        tags: "opt-out",
        observations: "",
        lifecycleState: "active",
        clientStatus: "ativo",
      },
    ];

    const campaigns = new Map<number, any>();
    const insertedRecipients: any[] = [];
    let nextId = 1;

    const mockPool = {
      execute: vi.fn(async (sql: string, params: any[] = []) => {
        const q = sql.replace(/\s+/g, " ").trim();
        if (q.startsWith("CREATE TABLE") || q.startsWith("ALTER TABLE")) return [[]];
        if (q.includes("FROM megadesk_crm_clients c")) return [clientRows];
        if (q.includes("FROM megadesk_crm_campaign_opt_outs")) return [[]];
        if (q.includes("SELECT DISTINCT phone_normalized FROM megadesk_crm_campaign_recipients")) return [[]];
        if (q.startsWith("INSERT INTO megadesk_crm_campaigns")) {
          const id = nextId++;
          campaigns.set(id, {
            id,
            public_id: params[0],
            client_id: params[1],
            name: params[2],
            objective: params[3],
            status: "draft",
            source: params[4],
            filters_json: params[5],
            message_template: params[6],
            media_url: params[7],
            media_mime_type: params[8],
            media_file_name: params[9],
            schedule_mode: params[10],
            scheduled_for: params[11],
            window_start: params[12],
            window_end: params[13],
            allow_saturday: params[14],
            min_interval_seconds: params[15],
            max_interval_seconds: params[16],
            daily_limit: params[17],
            total_recipients: 0,
            sent_count: 0,
            failed_count: 0,
            replied_count: 0,
            skipped_count: 0,
            created_by: params[18],
            updated_by: params[19],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
          return [{ insertId: id }];
        }
        if (q.startsWith("DELETE FROM megadesk_crm_campaign_recipients")) return [{ affectedRows: 0 }];
        if (q.startsWith("INSERT INTO megadesk_crm_campaign_recipients")) {
          insertedRecipients.push({
            id: insertedRecipients.length + 1,
            campaign_id: params[0],
            client_id: params[1],
            crm_client_id: params[2],
            contact_name: params[3],
            phone_normalized: params[4],
            rendered_message: params[8],
            status: "pending",
          });
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("UPDATE megadesk_crm_campaigns SET status = ?, total_recipients = ?")) {
          const row = campaigns.get(params[5]);
          if (row) {
            row.status = params[0];
            row.total_recipients = params[1];
          }
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith("SELECT * FROM megadesk_crm_campaigns WHERE client_id = ?")) {
          return [[...campaigns.values()].filter((c) => c.client_id === params[0] && c.public_id === params[1])];
        }
        if (q.startsWith("SELECT id, crm_client_id, contact_name")) {
          return [insertedRecipients.filter((r) => r.campaign_id === params[1])];
        }
        return [[]];
      }),
    };

    // 1. Prévia por busca de nome sem acento ("jose") encontra somente José
    const byName = await previewCampaignAudience(
      "tenant-x",
      { source: "clients", period: "all", search: "jose", cooldownDays: 0, excludeOptOut: true, page: 1, pageSize: 15 },
      mockPool
    );
    expect(byName.summary.validCount).toBe(1);
    expect(byName.items[0].name).toBe("José Henrique");

    // 2. Prévia por busca de telefone ("99200") encontra somente Mariana
    const byPhone = await previewCampaignAudience(
      "tenant-x",
      { source: "clients", period: "all", search: "99200", cooldownDays: 0, excludeOptOut: true, page: 1, pageSize: 15 },
      mockPool
    );
    expect(byPhone.summary.validCount).toBe(1);
    expect(byPhone.items[0].phoneNormalized).toBe("5541992000002");

    // 3. Seleção individual: escolher apenas Mariana (ignorando José e bloqueando Pedro OptOut mesmo se informado)
    const filtered = filterSelectedAudienceContacts(
      [
        { crmClientId: "cli-10", sourceRecordId: "cli-10", name: "José Henrique", phone: "41991000001", phoneNormalized: "5541991000001", source: "clients", lastService: "Padaria", lastPurchaseDate: null, valueCents: 0, stageOrStatus: "ativo" },
        { crmClientId: "cli-11", sourceRecordId: "cli-11", name: "Mariana Souza", phone: "41992000002", phoneNormalized: "5541992000002", source: "clients", lastService: "Studio", lastPurchaseDate: null, valueCents: 0, stageOrStatus: "ativo" },
      ],
      ["(41) 99200-0002", "5541993000003"]
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].phoneNormalized).toBe("5541992000002");
    expect(matchesAudienceSearch(filtered[0], "mariana")).toBe(true);

    // 4. Lançamento com selectedPhones envia SOMENTE para o contato selecionado
    const created = await createCampaign(
      "tenant-x",
      "admin@x.com",
      {
        name: "Oferta VIP Selecionada",
        objective: "custom_segment",
        filter: {
          source: "clients",
          period: "all",
          cooldownDays: 0,
          excludeOptOut: true,
          selectedPhones: ["5541992000002"],
        },
        messageTemplate: "Oi {nome}, condição exclusiva para você!",
        scheduleMode: "now",
        windowStart: "08:30",
        windowEnd: "18:30",
        allowSaturday: false,
        minIntervalSeconds: 45,
        maxIntervalSeconds: 90,
        dailyLimit: 50,
        launch: true,
      },
      mockPool
    );
    expect(created.status).toBe("running");
    expect(created.metrics.totalRecipients).toBe(1);
    expect(created.recipients).toHaveLength(1);
    expect(created.recipients[0].phoneNormalized).toBe("5541992000002");

    // 5. Lançamento com selectedPhones vazio bloqueia envio acidental em massa
    await expect(
      createCampaign(
        "tenant-x",
        "admin@x.com",
        {
          name: "Sem Selecionados",
          objective: "custom_segment",
          filter: {
            source: "clients",
            period: "all",
            cooldownDays: 0,
            excludeOptOut: true,
            selectedPhones: [],
          },
          messageTemplate: "Oi {nome}, teste!",
          scheduleMode: "now",
          windowStart: "08:30",
          windowEnd: "18:30",
          allowSaturday: false,
          minIntervalSeconds: 45,
          maxIntervalSeconds: 90,
          dailyLimit: 50,
          launch: true,
        },
        mockPool
      )
    ).rejects.toThrow(/Selecione ao menos 1 contato/);
  });
});

