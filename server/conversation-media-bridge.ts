import type { Express, Request, Response } from "express";
import { randomUUID } from "crypto";
import { getPool } from "./db";
import { resolveOperationalSessionReadOnly } from "./_core/megadesk-session";
import {
  CONVERSATION_MEDIA_MAX_BYTES,
  decodeConversationMediaDataUrl,
  isSafeConversationMediaMime,
  parseConversationMediaReferenceV2,
  readConversationMedia,
  safeConversationMediaFileName,
} from "./conversation-media-storage";
import { findLegacyConversationMedia } from "./conversation-legacy-history";
import { hasConversationAccess } from "./routers-conversations";
import { normalizeProviderMessageReference } from "./conversation-provider-reference";
import { evoGetMediaBase64 } from "./evolution/client";
import { evolutionMediaDownloadEnvelope, parseEvolutionIncomingMessage } from "./evolution/webhook";
import { getSalePdfFile } from "./modules/erp/sales/documents-http";

function safeName(value: unknown): string {
  return safeConversationMediaFileName(value) ?? "arquivo";
}

function dataUrl(value: unknown): { mime: string; bytes: Buffer } | null {
  if (typeof value !== "string") return null;
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match || match[2].length % 4 !== 0 || !isSafeConversationMediaMime(match[1])) return null;
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > CONVERSATION_MEDIA_MAX_BYTES) return null;
  return { mime: match[1].toLowerCase(), bytes };
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export type ConversationMediaDiagnosticCode =
  | "AUTH"
  | "ACCESS"
  | "MESSAGE_NOT_FOUND"
  | "PRIVATE_STORAGE_READ_FAILURE"
  | "PROVIDER_FALLBACK_FAILURE"
  | "LEGACY_MEDIA_NOT_FOUND"
  | "INVALID_MEDIA_REFERENCE"
  | "BRIDGE_INTERNAL_FAILURE";

export function parseConversationMediaRange(value: unknown, size: number): { start: number; end: number } | null {
  if (typeof value !== "string" || !Number.isSafeInteger(size) || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start < 0 || start >= size || requestedEnd < start) return null;
  return { start, end: Math.min(requestedEnd, size - 1) };
}

type ConversationMediaLogger = Pick<Console, "warn">;

function reportDiagnostic(
  logger: ConversationMediaLogger,
  code: ConversationMediaDiagnosticCode,
  correlationId: string,
): void {
  try {
    logger.warn("[ConversationMediaBridge] media unavailable", { code, correlationId });
  } catch {
    // Observability must never change the safe public response.
  }
}

type ProviderMediaDownloader = typeof evoGetMediaBase64;

async function downloadProviderMedia(
  row: Record<string, any>,
  localMetadata: Record<string, unknown>,
  download: ProviderMediaDownloader,
): Promise<{ bytes: Buffer; mimeType: string; fileName?: string } | null> {
  if (row.provider !== "evolution" || typeof row.integrationId !== "string" || !row.integrationId) return null;
  const providerReference = normalizeProviderMessageReference(row.providerMessageReference);
  if (!providerReference) return null;
  const parsed = parseEvolutionIncomingMessage({ message: providerReference.message });
  const parsedMime = typeof parsed?.payload.mimeType === "string" ? parsed.payload.mimeType : "";
  const localMime = typeof localMetadata.mimeType === "string" ? localMetadata.mimeType : "";
  const downloadEnvelope = evolutionMediaDownloadEnvelope(providerReference);
  const result = await download(row.integrationId, downloadEnvelope);
  const declaredMime = result.mimetype || localMime || parsedMime;
  if (!declaredMime) return null;
  const encoded = result.base64.startsWith("data:")
    ? result.base64
    : `data:${declaredMime};base64,${result.base64}`;
  const decoded = decodeConversationMediaDataUrl(encoded, declaredMime);
  if (!decoded) return null;
  const parsedFileName = typeof parsed?.payload.fileName === "string" ? parsed.payload.fileName : undefined;
  const localFileName = typeof localMetadata.fileName === "string" ? localMetadata.fileName : undefined;
  const fileName = result.fileName || localFileName || parsedFileName;
  return { bytes: decoded.bytes, mimeType: decoded.mimeType, ...(fileName ? { fileName } : {}) };
}

export async function sendConversationMedia(req: Request, res: Response, pool = getPool()): Promise<void> {
  return createConversationMediaHandler(pool)(req, res);
}

