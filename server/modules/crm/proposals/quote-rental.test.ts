import { describe, expect, it } from "vitest";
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
});

