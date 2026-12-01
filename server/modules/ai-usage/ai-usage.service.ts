import { randomUUID } from "node:crypto";
import { getPool } from "../../db";
import { calculateGeminiCost, getUsdToBrlRate } from "./gemini-pricing";

export type AiFeatureSource = "whatsapp_bot" | "assistant_chat" | "voice_shortcut" | "automation";
export type AiActivityType = "assistente_ia" | "bot_whatsapp" | "automacoes" | "atalho_voz";
export type AiUsagePeriod = "today" | "week" | "month" | "current_cycle" | "all";

export const OFFICIAL_ACTIVITIES: AiActivityType[] = [
  "assistente_ia",
  "bot_whatsapp",
  "automacoes",
  "atalho_voz",
];

export const ACTIVITY_LABELS: Record<AiActivityType, string> = {
  assistente_ia: "Assistente IA",
  bot_whatsapp: "Bot WhatsApp",
  automacoes: "Automações",
  atalho_voz: "Atalho por Voz",
};

const LEGACY_SOURCE_TO_ACTIVITY: Record<string, AiActivityType> = {
  assistant_chat: "assistente_ia",
  assistente_ia: "assistente_ia",
  whatsapp_bot: "bot_whatsapp",
  bot_whatsapp: "bot_whatsapp",
  automation: "automacoes",
  automacoes: "automacoes",
  voice_shortcut: "atalho_voz",
  atalho_voz: "atalho_voz",
};

const ACTIVITY_TO_LEGACY_SOURCE: Record<AiActivityType, AiFeatureSource> = {
  assistente_ia: "assistant_chat",
  bot_whatsapp: "whatsapp_bot",
  automacoes: "automation",
  atalho_voz: "voice_shortcut",
};

const FEATURE_LABELS: Record<AiFeatureSource, string> = {
  assistant_chat: "Assistente IA",
  whatsapp_bot: "Bot WhatsApp",
  automation: "Automações",
  voice_shortcut: "Atalho por Voz",
};

export function normalizeActivityType(input?: string | null): AiActivityType {
  const clean = String(input || "").trim().toLowerCase();
  return LEGACY_SOURCE_TO_ACTIVITY[clean] ?? "assistente_ia";
}

export function toLegacyFeatureSource(input?: string | null): AiFeatureSource {
  return ACTIVITY_TO_LEGACY_SOURCE[normalizeActivityType(input)];
}

export function normalizeAutonomousUser(
  userId?: string | null,
  userEmail?: string | null
): { userId: string | null; userEmail: string | null } {
  const rawId = userId ? String(userId).trim() : "";
  const rawEmail = userEmail ? String(userEmail).trim() : "";
  const isAutonomous = (val: string) =>
    !val || ["bot_system", "system", "none", "auto", "bot"].includes(val.toLowerCase());

  const cleanId = isAutonomous(rawId) ? null : rawId;
  let cleanEmail = isAutonomous(rawEmail) ? null : rawEmail;

  if (!cleanEmail && cleanId && cleanId.includes("@")) {
    cleanEmail = cleanId;
  }

  return { userId: cleanId, userEmail: cleanEmail };
}

export interface RecordAiUsageInput {
  requestId?: string | null;
  tenantId?: string;
  clientId?: string;
  userId?: string | null;
  userEmail?: string | null;
  featureSource?: AiFeatureSource;
  activityType?: AiActivityType | AiFeatureSource | string;
  model?: string | null;
  conversationId?: string | null;
  promptTokens?: number | null;
  candidatesTokens?: number | null;
  completionTokens?: number | null;
  thinkingTokens?: number | null;
  cachedTokens?: number | null;
  totalTokens?: number | null;
  functionCallsCount?: number | null;
  usage?: unknown;
  promptText?: string | null;
  completionText?: string | null;
  fallbackPromptChars?: number | null;
  fallbackCompletionChars?: number | null;
}

