import { describe, expect, it, vi } from "vitest";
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
      number: "O-26",
      issuedOn: "2026-12-09",
      customerName: "FaYerS Company",
      customerPhone: "5541995484515",
      customerCpfCnpj: null,
      customerCity: "Curitiba",
      customerState: "PR",
      commercialStatus: "draft",
      paymentMethod: "PIX / Transferência",
      paymentTerms: "A combinar",
      notes: null,
      rentalStartDate: "2026-12-11",
      rentalEndDate: "2026-12-13",
      items: [
        {
          description: "Unifilas",
          sku: "UNI-01",
          technicalSpecs: "Pedestal em aço inox com fita retrátil preta",
          dimensions: "Fita 2,00 m",
          quantity: "1",
          unit: "unit",
          unitPriceCents: 15000,
          discountCents: 0,
          lineTotalCents: 15000,
        },
        {
          description: "BoxTruss",
          sku: "BOX-01",
          technicalSpecs: null,
          dimensions: null,
          quantity: "2",
          unit: "unit",
          unitPriceCents: 7500,
          discountCents: 0,
          lineTotalCents: 15000,
        },
      ],
      subtotalCents: 30000,
      discountCents: 0,
      freightCents: 0,
      chargesCents: 0,
      totalCents: 30000,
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
    expect(pdfStr).not.toContain("OR\xC7AMENTO DE LOCA\xC7\xC3O");
    expect(pdfStr).not.toContain("DETALHAMENTO DOS EQUIPAMENTOS");
  });

  it("gera PDF monocromático locacao_eventos com acentos WinAnsi perfeitos, zero '?' e layout JC Eventos fiel", () => {
    const fayersInput = makeSampleQuoteInput();
    expect(isRentalEventsQuote(fayersInput)).toBe(true);

    const pdfStr = renderQuotePdf(fayersInput).toString("latin1");

    // Fontes Helvetica Regular e Bold com WinAnsiEncoding
    expect(pdfStr).toContain("/BaseFont /Helvetica /Encoding /WinAnsiEncoding");
    expect(pdfStr).toContain("/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding");

    // Zero '?' indevido em qualquer texto do PDF (nem acentos, nem bullet •, nem células vazias —)
    expect(pdfStr).not.toContain("?");

    // Cabeçalho executivo JC Eventos com acentuação WinAnsi exata
    expect(pdfStr).toContain("(JC) Tj");
    expect(pdfStr).toContain("(EVENTOS) Tj");
    expect(pdfStr).toContain("JC Loca\xE7\xF5es de Equipamentos e Promo\xE7\xE3o de Vendas");
    expect(pdfStr).toContain("Raz\xE3o social: 24.956.341 Cristiane Algarte Alves");
    expect(pdfStr).toContain("CNPJ: 24.956.341/0001-01");
    expect(pdfStr).toContain("Laudelino Ferreira Lopes, 3299 - Parque Industrial - Curitiba/PR");
    expect(pdfStr).toContain("OR\xC7AMENTO DE LOCA\xC7\xC3O");
    expect(pdfStr).toContain("#O - 26");
    expect(pdfStr).toContain("Emiss\xE3o: 09/12/2026");

    // Cards paralelos
    expect(pdfStr).toContain("DADOS DO CLIENTE");
    expect(pdfStr).toContain("DADOS DA LOCA\xC7\xC3O");
    expect(pdfStr).toContain("Data Prevista para Loca\xE7\xE3o: 11/12/2026");
    expect(pdfStr).toContain("Data de Retirada: 13/12/2026");

    // Tabela de equipamentos com 2 dígitos em QTD, acentos e travessão WinAnsi (\x97) em campos vazios
    expect(pdfStr).toContain("DETALHAMENTO DOS EQUIPAMENTOS");
    expect(pdfStr).toContain("(QTD) Tj");
    expect(pdfStr).toContain("(01) Tj");
    expect(pdfStr).toContain("(02) Tj");
    expect(pdfStr).toContain("EQUIPAMENTO");
    expect(pdfStr).toContain("INFORMA\xC7\xC3O T\xC9CNICA");
    expect(pdfStr).toContain("MEDIDAS");
    expect(pdfStr).toContain("Fita 2,00 m");
    expect(pdfStr).toContain("(\x97) Tj"); // travessão — para item sem technicalSpecs/dimensions

    // Rodapé estruturado + assinatura + bullet WinAnsi (\x95) no rodapé da página
    expect(pdfStr).toContain("CONDI\xC7\xD5ES COMERCIAIS");
    expect(pdfStr).toContain("PIX / Transfer\xEAncia");
    expect(pdfStr).toContain("Assinatura do Cliente");
    expect(pdfStr).toContain("Data: ____/____/______");
    expect(pdfStr).toContain("Subtotal:");
    expect(pdfStr).toContain("Frete:");
    expect(pdfStr).toContain("TOTAL GERAL:");
    expect(pdfStr).toContain("R$ 300,00");
    expect(pdfStr).toContain("Curitiba, 09 de dezembro de 2026 \x95 Documento emitido via MegaDesk");
    expect(pdfStr).not.toContain("P\xE1gina 1 de 1");
  });

  it("realiza quebra automática de página no PDF e HTML quando há mais de 9 itens", () => {
    const manyItems = Array.from({ length: 12 }, (_, idx) => ({
      description: `Equipamento Evento ${idx + 1}`,
      sku: `EQ-${idx + 1}`,
      technicalSpecs: idx === 0 ? null : `Especificação técnica item ${idx + 1}`,
      dimensions: idx === 0 ? null : "2m x 2m",
      quantity: String(idx + 1),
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

    expect(pdfStr).not.toContain("?");
    expect(pdfStr).toContain("P\xE1gina 1 de 2");
    expect(pdfStr).toContain("P\xE1gina 2 de 2");
    expect(pdfStr).toContain("(01) Tj");
    expect(pdfStr).toContain("(10) Tj");

    const htmlPages = renderRentalEventsQuotePages({
      company: {},
      quote: {
        orderNumber: "O-26",
        commercialDate: "2026-12-09",
        customerName: "FaYerS Company",
        customerPhone: "5541995484515",
        customerCity: "Curitiba",
        customerState: "PR",
        rentalStartDate: "2026-12-11",
        rentalEndDate: "2026-12-13",
        paymentMethod: "PIX / Transferência",
        paymentTerms: "A combinar",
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
    expect(htmlPages[0].html).toContain("ORÇAMENTO DE LOCAÇÃO");
    expect(htmlPages[0].html).toContain("Razão social: 24.956.341 Cristiane Algarte Alves");
    expect(htmlPages[0].html).toContain("DADOS DA LOCAÇÃO");
    expect(htmlPages[0].html).toContain("DETALHAMENTO DOS EQUIPAMENTOS");
    expect(htmlPages[0].html).toContain("INFORMAÇÃO TÉCNICA");
    expect(htmlPages[0].html).toContain(">01<");
    expect(htmlPages[0].html).toContain(">—<");
    expect(htmlPages[0].html).toContain("Página 1 de 2");
    expect(htmlPages[1].html).toContain("Página 2 de 2");
    expect(htmlPages[1].html).toContain("CONDIÇÕES COMERCIAIS");
    expect(htmlPages[1].html).toContain("Assinatura do Cliente");
    expect(htmlPages[1].html).toContain("TOTAL GERAL:");
    expect(htmlPages[0].html).not.toContain("?");
    expect(htmlPages[1].html).not.toContain("?");
  });

  it("listTemplates garante o modelo padrão 'JC Eventos' apenas para FaYerS e preview/PDF usam locacao_eventos sem '?'", async () => {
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
      orderNumber: "O-26",
      documentType: "quote" as const,
      commercialStatus: "draft",
      commercialDate: "2026-12-09",
      customerName: "FaYerS Company",
      customerPhone: "5541995484515",
      customerCity: "Curitiba",
      customerState: "PR",
      paymentMethod: "PIX / Transferência",
      paymentTerms: "A combinar",
      notes: "Entrega às 09h",
      rentalStartDate: "2026-12-11",
      rentalEndDate: "2026-12-13",
      subtotalCents: 30000,
      discountCents: 0,
      freightCents: 0,
      chargesCents: 0,
      totalCents: 30000,
      archivedAt: null,
      items: [
        {
          productName: "Unifilas",
          sku: "UNI-01",
          technicalSpecs: "Pedestal em aço inox com fita retrátil preta",
          dimensions: "Fita 2,00 m",
          quantity: "1",
          unit: "unit",
          unitPriceCents: 15000,
          discountCents: 0,
          lineTotalCents: 15000,
        },
        {
          productName: "BoxTruss",
          sku: "BOX-01",
          technicalSpecs: "Estrutura Boxtruss Q15 em alumínio",
          dimensions: "3,00 m x 2,30 m",
          quantity: "1",
          unit: "unit",
          unitPriceCents: 15000,
          discountCents: 0,
          lineTotalCents: 15000,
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

    // Preview HTML (Ver Prévia)
    const preview = await tplService.previewQuoteHtml(fayersIdentity, {
      salePublicId: "quote-jc-1",
      templatePublicId: "tpl-jc-eventos",
    });
    expect(preview.templateName).toBe("JC Eventos");
    expect(preview.pages).toHaveLength(1);
    expect(preview.pages[0].html).toContain("ORÇAMENTO DE LOCAÇÃO");
    expect(preview.pages[0].html).toContain("#O - 26");
    expect(preview.pages[0].html).toContain("EVENTOS");
    expect(preview.pages[0].html).toContain("Pedestal em aço inox com fita retrátil preta");
    expect(preview.pages[0].html).toContain("Estrutura Boxtruss Q15 em alumínio");
    expect(preview.pages[0].html).toContain("11/12/2026");
    expect(preview.pages[0].html).toContain("13/12/2026");
    expect(preview.pages[0].html).not.toContain("?");

    // PDF gerado (Gerar PDF / Enviar WhatsApp)
    const generated = await pdfService.generateWithBuffer(fayersIdentity, {
      salePublicId: "quote-jc-1",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      templatePublicId: "tpl-jc-eventos",
    });
    const pdfStr = generated.bytes.toString("latin1");
    expect(pdfStr).not.toContain("?");
    expect(pdfStr).toContain("OR\xC7AMENTO DE LOCA\xC7\xC3O");
    expect(pdfStr).toContain("Raz\xE3o social: 24.956.341 Cristiane Algarte Alves");
    expect(pdfStr).toContain("DADOS DA LOCA\xC7\xC3O");
    expect(pdfStr).toContain("INFORMA\xC7\xC3O T\xC9CNICA");
    expect(pdfStr).toContain("CONDI\xC7\xD5ES COMERCIAIS");
    expect(pdfStr).toContain("Pedestal em a\xE7o inox com fita retr\xE1til preta");
    expect(pdfStr).toContain("Estrutura Boxtruss Q15 em alum\xEDnio");
    expect(pdfStr).toContain("3,00 m x 2,30 m");
  });
});
