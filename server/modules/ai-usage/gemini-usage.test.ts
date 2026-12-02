import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "../../db";
import * as botRuntime from "../bot/bot-runtime";
import { getClientGeminiConfig, getClientIAStatus } from "../../gemini-client";
import { resolveGeminiApiKey } from "../assistant/assistant-threads.router";
import { processQuickVoiceRequest } from "../../routes/voice-shortcut";
import { processCognitiveBotMessage } from "../bot/bot-gemini-engine";
import { generateAIResponse } from "../../_core/gemini";
import { hermesService } from "../admin/hermes/service";
import {
  extractAiTokens,
  getAdminTokenUsageHistory,
  getAdminTokenUsageSummary,
  getAiTokenUsageSummary,
  recordGeminiUsage,
  resetAiUsageTableEnsuredState,
} from "./ai-usage.service";
import { calculateGeminiCost, getUsdToBrlRate } from "./gemini-pricing";

interface FakeUsageRow {
  id: string;
  request_id: string | null;
  tenant_id: string;
  user_id: string | null;
  user_email: string | null;
  feature_source: string;
  activity_type: string;
  model: string;
  conversation_id: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  candidates_tokens: number;
  thinking_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_brl: number;
  function_calls_count: number;
  created_at: Date;
}

function createFakeUsagePool(clients: Array<{ client_id: string; company: string; created_at?: Date }> = []) {
  const rows: FakeUsageRow[] = [];

  const matchesTenant = (rowTenantId: string, tenantFilter: string[]) =>
    tenantFilter.length === 0 || tenantFilter.includes(rowTenantId);

  return {
    rows,
    async execute(sql: string, params: any[] = []): Promise<[any[], any[]]> {
      const q = sql.replace(/\s+/g, " ").trim();

      if (
        q.startsWith("CREATE TABLE") ||
        q.startsWith("ALTER TABLE") ||
        q.startsWith("UPDATE ") ||
        q.startsWith("DELETE dup") ||
        q.startsWith("INSERT IGNORE INTO `megadesk_ai_usage_logs`")
      ) {
        return [[], []];
      }

      if (q.includes("INSERT INTO megadesk_ai_usage_logs")) {
        const [
          id,
          tenantId,
          userId,
          featureSource,
          conversationId,
          promptTokens,
          completionTokens,
          totalTokens,
          requestId,
          userEmail,
          activityType,
          model,
          candidatesTokens,
          thinkingTokens,
          cachedTokens,
          costUsd,
          costBrl,
          functionCallsCount,
        ] = params;

        // Deduplicação atômica por request_id (simula UNIQUE KEY + ON DUPLICATE KEY UPDATE id = id)
        if (requestId && rows.some((r) => r.request_id === requestId)) {
          return [[{ affectedRows: 0 }] as any, []];
        }

        rows.push({
          id,
          request_id: requestId,
          tenant_id: tenantId,
          user_id: userId,
          user_email: userEmail,
          feature_source: featureSource,
          activity_type: activityType,
          model,
          conversation_id: conversationId,
          prompt_tokens: Number(promptTokens),
          completion_tokens: Number(completionTokens),
          candidates_tokens: Number(candidatesTokens),
          thinking_tokens: Number(thinkingTokens),
          cached_tokens: Number(cachedTokens),
          total_tokens: Number(totalTokens),
          cost_usd: Number(costUsd),
          cost_brl: Number(costBrl),
          function_calls_count: Number(functionCallsCount),
          created_at: new Date(),
        });
        return [[{ affectedRows: 1 }] as any, []];
      }

      if (q.includes("FROM megadesk_domain_clients") && q.includes("ai_monthly_token_limit")) {
        const matched = clients.find((c) => params.includes(c.client_id));
        if (!matched) return [[], []];
        return [
          [
            {
              client_id: matched.client_id,
              internal_id: matched.client_id,
              ai_monthly_token_limit: 1_000_000,
              ai_cycle_renewal_date: null,
              created_at: matched.created_at ?? new Date(2026, 0, 1),
            },
          ],
          [],
        ];
      }

      if (q.includes("SELECT client_id, internal_id, company FROM megadesk_domain_clients")) {
        return [
          clients.map((c) => ({ client_id: c.client_id, internal_id: c.client_id, company: c.company })),
          [],
        ];
      }

      if (q.includes("FROM megadesk_domain_client_users")) {
        return [
          [
            { user_id: "u-ana", name: "Ana Operadora", email: "ana@empresa.com" },
          ],
          [],
        ];
      }

      if (q.includes("FROM megadesk_ai_usage_logs")) {
        const hasTenantFilter = q.includes("tenant_id IN (");
        let tenantFilter: string[] = [];
        let sinceDate = new Date(0);
        let untilDate = new Date(8640000000000000);

        if (q.includes("created_at >= ? AND created_at <= ?")) {
          if (hasTenantFilter) {
            tenantFilter = params.slice(0, params.length - 2);
          }
          sinceDate = new Date(params[params.length - 2]);
          untilDate = new Date(params[params.length - 1]);
        } else if (hasTenantFilter) {
          tenantFilter = params;
        }

        const filtered = rows.filter(
          (r) =>
            matchesTenant(r.tenant_id, tenantFilter) &&
            r.created_at.getTime() >= sinceDate.getTime() &&
            r.created_at.getTime() <= untilDate.getTime()
        );

        if (q.includes("as total_used")) {
          const sum = (fn: (r: FakeUsageRow) => number) => filtered.reduce((acc, r) => acc + fn(r), 0);
          return [
            [
              {
                total_used: sum((r) => r.total_tokens),
                prompt_tokens: sum((r) => r.prompt_tokens),
                candidates_tokens: sum((r) => r.candidates_tokens),
                thinking_tokens: sum((r) => r.thinking_tokens),
                cached_tokens: sum((r) => r.cached_tokens),
                cost_usd: Number(sum((r) => r.cost_usd).toFixed(6)),
                cost_brl: Number(sum((r) => r.cost_brl).toFixed(4)),
                total_calls: filtered.length,
              },
            ],
            [],
          ];
        }

        if (q.includes("GROUP BY feature_source")) {
          const map = new Map<string, FakeUsageRow[]>();
          for (const r of filtered) {
            const arr = map.get(r.feature_source) ?? [];
            arr.push(r);
            map.set(r.feature_source, arr);
          }
          return [
            Array.from(map.entries()).map(([feature_source, list]) => ({
              feature_source,
              tokens: list.reduce((a, r) => a + r.total_tokens, 0),
              prompt_tokens: list.reduce((a, r) => a + r.prompt_tokens, 0),
              candidates_tokens: list.reduce((a, r) => a + r.candidates_tokens, 0),
              thinking_tokens: list.reduce((a, r) => a + r.thinking_tokens, 0),
              cost_usd: list.reduce((a, r) => a + r.cost_usd, 0),
              cost_brl: list.reduce((a, r) => a + r.cost_brl, 0),
              calls: list.length,
            })),
            [],
          ];
        }

        if (q.includes("GROUP BY user_id")) {
          const map = new Map<string | null, FakeUsageRow[]>();
          for (const r of filtered) {
            const arr = map.get(r.user_id) ?? [];
            arr.push(r);
            map.set(r.user_id, arr);
          }
          return [
            Array.from(map.entries()).map(([user_id, list]) => ({
              user_id,
              tokens: list.reduce((a, r) => a + r.total_tokens, 0),
              prompt_tokens: list.reduce((a, r) => a + r.prompt_tokens, 0),
              candidates_tokens: list.reduce((a, r) => a + r.candidates_tokens, 0),
              thinking_tokens: list.reduce((a, r) => a + r.thinking_tokens, 0),
              cost_usd: list.reduce((a, r) => a + r.cost_usd, 0),
              cost_brl: list.reduce((a, r) => a + r.cost_brl, 0),
              calls: list.length,
            })),
            [],
          ];
        }

        if (q.includes("SELECT COUNT(*) as total")) {
          return [[{ total: filtered.length }], []];
        }

        const sorted = [...filtered].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
        return [sorted, []];
      }

      return [[], []];
    },
  };
}