export interface ExtractedAiTokens {
  promptTokens: number;
  candidatesTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export function extractAiTokens(usage: unknown): ExtractedAiTokens {
  const u = (usage || {}) as Record<string, any>;
  const meta = (u.usageMetadata || {}) as Record<string, any>;
  const raw = (u.raw || meta) as Record<string, any>;
  const inputDetails = (u.inputTokenDetails || {}) as Record<string, any>;
  const outputDetails = (u.outputTokenDetails || {}) as Record<string, any>;

  const rawPrompt =
    raw.promptTokenCount != null
      ? Number(raw.promptTokenCount || 0) + Number(raw.toolUsePromptTokenCount || 0)
      : Number(u.promptTokens ?? u.inputTokens ?? u.promptTokenCount ?? meta.promptTokenCount ?? 0);

  const rawThinking = Number(
    raw.thoughtsTokenCount ??
      meta.thoughtsTokenCount ??
      outputDetails.reasoningTokens ??
      u.thinkingTokens ??
      u.reasoningTokens ??
      u.thoughtsTokenCount ??
      0
  );

  const rawCached = Number(
    raw.cachedContentTokenCount ??
      meta.cachedContentTokenCount ??
      inputDetails.cacheReadTokens ??
      u.cachedTokens ??
      u.cachedContentTokenCount ??
      0
  );

  let rawCandidates = 0;
  if (raw.candidatesTokenCount != null) {
    rawCandidates = Number(raw.candidatesTokenCount);
  } else if (outputDetails.textTokens != null) {
    rawCandidates = Number(outputDetails.textTokens);
  } else if (u.candidatesTokens != null || u.candidatesTokenCount != null) {
    rawCandidates = Number(u.candidatesTokens ?? u.candidatesTokenCount ?? 0);
  } else {
    const rawOut = Number(u.completionTokens ?? u.outputTokens ?? 0);
    // No Vercel AI SDK v7 (@ai-sdk/google), outputTokens já inclui reasoningTokens
    rawCandidates =
      outputDetails.reasoningTokens != null && rawOut >= rawThinking
        ? rawOut - rawThinking
        : rawOut;
  }

  const promptTokens = Number.isFinite(rawPrompt) ? Math.max(0, Math.round(rawPrompt)) : 0;
  const candidatesTokens = Number.isFinite(rawCandidates) ? Math.max(0, Math.round(rawCandidates)) : 0;
  const thinkingTokens = Number.isFinite(rawThinking) ? Math.max(0, Math.round(rawThinking)) : 0;
  const cachedTokens = Number.isFinite(rawCached)
    ? Math.min(promptTokens, Math.max(0, Math.round(rawCached)))
    : 0;

  const reportedTotal = Number(u.totalTokens ?? u.totalTokenCount ?? raw.totalTokenCount ?? meta.totalTokenCount ?? 0);
  const partSum = promptTokens + candidatesTokens + thinkingTokens;
  const totalTokens =
    Number.isFinite(reportedTotal) && reportedTotal > 0
      ? Math.max(Math.round(reportedTotal), partSum)
      : partSum;

  return {
    promptTokens,
    candidatesTokens,
    completionTokens: candidatesTokens,
    thinkingTokens,
    cachedTokens,
    totalTokens,
  };
}

export interface AiTokenUsageSummary {
  summary: {
    total_limit: number;
    total_used: number;
    remaining_tokens: number;
    percent_used: number;
    cycle_renewal_date: string;
    days_remaining: number;
    prompt_tokens: number;
    candidates_tokens: number;
    thinking_tokens: number;
    cached_tokens: number;
    total_cost_usd: number;
    total_cost_brl: number;
    total_calls: number;
  };
  by_source: Array<{
    source: AiFeatureSource;
    activityType: AiActivityType;
    label: string;
    tokens: number;
    promptTokens: number;
    candidatesTokens: number;
    thinkingTokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
    percentage: number;
  }>;
  by_operator: Array<{
    userId: string;
    name: string;
    email?: string;
    tokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
    percentage: number;
  }>;
  recent_activity: Array<{
    id: string;
    requestId: string;
    createdAt: string;
    operatorName: string;
    featureSource: AiFeatureSource;
    activityType: AiActivityType;
    featureLabel: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    candidatesTokens: number;
    thinkingTokens: number;
    cachedTokens: number;
    totalTokens: number;
    costUsd: number;
    costBrl: number;
  }>;
}

export interface UnifiedAdminTokenUsageSummary {
  period: AiUsagePeriod;
  clientId: string;
  usdToBrlRate: number;
  totalCalls: number;
  totalTokens: number;
  promptTokens: number;
  candidatesTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  cachedTokens: number;
  functionCalls: number;
  uniqueUsers: number;
  totalConversations: number;
  estimatedCostUSD: number;
  estimatedCostBRL: number;
  byActivity: Array<{
    activityType: AiActivityType;
    label: string;
    tokens: number;
    promptTokens: number;
    candidatesTokens: number;
    thinkingTokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
    percentage: number;
  }>;
  byClient: Array<{
    clientId: string;
    companyName: string;
    tokens: number;
    promptTokens: number;
    candidatesTokens: number;
    thinkingTokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
    percentage: number;
  }>;
  byModel: Array<{
    model: string;
    tokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
  }>;
  dailyUsage: Array<{
    day: string;
    tokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
  }>;
  topUsers: Array<{
    userId: string;
    name: string;
    email: string;
    tokens: number;
    calls: number;
    costUsd: number;
    costBrl: number;
    percentage: number;
  }>;
}

let tableEnsured = false;

export function resetAiUsageTableEnsuredState(): void {
  tableEnsured = false;
}

/**
 * Garante idempotentemente a existência, colunas granulares, índice único de deduplicação
 * (`request_id`) e limpeza de duplicatas legadas na tabela megadesk_ai_usage_logs.
 */
export async function ensureAiUsageLogsTable(poolOverride?: any): Promise<void> {
  if (tableEnsured && !poolOverride) return;
  try {
    const pool = poolOverride || getPool();
    if (!pool) return;

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`megadesk_ai_usage_logs\` (
        \`id\` varchar(100) NOT NULL,
        \`request_id\` varchar(120) NULL,
        \`tenant_id\` varchar(100) NOT NULL,
        \`user_id\` varchar(191) NULL,
        \`user_email\` varchar(191) NULL,
        \`feature_source\` varchar(32) NOT NULL,
        \`activity_type\` varchar(32) NOT NULL DEFAULT 'assistente_ia',
        \`model\` varchar(80) NOT NULL DEFAULT 'gemini-3.5-flash-lite',
        \`conversation_id\` varchar(191) NULL,
        \`prompt_tokens\` int NOT NULL DEFAULT 0,
        \`completion_tokens\` int NOT NULL DEFAULT 0,
        \`candidates_tokens\` int NOT NULL DEFAULT 0,
        \`thinking_tokens\` int NOT NULL DEFAULT 0,
        \`cached_tokens\` int NOT NULL DEFAULT 0,
        \`total_tokens\` int NOT NULL DEFAULT 0,
        \`cost_usd\` decimal(12,6) NOT NULL DEFAULT 0,
        \`cost_brl\` decimal(12,4) NOT NULL DEFAULT 0,
        \`function_calls_count\` int NOT NULL DEFAULT 0,
        \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_ai_usage_request_id\` (\`request_id\`),
        KEY \`idx_ai_usage_tenant_created\` (\`tenant_id\`, \`created_at\`),
        KEY \`idx_ai_usage_tenant_user\` (\`tenant_id\`, \`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const alterStatements = [
      `ALTER TABLE \`megadesk_ai_usage_logs\` MODIFY \`id\` varchar(100) NOT NULL, MODIFY \`tenant_id\` varchar(100) NOT NULL, MODIFY \`user_id\` varchar(191) NULL, MODIFY \`conversation_id\` varchar(191) NULL`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`request_id\` varchar(120) NULL`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`user_email\` varchar(191) NULL`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`activity_type\` varchar(32) NOT NULL DEFAULT 'assistente_ia'`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`model\` varchar(80) NOT NULL DEFAULT 'gemini-3.5-flash-lite'`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`candidates_tokens\` int NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`thinking_tokens\` int NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`cached_tokens\` int NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`cost_usd\` decimal(12,6) NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`cost_brl\` decimal(12,4) NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD COLUMN \`function_calls_count\` int NOT NULL DEFAULT 0`,
      `ALTER TABLE \`megadesk_ai_usage_logs\` ADD UNIQUE KEY \`uq_ai_usage_request_id\` (\`request_id\`)`,
      `ALTER TABLE \`megadesk_domain_clients\` ADD COLUMN \`ai_monthly_token_limit\` int DEFAULT 1000000`,
      `ALTER TABLE \`megadesk_domain_clients\` ADD COLUMN \`ai_cycle_renewal_date\` timestamp NULL`,
    ];

    for (const stmt of alterStatements) {
      try {
        await pool.execute(stmt);
      } catch {
        // Coluna ou índice já existente ou mock simples em teste unitário
      }
    }

    // Backfill seguro + remoção de eventuais cópias espelhadas legadas ('tu-' + left(orig.id, 20))
    try {
      await pool.execute(`
        UPDATE \`megadesk_ai_usage_logs\`
        SET
          \`request_id\` = COALESCE(\`request_id\`, \`id\`),
          \`candidates_tokens\` = CASE WHEN \`candidates_tokens\` = 0 THEN \`completion_tokens\` ELSE \`candidates_tokens\` END,
          \`activity_type\` = CASE
            WHEN \`feature_source\` = 'whatsapp_bot' THEN 'bot_whatsapp'
            WHEN \`feature_source\` = 'automation' THEN 'automacoes'
            WHEN \`feature_source\` = 'voice_shortcut' THEN 'atalho_voz'
            ELSE 'assistente_ia'
          END
        WHERE \`request_id\` IS NULL OR \`candidates_tokens\` = 0
      `);
    } catch {}

    try {
      await pool.execute(`
        DELETE dup FROM \`megadesk_ai_usage_logs\` dup
        INNER JOIN \`megadesk_ai_usage_logs\` orig
          ON dup.\`id\` = CONCAT('tu-', LEFT(orig.\`id\`, 20))
         AND dup.\`id\` <> orig.\`id\`
      `);
    } catch {}

    // Migração única e idempotente de registros exclusivamente legados em megadesk_ia_token_usage
    try {
      await pool.execute(`
        INSERT IGNORE INTO \`megadesk_ai_usage_logs\`
          (\`id\`, \`request_id\`, \`tenant_id\`, \`user_id\`, \`user_email\`, \`feature_source\`, \`activity_type\`, \`model\`, \`conversation_id\`, \`prompt_tokens\`, \`completion_tokens\`, \`candidates_tokens\`, \`thinking_tokens\`, \`cached_tokens\`, \`total_tokens\`, \`function_calls_count\`, \`created_at\`)
        SELECT
          m.\`id\`,
          m.\`id\`,
          m.\`client_id\`,
          NULLIF(m.\`user_email\`, ''),
          NULLIF(m.\`user_email\`, ''),
          'assistant_chat',
          'assistente_ia',
          COALESCE(NULLIF(m.\`model\`, ''), 'gemini-3.5-flash-lite'),
          NULLIF(m.\`conversation_id\`, ''),
          m.\`prompt_tokens\`,
          m.\`completion_tokens\`,
          m.\`completion_tokens\`,
          0,
          0,
          m.\`total_tokens\`,
          COALESCE(m.\`function_calls_count\`, 0),
          FROM_UNIXTIME(m.\`created_at\` / 1000)
        FROM \`megadesk_ia_token_usage\` m
        WHERE m.\`created_at\` > 0
          AND NOT EXISTS (
            SELECT 1 FROM \`megadesk_ai_usage_logs\` l
            WHERE l.\`id\` = m.\`id\`
               OR l.\`request_id\` = m.\`id\`
               OR CONCAT('tu-', LEFT(l.\`id\`, 20)) = m.\`id\`
          )
      `);
    } catch {
      // Tabela de origem pode não existir em outros ambientes
    }

    if (!poolOverride) {
      tableEnsured = true;
    }
  } catch (err) {
    console.warn("[AiUsageService] Aviso ao verificar tabela megadesk_ai_usage_logs:", err);
  }
}

