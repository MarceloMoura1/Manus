import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildProspectingQuery,
  filterProspectedPlaces,
  importProspectedLeads,
  normalizeBrazilianPhone,
  normalizeGooglePlacesResponse,
  normalizeSerperPlacesResponse,
} from "./service";

const mockQuery = vi.fn();
vi.mock("../../../db", () => ({
  getPool: () => ({
    query: mockQuery,
  }),
}));

const mockCreateLead = vi.fn();
vi.mock("../leads/repository", () => ({
  createLead: (...args: unknown[]) => mockCreateLead(...args),
}));

describe("CRM Prospecção B2B (Fase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("1. Normalização de telefones e consulta localizada", () => {
    it("normaliza celular brasileiro com 55+DDD+9 e identifica provável WhatsApp", () => {
      const mobile = normalizeBrazilianPhone("(41) 99548-4515");
      expect(mobile.normalized).toBe("5541995484515");
      expect(mobile.formatted).toBe("(41) 99548-4515");
      expect(mobile.isProbableMobile).toBe(true);
      expect(mobile.suffix8).toBe("95484515");

      const landline = normalizeBrazilianPhone("+55 41 3333-4444");
      expect(landline.normalized).toBe("554133334444");
      expect(landline.formatted).toBe("(41) 3333-4444");
      expect(landline.isProbableMobile).toBe(false);
    });

    it("monta consulta localizada com nicho, cidade e estado", () => {
      expect(
        buildProspectingQuery({ niche: "Produtora de eventos", city: "Curitiba", state: "pr" })
      ).toBe("Produtora de eventos em Curitiba - PR, Brasil");
    });
  });

  describe("2. Normalização de payloads Google Places e Serper.dev", () => {
    it("normaliza payload do Google Places v1 e ignora empresas CLOSED_PERMANENTLY", () => {
      const places = normalizeGooglePlacesResponse([
        {
          id: "ChIJ-1",
          displayName: { text: "Eventos Alpha" },
          formattedAddress: "Rua XV de Novembro, 100 - Curitiba, PR",
          internationalPhoneNumber: "+55 41 99888-7766",
          websiteUri: "https://eventosalpha.com.br",
          googleMapsUri: "https://maps.google.com/?cid=111",
          rating: 4.8,
          userRatingCount: 124,
          primaryTypeDisplayName: { text: "Produtora de eventos" },
          businessStatus: "OPERATIONAL",
        },
        {
          id: "ChIJ-closed",
          displayName: { text: "Empresa Fechada" },
          internationalPhoneNumber: "+55 41 3222-1111",
          businessStatus: "CLOSED_PERMANENTLY",
        },
      ]);

      expect(places).toHaveLength(1);
      expect(places[0]).toMatchObject({
        placeId: "ChIJ-1",
        name: "Eventos Alpha",
        category: "Produtora de eventos",
        phone: "5541998887766",
        formattedPhone: "(41) 99888-7766",
        isProbableMobile: true,
        website: "https://eventosalpha.com.br",
        rating: 4.8,
        userRatingCount: 124,
      });
    });

    it("normaliza payload do Serper.dev", () => {
      const places = normalizeSerperPlacesResponse([
        {
          cid: "987654321",
          title: "Buffet Estrela",
          category: "Buffet",
          phoneNumber: "(11) 98765-4321",
          website: "",
          address: "Av. Paulista, 500 - São Paulo, SP",
          rating: 4.6,
          ratingCount: 89,
        },
      ]);

      expect(places).toHaveLength(1);
      expect(places[0]).toMatchObject({
        placeId: "987654321",
        name: "Buffet Estrela",
        phone: "5511987654321",
        formattedPhone: "(11) 98765-4321",
        isProbableMobile: true,
        website: "",
        rating: 4.6,
        userRatingCount: 89,
      });
      expect(places[0].googleMapsUri).toContain("987654321");
    });
  });

  describe("3. Filtros with_website / without_website e onlyWithPhone", () => {
    const sample = [
      { placeId: "1", name: "Com Site e Tel", phone: "5541999991111", website: "https://a.com" },
      { placeId: "2", name: "Sem Site e Com Tel", phone: "5541999992222", website: "" },
      { placeId: "3", name: "Com Site e Sem Tel", phone: "", website: "https://c.com" },
    ];

    it("filtra apenas com site e com telefone", () => {
      const res = filterProspectedPlaces(sample, {
        websiteFilter: "with_website",
        onlyWithPhone: true,
      });
      expect(res.map((r) => r.placeId)).toEqual(["1"]);
    });

    it("filtra apenas sem site e com telefone", () => {
      const res = filterProspectedPlaces(sample, {
        websiteFilter: "without_website",
        onlyWithPhone: true,
      });
      expect(res.map((r) => r.placeId)).toEqual(["2"]);
    });

    it("retorna empresas sem telefone quando onlyWithPhone = false", () => {
      const res = filterProspectedPlaces(sample, {
        websiteFilter: "with_website",
        onlyWithPhone: false,
      });
      expect(res.map((r) => r.placeId)).toEqual(["1", "3"]);
    });
  });

  describe("4. Importação para Leads com deduplicação por telefone", () => {
    it("ignora contatos já existentes no tenant e importa apenas os novos com origin prospeccao_google", async () => {
      // Simula um telefone já existente no tenant (sufixo 95484515)
      mockQuery.mockResolvedValueOnce([
        [{ phone: "5541995484515", whatsapp: "5541995484515", contacts_json: "[]" }],
      ]);

      mockCreateLead.mockResolvedValue({
        crmClientId: "crm-new-1",
        deduplicated: false,
        status: "lead",
      });

      const result = await importProspectedLeads(
        "tenant-fayers",
        {
          niche: "Produtoras de Eventos",
          items: [
            {
              placeId: "p-dup",
              name: "Empresa Já Existente",
              phone: "(41) 99548-4515",
              website: "https://existente.com.br",
              address: "Curitiba, PR",
              category: "Eventos",
              rating: 4.9,
              userRatingCount: 50,
              googleMapsUri: "https://maps.google.com/?cid=1",
            },
            {
              placeId: "p-new",
              name: "Produtora Nova LTDA",
              phone: "(41) 98888-1234",
              website: "",
              address: "Rua das Flores, 50 - Curitiba, PR",
              category: "Produtora de Eventos",
              rating: 4.7,
              userRatingCount: 32,
              googleMapsUri: "https://maps.google.com/?cid=2",
            },
            {
              placeId: "p-batch-dup",
              name: "Produtora Nova Filial (mesmo telefone)",
              phone: "5541988881234",
              website: "",
              address: "Curitiba, PR",
              category: "Produtora de Eventos",
              rating: 4.5,
              userRatingCount: 10,
              googleMapsUri: "https://maps.google.com/?cid=3",
            },
          ],
        },
        "Marcelo Moura"
      );

      expect(result).toEqual({
        importedCount: 1,
        skippedDuplicatesCount: 2,
        importedPlaceIds: ["p-new"],
      });

      expect(mockCreateLead).toHaveBeenCalledTimes(1);
      expect(mockCreateLead).toHaveBeenCalledWith(
        "tenant-fayers",
        expect.objectContaining({
          companyName: "Produtora Nova LTDA",
          phone: "5541988881234",
          whatsapp: "5541988881234",
          origin: "prospeccao_google",
          tags: expect.stringContaining("prospeccao:produtoras_de_eventos"),
          observations: expect.stringContaining("Sem site próprio"),
        }),
        "Marcelo Moura"
      );
    });
  });
});

