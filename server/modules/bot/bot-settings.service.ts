import { getPool } from "../../db";

export type BotOperationMode = "typebot_only" | "hybrid" | "ai";

export interface BotSettings {
  botResponseDelaySeconds: number;
  botStrictLiteralMode: boolean;
  botKeepTypebotPriority: boolean;
  botEnabled: boolean;
  botFallbackToAi: boolean;
  botOperationMode: BotOperationMode;
  activeTypebotId: string | null;
  botHumanPauseHours: number;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  botResponseDelaySeconds: 4,
  botStrictLiteralMode: false,
  botKeepTypebotPriority: true,
  botEnabled: true,
  botFallbackToAi: true,
  botOperationMode: "hybrid",
  activeTypebotId: null,
  botHumanPauseHours: 24,
};

let botSettingsTableEnsured = false;

export function resetBotSettingsTableEnsuredState(): void {
  botSettingsTableEnsured = false;
}

export function clampBotDelaySeconds(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BOT_SETTINGS.botResponseDelaySeconds;
  return Math.max(0, Math.min(60, Math.round(n)));
}

export function clampBotPauseHours(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BOT_SETTINGS.botHumanPauseHours;
  return Math.max(1, Math.min(168, Math.round(n)));
}

export function normalizeBotOperationMode(value: unknown): BotOperationMode {
  return value === "typebot_only" || value === "ai" || value === "hybrid" ? value : "hybrid";
}

/** Em modo 100% Typebot a IA nunca é acionada. */
export function fallbackToAiForMode(mode: BotOperationMode): boolean {
  return mode !== "typebot_only";
}