/**
 * Wrapper único oficial para registrar 100% das chamadas ao Gemini em toda a plataforma.
 * Realiza deduplicação idempotente por `request_id`, extrai `thinking_tokens` / `cached_tokens`,
 * e calcula o custo real em USD (6 casas decimais) e BRL (4 casas decimais).
 */
export async function recordGeminiUsage(input: RecordAiUsageInput, poolOverride?: any): Promise<void> {
  const fromUsage = input.usage ? extractAiTokens(input.usage) : null;
  let promptTokens = Math.max(0, Math.round(input.promptTokens ?? fromUsage?.promptTokens ?? 0));
  let candidatesTokens = Math.max(
    0,
    Math.round(input.candidatesTokens ?? input.completionTokens ?? fromUsage?.candidatesTokens ?? 0)
  );
  const thinkingTokens = Math.max(0, Math.round(input.thinkingTokens ?? fromUsage?.thinkingTokens ?? 0));
  const cachedTokens = Math.min(
    promptTokens || Number.MAX_SAFE_INTEGER,
    Math.max(0, Math.round(input.cachedTokens ?? fromUsage?.cachedTokens ?? 0))
  );
  let totalTokens = Math.max(0, Math.round(input.totalTokens ?? fromUsage?.totalTokens ?? 0));

  // Fallback seguro por estimativa (Math.ceil(chars / 4)) APENAS se o provedor não reportou tokens reais
  if (promptTokens === 0 && (input.promptText || input.fallbackPromptChars)) {
    const chars = input.promptText ? input.promptText.length : (input.fallbackPromptChars ?? 0);
    if (chars > 0) {
      promptTokens = Math.max(1, Math.ceil(chars / 4));
    }
  }

  if (candidatesTokens === 0 && (input.completionText || input.fallbackCompletionChars)) {
    const chars = input.completionText ? input.completionText.length : (input.fallbackCompletionChars ?? 0);
    if (chars > 0) {
      candidatesTokens = Math.max(1, Math.ceil(chars / 4));
    }
  }

  const partSum = promptTokens + candidatesTokens + thinkingTokens;
  if (totalTokens === 0 && partSum > 0) {
    totalTokens = partSum;
  } else if (partSum > totalTokens) {
    totalTokens = partSum;
  }

  if (totalTokens <= 0 && partSum <= 0) {
    return;
  }

  const cleanTenantId = String(input.tenantId ?? input.clientId ?? "main").trim() || "main";
  const activityType = normalizeActivityType(input.activityType ?? input.featureSource);
  const legacyFeatureSource = input.featureSource
    ? (String(input.featureSource) in FEATURE_LABELS ? (input.featureSource as AiFeatureSource) : toLegacyFeatureSource(activityType))
    : toLegacyFeatureSource(activityType);
  const { userId: normalizedUserId, userEmail: normalizedUserEmail } = normalizeAutonomousUser(
    input.userId,
    input.userEmail
  );
  const modelName = String(input.model || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const requestId = String(input.requestId || "").trim() || randomUUID();

  const cost = calculateGeminiCost({
    model: modelName,
    promptTokens,
    candidatesTokens,
    thinkingTokens,
    cachedTokens: Math.min(promptTokens, cachedTokens),
  });

  try {
    await ensureAiUsageLogsTable(poolOverride);
    const pool = poolOverride || getPool();
    if (!pool) return;

    const id = randomUUID();

    // Preserva os primeiros 8 parâmetros posicionais para retrocompatibilidade com mocks/testes
    // e deduplica atomicamente pela chave única request_id.
    await pool.execute(
      `INSERT INTO megadesk_ai_usage_logs
        (id, tenant_id, user_id, feature_source, conversation_id, prompt_tokens, completion_tokens, total_tokens,
         request_id, user_email, activity_type, model, candidates_tokens, thinking_tokens, cached_tokens,
         cost_usd, cost_brl, function_calls_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE id = id`,
      [
        id,
        cleanTenantId,
        normalizedUserId,
        legacyFeatureSource,
        input.conversationId || null,
        promptTokens,
        candidatesTokens,
        totalTokens,
        requestId,
        normalizedUserEmail,
        activityType,
        cost.model,
        candidatesTokens,
        thinkingTokens,
        Math.min(promptTokens, cachedTokens),
        cost.costUsd,
        cost.costBrl,
        Math.max(0, Math.round(Number(input.functionCallsCount ?? 0) || 0)),
      ]
    );
  } catch (err) {
    console.error("[AiUsageService] Erro ao registrar log de consumo de IA:", err);
    throw err;
  }
}

/** Alias retrocompatível para o wrapper oficial `recordGeminiUsage`. */
export async function recordAiUsageLog(input: RecordAiUsageInput, poolOverride?: any): Promise<void> {
  return recordGeminiUsage(input, poolOverride);
}

/**
 * Calcula as datas do ciclo mensal (início e término/renovação).
 */
export function calculateMonthlyBillingCycle(
  referenceDate = new Date(),
  billingDay = 1,
  renewalDate?: Date | null
): { cycleStart: Date; cycleEnd: Date; daysRemaining: number } {
  const now = new Date(referenceDate);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDay = now.getDate();

  let cycleStart: Date;
  let cycleEnd: Date;

  if (renewalDate && !isNaN(renewalDate.getTime())) {
    const renTime = renewalDate.getTime();
    if (renTime > now.getTime()) {
      cycleEnd = new Date(renewalDate);
      cycleStart = new Date(renewalDate.getFullYear(), renewalDate.getMonth() - 1, renewalDate.getDate(), 0, 0, 0, 0);
      if (cycleStart.getTime() > now.getTime()) {
        cycleStart = new Date(currentYear, currentMonth, 1, 0, 0, 0, 0);
      }
    } else {
      const renDay = Math.min(28, renewalDate.getDate());
      if (currentDay >= renDay) {
        cycleStart = new Date(currentYear, currentMonth, renDay, 0, 0, 0, 0);
        cycleEnd = new Date(currentYear, currentMonth + 1, renDay, 23, 59, 59, 999);
      } else {
        cycleStart = new Date(currentYear, currentMonth - 1, renDay, 0, 0, 0, 0);
        cycleEnd = new Date(currentYear, currentMonth, renDay, 23, 59, 59, 999);
      }
    }
  } else {
    if (currentDay >= billingDay) {
      cycleStart = new Date(currentYear, currentMonth, billingDay, 0, 0, 0, 0);
      cycleEnd = new Date(currentYear, currentMonth + 1, billingDay, 23, 59, 59, 999);
    } else {
      cycleStart = new Date(currentYear, currentMonth - 1, billingDay, 0, 0, 0, 0);
      cycleEnd = new Date(currentYear, currentMonth, billingDay, 23, 59, 59, 999);
    }
  }

  const diffMs = cycleEnd.getTime() - now.getTime();
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

  return { cycleStart, cycleEnd, daysRemaining };
}

async function resolveTenantAliases(tenantId: string, pool: any): Promise<{
  cleanTenantId: string;
  tenantIds: string[];
  monthlyLimit: number;
  billingDay: number;
  cycleRenewalDate: Date | null;
}> {
  const cleanTenantId = String(tenantId || "main").trim();
  const altTenantId = cleanTenantId.startsWith("cliente-")
    ? cleanTenantId.replace(/^cliente-/, "")
    : `cliente-${cleanTenantId}`;

  let monthlyLimit = 1_000_000;
  let billingDay = 1;
  let cycleRenewalDate: Date | null = null;
  let canonicalClientId = cleanTenantId;
  let internalClientId = cleanTenantId;

  try {
    const [clientRows] = (await pool.execute(
      `SELECT client_id, internal_id, ai_monthly_token_limit, ai_cycle_renewal_date, created_at
       FROM megadesk_domain_clients
       WHERE client_id IN (?, ?) OR internal_id IN (?, ?)
       LIMIT 1`,
      [cleanTenantId, altTenantId, cleanTenantId, altTenantId]
    )) as any[];

    if (clientRows?.[0]) {
      const client = clientRows[0];
      if (client.client_id) canonicalClientId = client.client_id;
      if (client.internal_id) internalClientId = client.internal_id;

      if (typeof client.ai_monthly_token_limit === "number" && client.ai_monthly_token_limit > 0) {
        monthlyLimit = client.ai_monthly_token_limit;
      }
      if (client.ai_cycle_renewal_date) {
        const ren = new Date(client.ai_cycle_renewal_date);
        if (!isNaN(ren.getTime())) {
          cycleRenewalDate = ren;
        }
      }
      if (client.created_at) {
        const created = new Date(client.created_at);
        if (!isNaN(created.getDate())) {
          billingDay = Math.min(28, created.getDate());
        }
      }
    }
  } catch (err) {
    console.warn("[AiUsageService] Aviso ao consultar limite do tenant em megadesk_domain_clients:", err);
  }

  const tenantIds = Array.from(
    new Set([cleanTenantId, altTenantId, canonicalClientId, internalClientId].filter(Boolean))
  );

  return { cleanTenantId, tenantIds, monthlyLimit, billingDay, cycleRenewalDate };
}

function resolvePeriodRange(
  period: AiUsagePeriod,
  cycleStart: Date,
  cycleEnd: Date
): { since: Date; until: Date } {
  const now = new Date();
  switch (period) {
    case "today": {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      return { since: start, until: now };
    }
    case "week":
      return { since: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), until: now };
    case "month":
      return { since: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000), until: now };
    case "all":
      return { since: new Date(0), until: now };
    case "current_cycle":
    default:
      return { since: cycleStart, until: cycleEnd };
  }
}

