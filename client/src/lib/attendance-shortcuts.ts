/**
 * Shared helpers for Attendance message shortcuts (/key -> message)
 * with normalization, slash-command detection, filtering, expansion and per-user local fallback.
 */

export interface AttendanceShortcut {
  id?: string;
  key: string;
  message: string;
}

export interface SlashShortcutMatch {
  query: string;
  startIndex: number;
  endIndex: number;
}

export const ATTENDANCE_SHORTCUTS_EVENT =
  "megadesk:attendance-shortcuts-updated";

const SESSION_KEY = "megadesk_session_v1";
const STORAGE_PREFIX = "megadesk_attendance_shortcuts_v1_";

function readSessionScopeKey(): string {
  if (typeof window === "undefined") return "default::anon";
  try {
    const raw = window.localStorage?.getItem(SESSION_KEY);
    if (!raw) return "default::anon";
    const parsed = JSON.parse(raw) as {
      clientId?: string;
      userId?: string;
      userEmail?: string;
    };
    const tenant = (parsed.clientId || "default").trim();
    const user = (parsed.userId || parsed.userEmail || "anon")
      .trim()
      .toLowerCase();
    return `${tenant}::${user}`;
  } catch {
    return "default::anon";
  }
}

export function normalizeShortcutKey(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/^\/+/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 50);
}

export function normalizeAttendanceShortcutsList(
  list: ReadonlyArray<{ id?: string; key?: string; shortcutKey?: string; message?: string; shortcutMessage?: string }> | null | undefined
): AttendanceShortcut[] {
  if (!Array.isArray(list)) return [];
  const byKey = new Map<string, AttendanceShortcut>();
  for (const raw of list) {
    const key = normalizeShortcutKey(raw?.key ?? raw?.shortcutKey ?? "");
    const message = String(raw?.message ?? raw?.shortcutMessage ?? "").trim();
    if (!key || !message) continue;
    byKey.set(key, {
      id: raw?.id,
      key,
      message,
    });
  }
  return Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export function readLocalAttendanceShortcuts(scopeKey?: string): AttendanceShortcut[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage?.getItem(
      `${STORAGE_PREFIX}${scopeKey ?? readSessionScopeKey()}`
    );
    if (!raw) return [];
    return normalizeAttendanceShortcutsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function writeLocalAttendanceShortcuts(
  shortcuts: ReadonlyArray<AttendanceShortcut>,
  scopeKey?: string
): AttendanceShortcut[] {
  const normalized = normalizeAttendanceShortcutsList(shortcuts);
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem(
        `${STORAGE_PREFIX}${scopeKey ?? readSessionScopeKey()}`,
        JSON.stringify(normalized)
      );
      window.dispatchEvent(new CustomEvent(ATTENDANCE_SHORTCUTS_EVENT));
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

/**
 * Detects an active `/shortcut` token at the cursor (or end of input).
 * Examples:
 *  - "/" -> { query: "", startIndex: 0, endIndex: 1 }
 *  - "/saud" -> { query: "saud", startIndex: 0, endIndex: 5 }
 *  - "Olá! /pix" -> { query: "pix", startIndex: 5, endIndex: 9 }
 *  - "https://site.com" -> null (not preceded by start-of-string or whitespace)
 */
export function detectActiveSlashShortcutQuery(
  text: string,
  cursorPosition?: number
): SlashShortcutMatch | null {
  const pos =
    typeof cursorPosition === "number" && cursorPosition >= 0
      ? Math.min(cursorPosition, text.length)
      : text.length;
  const beforeCursor = text.slice(0, pos);
  const match = /(^|\s)\/([a-zA-Z0-9_]*)$/.exec(beforeCursor);
  if (!match) return null;
  const leadingWhitespaceLength = match[1].length;
  const startIndex = match.index + leadingWhitespaceLength;
  const query = (match[2] ?? "").toLowerCase();
  return {
    query,
    startIndex,
    endIndex: pos,
  };
}

export function filterAttendanceShortcuts(
  shortcuts: ReadonlyArray<AttendanceShortcut>,
  query: string
): AttendanceShortcut[] {
  const cleanQuery = normalizeShortcutKey(query);
  if (!cleanQuery) return [...shortcuts];

  const exact: AttendanceShortcut[] = [];
  const startsWith: AttendanceShortcut[] = [];
  const contains: AttendanceShortcut[] = [];

  for (const shortcut of shortcuts) {
    const key = shortcut.key.toLowerCase();
    const msg = shortcut.message.toLowerCase();
    if (key === cleanQuery) {
      exact.push(shortcut);
    } else if (key.startsWith(cleanQuery)) {
      startsWith.push(shortcut);
    } else if (key.includes(cleanQuery) || msg.includes(cleanQuery)) {
      contains.push(shortcut);
    }
  }

  return [...exact, ...startsWith, ...contains];
}

export function applyAttendanceShortcut(
  text: string,
  match: SlashShortcutMatch,
  shortcut: AttendanceShortcut
): { nextText: string; nextCursorPosition: number } {
  const before = text.slice(0, match.startIndex);
  const after = text.slice(match.endIndex);
  const nextText = `${before}${shortcut.message}${after}`;
  const nextCursorPosition = before.length + shortcut.message.length;
  return { nextText, nextCursorPosition };
}

