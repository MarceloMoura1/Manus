import { randomUUID } from "node:crypto";
import { getPool } from "../../db";

export interface BotKeywordScript {
  scriptId: string;
  name: string;
  description: string;
  triggerKeywords: string[];
  responseText: string;
  active: boolean;
}

let triggersTableEnsured = false;

export function resetBotKeywordTableEnsuredState(): void {
  triggersTableEnsured = false;
}

export function normalizeKeywordText(value: string): string {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseKeywordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((k) => String(k).trim()).filter(Boolean);
  }
  return String(raw ?? "")
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter(Boolean);
}

async function ensureTriggersTable(pool: any): Promise<void> {
  if (triggersTableEnsured) return;
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_bot_script_triggers (
      script_id VARCHAR(80) NOT NULL PRIMARY KEY,
      client_id VARCHAR(80) NOT NULL,
      trigger_keywords TEXT NULL,
      INDEX idx_mbst_client (client_id)
    )
  `);
  triggersTableEnsured = true;
}

function mapRow(r: any): BotKeywordScript {
  return {
    scriptId: String(r.script_id),
    name: String(r.name ?? ""),
    description: String(r.description ?? ""),
    triggerKeywords: parseKeywordList(r.trigger_keywords),
    responseText: String(r.initial_message ?? ""),
    active: Boolean(Number(r.active)),
  };
}

export async function listKeywordScripts(clientId: string, pool: any = getPool()): Promise<BotKeywordScript[]> {
  await ensureTriggersTable(pool);
  const [rows] = (await pool.execute(
    `SELECT s.script_id, s.name, s.description, s.initial_message, s.active, t.trigger_keywords
     FROM megadesk_domain_bot_scripts s
     LEFT JOIN megadesk_bot_script_triggers t ON t.script_id = s.script_id AND t.client_id = s.client_id
     WHERE s.client_id = ?
     ORDER BY s.created_at ASC`,
    [clientId]
  )) as any[];
  return (rows || []).map(mapRow);
}

export async function saveKeywordScript(
  input: {
    clientId: string;
    scriptId?: string;
    name: string;
    description?: string;
    triggerKeywords: string[];
    responseText: string;
    active?: boolean;
  },
  pool: any = getPool()
): Promise<{ scriptId: string }> {
  await ensureTriggersTable(pool);
  const scriptId = input.scriptId || randomUUID();
  const keywords = parseKeywordList(input.triggerKeywords).join(", ");
  const description = input.description ?? "";
  const systemPrompt = `Responder exatamente: ${input.responseText}`;

  if (input.scriptId) {
    await pool.execute(
      `UPDATE megadesk_domain_bot_scripts
       SET name = ?, description = ?, system_prompt = ?, initial_message = ?, active = COALESCE(?, active)
       WHERE script_id = ? AND client_id = ?`,
      [input.name, description, systemPrompt, input.responseText, input.active === undefined ? null : input.active ? 1 : 0, scriptId, input.clientId]
    );
  } else {
    await pool.execute(
      `INSERT INTO megadesk_domain_bot_scripts
       (script_id, client_id, name, description, system_prompt, initial_message, active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [scriptId, input.clientId, input.name, description, systemPrompt, input.responseText, input.active === false ? 0 : 1]
    );
  }
  await pool.execute(
    `INSERT INTO megadesk_bot_script_triggers (script_id, client_id, trigger_keywords)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE trigger_keywords = VALUES(trigger_keywords)`,
    [scriptId, input.clientId, keywords]
  );
  return { scriptId };
}

export async function setKeywordScriptActive(
  clientId: string,
  scriptId: string,
  active: boolean,
  pool: any = getPool()
): Promise<void> {
  await pool.execute(
    "UPDATE megadesk_domain_bot_scripts SET active = ? WHERE script_id = ? AND client_id = ?",
    [active ? 1 : 0, scriptId, clientId]
  );
}

export async function deleteKeywordScript(clientId: string, scriptId: string, pool: any = getPool()): Promise<void> {
  await ensureTriggersTable(pool);
  await pool.execute("DELETE FROM megadesk_domain_bot_scripts WHERE script_id = ? AND client_id = ?", [scriptId, clientId]);
  await pool.execute("DELETE FROM megadesk_bot_script_triggers WHERE script_id = ? AND client_id = ?", [scriptId, clientId]);
}

/** Retorna o roteiro ativo cujo gatilho aparece como palavra/expressão inteira no texto do cliente. */
export function matchKeywordScript(scripts: BotKeywordScript[], text: string): BotKeywordScript | null {
  const haystack = ` ${normalizeKeywordText(text).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ")} `;
  for (const script of scripts) {
    if (!script.active || !script.responseText.trim()) continue;
    for (const keyword of script.triggerKeywords) {
      const needle = normalizeKeywordText(keyword).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
      if (needle && haystack.includes(` ${needle} `)) return script;
    }
  }
  return null;
}

export async function findKeywordScriptForMessage(
  clientId: string,
  text: string,
  pool: any = getPool()
): Promise<BotKeywordScript | null> {
  try {
    const scripts = await listKeywordScripts(clientId, pool);
    return matchKeywordScript(scripts, text);
  } catch {
    return null;
  }
}