function resolveRowCosts(row: {
  model?: unknown;
  prompt_tokens?: unknown;
  candidates_tokens?: unknown;
  completion_tokens?: unknown;
  thinking_tokens?: unknown;
  cached_tokens?: unknown;
  cost_usd?: unknown;
  cost_brl?: unknown;
}): { costUsd: number; costBrl: number } {
  const storedUsd = Number(row.cost_usd ?? 0);
  const storedBrl = Number(row.cost_brl ?? 0);
  const promptTokens = Number(row.prompt_tokens ?? 0);
  const candidatesTokens = Number(row.candidates_tokens ?? row.completion_tokens ?? 0);
  const thinkingTokens = Number(row.thinking_tokens ?? 0);
  const cachedTokens = Number(row.cached_tokens ?? 0);

  if (storedUsd > 0 || storedBrl > 0) {
    return { costUsd: storedUsd, costBrl: storedBrl };
  }
  if (promptTokens + candidatesTokens + thinkingTokens <= 0) {
    return { costUsd: 0, costBrl: 0 };
  }
  const calc = calculateGeminiCost({
    model: row.model ? String(row.model) : undefined,
    promptTokens,
    candidatesTokens,
    thinkingTokens,
    cachedTokens,
  });
  return { costUsd: calc.costUsd, costBrl: calc.costBrl };
}

/**
 * Consulta e consolida os dados de consumo de tokens para a empresa/tenant (MegaDesk).
 * Fonte única da verdade compartilhada com o MegaAdmin.
 */
