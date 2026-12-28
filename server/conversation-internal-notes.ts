import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";

export interface InternalNoteTimelineItem {
  id: string;
  noteId: string;
  conversationId: string;
  sender: "internal_note";
  from: "internal_note";
  direction: "system";
  type: "internal_note";
  isInternalNote: true;
  status: "internal";
  agentName: string;
  authorUserId: string | null;
  text: string;
  message: string;
  timestamp: string;
}

type QueryablePool = {
  execute: (sql: string, values?: unknown[]) => Promise<any>;
};

let internalNotesTableEnsured = false;

export function resetInternalNotesTableEnsuredForTest(): void {
  internalNotesTableEnsured = false;
}

export async function ensureConversationInternalNotesTable(
  pool: QueryablePool
): Promise<void> {
  if (internalNotesTableEnsured) return;
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS megadesk_conversation_internal_notes (
      id BIGINT AUTO_INCREMENT NOT NULL,
      note_id VARCHAR(80) NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      conversation_id VARCHAR(80) NOT NULL,
      author_user_id VARCHAR(80) NULL,
      author_name_snapshot VARCHAR(180) NULL,
      content TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT pk_megadesk_conversation_internal_notes PRIMARY KEY (id),
      CONSTRAINT uq_mcin_note_id UNIQUE (note_id),
      INDEX idx_mcin_client_conv (client_id, conversation_id, created_at)
    )
  `);
  internalNotesTableEnsured = true;
}

function toIsoTimestamp(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? new Date().toISOString()
      : value.toISOString();
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(str)) {
    return str.replace(" ", "T") + "Z";
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}

export function mapInternalNoteRow(
  row: Record<string, any>
): InternalNoteTimelineItem {
  const noteId = String(row.noteId ?? row.note_id ?? "");
  const conversationId = String(
    row.conversationId ?? row.conversation_id ?? ""
  );
  const content = String(row.content ?? "");
  const authorName =
    String(
      row.authorName ??
        row.author_name_snapshot ??
        row.agentName ??
        "Equipe"
    ).trim() || "Equipe";
  const timestamp = toIsoTimestamp(row.createdAt ?? row.created_at);

  return {
    id: noteId,
    noteId,
    conversationId,
    sender: "internal_note",
    from: "internal_note",
    direction: "system",
    type: "internal_note",
    isInternalNote: true,
    status: "internal",
    agentName: authorName,
    authorUserId:
      typeof (row.authorUserId ?? row.author_user_id) === "string"
        ? String(row.authorUserId ?? row.author_user_id)
        : null,
    text: content,
    message: content,
    timestamp,
  };
}

export async function listConversationInternalNotes(
  pool: QueryablePool,
  params: { clientId: string; conversationId: string; limit?: number }
): Promise<InternalNoteTimelineItem[]> {
  await ensureConversationInternalNotesTable(pool);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(params.limit ?? 100)));
  const [rows] = await pool.execute(
    `SELECT n.note_id AS noteId,
            n.conversation_id AS conversationId,
            n.author_user_id AS authorUserId,
            COALESCE(NULLIF(TRIM(u.name), ''), NULLIF(TRIM(n.author_name_snapshot), ''), 'Equipe') AS authorName,
            n.content AS content,
            n.created_at AS createdAt
     FROM megadesk_conversation_internal_notes n
     LEFT JOIN megadesk_domain_client_users u
       ON u.client_id = n.client_id AND u.user_id = n.author_user_id
     WHERE n.client_id = ? AND n.conversation_id = ?
     ORDER BY n.created_at ASC, n.id ASC
     LIMIT ${safeLimit}`,
    [params.clientId, params.conversationId]
  );

  return (Array.isArray(rows) ? rows : []).map(mapInternalNoteRow);
}

/**
 * Creates a strictly internal note scoped to (clientId, conversationId).
 * NEVER invokes Evolution/WhatsApp and NEVER writes to customer-facing message tables.
 */
export async function createConversationInternalNote(
  pool: QueryablePool,
  params: {
    clientId: string;
    conversationId: string;
    authorUserId: string | null;
    authorFallbackName?: string | null;
    content: string;
  }
): Promise<InternalNoteTimelineItem> {
  const cleanContent = params.content.trim();
  if (!cleanContent) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A nota interna não pode ficar vazia.",
    });
  }

  await ensureConversationInternalNotesTable(pool);

  // Confirma isolamento multitenant: a conversa precisa pertencer ao clientId autenticado
  const [convRows] = await pool.execute(
    `SELECT conversation_id
     FROM megadesk_domain_conversations
     WHERE client_id = ? AND conversation_id = ?
     LIMIT 1`,
    [params.clientId, params.conversationId]
  );
  if (!Array.isArray(convRows) || convRows.length === 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Atendimento não encontrado.",
    });
  }

  let authorName = (params.authorFallbackName ?? "").trim();
  if (params.authorUserId) {
    const [userRows] = await pool.execute(
      `SELECT name
       FROM megadesk_domain_client_users
       WHERE client_id = ? AND user_id = ?
       LIMIT 1`,
      [params.clientId, params.authorUserId]
    );
    const dbName = String((userRows as any[])?.[0]?.name ?? "").trim();
    if (dbName) authorName = dbName;
  }
  if (!authorName) authorName = "Equipe";

  const noteId = `note-${randomUUID()}`;
  const createdAtIso = new Date().toISOString();

  await pool.execute(
    `INSERT INTO megadesk_conversation_internal_notes
       (note_id, client_id, conversation_id, author_user_id, author_name_snapshot, content)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      noteId,
      params.clientId,
      params.conversationId,
      params.authorUserId,
      authorName,
      cleanContent,
    ]
  );

  return mapInternalNoteRow({
    noteId,
    conversationId: params.conversationId,
    authorUserId: params.authorUserId,
    authorName,
    content: cleanContent,
    createdAt: createdAtIso,
  });
}