export function createConversationMediaHandler(
  pool: Pick<ReturnType<typeof getPool>, "execute">,
  resolveIdentity: typeof resolveOperationalSessionReadOnly = resolveOperationalSessionReadOnly,
  readV2: typeof readConversationMedia = readConversationMedia,
  downloadProvider: ProviderMediaDownloader = evoGetMediaBase64,
  logger: ConversationMediaLogger = console,
  createCorrelationId: () => string = randomUUID,
) {
  return async (req: Request, res: Response): Promise<void> => {
   const correlationId = createCorrelationId();
   res.setHeader("X-Correlation-Id", correlationId);
   const identity = await resolveIdentity(req);
   if (!identity) { reportDiagnostic(logger, "AUTH", correlationId); res.status(401).end(); return; }
   if (!hasConversationAccess({
     operationalUserRole: identity.role,
     operationalPermissions: identity.permissions,
   })) { reportDiagnostic(logger, "ACCESS", correlationId); res.status(403).end(); return; }
  const { conversationId, messageId } = req.params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(conversationId) || !/^[A-Za-z0-9_-]{1,100}$/.test(messageId)) {
    reportDiagnostic(logger, "INVALID_MEDIA_REFERENCE", correlationId); res.status(400).end(); return;
  }
  try {
    const [rows] = await pool.execute(
      `SELECT m.media_reference AS mediaReference, m.provider_message_reference AS providerMessageReference,
        COALESCE(NULLIF(m.provider, ''), NULLIF(c.provider, ''), 'evolution') AS provider,
        COALESCE(NULLIF(m.integration_id, ''), NULLIF(c.integration_id, '')) AS integrationId,
        m.message_type AS messageType, m.message AS messageText,
        m.client_id AS clientId, c.client_id AS conversationClientId
       FROM megadesk_domain_conversations_messages m
       INNER JOIN megadesk_domain_conversations c ON c.conversation_id = m.conversation_id
       WHERE m.message_id = ? AND m.conversation_id = ? AND (m.client_id = ? OR c.client_id = ?) LIMIT 1`,
      [messageId, conversationId, identity.tenantId, identity.tenantId],
    ) as any[];
    let bytes: Buffer;
    let mimeType: string;
    let fileName: unknown;
    let messageType: unknown;
    if (rows.length) {
      const reference = record(rows[0].mediaReference);
      const v2 = parseConversationMediaReferenceV2(reference);
      let content: { bytes: Buffer; mimeType: string; fileName?: string } | null = null;
      if (v2) {
        try {
          content = await readV2({ clientId: identity.tenantId, reference: v2 });
        } catch {
          reportDiagnostic(logger, "PRIVATE_STORAGE_READ_FAILURE", correlationId);
          // Provider fallback below remains tenant- and attendance-scoped.
        }
      } else {
        const legacyContent = dataUrl(reference.mediaData);
        if (legacyContent) content = { bytes: legacyContent.bytes, mimeType: legacyContent.mime,
          ...(typeof reference.fileName === "string" ? { fileName: reference.fileName } : {}) };
      }
      if (!content) {
        // Quote document / Sale PDF resolution (e.g. storage: "quote_document", or orcamento-*.pdf, or caption "orçamento comercial O-22")
        const captionOrText = [
          typeof reference.caption === "string" ? reference.caption : "",
          typeof rows[0].messageText === "string" ? rows[0].messageText : "",
        ].join(" ");
        const quoteIdentifier =
          (typeof reference.publicId === "string" && reference.publicId) ||
          (typeof reference.url === "string" &&
            /\/api\/erp\/sales\/([^/?#]+)\/(?:pdf|documents)/i.exec(reference.url)?.[1]) ||
          (typeof reference.documentUrl === "string" &&
            /\/api\/erp\/sales\/([^/?#]+)\/documents/i.exec(reference.documentUrl)?.[1]) ||
          (typeof reference.orderNumber === "string" && reference.orderNumber) ||
          (typeof reference.url === "string" &&
            /\/api\/(?:crm\/quotes|erp\/sales)\/([^/?#]+)\/pdf/i.exec(reference.url)?.[1]) ||
          (typeof reference.fileName === "string" &&
            /or[çc]amento-([A-Za-z0-9_-]+)\.pdf/i.exec(reference.fileName)?.[1]) ||
          (typeof reference.fileName === "string" &&
            /\b(O-\d+)\b/i.exec(reference.fileName)?.[1]) ||
          /\b(O-\d+)\b/i.exec(captionOrText)?.[1] ||
          /or[çc]amento\s+comercial\s+\*?([A-Za-z0-9_-]+)\*?/i.exec(captionOrText)?.[1] ||
          /proposta\s+comercial\s+\*?([A-Za-z0-9_-]+)\*?/i.exec(captionOrText)?.[1] ||
          null;

        if (quoteIdentifier || reference.storage === "quote_document") {
          try {
            const quoteFile = quoteIdentifier ? await getSalePdfFile(
              {
                clientId: identity.tenantId,
                userId: identity.userId,
                role: identity.role,
                userName: null,
              },
              quoteIdentifier,
              undefined,
              {
                templatePublicId:
                  typeof reference.templatePublicId === "string" && reference.templatePublicId
                    ? reference.templatePublicId
                    : undefined,
              }
            ) : null;
            if (quoteFile) {
              content = {
                bytes: quoteFile.bytes,
                mimeType: quoteFile.mimeType,
                fileName: quoteFile.fileName,
              };
            }
          } catch {
            // Will fallback to provider or error diagnostic below
          }
        }
      }
      if (!content) {
        const providerReference = normalizeProviderMessageReference(rows[0].providerMessageReference);
        const effectiveIntegrationId = rows[0].integrationId || `megadesk-${identity.tenantId}`;
        const providerEligible = Boolean(providerReference);
        if (providerEligible) {
          try {
            content = await downloadProviderMedia({ ...rows[0], provider: "evolution", integrationId: effectiveIntegrationId }, reference, downloadProvider);
            if (!content) reportDiagnostic(logger, "PROVIDER_FALLBACK_FAILURE", correlationId);
          } catch {
            reportDiagnostic(logger, "PROVIDER_FALLBACK_FAILURE", correlationId);
          }
        } else if (!v2) {
          reportDiagnostic(logger, "INVALID_MEDIA_REFERENCE", correlationId);
        }
      }
      if (!content) { res.status(404).end(); return; }
      bytes = content.bytes;
      mimeType = content.mimeType;
      fileName = content.fileName;
      messageType = rows[0].messageType;
    } else {
      const [legacyRows] = await pool.execute(
        `SELECT messages_json AS messagesJson FROM megadesk_domain_conversations
         WHERE conversation_id = ? AND client_id = ? LIMIT 1`,
        [conversationId, identity.tenantId],
      ) as any[];
      if (!legacyRows.length) {
        reportDiagnostic(logger, "MESSAGE_NOT_FOUND", correlationId);
        res.status(404).end(); return;
      }
      const legacy = findLegacyConversationMedia(legacyRows[0]?.messagesJson, messageId);
      if (!legacy) {
        reportDiagnostic(logger, "LEGACY_MEDIA_NOT_FOUND", correlationId);
        res.status(404).end(); return;
      }
      const inlineContent = dataUrl(legacy?.mediaData);
      if (inlineContent) {
        bytes = inlineContent.bytes;
        mimeType = inlineContent.mime;
        fileName = legacy.fileName;
        messageType = legacy.messageType;
      } else {
        const legacyQuoteId =
          (typeof legacy.mediaData === "string" &&
            /\/api\/(?:erp\/sales|crm\/quotes)\/([^/?#]+)\/pdf/i.exec(legacy.mediaData)?.[1]) ||
          (typeof legacy.fileName === "string" &&
            /or[çc]amento-([A-Za-z0-9_-]+)\.pdf/i.exec(legacy.fileName)?.[1]) ||
          (typeof legacy.fileName === "string" &&
            /\b(O-\d+)\b/i.exec(legacy.fileName)?.[1]) ||
          null;
        const quoteFile = legacyQuoteId
          ? await getSalePdfFile(
              {
                clientId: identity.tenantId,
                userId: identity.userId,
                role: identity.role,
                userName: null,
              },
              legacyQuoteId
            ).catch(() => null)
          : null;
        if (!quoteFile) {
          reportDiagnostic(logger, "INVALID_MEDIA_REFERENCE", correlationId);
          res.status(404).end(); return;
        }
        bytes = quoteFile.bytes;
        mimeType = quoteFile.mimeType;
        fileName = quoteFile.fileName;
        messageType = legacy.messageType || "document";
      }
    }
    const inlineRequested = req.query?.inline === "1" || req.query?.inline === "true";
    const attachment =
      inlineRequested && mimeType === "application/pdf"
        ? false
        : (messageType === "document" || !/^(image|audio|video)\//.test(mimeType));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Disposition", `${attachment ? "attachment" : "inline"}; filename=\"${safeName(fileName)}\"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", "bytes");
    const requestedRange = req.headers.range;
    if (requestedRange !== undefined) {
      const range = parseConversationMediaRange(requestedRange, bytes.length);
      if (!range) {
        res.setHeader("Content-Range", `bytes */${bytes.length}`);
        res.status(416).end();
        return;
      }
      const body = bytes.subarray(range.start, range.end + 1);
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${bytes.length}`);
      res.setHeader("Content-Length", String(body.length));
      res.status(206).send(body);
      return;
    }
    res.setHeader("Content-Length", String(bytes.length));
    res.status(200).send(bytes);
  } catch {
    reportDiagnostic(logger, "BRIDGE_INTERNAL_FAILURE", correlationId);
    res.status(404).end();
  }
  };
}

export function registerConversationMediaBridge(app: Express): void {
  app.get("/api/conversations/:conversationId/messages/:messageId/media", (req, res) => void sendConversationMedia(req, res));
}