export async function getAiTokenUsageSummary(tenantId: string, poolOverride?: any): Promise<AiTokenUsageSummary> {
  await ensureAiUsageLogsTable(poolOverride);
  let pool = poolOverride;
  if (!pool) {
    try {
      pool = getPool();
    } catch {
      // Sem banco de dados disponível
    }
  }

  if (!pool) {
    const fallbackCycle = calculateMonthlyBillingCycle(new Date(), 1);
    return {
      summary: {
        total_used: 0,
        total_limit: 1_000_000,
        remaining_tokens: 1_000_000,
        percent_used: 0,
        cycle_renewal_date: fallbackCycle.cycleEnd.toISOString(),
        days_remaining: fallbackCycle.daysRemaining,
        prompt_tokens: 0,
        candidates_tokens: 0,
        thinking_tokens: 0,
        cached_tokens: 0,
        total_cost_usd: 0,
        total_cost_brl: 0,
        total_calls: 0,
      },
      by_source: [],
      by_operator: [],
      recent_activity: [],
    };
  }

  const { tenantIds, monthlyLimit, billingDay, cycleRenewalDate } = await resolveTenantAliases(tenantId, pool);
  const { cycleStart, cycleEnd, daysRemaining } = calculateMonthlyBillingCycle(
    new Date(),
    billingDay,
    cycleRenewalDate
  );

  const tenantPlaceholders = tenantIds.map(() => "?").join(", ");

  // 1. Totais consolidados do ciclo atual
  let totalUsed = 0;
  let totalPrompt = 0;
  let totalCandidates = 0;
  let totalThinking = 0;
  let totalCached = 0;
  let totalCostUsd = 0;
  let totalCostBrl = 0;
  let totalCalls = 0;

  try {
    const [totalRows] = (await pool.execute(
      `SELECT
         COALESCE(SUM(total_tokens), 0) as total_used,
         COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
         COALESCE(SUM(CASE WHEN COALESCE(candidates_tokens, 0) > 0 THEN candidates_tokens ELSE completion_tokens END), 0) as candidates_tokens,
         COALESCE(SUM(COALESCE(thinking_tokens, 0)), 0) as thinking_tokens,
         COALESCE(SUM(COALESCE(cached_tokens, 0)), 0) as cached_tokens,
         COALESCE(SUM(COALESCE(cost_usd, 0)), 0) as cost_usd,
         COALESCE(SUM(COALESCE(cost_brl, 0)), 0) as cost_brl,
         COUNT(*) as total_calls
       FROM megadesk_ai_usage_logs
       WHERE tenant_id IN (${tenantPlaceholders}) AND created_at >= ? AND created_at <= ?`,
      [...tenantIds, cycleStart, cycleEnd]
    )) as any[];

    const tr = totalRows?.[0];
    if (tr) {
      totalUsed = Number(tr.total_used ?? 0);
      totalPrompt = Number(tr.prompt_tokens ?? 0);
      totalCandidates = Number(tr.candidates_tokens ?? 0);
      totalThinking = Number(tr.thinking_tokens ?? 0);
      totalCached = Number(tr.cached_tokens ?? 0);
      totalCalls = Number(tr.total_calls ?? 0);
      const costs = resolveRowCosts({
        prompt_tokens: totalPrompt,
        candidates_tokens: totalCandidates,
        thinking_tokens: totalThinking,
        cached_tokens: totalCached,
        cost_usd: tr.cost_usd,
        cost_brl: tr.cost_brl,
      });
      totalCostUsd = Number(costs.costUsd.toFixed(6));
      totalCostBrl = Number(costs.costBrl.toFixed(4));
    }
  } catch (err) {
    console.error("[AiUsageService] Erro ao consultar total_tokens:", err);
  }

  const remainingTokens = Math.max(0, monthlyLimit - totalUsed);
  const percentUsed =
    monthlyLimit > 0 ? Math.min(100, Math.round((totalUsed / monthlyLimit) * 1000) / 10) : 0;

  // 2. Consumo agrupado por atividade (normalizado sem perder registros legados)
  const sourceTotals: Record<
    AiActivityType,
    { tokens: number; promptTokens: number; candidatesTokens: number; thinkingTokens: number; calls: number; costUsd: number; costBrl: number }
  > = {
    assistente_ia: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    bot_whatsapp: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    automacoes: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    atalho_voz: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
  };

  try {
    const [sourceRows] = (await pool.execute(
      `SELECT
         feature_source,
         COALESCE(SUM(total_tokens), 0) as tokens,
         COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
         COALESCE(SUM(CASE WHEN COALESCE(candidates_tokens, 0) > 0 THEN candidates_tokens ELSE completion_tokens END), 0) as candidates_tokens,
         COALESCE(SUM(COALESCE(thinking_tokens, 0)), 0) as thinking_tokens,
         COALESCE(SUM(COALESCE(cost_usd, 0)), 0) as cost_usd,
         COALESCE(SUM(COALESCE(cost_brl, 0)), 0) as cost_brl,
         COUNT(*) as calls
       FROM megadesk_ai_usage_logs
       WHERE tenant_id IN (${tenantPlaceholders}) AND created_at >= ? AND created_at <= ?
       GROUP BY feature_source`,
      [...tenantIds, cycleStart, cycleEnd]
    )) as any[];

    for (const row of sourceRows || []) {
      const act = normalizeActivityType(row.feature_source);
      const bucket = sourceTotals[act];
      bucket.tokens += Number(row.tokens ?? 0);
      bucket.promptTokens += Number(row.prompt_tokens ?? 0);
      bucket.candidatesTokens += Number(row.candidates_tokens ?? 0);
      bucket.thinkingTokens += Number(row.thinking_tokens ?? 0);
      bucket.calls += Number(row.calls ?? 0);
      const costs = resolveRowCosts(row);
      bucket.costUsd += costs.costUsd;
      bucket.costBrl += costs.costBrl;
    }
  } catch (err) {
    console.error("[AiUsageService] Erro ao agrupar por source:", err);
  }

  const bySource = OFFICIAL_ACTIVITIES.map((act) => {
    const b = sourceTotals[act];
    const percentage = totalUsed > 0 ? Math.min(100, Math.round((b.tokens / totalUsed) * 100)) : 0;
    return {
      source: ACTIVITY_TO_LEGACY_SOURCE[act],
      activityType: act,
      label: ACTIVITY_LABELS[act],
      tokens: b.tokens,
      promptTokens: b.promptTokens,
      candidatesTokens: b.candidatesTokens,
      thinkingTokens: b.thinkingTokens,
      calls: b.calls,
      costUsd: Number(b.costUsd.toFixed(6)),
      costBrl: Number(b.costBrl.toFixed(4)),
      percentage,
    };
  });

  // 3. Consumo agrupado por operador (deduplicando NULL / "" / "bot_system" / "system" num único grupo)
  const userNameMap = new Map<string, { id: string; name: string; email?: string }>();
  try {
    const [userNames] = (await pool.execute(
      `SELECT user_id, name, email
       FROM megadesk_domain_client_users
       WHERE client_id IN (${tenantPlaceholders})`,
      [...tenantIds]
    )) as any[];

    for (const u of userNames || []) {
      const entry = {
        id: String(u.user_id || u.email || "user"),
        name: u.name || u.email || "Operador",
        email: u.email ? String(u.email) : undefined,
      };
      if (u.user_id) userNameMap.set(String(u.user_id).toLowerCase(), entry);
      if (u.email) userNameMap.set(String(u.email).toLowerCase(), entry);
    }
  } catch {}

  const operatorBuckets = new Map<
    string,
    { userId: string; name: string; email?: string; tokens: number; calls: number; costUsd: number; costBrl: number }
  >();

  try {
    const [operatorRows] = (await pool.execute(
      `SELECT
         user_id,
         COALESCE(SUM(total_tokens), 0) as tokens,
         COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
         COALESCE(SUM(CASE WHEN COALESCE(candidates_tokens, 0) > 0 THEN candidates_tokens ELSE completion_tokens END), 0) as candidates_tokens,
         COALESCE(SUM(COALESCE(thinking_tokens, 0)), 0) as thinking_tokens,
         COALESCE(SUM(COALESCE(cost_usd, 0)), 0) as cost_usd,
         COALESCE(SUM(COALESCE(cost_brl, 0)), 0) as cost_brl,
         COUNT(*) as calls
       FROM megadesk_ai_usage_logs
       WHERE tenant_id IN (${tenantPlaceholders}) AND created_at >= ? AND created_at <= ?
       GROUP BY user_id
       ORDER BY tokens DESC`,
      [...tenantIds, cycleStart, cycleEnd]
    )) as any[];

    for (const row of operatorRows || []) {
      const { userId: normUserId } = normalizeAutonomousUser(row.user_id, null);
      const tokens = Number(row.tokens ?? 0);
      const calls = Number(row.calls ?? 0);
      const costs = resolveRowCosts(row);

      if (!normUserId) {
        const key = "__system__";
        const prev = operatorBuckets.get(key) ?? {
          userId: "system",
          name: "Bot / Automação",
          tokens: 0,
          calls: 0,
          costUsd: 0,
          costBrl: 0,
        };
        prev.tokens += tokens;
        prev.calls += calls;
        prev.costUsd += costs.costUsd;
        prev.costBrl += costs.costBrl;
        operatorBuckets.set(key, prev);
      } else {
        const found = userNameMap.get(normUserId.toLowerCase());
        const canonicalKey = `user:${(found?.id || normUserId).toLowerCase()}`;
        const prev = operatorBuckets.get(canonicalKey) ?? {
          userId: found?.id || normUserId,
          name: found?.name || normUserId,
          email: found?.email || (normUserId.includes("@") ? normUserId : undefined),
          tokens: 0,
          calls: 0,
          costUsd: 0,
          costBrl: 0,
        };
        prev.tokens += tokens;
        prev.calls += calls;
        prev.costUsd += costs.costUsd;
        prev.costBrl += costs.costBrl;
        operatorBuckets.set(canonicalKey, prev);
      }
    }
  } catch (err) {
    console.error("[AiUsageService] Erro ao agrupar por operador:", err);
  }

  const byOperator = Array.from(operatorBuckets.values())
    .sort((a, b) => b.tokens - a.tokens)
    .map((op) => ({
      ...op,
      costUsd: Number(op.costUsd.toFixed(6)),
      costBrl: Number(op.costBrl.toFixed(4)),
      percentage: totalUsed > 0 ? Math.min(100, Math.round((op.tokens / totalUsed) * 100)) : 0,
    }));

  if (byOperator.length === 0) {
    byOperator.push({
      userId: "none",
      name: "Nenhum consumo registrado no ciclo",
      tokens: 0,
      calls: 0,
      costUsd: 0,
      costBrl: 0,
      percentage: 0,
    });
  }

  // 4. Últimas 10 atividades recentes (sem duplicatas)
  const recentActivity: AiTokenUsageSummary["recent_activity"] = [];

  try {
    const [recentRows] = (await pool.execute(
      `SELECT id, request_id, user_id, user_email, feature_source, activity_type, model,
              prompt_tokens, completion_tokens, candidates_tokens, thinking_tokens, cached_tokens,
              total_tokens, cost_usd, cost_brl, created_at
       FROM megadesk_ai_usage_logs
       WHERE tenant_id IN (${tenantPlaceholders})
       ORDER BY created_at DESC
       LIMIT 10`,
      [...tenantIds]
    )) as any[];

    for (const row of recentRows || []) {
      const activityType = normalizeActivityType(row.activity_type || row.feature_source);
      const legacySrc = toLegacyFeatureSource(activityType);
      const { userId: normUserId, userEmail: normEmail } = normalizeAutonomousUser(row.user_id, row.user_email);
      const opName = normUserId
        ? (userNameMap.get(normUserId.toLowerCase())?.name ||
          (normEmail ? userNameMap.get(normEmail.toLowerCase())?.name : undefined) ||
          normUserId)
        : "Bot / Automação";

      const candidatesTokens = Number(row.candidates_tokens || row.completion_tokens || 0);
      const thinkingTokens = Number(row.thinking_tokens || 0);
      const cachedTokens = Number(row.cached_tokens || 0);
      const costs = resolveRowCosts(row);

      recentActivity.push({
        id: String(row.id),
        requestId: String(row.request_id || row.id),
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        operatorName: opName,
        featureSource: legacySrc,
        activityType,
        featureLabel: ACTIVITY_LABELS[activityType],
        model: String(row.model || "gemini-3.5-flash-lite"),
        promptTokens: Number(row.prompt_tokens || 0),
        completionTokens: candidatesTokens,
        candidatesTokens,
        thinkingTokens,
        cachedTokens,
        totalTokens: Number(row.total_tokens || 0),
        costUsd: Number(costs.costUsd.toFixed(6)),
        costBrl: Number(costs.costBrl.toFixed(4)),
      });
    }
  } catch (err) {
    console.error("[AiUsageService] Erro ao consultar atividades recentes:", err);
  }

  return {
    summary: {
      total_limit: monthlyLimit,
      total_used: totalUsed,
      remaining_tokens: remainingTokens,
      percent_used: percentUsed,
      cycle_renewal_date: cycleEnd.toISOString(),
      days_remaining: daysRemaining,
      prompt_tokens: totalPrompt,
      candidates_tokens: totalCandidates,
      thinking_tokens: totalThinking,
      cached_tokens: totalCached,
      total_cost_usd: totalCostUsd,
      total_cost_brl: totalCostBrl,
      total_calls: totalCalls,
    },
    by_source: bySource,
    by_operator: byOperator,
    recent_activity: recentActivity,
  };
}

