import { randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { getPool } from "../../../db";
import { resolveOperationalSessionReadOnly } from "../../../_core/megadesk-session";
import { buildContentDisposition } from "../suppliers/files-storage";
import { parseHttpByteRange } from "../suppliers/files-router";
import { ErpDomainError } from "../errors";
import { saleDocumentDownloadInput } from "./documents-contracts";
import { SaleDocumentService } from "./documents-service";

const service = new SaleDocumentService();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_CODE_REGEX = /^[A-Za-z0-9_.-]{1,80}$/;

export type ResolvedSaleOrder = {
  publicId: string;
  clientId: string;
  orderNumber: string;
};

export async function resolveSaleOrder(
  clientId: string,
  codeOrId: string
): Promise<ResolvedSaleOrder | null> {
  const trimmed = codeOrId.trim();
  if (!trimmed) return null;

  if (UUID_REGEX.test(trimmed)) {
    return { publicId: trimmed, clientId, orderNumber: trimmed };
  }

  const pool = getPool();
  if (!pool) return null;

  // Limpa prefixos e sufixos comuns (ex: orcamento-O-23.pdf -> O-23)
  const cleanCode = trimmed
    .replace(/^or[çc]amento[-_ ]*/i, "")
    .replace(/\.pdf$/i, "")
    .trim();

  const candidates = new Set<string>();
  if (trimmed) candidates.add(trimmed);
  if (cleanCode) candidates.add(cleanCode);

  // Variações numéricas ou com prefixo O-
  if (/^\d+$/.test(cleanCode)) {
    candidates.add(`O-${cleanCode}`);
    candidates.add(`o-${cleanCode}`);
  } else if (/^o-\d+$/i.test(cleanCode)) {
    candidates.add(cleanCode.toUpperCase());
    candidates.add(cleanCode.slice(2));
  }

  // Tenta extrair padrão O-23 de strings maiores como "Orcamento - FaYers Company - O-23"
  const embeddedO = /\b(O-\d+)\b/i.exec(trimmed)?.[1] || /\b(O-\d+)\b/i.exec(cleanCode)?.[1];
  if (embeddedO) {
    candidates.add(embeddedO.toUpperCase());
    candidates.add(embeddedO.slice(2));
  }

  // 1. Busca com escopo do tenant informado
  for (const cand of candidates) {
    try {
      const [rows] = await pool.execute<any[]>(
        `SELECT public_id, client_id, order_number FROM erp_sale_orders 
         WHERE (client_id = ? OR ? = '') 
           AND (public_id = ? OR order_number = ? OR UPPER(order_number) = UPPER(?)) 
         LIMIT 1`,
        [clientId, clientId, cand, cand, cand]
      );
      if (rows && rows[0]?.public_id) {
        return {
          publicId: String(rows[0].public_id),
          clientId: String(rows[0].client_id),
          orderNumber: String(rows[0].order_number),
        };
      }
    } catch (err) {
      console.warn("[resolveSaleOrder] Erro ao consultar erp_sale_orders com clientId:", err);
    }
  }

  // 2. Fallback por arquivo de documento gerado (ex: orçamento O-27 convertido em venda V-14)
  if (clientId) {
    for (const cand of candidates) {
      const likePattern = `%${cand}%`;
      try {
        const [docRows] = await pool.execute<any[]>(
          `SELECT o.public_id, o.client_id, o.order_number
           FROM erp_sale_documents d
           INNER JOIN megadesk_crm_client_files f
             ON f.client_id = d.client_id AND f.id = d.client_file_id
           INNER JOIN erp_sale_orders o
             ON o.client_id = d.client_id AND o.id = d.sale_order_id
           WHERE d.client_id = ? AND d.state = 'active' AND f.state = 'active'
             AND (f.file_name = ? OR f.file_name LIKE ?)
           ORDER BY d.id DESC LIMIT 1`,
          [clientId, cand, likePattern]
        );
        if (docRows && docRows[0]?.public_id) {
          return {
            publicId: String(docRows[0].public_id),
            clientId: String(docRows[0].client_id),
            orderNumber: String(docRows[0].order_number),
          };
        }
      } catch (err) {
        console.warn("[resolveSaleOrder] Erro ao consultar erp_sale_documents por file_name:", err);
      }
    }
  }

  // 3. Fallback sem restrição de tenant (ex: admin ou cross-tenant)
  for (const cand of candidates) {
    try {
      const [fallbackRows] = await pool.execute<any[]>(
        `SELECT public_id, client_id, order_number FROM erp_sale_orders 
         WHERE public_id = ? OR order_number = ? OR UPPER(order_number) = UPPER(?) 
         ORDER BY id DESC LIMIT 1`,
        [cand, cand, cand]
      );
      if (fallbackRows && fallbackRows[0]?.public_id) {
        return {
          publicId: String(fallbackRows[0].public_id),
          clientId: String(fallbackRows[0].client_id),
          orderNumber: String(fallbackRows[0].order_number),
        };
      }
    } catch (err) {
      console.warn("[resolveSaleOrder] Erro ao consultar erp_sale_orders sem clientId:", err);
    }
  }

  // Se for UUID válido e não encontrou no banco (ex: testes com mocks)
  if (UUID_REGEX.test(trimmed)) {
    return { publicId: trimmed, clientId, orderNumber: trimmed };
  }

  return null;
}

export async function resolveSalePublicId(
  clientId: string,
  codeOrId: string
): Promise<string | null> {
  const resolved = await resolveSaleOrder(clientId, codeOrId);
  return resolved?.publicId ?? null;
}

export function createSaleDocumentDownloadHandler(
  documentService: SaleDocumentService = service,
  sessionResolver: typeof resolveOperationalSessionReadOnly = resolveOperationalSessionReadOnly
) {
  return async (req: Request, res: Response): Promise<void> => {
    const session = await sessionResolver(req);
    if (!session) {
      res.status(401).end();
      return;
    }
    if (!session.permissions.includes("erp")) {
      res.status(403).end();
      return;
    }
    const parsed = saleDocumentDownloadInput.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).end();
      return;
    }
    try {
      const file = await documentService.getForDownload(
        {
          clientId: session.tenantId,
          userId: session.userId,
          userName: null,
          role: session.role,
        },
        parsed.data.salePublicId,
        parsed.data.documentPublicId
      );
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox");
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader("Accept-Ranges", "bytes");
      const previewable = new Set([
        "application/pdf",
        "image/png",
        "image/jpeg",
        "image/webp",
      ]);
      const preview = req.query.preview === "1" || req.query.inline === "1";
      res.setHeader(
        "Content-Disposition",
        buildContentDisposition(
          file.fileName,
          preview && previewable.has(file.mimeType) ? "inline" : "attachment"
        )
      );
      const range = parseHttpByteRange(req.headers.range, file.bytes.length);
      if (range === "INVALID") {
        res.setHeader("Content-Range", `bytes */${file.bytes.length}`);
        res.status(416).end();
        return;
      }
      if (range) {
        const chunk = file.bytes.subarray(range.start, range.end + 1);
        res.setHeader(
          "Content-Range",
          `bytes ${range.start}-${range.end}/${file.bytes.length}`
        );
        res.setHeader("Content-Length", String(chunk.length));
        res.status(206).send(chunk);
        return;
      }
      res.setHeader("Content-Length", String(file.bytes.length));
      res.status(200).send(file.bytes);
    } catch (error) {
      if (error instanceof ErpDomainError) {
        res.status(
          error.code === "NOT_FOUND"
            ? 404
            : error.code === "FORBIDDEN"
              ? 403
              : 400
        ).end();
        return;
      }
      res.status(500).end();
    }
  };
}

