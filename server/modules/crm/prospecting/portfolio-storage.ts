import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Express, Request, Response } from "express";
import { resolveOperationalSessionReadOnly } from "../../../_core/megadesk-session";
import { hasCrmAccess } from "../../../crm-access";
import { buildContentDisposition, sanitizeFileName, validateClientId } from "../../erp/suppliers/files-storage";
import { getPool } from "../../../db";

export const PORTFOLIO_PDF_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const PORTFOLIO_MAX_FILES_PER_TENANT = 5;

const PDF_MAGIC_HEADER = Buffer.from("%PDF-", "ascii");
const UUID_FILE_ID_REGEX = /^ppf-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ProspectingPortfolioFileMeta {
  id: string;
  fileName: string;
  mimeType: "application/pdf";
  byteSize: number;
  sha256: string;
  uploadedAt: string;
}

export function resolvePortfolioStorageRoot(): string {
  const configured =
    process.env.MEGADESK_PORTFOLIO_STORAGE_DIR?.trim() ||
    process.env.MEGADESK_MEDIA_ROOT?.trim() ||
    process.env.MEGADESK_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);
  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) return path.resolve(path.join(localAppData, "MegaDesk", "media"));
  return "/opt/megadesk/storage";
}

function resolveTenantPortfolioDir(clientId: string): string {
  validateClientId(clientId);
  const root = resolvePortfolioStorageRoot();
  const tenantDir = path.resolve(root, "prospecting-portfolios", clientId);
  if (!tenantDir.startsWith(path.resolve(root, "prospecting-portfolios") + path.sep)) {
    throw new Error("Caminho de storage inválido para o tenant.");
  }
  return tenantDir;
}

function resolveTenantPortfolioFilePath(clientId: string, fileId: string): string {
  if (!UUID_FILE_ID_REGEX.test(fileId)) {
    throw new Error("Identificador de arquivo PDF inválido.");
  }
  const tenantDir = resolveTenantPortfolioDir(clientId);
  const fullPath = path.resolve(tenantDir, `${fileId}.pdf`);
  if (!fullPath.startsWith(tenantDir + path.sep)) {
    throw new Error("Caminho de arquivo PDF inválido.");
  }
  return fullPath;
}