/**
 * Consulta unificada para o MegaAdmin (`Uso de Tokens de IA`), lendo diretamente de
 * `megadesk_ai_usage_logs` sem LEFT JOIN multiplicador e garantindo 100% de consistência
 * com o painel do cliente no MegaDesk.
 */
export async function getAdminTokenUsageSummary(
  input: { clientId?: string | null; period?: AiUsagePeriod },
  poolOverride?: any
): Promise<UnifiedAdminTokenUsageSummary> {
  await ensureAiUsageLogsTable(poolOverride);
  const pool = poolOverride || getPool();
  const period: AiUsagePeriod = input.period || "current_cycle";
  const rawClientId = String(input.clientId || "all").trim() || "all";
  const rate = getUsdToBrlRate();

  let tenantWhereSql = "1=1";
  const tenantParams: any[] = [];
  let sinceDate: Date;
  let untilDate: Date;

  if (rawClientId !== "all") {
    const { tenantIds, billingDay, cycleRenewalDate } = await resolveTenantAliases(rawClientId, pool);
    const placeholders = tenantIds.map(() => "?").join(", ");
    tenantWhereSql = `tenant_id IN (${placeholders})`;
    tenantParams.push(...tenantIds);
    const { cycleStart, cycleEnd } = calculateMonthlyBillingCycle(new Date(), billingDay, cycleRenewalDate);
    const range = resolvePeriodRange(period, cycleStart, cycleEnd);
    sinceDate = range.since;
    untilDate = range.until;
  } else {
    const { cycleStart, cycleEnd } = calculateMonthlyBillingCycle(new Date(), 1, null);
    const range = resolvePeriodRange(period, cycleStart, cycleEnd);
    sinceDate = range.since;
    untilDate = range.until;
  }

  const [rows] = (await pool.execute(
    `SELECT
       id, request_id, tenant_id, user_id, user_email, feature_source, activity_type, model,
       conversation_id, prompt_tokens, completion_tokens, candidates_tokens, thinking_tokens,
       cached_tokens, total_tokens, cost_usd, cost_brl, function_calls_count, created_at
     FROM megadesk_ai_usage_logs
     WHERE ${tenantWhereSql} AND created_at >= ? AND created_at <= ?
     ORDER BY created_at DESC`,
    [...tenantParams, sinceDate, untilDate]
  )) as any[];

  // Carrega nomes de empresas e operadores em queries separadas (zero LEFT JOIN fan-out)
  const clientNameMap = new Map<string, string>();
  const canonicalClientMap = new Map<string, string>();
  try {
    const [clients] = (await pool.execute(
      `SELECT client_id, internal_id, company FROM megadesk_domain_clients`
    )) as any[];
    for (const c of clients || []) {
      const label = String(c.company || c.client_id || "Empresa");
      const cid = String(c.client_id || "");
      if (cid) {
        clientNameMap.set(cid, label);
        clientNameMap.set(cid.replace(/^cliente-/, ""), label);
        canonicalClientMap.set(cid, cid);
        canonicalClientMap.set(cid.replace(/^cliente-/, ""), cid);
      }
      if (c.internal_id) {
        clientNameMap.set(String(c.internal_id), label);
        canonicalClientMap.set(String(c.internal_id), cid || String(c.internal_id));
      }
    }
  } catch {}

  const userNameMap = new Map<string, { id: string; name: string; email: string }>();
  try {
    const userSql =
      rawClientId !== "all"
        ? `SELECT user_id, name, email FROM megadesk_domain_client_users WHERE ${tenantWhereSql.replaceAll("tenant_id", "client_id")}`
        : `SELECT user_id, name, email FROM megadesk_domain_client_users`;
    const [users] = (await pool.execute(userSql, rawClientId !== "all" ? tenantParams : [])) as any[];
    for (const u of users || []) {
      const entry = {
        id: String(u.user_id || u.email || "user"),
        name: String(u.name || u.email || "Operador"),
        email: String(u.email || ""),
      };
      if (u.user_id) userNameMap.set(String(u.user_id).toLowerCase(), entry);
      if (u.email) userNameMap.set(String(u.email).toLowerCase(), entry);
    }
  } catch {}

  let totalTokens = 0;
  let promptTokens = 0;
  let candidatesTokens = 0;
  let thinkingTokens = 0;
  let cachedTokens = 0;
  let functionCalls = 0;
  let totalCostUsd = 0;
  let totalCostBrl = 0;

  const uniqueConversations = new Set<string>();
  const uniqueUsers = new Set<string>();

  const activityBuckets: Record<
    AiActivityType,
    { tokens: number; promptTokens: number; candidatesTokens: number; thinkingTokens: number; calls: number; costUsd: number; costBrl: number }
  > = {
    assistente_ia: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    bot_whatsapp: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    automacoes: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
    atalho_voz: { tokens: 0, promptTokens: 0, candidatesTokens: 0, thinkingTokens: 0, calls: 0, costUsd: 0, costBrl: 0 },
  };

  const clientBuckets = new Map<
    string,
    { clientId: string; companyName: string; tokens: number; promptTokens: number; candidatesTokens: number; thinkingTokens: number; calls: number; costUsd: number; costBrl: number }
  >();
  const modelBuckets = new Map<
    string,
    { model: string; tokens: number; calls: number; costUsd: number; costBrl: number }
  >();
  const dayBuckets = new Map<
    string,
    { day: string; tokens: number; calls: number; costUsd: number; costBrl: number }
  >();
  const operatorBuckets = new Map<
    string,
    { userId: string; name: string; email: string; tokens: number; calls: number; costUsd: number; costBrl: number }
  >();

  for (const row of rows || []) {
    const rowPrompt = Number(row.prompt_tokens || 0);
    const rowCandidates = Number(row.candidates_tokens || row.completion_tokens || 0);
    const rowThinking = Number(row.thinking_tokens || 0);
    const rowCached = Number(row.cached_tokens || 0);
    const rowTotal = Number(row.total_tokens || 0) || rowPrompt + rowCandidates + rowThinking;
    const rowFn = Number(row.function_calls_count || 0);
    const rowModel = String(row.model || "gemini-3.5-flash-lite");
    const costs = resolveRowCosts(row);
    const activity = normalizeActivityType(row.activity_type || row.feature_source);

    totalTokens += rowTotal;
    promptTokens += rowPrompt;
    candidatesTokens += rowCandidates;
    thinkingTokens += rowThinking;
    cachedTokens += rowCached;
    functionCalls += rowFn;
    totalCostUsd += costs.costUsd;
    totalCostBrl += costs.costBrl;

    if (row.conversation_id) uniqueConversations.add(String(row.conversation_id));

    // Atividade
    const actB = activityBuckets[activity];
    actB.tokens += rowTotal;
    actB.promptTokens += rowPrompt;
    actB.candidatesTokens += rowCandidates;
    actB.thinkingTokens += rowThinking;
    actB.calls += 1;
    actB.costUsd += costs.costUsd;
    actB.costBrl += costs.costBrl;

    // Cliente
    const rawTid = String(row.tenant_id || "main");
    const canonicalCid = canonicalClientMap.get(rawTid) || canonicalClientMap.get(rawTid.replace(/^cliente-/, "")) || rawTid;
    const cName = clientNameMap.get(rawTid) || clientNameMap.get(canonicalCid) || canonicalCid;
    const cB = clientBuckets.get(canonicalCid) ?? {
      clientId: canonicalCid,
      companyName: cName,
      tokens: 0,
      promptTokens: 0,
      candidatesTokens: 0,
      thinkingTokens: 0,
      calls: 0,
      costUsd: 0,
      costBrl: 0,
    };
    cB.tokens += rowTotal;
    cB.promptTokens += rowPrompt;
    cB.candidatesTokens += rowCandidates;
    cB.thinkingTokens += rowThinking;
    cB.calls += 1;
    cB.costUsd += costs.costUsd;
    cB.costBrl += costs.costBrl;
    clientBuckets.set(canonicalCid, cB);

    // Modelo
    const mB = modelBuckets.get(rowModel) ?? { model: rowModel, tokens: 0, calls: 0, costUsd: 0, costBrl: 0 };
    mB.tokens += rowTotal;
    mB.calls += 1;
    mB.costUsd += costs.costUsd;
    mB.costBrl += costs.costBrl;
    modelBuckets.set(rowModel, mB);

    // Dia
    const createdDate = row.created_at ? new Date(row.created_at) : new Date();
    const dayStr = isNaN(createdDate.getTime()) ? "" : createdDate.toISOString().slice(0, 10);
    if (dayStr) {
      const dB = dayBuckets.get(dayStr) ?? { day: dayStr, tokens: 0, calls: 0, costUsd: 0, costBrl: 0 };
      dB.tokens += rowTotal;
      dB.calls += 1;
      dB.costUsd += costs.costUsd;
      dB.costBrl += costs.costBrl;
      dayBuckets.set(dayStr, dB);
    }

    // Operador deduplicado
    const { userId: normUserId, userEmail: normEmail } = normalizeAutonomousUser(row.user_id, row.user_email);
    if (!normUserId) {
      uniqueUsers.add("__system__");
      const opB = operatorBuckets.get("__system__") ?? {
        userId: "system",
        name: "Bot / Automação",
        email: "",
        tokens: 0,
        calls: 0,
        costUsd: 0,
        costBrl: 0,
      };
      opB.tokens += rowTotal;
      opB.calls += 1;
      opB.costUsd += costs.costUsd;
      opB.costBrl += costs.costBrl;
      operatorBuckets.set("__system__", opB);
    } else {
      const found =
        userNameMap.get(normUserId.toLowerCase()) ||
        (normEmail ? userNameMap.get(normEmail.toLowerCase()) : undefined);
      const opKey = `user:${(found?.id || normUserId).toLowerCase()}`;
      uniqueUsers.add(opKey);
      const opB = operatorBuckets.get(opKey) ?? {
        userId: found?.id || normUserId,
        name: found?.name || normUserId,
        email: found?.email || normEmail || (normUserId.includes("@") ? normUserId : ""),
        tokens: 0,
        calls: 0,
        costUsd: 0,
        costBrl: 0,
      };
      opB.tokens += rowTotal;
      opB.calls += 1;
      opB.costUsd += costs.costUsd;
      opB.costBrl += costs.costBrl;
      operatorBuckets.set(opKey, opB);
    }
  }

  return {
    period,
    clientId: rawClientId,
    usdToBrlRate: rate,
    totalCalls: (rows || []).length,
    totalTokens,
    promptTokens,
    candidatesTokens,
    completionTokens: candidatesTokens,
    thinkingTokens,
    cachedTokens,
    functionCalls,
    uniqueUsers: uniqueUsers.size,
    totalConversations: uniqueConversations.size,
    estimatedCostUSD: Number(totalCostUsd.toFixed(6)),
    estimatedCostBRL: Number(totalCostBrl.toFixed(4)),
    byActivity: OFFICIAL_ACTIVITIES.map((act) => {
      const b = activityBuckets[act];
      return {
        activityType: act,
        label: ACTIVITY_LABELS[act],
        tokens: b.tokens,
        promptTokens: b.promptTokens,
        candidatesTokens: b.candidatesTokens,
        thinkingTokens: b.thinkingTokens,
        calls: b.calls,
        costUsd: Number(b.costUsd.toFixed(6)),
        costBrl: Number(b.costBrl.toFixed(4)),
        percentage: totalTokens > 0 ? Math.min(100, Math.round((b.tokens / totalTokens) * 100)) : 0,
      };
    }),
    byClient: Array.from(clientBuckets.values())
      .sort((a, b) => b.tokens - a.tokens)
      .map((c) => ({
        ...c,
        costUsd: Number(c.costUsd.toFixed(6)),
        costBrl: Number(c.costBrl.toFixed(4)),
        percentage: totalTokens > 0 ? Math.min(100, Math.round((c.tokens / totalTokens) * 100)) : 0,
      })),
    byModel: Array.from(modelBuckets.values())
      .sort((a, b) => b.tokens - a.tokens)
      .map((m) => ({
        ...m,
        costUsd: Number(m.costUsd.toFixed(6)),
        costBrl: Number(m.costBrl.toFixed(4)),
      })),
    dailyUsage: Array.from(dayBuckets.values())
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, 30)
      .map((d) => ({
        ...d,
        costUsd: Number(d.costUsd.toFixed(6)),
        costBrl: Number(d.costBrl.toFixed(4)),
      })),
    topUsers: Array.from(operatorBuckets.values())
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 15)
      .map((u) => ({
        ...u,
        costUsd: Number(u.costUsd.toFixed(6)),
        costBrl: Number(u.costBrl.toFixed(4)),
        percentage: totalTokens > 0 ? Math.min(100, Math.round((u.tokens / totalTokens) * 100)) : 0,
      })),
  };
}