export function stripEmojisFromText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, "")
    .replace(/\uFE0F/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

async function addColumnIfMissing(pool: any, ddl: string): Promise<void> {
  try {
    await pool.execute(ddl);
  } catch (error: any) {
    if (error?.code !== "ER_DUP_FIELDNAME") throw error;
  }
}

export async function ensureBotSettingsTable(pool: any = getPool()): Promise<void> {
  if (botSettingsTableEnsured) return;
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_bot_settings (
      client_id VARCHAR(100) NOT NULL PRIMARY KEY,
      bot_response_delay_seconds INT NOT NULL DEFAULT 4,
      bot_strict_literal_mode TINYINT(1) NOT NULL DEFAULT 0,
      bot_keep_typebot_priority TINYINT(1) NOT NULL DEFAULT 1,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  await addColumnIfMissing(pool, "ALTER TABLE megadesk_bot_settings ADD COLUMN bot_enabled TINYINT(1) NOT NULL DEFAULT 1");
  await addColumnIfMissing(pool, "ALTER TABLE megadesk_bot_settings ADD COLUMN bot_fallback_to_ai TINYINT(1) NOT NULL DEFAULT 1");
  await addColumnIfMissing(pool, "ALTER TABLE megadesk_bot_settings ADD COLUMN bot_operation_mode VARCHAR(20) NOT NULL DEFAULT 'hybrid'");
  await addColumnIfMissing(pool, "ALTER TABLE megadesk_bot_settings ADD COLUMN active_typebot_id VARCHAR(64) NULL");
  await addColumnIfMissing(pool, "ALTER TABLE megadesk_bot_settings ADD COLUMN bot_human_pause_hours INT NOT NULL DEFAULT 24");
  botSettingsTableEnsured = true;
}

function boolOrDefault(value: unknown, fallback: boolean): boolean {
  return value === undefined || value === null ? fallback : Boolean(Number(value));
}

export async function getBotSettings(clientId: string, pool: any = getPool()): Promise<BotSettings> {
  if (!clientId) return { ...DEFAULT_BOT_SETTINGS };
  try {
    await ensureBotSettingsTable(pool);
    const [rows] = (await pool.execute(
      `SELECT bot_response_delay_seconds, bot_strict_literal_mode, bot_keep_typebot_priority,
              bot_enabled, bot_fallback_to_ai, bot_operation_mode, active_typebot_id, bot_human_pause_hours
       FROM megadesk_bot_settings
       WHERE client_id = ?
       LIMIT 1`,
      [clientId]
    )) as any[];
    const row = rows?.[0];
    if (!row) return { ...DEFAULT_BOT_SETTINGS };
    const mode = normalizeBotOperationMode(row.bot_operation_mode);
    return {
      botResponseDelaySeconds: clampBotDelaySeconds(row.bot_response_delay_seconds),
      botStrictLiteralMode: boolOrDefault(row.bot_strict_literal_mode, false),
      botKeepTypebotPriority: boolOrDefault(row.bot_keep_typebot_priority, true),
      botEnabled: boolOrDefault(row.bot_enabled, true),
      // O modo de operação é a fonte da verdade do fallback para IA.
      botFallbackToAi: fallbackToAiForMode(mode) && boolOrDefault(row.bot_fallback_to_ai, true),
      botOperationMode: mode,
      activeTypebotId: typeof row.active_typebot_id === "string" && row.active_typebot_id ? row.active_typebot_id : null,
      botHumanPauseHours: clampBotPauseHours(row.bot_human_pause_hours ?? 24),
    };
  } catch {
    return { ...DEFAULT_BOT_SETTINGS };
  }
}

export async function saveBotSettings(
  clientId: string,
  input: Partial<BotSettings>,
  pool: any = getPool()
): Promise<BotSettings> {
  await ensureBotSettingsTable(pool);
  const current = await getBotSettings(clientId, pool);
  const mode = input.botOperationMode !== undefined ? normalizeBotOperationMode(input.botOperationMode) : current.botOperationMode;
  const next: BotSettings = {
    botResponseDelaySeconds:
      input.botResponseDelaySeconds !== undefined
        ? clampBotDelaySeconds(input.botResponseDelaySeconds)
        : current.botResponseDelaySeconds,
    botStrictLiteralMode:
      input.botStrictLiteralMode !== undefined ? Boolean(input.botStrictLiteralMode) : current.botStrictLiteralMode,
    botKeepTypebotPriority:
      input.botKeepTypebotPriority !== undefined ? Boolean(input.botKeepTypebotPriority) : current.botKeepTypebotPriority,
    botEnabled: input.botEnabled !== undefined ? Boolean(input.botEnabled) : current.botEnabled,
    botOperationMode: mode,
    botFallbackToAi: fallbackToAiForMode(mode),
    activeTypebotId:
      input.activeTypebotId !== undefined ? (input.activeTypebotId ? String(input.activeTypebotId) : null) : current.activeTypebotId,
    botHumanPauseHours:
      input.botHumanPauseHours !== undefined ? clampBotPauseHours(input.botHumanPauseHours) : current.botHumanPauseHours,
  };

  await pool.execute(
    `INSERT INTO megadesk_bot_settings (
      client_id, bot_response_delay_seconds, bot_strict_literal_mode, bot_keep_typebot_priority,
      bot_enabled, bot_fallback_to_ai, bot_operation_mode, active_typebot_id, bot_human_pause_hours
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      bot_response_delay_seconds = VALUES(bot_response_delay_seconds),
      bot_strict_literal_mode = VALUES(bot_strict_literal_mode),
      bot_keep_typebot_priority = VALUES(bot_keep_typebot_priority),
      bot_enabled = VALUES(bot_enabled),
      bot_fallback_to_ai = VALUES(bot_fallback_to_ai),
      bot_operation_mode = VALUES(bot_operation_mode),
      active_typebot_id = VALUES(active_typebot_id),
      bot_human_pause_hours = VALUES(bot_human_pause_hours),
      updated_at = CURRENT_TIMESTAMP`,
    [
      clientId,
      next.botResponseDelaySeconds,
      next.botStrictLiteralMode ? 1 : 0,
      next.botKeepTypebotPriority ? 1 : 0,
      next.botEnabled ? 1 : 0,
      next.botFallbackToAi ? 1 : 0,
      next.botOperationMode,
      next.activeTypebotId,
      next.botHumanPauseHours,
    ]
  );

  // Releitura garante que o refetch devolva exatamente o que ficou persistido.
  return getBotSettings(clientId, pool);
}