describe("Gemini Token Telemetry Unification (MegaAdmin + MegaDesk)", () => {
  beforeEach(() => {
    resetAiUsageTableEnsuredState();
  });

  it("deduplica chamadas idênticas pelo mesmo request_id (contabiliza apenas 1 vez)", async () => {
    const pool = createFakeUsagePool([{ client_id: "cliente-1", company: "Pizzaria Central" }]);

    const payload = {
      requestId: "req-gemini-001",
      clientId: "cliente-1",
      userId: "u-ana",
      userEmail: "ana@empresa.com",
      activityType: "assistente_ia" as const,
      model: "gemini-2.5-flash",
      promptTokens: 1000,
      candidatesTokens: 400,
      thinkingTokens: 200,
      totalTokens: 1600,
    };

    await recordGeminiUsage(payload, pool);
    await recordGeminiUsage(payload, pool);

    expect(pool.rows).toHaveLength(1);
    expect(pool.rows[0]?.total_tokens).toBe(1600);
    expect(pool.rows[0]?.thinking_tokens).toBe(200);
  });

  it("calcula total_tokens e cost_usd/cost_brl incluindo prompt, candidates e thinking_tokens", () => {
    const rate = getUsdToBrlRate(5.8);
    expect(rate).toBe(5.8);

    // gemini-2.5-flash: $0.30/1M input, $2.50/1M output, $2.50/1M thinking
    const cost = calculateGeminiCost({
      model: "gemini-2.5-flash",
      promptTokens: 1_000_000,
      candidatesTokens: 500_000,
      thinkingTokens: 500_000,
      cachedTokens: 0,
      usdToBrlRate: 5.8,
    });

    // input=$0.30 + output=$1.25 + thinking=$1.25 => $2.80 USD => R$ 16.24 BRL
    expect(cost.costUsd).toBe(2.8);
    expect(cost.costBrl).toBe(16.24);

    // Extração a partir do formato Vercel AI SDK v7 (@ai-sdk/google) sem contar thinking duas vezes
    const sdkUsage = extractAiTokens({
      inputTokens: 1200,
      outputTokens: 700, // text (500) + reasoning (200)
      totalTokens: 1900,
      inputTokenDetails: { cacheReadTokens: 300 },
      outputTokenDetails: { textTokens: 500, reasoningTokens: 200 },
      raw: {
        promptTokenCount: 1200,
        candidatesTokenCount: 500,
        thoughtsTokenCount: 200,
        cachedContentTokenCount: 300,
        totalTokenCount: 1900,
      },
    });

    expect(sdkUsage.promptTokens).toBe(1200);
    expect(sdkUsage.candidatesTokens).toBe(500);
    expect(sdkUsage.thinkingTokens).toBe(200);
    expect(sdkUsage.cachedTokens).toBe(300);
    expect(sdkUsage.totalTokens).toBe(1900);
  });

  it("mantém consistência 100% exata entre MegaAdmin, MegaDesk e a soma por atividade sem duplicar operador autônomo", async () => {
    const pool = createFakeUsagePool([
      { client_id: "cliente-rest", company: "Restaurante Sabor", created_at: new Date(2026, 0, 1) },
    ]);

    // 1. Assistente IA por usuário logado
    await recordGeminiUsage(
      {
        requestId: "req-1",
        clientId: "cliente-rest",
        userId: "u-ana",
        userEmail: "ana@empresa.com",
        activityType: "assistente_ia",
        model: "gemini-3.5-flash-lite",
        promptTokens: 2000,
        candidatesTokens: 800,
        thinkingTokens: 274,
      },
      pool
    );

    // 2. Bot WhatsApp autônomo (variações de userId nulos/"bot_system" devem unificar no mesmo operador)
    await recordGeminiUsage(
      {
        requestId: "req-2",
        clientId: "cliente-rest",
        userId: null,
        activityType: "bot_whatsapp",
        model: "gemini-3.5-flash-lite",
        promptTokens: 1500,
        candidatesTokens: 500,
        thinkingTokens: 100,
      },
      pool
    );
    await recordGeminiUsage(
      {
        requestId: "req-3",
        clientId: "cliente-rest",
        userId: "bot_system",
        activityType: "automacoes",
        model: "gemini-3.5-flash-lite",
        promptTokens: 800,
        candidatesTokens: 200,
        thinkingTokens: 0,
      },
      pool
    );

    // 3. Atalho por Voz
    await recordGeminiUsage(
      {
        requestId: "req-4",
        clientId: "cliente-rest",
        userId: "u-ana",
        activityType: "atalho_voz",
        model: "gemini-2.5-flash",
        promptTokens: 600,
        candidatesTokens: 300,
        thinkingTokens: 100,
      },
      pool
    );

    const megaDesk = await getAiTokenUsageSummary("cliente-rest", pool);
    const megaAdmin = await getAdminTokenUsageSummary(
      { clientId: "cliente-rest", period: "current_cycle" },
      pool
    );
    const megaAdminHistory = await getAdminTokenUsageHistory(
      { clientId: "cliente-rest", limit: 20, offset: 0 },
      pool
    );

    // 1) MegaAdmin e MegaDesk batem 100% em tokens e custos
    expect(megaDesk.summary.total_used).toBe(7174);
    expect(megaAdmin.totalTokens).toBe(megaDesk.summary.total_used);
    expect(megaAdmin.promptTokens).toBe(megaDesk.summary.prompt_tokens);
    expect(megaAdmin.candidatesTokens).toBe(megaDesk.summary.candidates_tokens);
    expect(megaAdmin.thinkingTokens).toBe(megaDesk.summary.thinking_tokens);
    expect(megaAdmin.estimatedCostUSD).toBeCloseTo(megaDesk.summary.total_cost_usd, 6);
    expect(megaAdmin.estimatedCostBRL).toBeCloseTo(megaDesk.summary.total_cost_brl, 4);

    // 2) Soma das 4 atividades é idêntica ao Total Consumido
    const sumBySource = megaDesk.by_source.reduce((acc, s) => acc + s.tokens, 0);
    const sumByActivity = megaAdmin.byActivity.reduce((acc, s) => acc + s.tokens, 0);
    expect(sumBySource).toBe(megaDesk.summary.total_used);
    expect(sumByActivity).toBe(megaAdmin.totalTokens);

    // 3) Bot / Automação nunca é duplicado em operadores
    const botOperators = megaDesk.by_operator.filter((op) => op.name === "Bot / Automação");
    expect(botOperators).toHaveLength(1);
    expect(botOperators[0]?.tokens).toBe(3100);
    expect(megaAdmin.topUsers.filter((op) => op.name === "Bot / Automação")).toHaveLength(1);

    // 4) Auditoria recente sem registros duplicados
    expect(megaDesk.recent_activity).toHaveLength(4);
    expect(megaAdminHistory.total).toBe(4);
  });
});