export interface AdminTokenUsageHistoryItem {
  id: string;
  requestId: string;
  tenantId: string;
  userEmail: string;
  activityType: AiActivityType;
  activityLabel: string;
  conversationId: string;
  promptTokens: number;
  completionTokens: number;
  candidatesTokens: number;
  thinkingTokens: number;
  cachedTokens: number;
  totalTokens: number;
  model: string;
  costUsd: number;
  costBrl: number;
  functionCallsCount: number;
  createdAt: number;
}

/**
 * Histórico detalhado de auditoria para o MegaAdmin, lido diretamente da mesma
 * fonte única de verdade (`megadesk_ai_usage_logs`).
 */
export async function getAdminTokenUsageHistory(
  input: { clientId?: string | null; limit?: number; offset?: number },
  poolOverride?: any
): Promise<{ items: AdminTokenUsageHistoryItem[]; total: number }> {
  await ensureAiUsageLogsTable(poolOverride);
  const pool = poolOverride || getPool();
  const rawClientId = String(input.clientId || "all").trim() || "all";
  const limit = Math.min(100, Math.max(1, Math.floor(Number(input.limit ?? 50) || 50)));
  const offset = Math.max(0, Math.floor(Number(input.offset ?? 0) || 0));

  let whereSql = "1=1";
  const params: any[] = [];
  if (rawClientId !== "all") {
    const { tenantIds } = await resolveTenantAliases(rawClientId, pool);
    whereSql = `tenant_id IN (${tenantIds.map(() => "?").join(", ")})`;
    params.push(...tenantIds);
  }

  const [rows] = (await pool.execute(
    `SELECT id, request_id, tenant_id, user_id, user_email, feature_source, activity_type,
            conversation_id, prompt_tokens, completion_tokens, candidates_tokens, thinking_tokens,
            cached_tokens, total_tokens, model, cost_usd, cost_brl, function_calls_count, created_at
     FROM megadesk_ai_usage_logs
     WHERE ${whereSql}
     ORDER BY created_at DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  )) as any[];

  const [countRows] = (await pool.execute(
    `SELECT COUNT(*) as total FROM megadesk_ai_usage_logs WHERE ${whereSql}`,
    params
  )) as any[];

  return {
    items: (rows || []).map((r: any) => {
      const activityType = normalizeActivityType(r.activity_type || r.feature_source);
      const { userId: normUser, userEmail: normEmail } = normalizeAutonomousUser(r.user_id, r.user_email);
      const candidatesTokens = Number(r.candidates_tokens || r.completion_tokens || 0);
      const thinkingTokens = Number(r.thinking_tokens || 0);
      const cachedTokens = Number(r.cached_tokens || 0);
      const costs = resolveRowCosts(r);

      return {
        id: String(r.id),
        requestId: String(r.request_id || r.id),
        tenantId: String(r.tenant_id),
        userEmail: normEmail || normUser || "Bot / Automação",
        activityType,
        activityLabel: ACTIVITY_LABELS[activityType],
        conversationId: String(r.conversation_id || ""),
        promptTokens: Number(r.prompt_tokens || 0),
        completionTokens: candidatesTokens,
        candidatesTokens,
        thinkingTokens,
        cachedTokens,
        totalTokens: Number(r.total_tokens || 0),
        model: String(r.model || "gemini-3.5-flash-lite"),
        costUsd: Number(costs.costUsd.toFixed(6)),
        costBrl: Number(costs.costBrl.toFixed(4)),
        functionCallsCount: Number(r.function_calls_count || 0),
        createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      };
    }),
    total: Number((countRows as any[])[0]?.total ?? 0),
  };
}
