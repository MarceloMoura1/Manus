import { describe, expect, it } from "vitest";
import { isCrmSectionEnabled, NICHE_PRESETS } from "@shared/tenant-modules";
import { renderClientPreviewMessage } from "./CampaignsPage";

describe("CRM Campanhas V1 — visibilidade em CRM e prévia WhatsApp", () => {
  it("habilita a aba Campanhas dentro de CRM em todos os nichos (Restaurante, Serviços, E-commerce e Personalizado)", () => {
    expect(isCrmSectionEnabled(NICHE_PRESETS.restaurante, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.prestacao_servicos, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.ecommerce, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.personalizado, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(["erp.vendas"], "campaigns")).toBe(false);
  });

  it("renderiza variáveis da mensagem no preview WhatsApp com dados do contato amostral", () => {
    const msg = renderClientPreviewMessage(
      "Olá {nome}, vimos {ultimo_servico} em {data_ultima_compra}!",
      {
        crmClientId: "c1",
        sourceRecordId: "s1",
        name: "João Carlos",
        phone: "41999991234",
        phoneNormalized: "5541999991234",
        source: "sales",
        lastService: "Combo Burger",
        lastPurchaseDate: "15/11/2026",
        valueCents: 6500,
        stageOrStatus: "completed",
      }
    );
    expect(msg).toBe("Olá João, vimos Combo Burger em 15/11/2026!");
  });
});

