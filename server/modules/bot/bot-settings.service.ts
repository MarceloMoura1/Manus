import { getPool } from "../../db";

export interface BotSettings {
  botResponseDelaySeconds: number;
  botStrictLiteralMode: boolean;
  botKeepTypebotPriority: boolean;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  botResponseDelaySeconds: 4,
  botStrictLiteralMode: false,
  botKeepTypebotPriority: true,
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

export function stripEmojisFromText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, "")
    .replace(/\uFE0F/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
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
  botSettingsTableEnsured = true;
}

export async function getBotSettings(clientId: string, pool: any = getPool()): Promise<BotSettings> {
  if (!clientId) return { ...DEFAULT_BOT_SETTINGS };
  try {
    await ensureBotSettingsTable(pool);
    const [rows] = (await pool.execute(
      `SELECT bot_response_delay_seconds, bot_strict_literal_mode, bot_keep_typebot_priority
       FROM megadesk_bot_settings
       WHERE client_id = ?
       LIMIT 1`,
      [clientId]
    )) as any[];
    const row = rows?.[0];
    if (!row) return { ...DEFAULT_BOT_SETTINGS };
    return {
      botResponseDelaySeconds: clampBotDelaySeconds(row.bot_response_delay_seconds),
      botStrictLiteralMode: Boolean(row.bot_strict_literal_mode),
      botKeepTypebotPriority:
        row.bot_keep_typebot_priority === undefined || row.bot_keep_typebot_priority === null
          ? DEFAULT_BOT_SETTINGS.botKeepTypebotPriority
          : Boolean(row.bot_keep_typebot_priority),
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
  const next: BotSettings = {
    botResponseDelaySeconds:
      input.botResponseDelaySeconds !== undefined
        ? clampBotDelaySeconds(input.botResponseDelaySeconds)
        : current.botResponseDelaySeconds,
    botStrictLiteralMode:
      input.botStrictLiteralMode !== undefined
        ? Boolean(input.botStrictLiteralMode)
        : current.botStrictLiteralMode,
    botKeepTypebotPriority:
      input.botKeepTypebotPriority !== undefined
        ? Boolean(input.botKeepTypebotPriority)
        : current.botKeepTypebotPriority,
  };

  await pool.execute(
    `INSERT INTO megadesk_bot_settings (
      client_id,
      bot_response_delay_seconds,
      bot_strict_literal_mode,
      bot_keep_typebot_priority
    ) VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      bot_response_delay_seconds = VALUES(bot_response_delay_seconds),
      bot_strict_literal_mode = VALUES(bot_strict_literal_mode),
      bot_keep_typebot_priority = VALUES(bot_keep_typebot_priority),
      updated_at = CURRENT_TIMESTAMP`,
    [
      clientId,
      next.botResponseDelaySeconds,
      next.botStrictLiteralMode ? 1 : 0,
      next.botKeepTypebotPriority ? 1 : 0,
    ]
  );

  return next;
}