export async function getSalePdfFile(
  identity: { clientId: string; userId: string; role: any; userName?: string | null },
  rawIdentifier: string,
  documentService: SaleDocumentService = service,
  options?: { fresh?: boolean; templatePublicId?: string }
): Promise<{ bytes: Buffer; mimeType: string; fileName: string } | null> {
  const resolved = await resolveSaleOrder(identity.clientId, rawIdentifier);
  const salePublicId = resolved?.publicId || (UUID_REGEX.test(rawIdentifier.trim()) ? rawIdentifier.trim() : null);
  if (!salePublicId) return null;
  const effectiveClientId = resolved?.clientId || identity.clientId;
  const fullIdentity = {
    clientId: effectiveClientId,
    userId: identity.userId,
    userName: identity.userName ?? null,
    role: identity.role,
  };
  if (!options?.fresh) {
    try {
      const docs = await documentService.list(fullIdentity, salePublicId);
      const activeQuotePdf = docs.find(d => d.documentType === "quote_pdf" && d.state === "active");
      if (activeQuotePdf) {
        const downloaded = await documentService.getForDownload(
          fullIdentity,
          salePublicId,
          activeQuotePdf.publicId
        );
        if (downloaded?.bytes && downloaded.bytes.length > 0) {
          return downloaded;
        }
      }
    } catch (err) {
      console.warn("[getSalePdfFile] Arquivo físico ausente no storage, regerando PDF JIT:", err);
    }
  }

  try {
    const { QuotePdfService } = await import("./quote-pdf-service");
    const quotePdfService = new QuotePdfService();
    const generated = await quotePdfService.generateWithBuffer(
      { ...fullIdentity, role: "admin" },
      {
        salePublicId,
        idempotencyKey: randomUUID(),
        templatePublicId: options?.templatePublicId,
      }
    );
    if (generated?.bytes && generated.bytes.length > 0) {
      return {
        bytes: generated.bytes,
        mimeType: "application/pdf",
        fileName: generated.document.fileName,
      };
    }
  } catch (genErr) {
    console.warn("[getSalePdfFile] Fallback para renderQuotePdf em memória:", genErr);
  }

  const [{ SaleRepository }, { getCompanySettings }, { renderQuotePdf }] = await Promise.all([
    import("./repository"),
    import("../../../db-company"),
    import("./quote-pdf"),
  ]);
  const repo = new SaleRepository();
  const quote = await repo.detail(effectiveClientId, salePublicId);
  if (!quote) return null;
  const company = await getCompanySettings(effectiveClientId).catch(() => null);
  let fallbackTemplate: {
    name?: string | null;
    niche?: string | null;
    layoutConfig?: Record<string, unknown> | null;
  } | null = null;
  try {
    const pool = getPool();
    const [tplRows] = await pool.execute<any[]>(
      `SELECT name, niche, layout_config FROM megadesk_crm_quote_templates
       WHERE client_id = ? ${options?.templatePublicId ? "AND public_id = ?" : "ORDER BY is_default DESC, created_at DESC"} LIMIT 1`,
      options?.templatePublicId ? [effectiveClientId, options.templatePublicId] : [effectiveClientId]
    );
    if (tplRows && tplRows[0]) {
      fallbackTemplate = {
        name: tplRows[0].name ? String(tplRows[0].name) : null,
        niche: tplRows[0].niche ? String(tplRows[0].niche) : null,
        layoutConfig:
          typeof tplRows[0].layout_config === "string"
            ? JSON.parse(tplRows[0].layout_config)
            : (tplRows[0].layout_config ?? null),
      };
    }
  } catch {
    // Fallback cleanly without template metadata
  }
  const bytes = renderQuotePdf({
    clientId: effectiveClientId,
    company: {
      name: company?.companyName ?? null,
      email: company?.primaryEmail ?? null,
      phone: company?.primaryPhone ?? null,
      whatsapp: company?.primaryWhatsapp ?? null,
      address: company?.address ?? null,
    },
    template: fallbackTemplate,
    quote: {
      number: quote.orderNumber,
      issuedOn: quote.commercialDate,
      customerName: quote.customerName,
      customerPhone: (quote as any).customerPhone ?? null,
      customerCpfCnpj: (quote as any).customerCpfCnpj ?? null,
      customerCity: (quote as any).customerCity ?? null,
      customerState: (quote as any).customerState ?? null,
      customerCep: (quote as any).customerCep ?? null,
      customerAddress: (quote as any).customerAddress ?? null,
      customerAddressNumber: (quote as any).customerAddressNumber ?? null,
      commercialStatus: quote.commercialStatus,
      paymentMethod: quote.paymentMethod ?? null,
      paymentTerms: quote.paymentTerms,
      notes: quote.notes,
      rentalStartDate: (quote as any).rentalStartDate || (quote as any).expectedDate || null,
      rentalEndDate: (quote as any).rentalEndDate ?? null,
      documentCustomName: (quote as any).documentCustomName ?? null,
      serviceMetadata: (quote as any).serviceMetadata ?? null,
      items: quote.items.map(item => ({
        description: item.productName,
        sku: item.sku,
        technicalSpecs: (item as any).technicalSpecs ?? null,
        dimensions: (item as any).dimensions ?? null,
        quantity: item.quantity,
        unit: item.unit,
        unitPriceCents: item.unitPriceCents,
        discountCents: item.discountCents,
        lineTotalCents: item.lineTotalCents,
      })),
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      freightCents: quote.freightCents,
      chargesCents: quote.chargesCents,
      totalCents: quote.totalCents,
    },
  });
  return {
    bytes,
    mimeType: "application/pdf",
    fileName: `orcamento-${quote.orderNumber}.pdf`,
  };
}