describe("isolamento estrito de chave Gemini por tenant (sem fallback global)", () => {
  const prevEnvKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "AIzaGlobalVpsServerKey_DoNotLeak_123456";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevEnvKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevEnvKey;
    }
  });

  function mockTenantIntegrations(integrationsMap: Record<string, string>) {
    const fakePool: any = {
      execute: vi.fn(async (sql: string, params: any[] = []) => {
        if (sql.includes("FROM megadesk_domain_clients")) {
          const cid = String(params[0] ?? "");
          if (cid in integrationsMap) {
            return [[{ integrations_json: integrationsMap[cid] }], []];
          }
          return [[], []];
        }
        return [[], []];
      }),
    };
    vi.spyOn(dbModule, "getPool").mockReturnValue(fakePool);
    return fakePool;
  }

  it("bloqueia Assistente IA, Atalho de Voz, Bot WhatsApp e generateAIResponse para cliente sem geminiKey mesmo com GEMINI_API_KEY no ambiente", async () => {
    mockTenantIntegrations({
      "tenant-sem-chave": "{}",
    });

    const cfg = await getClientGeminiConfig("tenant-sem-chave");
    expect(cfg.geminiKey).toBeNull();

    const iaStatus = await getClientIAStatus("tenant-sem-chave");
    expect(iaStatus.status).toBe("inativa");
    expect(iaStatus.geminiKey).toBeNull();

    await expect(resolveGeminiApiKey("tenant-sem-chave")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });

    const savedMessages: Array<{ role: string; content: string }> = [];
    const fakeRepo: any = {
      listThreads: vi.fn(async () => [{ id: "thread-1", title: "Operações do Dia" }]),
      saveMessage: vi.fn(async (_t: string, role: string, content: string) => {
        savedMessages.push({ role, content });
        return { id: `m-${savedMessages.length}`, role, content };
      }),
      touchThread: vi.fn(async () => {}),
      getThreadMessages: vi.fn(async () => []),
    };
    const aiSpy = vi.fn();

    const voiceRes = await processQuickVoiceRequest(
      { tenantId: "tenant-sem-chave", userId: "operador@teste.com", text: "Resumo do dia" },
      fakeRepo,
      aiSpy as any
    );
    expect(voiceRes.success).toBe(false);
    expect(voiceRes.error).toBe("MISSING_API_KEY");
    expect(aiSpy).not.toHaveBeenCalled();

    vi.spyOn(botRuntime, "checkBotEligibility").mockResolvedValue({ eligible: true } as any);
    const deliverSpy = vi.spyOn(botRuntime, "deliverBotMessage");
    const botRes = await processCognitiveBotMessage({
      tenantId: "tenant-sem-chave",
      conversationId: "conv-1",
      phone: "5541999990000",
      text: "Oi",
    });
    expect(botRes).toEqual({ replied: false, error: "MISSING_TENANT_GEMINI_KEY" });
    expect(deliverSpy).not.toHaveBeenCalled();

    await expect(
      generateAIResponse(
        [{ role: "user", content: "Qualificar lead" }],
        "Sistema CRM",
        { clientId: "tenant-sem-chave", activityType: "automacoes" }
      )
    ).rejects.toThrow(/Chave de API do Gemini não configurada/i);
  });

  it("permite cliente com integrations.geminiKey própria usando exclusivamente a chave do tenant e mantém Hermes Admin com GEMINI_API_KEY", async () => {
    mockTenantIntegrations({
      "tenant-com-chave": JSON.stringify({ geminiKey: "AIzaTenantOwnKey987654321", geminiQuotaMensal: 50000 }),
    });

    const cfg = await getClientGeminiConfig("tenant-com-chave");
    expect(cfg.geminiKey).toBe("AIzaTenantOwnKey987654321");

    const resolvedKey = await resolveGeminiApiKey("tenant-com-chave");
    expect(resolvedKey).toBe("AIzaTenantOwnKey987654321");
    expect(resolvedKey).not.toBe(process.env.GEMINI_API_KEY);

    const hermesStatus = hermesService.getQuickStats();
    const geminiSvc = hermesStatus.services.find((s) => s.key === "gemini-ai");
    expect(geminiSvc?.status).toBe("online");
  });
});
