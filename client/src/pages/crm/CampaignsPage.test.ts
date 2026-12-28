import { describe, expect, it } from "vitest";
import {
  isCrmSectionEnabled,
  MODULE_CATALOG,
  NICHE_PRESETS,
  resolveEffectiveUserModules,
} from "@shared/tenant-modules";
import { resolveApiUrl } from "@/lib/trpc-url";
import {
  buildCampaignPreviewCardModel,
  clearSelectedPhones,
  datetimeLocalToIso,
  isoToDatetimeLocal,
  renderClientPreviewMessage,
  selectAllVisiblePhones,
  toggleSelectedPhone,
} from "./CampaignsPage";

describe("CRM Campanhas V1 — visibilidade em CRM, permissões MegaAdmin e prévia WhatsApp", () => {
  it("expõe crm.campanhas no catálogo do MegaAdmin e habilita por empresa e por usuário via interseção", () => {
    const def = MODULE_CATALOG.find((m) => m.key === "crm.campanhas");
    expect(def).toBeDefined();
    expect(def?.label).toBe("Campanhas");
    expect(def?.group).toBe("crm");

    // Todos os presets de nicho incluem crm.campanhas
    expect(isCrmSectionEnabled(NICHE_PRESETS.restaurante, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.prestacao_servicos, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.ecommerce, "campaigns")).toBe(true);
    expect(isCrmSectionEnabled(NICHE_PRESETS.personalizado, "campaigns")).toBe(true);

    // Empresa sem crm.campanhas bloqueia mesmo que usuário tenha permissão
    const companyWithout = ["atendimento", "crm.resumo", "crm.clientes"];
    expect(isCrmSectionEnabled(companyWithout, "campaigns")).toBe(false);
    expect(
      resolveEffectiveUserModules(companyWithout, ["crm.clientes", "crm.campanhas"])
    ).not.toContain("crm.campanhas");

    // Empresa com crm.campanhas + usuário sem crm.campanhas -> bloqueado para o usuário
    const companyWith = ["atendimento", "crm.resumo", "crm.clientes", "crm.campanhas"];
    expect(
      resolveEffectiveUserModules(companyWith, ["crm.clientes"])
    ).not.toContain("crm.campanhas");

    // Empresa com crm.campanhas + usuário com crm.campanhas -> liberado
    expect(
      resolveEffectiveUserModules(companyWith, ["crm.clientes", "crm.campanhas"])
    ).toContain("crm.campanhas");
  });

  it("resolve a URL de /api/campaigns para https://api.megadesk.online em produção para enviar o cookie megadesk_session", () => {
    expect(resolveApiUrl("/api/campaigns", "app.megadesk.online")).toBe(
      "https://api.megadesk.online/api/campaigns"
    );
    expect(resolveApiUrl("/api/campaigns/preview", "app.megadesk.online")).toBe(
      "https://api.megadesk.online/api/campaigns/preview"
    );
    expect(resolveApiUrl("/api/campaigns", "localhost")).toBe("/api/campaigns");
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

  it("gerencia seleção individual de contatos (marcar/desmarcar, selecionar todos visíveis e limpar seleção)", () => {
    let selected: string[] = [];
    selected = toggleSelectedPhone(selected, "5541991110001");
    expect(selected).toEqual(["5541991110001"]);

    selected = selectAllVisiblePhones(selected, ["5541991110001", "5541991110002", "5541991110003"]);
    expect(selected).toEqual(["5541991110001", "5541991110002", "5541991110003"]);

    selected = toggleSelectedPhone(selected, "5541991110002");
    expect(selected).toEqual(["5541991110001", "5541991110003"]);

    selected = clearSelectedPhones();
    expect(selected).toEqual([]);
  });

  it("preserva fuso horário local ao converter scheduledFor ISO <-> datetime-local sem deslocar 3 horas", () => {
    const localInput = "2026-12-27T18:45";
    const iso = datetimeLocalToIso(localInput);
    expect(iso).toBeTruthy();
    const roundTrip = isoToDatetimeLocal(iso);
    expect(roundTrip).toBe(localInput);
  });

  it("monta modelo do Resumo & Acompanhamento (Passo 5) com texto original, imagem real anexada e exemplo resolvido", () => {
    const withImageAndRealContact = buildCampaignPreviewCardModel({
      messageTemplate:
        "Olá {nome}! Sua compra ({ultimo_servico}) em {data_ultima_compra} ganhou cupom VIP.",
      mediaUrl: "data:image/png;base64,iVBORw0KGgo=",
      mediaMimeType: "image/png",
      mediaFileName: "oferta-vip.png",
      sampleContact: {
        name: "Marcelo Moura",
        lastService: "Combo Artesanal",
        lastPurchaseDate: "20/12/2026",
      },
    });

    expect(withImageAndRealContact.rawTemplate).toContain("{nome}");
    expect(withImageAndRealContact.resolvedExampleText).toBe(
      "Olá Marcelo! Sua compra (Combo Artesanal) em 20/12/2026 ganhou cupom VIP."
    );
    expect(withImageAndRealContact.hasImage).toBe(true);
    expect(withImageAndRealContact.mediaUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(withImageAndRealContact.mediaFileName).toBe("oferta-vip.png");
    expect(withImageAndRealContact.isIllustrativeSample).toBe(false);
    expect(withImageAndRealContact.sampleLabel).toBe("Marcelo Moura");
    expect(withImageAndRealContact.detectedVariables).toEqual([
      "{nome}",
      "{ultimo_servico}",
      "{data_ultima_compra}",
    ]);

    const illustrativeNoImage = buildCampaignPreviewCardModel({
      messageTemplate: "Oi {nome}, confira nossa novidade!",
      mediaUrl: null,
      sampleContact: null,
    });
    expect(illustrativeNoImage.hasImage).toBe(false);
    expect(illustrativeNoImage.isIllustrativeSample).toBe(true);
    expect(illustrativeNoImage.sampleLabel).toContain("ilustrativo");
    expect(illustrativeNoImage.resolvedExampleText).toBe("Oi Maria, confira nossa novidade!");
  });
});

