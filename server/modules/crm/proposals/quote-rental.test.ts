import { describe, expect, it, vi, beforeEach } from "vitest";
import * as dbMod from "../../../db";
import * as companyDbMod from "../../../db-company";
import { QuoteTemplatesService } from "./quote-templates";
import { QuotePdfService } from "../../erp/sales/quote-pdf-service";
import {
  isRentalEventsQuoteEnabled,
  RENTAL_EVENTS_TENANT_ID,
} from "../../../../shared/rental-events";
import { isRentalEventsQuote, renderQuotePdf } from "../../erp/sales/quote-pdf";
import { renderRentalEventsQuotePages } from "./quote-rental-html";

function makeSampleQuoteInput(overrides: Partial<Parameters<typeof renderQuotePdf>[0]> = {}) {
  return {
    clientId: RENTAL_EVENTS_TENANT_ID,
    company: {
      name: "FaYerS Company LTDA",
      email: "contato@jceventos.test",
      phone: "41999998888",
      address: "Curitiba/PR",
    },
    template: null,
    quote: {
      number: "ORC-0042",
      issuedOn: "2026-12-08",
      customerName: "Produtora Horizonte LTDA",
      customerPhone: "41998815946",
      customerCpfCnpj: "12.345.678/0001-99",
      customerCity: "Curitiba",
      customerState: "PR",
      commercialStatus: "draft",
      paymentMethod: "PIX",
      paymentTerms: "50% na reserva e 50% na entrega",
      notes: "Montagem no local a partir das 08h.",
      rentalStartDate: "2026-12-15",
      rentalEndDate: "2026-12-18",
      items: [
        {
          description: "Tenda Piramidal Cristal",
          sku: "TND-01",
          technicalSpecs: "Estrutura em aço galvanizado com lona antichamas",
          dimensions: "5m x 5m",
          quantity: "2",
          unit: "unit",
          unitPriceCents: 85000,
          discountCents: 0,
          lineTotalCents: 170000,
        },
      ],
      subtotalCents: 170000,
      discountCents: 0,
      freightCents: 15000,
      chargesCents: 0,
      totalCents: 185000,
    },
    ...overrides,
  };
}