export function decodeAndValidatePortfolioPdf(input: {
  fileName: string;
  mimeType: string;
  base64Data: string;
}): { safeFileName: string; bytes: Buffer; sha256: string } {
  const rawName = String(input.fileName || "").trim();
  const safeFileName = sanitizeFileName(rawName);
  if (!safeFileName.toLowerCase().endsWith(".pdf")) {
    throw new Error("Apenas arquivos com extensão .pdf são permitidos.");
  }
  const mime = String(input.mimeType || "").trim().toLowerCase();
  if (mime && mime !== "application/pdf" && mime !== "application/x-pdf") {
    throw new Error("Tipo de arquivo inválido: envie um documento PDF (application/pdf).");
  }

  const cleanedBase64 = String(input.base64Data || "")
    .replace(/^data:application\/(?:x-)?pdf;base64,/i, "")
    .replace(/\s+/g, "");
  if (!cleanedBase64) {
    throw new Error("Conteúdo do arquivo PDF está vazio.");
  }

  const bytes = Buffer.from(cleanedBase64, "base64");
  if (bytes.length === 0) {
    throw new Error("Arquivo PDF vazio ou inválido.");
  }
  if (bytes.length > PORTFOLIO_PDF_MAX_BYTES) {
    throw new Error("O PDF excede o limite máximo permitido de 10 MB.");
  }
  if (bytes.length < PDF_MAGIC_HEADER.length || !bytes.subarray(0, 5).equals(PDF_MAGIC_HEADER)) {
    throw new Error("O arquivo enviado não possui assinatura válida de documento PDF (%PDF-).");
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { safeFileName, bytes, sha256 };
}

export async function savePortfolioPdfToDisk(
  clientId: string,
  input: { fileName: string; mimeType: string; base64Data: string }
): Promise<ProspectingPortfolioFileMeta> {
  const { safeFileName, bytes, sha256 } = decodeAndValidatePortfolioPdf(input);
  const fileId = `ppf-${randomUUID()}`;
  const tenantDir = resolveTenantPortfolioDir(clientId);
  await mkdir(tenantDir, { recursive: true });
  const targetPath = resolveTenantPortfolioFilePath(clientId, fileId);
  await writeFile(targetPath, bytes);
  return {
    id: fileId,
    fileName: safeFileName,
    mimeType: "application/pdf",
    byteSize: bytes.length,
    sha256,
    uploadedAt: new Date().toISOString(),
  };
}

export async function readPortfolioPdfFromDisk(
  clientId: string,
  fileId: string
): Promise<Buffer | null> {
  try {
    const targetPath = resolveTenantPortfolioFilePath(clientId, fileId);
    return await readFile(targetPath);
  } catch {
    return null;
  }
}

export async function deletePortfolioPdfFromDisk(
  clientId: string,
  fileId: string
): Promise<void> {
  try {
    const targetPath = resolveTenantPortfolioFilePath(clientId, fileId);
    await rm(targetPath, { force: true });
  } catch {
    // Arquivo já ausente
  }
}

export function parsePortfolioFilesJson(raw: unknown): ProspectingPortfolioFileMeta[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ProspectingPortfolioFileMeta =>
          Boolean(item) &&
          typeof item.id === "string" &&
          UUID_FILE_ID_REGEX.test(item.id) &&
          typeof item.fileName === "string" &&
          item.fileName.trim().length > 0
      )
      .map((item) => ({
        id: item.id,
        fileName: sanitizeFileName(item.fileName),
        mimeType: "application/pdf",
        byteSize: Number(item.byteSize) || 0,
        sha256: String(item.sha256 || ""),
        uploadedAt: String(item.uploadedAt || new Date().toISOString()),
      }));
  } catch {
    return [];
  }
}

export function buildPortfolioDownloadUrl(fileId: string): string {
  return `/api/crm/prospecting/portfolio/${encodeURIComponent(fileId)}`;
}

export function createPortfolioDownloadHandler(
  sessionResolver: typeof resolveOperationalSessionReadOnly = resolveOperationalSessionReadOnly
) {
  return async (req: Request, res: Response): Promise<void> => {
    const session = await sessionResolver(req);
    if (!session) {
      res.status(401).end();
      return;
    }
    if (!hasCrmAccess({ operationalUserRole: session.role, operationalPermissions: session.permissions })) {
      res.status(403).end();
      return;
    }

    const fileId = String(req.params.fileId || "").trim();
    if (!UUID_FILE_ID_REGEX.test(fileId)) {
      res.status(400).end();
      return;
    }

    try {
      const pool = getPool();
      const [rows] = (await pool.query(
        `SELECT portfolio_files_json AS portfolioFilesJson
         FROM megadesk_crm_prospecting_ai_profiles
         WHERE client_id = ?
         LIMIT 1`,
        [session.tenantId]
      )) as any[];
      const files = parsePortfolioFilesJson(rows?.[0]?.portfolioFilesJson);
      const meta = files.find((f) => f.id === fileId);
      if (!meta) {
        res.status(404).end();
        return;
      }

      const bytes = await readPortfolioPdfFromDisk(session.tenantId, meta.id);
      if (!bytes) {
        res.status(404).end();
        return;
      }

      const disposition = req.query.download === "1" ? "attachment" : "inline";
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", buildContentDisposition(meta.fileName, disposition));
      res.setHeader("Content-Length", String(bytes.length));
      res.status(200).send(bytes);
    } catch {
      res.status(500).end();
    }
  };
}

export function registerProspectingPortfolioRoutes(app: Express): void {
  app.get("/api/crm/prospecting/portfolio/:fileId", createPortfolioDownloadHandler());
}