export function createDirectSalePdfDownloadHandler(
  documentService: SaleDocumentService = service,
  sessionResolver: typeof resolveOperationalSessionReadOnly = resolveOperationalSessionReadOnly
) {
  return async (req: Request, res: Response): Promise<void> => {
    const session = await sessionResolver(req);
    if (!session) {
      res.status(401).end();
      return;
    }
    if (
      !session.permissions.includes("erp") &&
      !session.permissions.includes("crm") &&
      !session.permissions.includes("conversations") &&
      !session.permissions.includes("active-attendance")
    ) {
      res.status(403).end();
      return;
    }
    const rawIdentifier = req.params.salePublicId || req.params.publicId || req.params.codeOrId;
    if (!rawIdentifier || typeof rawIdentifier !== "string") {
      res.status(400).end();
      return;
    }
    const queryTenant = typeof req.query?.tenantId === "string" ? req.query.tenantId : typeof req.query?.tenant_id === "string" ? req.query.tenant_id : undefined;
    const headerTenant = req.headers["x-tenant-id"] || queryTenant;
    const effectiveTenantId = (session.role === "admin" && typeof headerTenant === "string" && headerTenant.trim())
      ? headerTenant.trim()
      : session.tenantId;

    try {
      const identity = {
        clientId: effectiveTenantId,
        userId: session.userId,
        userName: null,
        role: session.role,
      };
      const fresh = req.query?.fresh === "1" || req.query?.fresh === "true";
      const templatePublicId =
        typeof req.query?.templatePublicId === "string" && req.query.templatePublicId.trim()
          ? req.query.templatePublicId.trim()
          : undefined;
      const file = await getSalePdfFile(identity, rawIdentifier, documentService, {
        fresh,
        templatePublicId,
      });
      if (!file) {
        res.status(404).end();
        return;
      }
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        buildContentDisposition(file.fileName, "inline")
      );
      res.setHeader("Content-Length", String(file.bytes.length));
      res.status(200).send(file.bytes);
    } catch (error) {
      if (error instanceof ErpDomainError) {
        res.status(error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : 400).end();
        return;
      }
      res.status(500).end();
    }
  };
}

export function registerSaleDocumentRoutes(app: Express): void {
  const directPdfHandler = createDirectSalePdfDownloadHandler();

  app.get(
    "/api/erp/sales/:salePublicId/documents/:documentPublicId",
    createSaleDocumentDownloadHandler()
  );
  app.get(
    "/api/erp/sales/:salePublicId/pdf",
    directPdfHandler
  );
  app.get(
    "/api/crm/quotes/:codeOrId/pdf",
    directPdfHandler
  );
}