describe("Orçamento de Locação (locacao_eventos) — Isolamento e Renderização", () => {
  it("ativa a flag exclusivamente para FaYerS Company LTDA", () => {
    expect(isRentalEventsQuoteEnabled(RENTAL_EVENTS_TENANT_ID)).toBe(true);
    expect(isRentalEventsQuoteEnabled("cliente-outro-tenant")).toBe(false);
    expect(isRentalEventsQuoteEnabled(null)).toBe(false);
  });

  it("mantém o PDF padrão para outros tenants sem vazar layout locacao_eventos", () => {
    const otherInput = makeSampleQuoteInput({ clientId: "cliente-outro-tenant" });
    expect(isRentalEventsQuote(otherInput)).toBe(false);

    const pdfStr = renderQuotePdf(otherInput).toString("latin1");
    expect(pdfStr).not.toContain("ORCAMENTO DE LOCACAO");
    expect(pdfStr).not.toContain("DETALHAMENTO DOS EQUIPAMENTOS");
  });

  it("gera PDF monocromático locacao_eventos para FaYerS com dados fiscais, datas e colunas corretas", () => {
    const fayersInput = makeSampleQuoteInput();
    expect(isRentalEventsQuote(fayersInput)).toBe(true);

    const pdfStr = renderQuotePdf(fayersInput).toString("latin1");
    expect(pdfStr).toContain("JC Loca");
    expect(pdfStr).toContain("24.956.341 Cristiane Algarte Alves");
    expect(pdfStr).toContain("24.956.341/0001-01");
    expect(pdfStr).toContain("Laudelino Ferreira Lopes, 3299");
    expect(pdfStr).toContain("ORCAMENTO DE LOCACAO");
    expect(pdfStr).toContain("#O - 0042");
    expect(pdfStr).toContain("Emissao: 08/12/2026");
    expect(pdfStr).toContain("DADOS DO CLIENTE");
    expect(pdfStr).toContain("DADOS DA LOCACAO");
    expect(pdfStr).toContain("15/12/2026");
    expect(pdfStr).toContain("18/12/2026");
    expect(pdfStr).toContain("DETALHAMENTO DOS EQUIPAMENTOS");
    expect(pdfStr).toContain("EQUIPAMENTO");
    expect(pdfStr).toContain("INFORMACAO TECNICA");
    expect(pdfStr).toContain("MEDIDAS");
    expect(pdfStr).toContain("5m x 5m");
    expect(pdfStr).toContain("TOTAL GERAL:");
    expect(pdfStr).toContain("Pagina 1 de 1");
  });

  it("realiza quebra automática de página no PDF e HTML quando há mais de 9 itens", () => {
    const manyItems = Array.from({ length: 12 }, (_, idx) => ({
      description: `Equipamento Evento ${idx + 1}`,
      sku: `EQ-${idx + 1}`,
      technicalSpecs: `Especificação técnica item ${idx + 1}`,
      dimensions: "2m x 2m",
      quantity: "1",
      unit: "unit",
      unitPriceCents: 10000,
      discountCents: 0,
      lineTotalCents: 10000,
    }));

    const base = makeSampleQuoteInput();
    const pdfStr = renderQuotePdf({
      ...base,
      quote: { ...base.quote, items: manyItems, subtotalCents: 120000, totalCents: 135000 },
    }).toString("latin1");

    expect(pdfStr).toContain("Pagina 1 de 2");
    expect(pdfStr).toContain("Pagina 2 de 2");

    const htmlPages = renderRentalEventsQuotePages({
      company: {},
      quote: {
        orderNumber: "ORC-0042",
        commercialDate: "2026-12-08",
        customerName: "Produtora Horizonte LTDA",
        customerPhone: "41998815946",
        rentalStartDate: "2026-12-15",
        rentalEndDate: "2026-12-18",
        items: manyItems.map((it) => ({
          productName: it.description,
          technicalSpecs: it.technicalSpecs,
          dimensions: it.dimensions,
          quantity: it.quantity,
          lineTotalCents: it.lineTotalCents,
        })),
        subtotalCents: 120000,
        discountCents: 0,
        freightCents: 15000,
        totalCents: 135000,
      },
    });

    expect(htmlPages).toHaveLength(2);
    expect(htmlPages[0].html).toContain("DETALHAMENTO DOS EQUIPAMENTOS");
    expect(htmlPages[0].html).toContain("INFORMAÇÃO TÉCNICA");
    expect(htmlPages[0].html).toContain("Página 1 de 2");
    expect(htmlPages[1].html).toContain("Página 2 de 2");
    expect(htmlPages[1].html).toContain("TOTAL GERAL:");
  });

  it("listTemplates garante o modelo padrão 'JC Eventos' apenas para FaYerS e preview/PDF usam locacao_eventos", async () => {
    const executedSql: Array<{ sql: string; params: unknown[] }> = [];
    const executeMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      executedSql.push({ sql, params });
      if (/SELECT public_id, is_default/i.test(sql)) {
        return [[], []] as any;
      }
      if (/SELECT public_id, name, niche/i.test(sql)) {
        if (params[0] === RENTAL_EVENTS_TENANT_ID) {
          return [
            [
              {
                public_id: "tpl-jc-eventos",
                name: "JC Eventos",
                niche: "locacao_eventos",
                background_image_url: null,
                layout_config: JSON.stringify({ layout: "locacao_eventos" }),
                is_default: 1,
                created_at: "2026-12-08T23:00:00Z",
                updated_at: "2026-12-08T23:00:00Z",
              },
            ],
            [],
          ] as any;
        }
        return [[], []] as any;
      }
      return [{ affectedRows: 1 }, []] as any;
    });

    vi.spyOn(dbMod, "getPool").mockReturnValue({ execute: executeMock } as any);
    vi.spyOn(companyDbMod, "getCompanySettings").mockResolvedValue({
      companyName: "FaYerS Company LTDA",
      primaryEmail: "contato@jceventos.test",
      primaryPhone: "41999998888",
      primaryWhatsapp: "41999998888",
      address: "Curitiba/PR",
    } as any);

    const fakeQuote = {
      publicId: "quote-jc-1",
      orderNumber: "ORC-0099",
      documentType: "quote" as const,
      commercialStatus: "draft",
      commercialDate: "2026-12-08",
      customerName: "Cliente Evento Teste",
      customerPhone: "41998815946",
      paymentMethod: "PIX",
      paymentTerms: "À vista",
      notes: "Entrega às 09h",
      rentalStartDate: "2026-12-20",
      rentalEndDate: "2026-12-22",
      subtotalCents: 50000,
      discountCents: 0,
      freightCents: 0,
      chargesCents: 0,
      totalCents: 50000,
      archivedAt: null,
      items: [
        {
          productName: "Gerador 50kVA",
          sku: "GER-50",
          technicalSpecs: "Silenciado 220V",
          dimensions: "2m x 1.2m",
          quantity: "1",
          unit: "unit",
          unitPriceCents: 50000,
          discountCents: 0,
          lineTotalCents: 50000,
        },
      ],
    };

    const fakeSaleService = { detail: vi.fn().mockResolvedValue(fakeQuote) } as any;
    const fakePdfRepo = { detail: vi.fn().mockResolvedValue(fakeQuote) } as any;
    const fakeDocs = {
      storeGeneratedQuotePdf: vi.fn().mockResolvedValue({ publicId: "doc-1", fileName: "orc.pdf" }),
    } as any;

    const pdfService = new QuotePdfService(
      fakePdfRepo,
      fakeDocs,
      () => companyDbMod.getCompanySettings(RENTAL_EVENTS_TENANT_ID)
    );
    const tplService = new QuoteTemplatesService(fakeSaleService, pdfService, fakeDocs);

    const fayersIdentity = {
      clientId: RENTAL_EVENTS_TENANT_ID,
      userId: "u-1",
      userName: "Operador",
      role: "admin" as const,
    };

    const templates = await tplService.listTemplates(fayersIdentity);
    expect(templates[0]).toMatchObject({
      name: "JC Eventos",
      niche: "locacao_eventos",
      isDefault: true,
    });
    expect(
      executedSql.some((q) => /INSERT INTO megadesk_crm_quote_templates/i.test(q.sql))
    ).toBe(true);

    // Outro tenant NÃO deve receber seed de JC Eventos
    executedSql.length = 0;
    await tplService.listTemplates({ ...fayersIdentity, clientId: "cliente-outro-tenant" });
    expect(
      executedSql.some((q) => /INSERT INTO megadesk_crm_quote_templates/i.test(q.sql))
    ).toBe(false);

    // Preview HTML e PDF com JC Eventos selecionado
    const preview = await tplService.previewQuoteHtml(fayersIdentity, {
      salePublicId: "quote-jc-1",
      templatePublicId: "tpl-jc-eventos",
    });
    expect(preview.templateName).toBe("JC Eventos");
    expect(preview.pages[0].html).toContain("ORÇAMENTO DE LOCAÇÃO");
    expect(preview.pages[0].html).toContain("EVENTOS");

    const generated = await pdfService.generateWithBuffer(fayersIdentity, {
      salePublicId: "quote-jc-1",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      templatePublicId: "tpl-jc-eventos",
    });
    const pdfText = generated.bytes.toString("latin1");
    expect(pdfText).toContain("ORCAMENTO DE LOCACAO");
    expect(pdfText).toContain("Silenciado 220V");
  });
});

