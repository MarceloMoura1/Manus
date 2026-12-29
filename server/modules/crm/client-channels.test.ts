import { describe, expect, it } from "vitest";
import {
  extractInstagramHandle,
  extractNameSearchTermsForSuggestion,
  listConversationsForCrmClient,
  listLinkedChannelsForCrmClient,
  normalizeClientChannelKind,
  suggestCrmClientsForContact,
  unlinkChannelFromCrmClient,
} from "./client-channels";

describe("Vínculo e exibição multi-canal (Instagram + WhatsApp) no perfil do cliente", () => {
  it("normaliza canais e extrai @username do Instagram sem corromper nomes", () => {
    expect(normalizeClientChannelKind("instagram", "instagram")).toBe("instagram");
    expect(normalizeClientChannelKind("whatsapp", "evolution")).toBe("whatsapp");
    expect(normalizeClientChannelKind(null, "facebook")).toBe("facebook");
    expect(normalizeClientChannelKind("olx", "olx")).toBe("olx");

    expect(extractInstagramHandle("Marcelo Moura (@marceelom_)", "2952891881746493")).toBe(
      "@marceelom_"
    );
    expect(extractInstagramHandle("Marcelo Moura", "@marceelom_")).toBe("@marceelom_");
    expect(extractInstagramHandle("Instagram 746493", "2952891881746493")).toBeNull();

    expect(
      extractNameSearchTermsForSuggestion("Marcelo Moura (@marceelom_)", "@marceelom_")
    ).toEqual(["Marcelo Moura", "marceelom_"]);
    expect(extractNameSearchTermsForSuggestion("Instagram 746493", "2952891881746493")).toEqual([]);
  });

  it("lista canais vinculados (Instagram + WhatsApp) de um cliente com isolamento estrito por client_id e sem tocar em wa_*", async () => {
    const queries: Array<{ sql: string; params?: any[] }> = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        queries.push({ sql, params });
        if (params?.[0] === "tenant-a" && params?.[1] === "crm-1") {
          return [
            [
              {
                contact_id: "contact-ig-1",
                channel: "instagram",
                provider: "instagram",
                display_name: "Marcelo Moura (@marceelom_)",
                external_identity: "2952891881746493",
                canonical_phone: null,
                avatar_url: "https://cdn.example.com/ig.jpg",
                conversation_count: 2,
                last_conversation_id: "conv-ig-2",
                last_conversation_at: "2026-12-29T12:00:00.000Z",
                latest_conv_phone: "@marceelom_",
              },
              {
                contact_id: "contact-wa-1",
                channel: "whatsapp",
                provider: "evolution",
                display_name: "Marcelo Moura",
                external_identity: "5511999998888",
                canonical_phone: "5511999998888",
                avatar_url: null,
                conversation_count: 5,
                last_conversation_id: "conv-wa-5",
                last_conversation_at: "2026-12-28T15:00:00.000Z",
                latest_conv_phone: "5511999998888",
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const channelsA = await listLinkedChannelsForCrmClient("tenant-a", "crm-1", mockPool);
    expect(channelsA).toHaveLength(2);
    expect(channelsA[0]).toMatchObject({
      contactId: "contact-ig-1",
      channel: "instagram",
      handle: "@marceelom_",
      externalIdentity: "2952891881746493",
      canonicalPhone: null,
      conversationCount: 2,
    });
    expect(channelsA[1]).toMatchObject({
      contactId: "contact-wa-1",
      channel: "whatsapp",
      handle: "5511999998888",
      conversationCount: 5,
    });

    // Isolamento multitenant: tenant-b não acessa canais do tenant-a
    const channelsB = await listLinkedChannelsForCrmClient("tenant-b", "crm-1", mockPool);
    expect(channelsB).toHaveLength(0);
    expect(queries.some((q) => /\bwa_/i.test(q.sql))).toBe(false);
  });

  it("lista conversas multi-canal do cliente preservando channel e provider", async () => {
    const queries: string[] = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        queries.push(sql);
        if (params?.[0] === "tenant-a" && params?.[1] === "crm-1") {
          return [
            [
              {
                conversation_id: "conv-ig-1",
                public_code: "MD-0042",
                channel: "instagram",
                provider: "instagram",
                customer_name: "Marcelo Moura (@marceelom_)",
                phone: "@marceelom_",
                company: "",
                status: "open",
                last_message: "Blz",
                time_label: "09:31",
                created_at: "2026-12-29T12:31:00.000Z",
                contact_id: "contact-ig-1",
                contact_display_name: "Marcelo Moura (@marceelom_)",
                external_identity: "2952891881746493",
                avatar_url: null,
              },
              {
                conversation_id: "conv-wa-1",
                public_code: "MD-0010",
                channel: "whatsapp",
                provider: "evolution",
                customer_name: "Marcelo Moura",
                phone: "5511999998888",
                company: "JC BoxTruss",
                status: "closed",
                last_message: "Obrigado!",
                time_label: "Ontem",
                created_at: "2026-12-28T10:00:00.000Z",
                contact_id: "contact-wa-1",
                contact_display_name: "Marcelo Moura",
                external_identity: "5511999998888",
                avatar_url: null,
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const list = await listConversationsForCrmClient("tenant-a", "crm-1", mockPool);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: "conv-ig-1",
      publicCode: "MD-0042",
      channel: "instagram",
      phone: "@marceelom_",
    });
    expect(list[1]).toMatchObject({
      id: "conv-wa-1",
      channel: "whatsapp",
    });
    expect(queries.some((s) => /\bwa_/i.test(s))).toBe(false);
  });

  it("sugere cliente existente por nome/@username para contatos do Instagram sem fundir automaticamente", async () => {
    const queries: string[] = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        queries.push(sql);
        if (params?.[0] === "tenant-a" && sql.includes("LIKE ?")) {
          return [
            [
              {
                id: "crm-marcelo",
                name: "Marcelo Moura",
                responsibleName: "Marcelo Moura",
                document: null,
                customerType: "person",
                phone: "5511999998888",
                whatsapp: "5511999998888",
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const suggestions = await suggestCrmClientsForContact(
      {
        clientId: "tenant-a",
        phone: "@marceelom_",
        contactName: "Marcelo Moura (@marceelom_)",
        channel: "instagram",
      },
      mockPool
    );

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      id: "crm-marcelo",
      name: "Marcelo Moura",
      matchReason: "name",
    });
    // Garante que nunca realiza escrita automática (somente SELECT)
    expect(queries.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s))).toBe(false);
    expect(queries.some((s) => /\bwa_/i.test(s))).toBe(false);
  });

  it("desvincula canal respeitando estritamente client_id e crm_client_id", async () => {
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        if (
          sql.startsWith("UPDATE megadesk_conversation_contacts") &&
          params?.[0] === "tenant-a" &&
          params?.[1] === "crm-1" &&
          params?.[2] === "contact-ig-1"
        ) {
          return [{ affectedRows: 1 }, []];
        }
        return [{ affectedRows: 0 }, []];
      },
    };

    expect(
      await unlinkChannelFromCrmClient("tenant-a", "crm-1", "contact-ig-1", mockPool)
    ).toEqual({ unlinked: true });
    expect(
      await unlinkChannelFromCrmClient("tenant-b", "crm-1", "contact-ig-1", mockPool)
    ).toEqual({ unlinked: false });
  });
});

