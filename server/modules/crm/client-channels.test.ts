import { describe, expect, it } from "vitest";
import {
  extractInstagramHandle,
  extractNameSearchTermsForSuggestion,
  linkChannelToCrmClient,
  listConversationsForCrmClient,
  listLinkedChannelsForCrmClient,
  normalizeClientChannelKind,
  searchLinkableChannelsForCrmClient,
  suggestChannelsForCrmClient,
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
    expect(
      extractNameSearchTermsForSuggestion("@marcelo.moura", "@marcelo.moura")
    ).toEqual(["marcelo.moura", "marcelo moura"]);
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
                last_conversation_status: "open",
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
                last_conversation_status: "closed",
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
      lastConversationId: "conv-ig-2",
      lastConversationStatus: "open",
    });
    expect(channelsA[1]).toMatchObject({
      contactId: "contact-wa-1",
      channel: "whatsapp",
      handle: "5511999998888",
      conversationCount: 5,
      lastConversationStatus: "closed",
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

    const handleOnlySuggestions = await suggestCrmClientsForContact(
      {
        clientId: "tenant-a",
        phone: "@marcelo.moura",
        contactName: "@marcelo.moura",
        channel: "instagram",
      },
      mockPool
    );
    expect(handleOnlySuggestions[0]?.matchReason).toBe("handle");

    // Garante que nunca realiza escrita automática (somente SELECT)
    expect(queries.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s))).toBe(false);
    expect(queries.some((s) => /\bwa_/i.test(s))).toBe(false);
  });

  it("sugere canais não vinculados (Instagram + WhatsApp) no perfil do cliente com isolamento por client_id e sem vínculo automático", async () => {
    const queries: Array<{ sql: string; params?: any[] }> = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        queries.push({ sql, params });
        if (params?.[0] !== "tenant-a") return [[], []];
        if (sql.includes("ct.canonical_phone IN")) {
          return [
            [
              {
                contact_id: "contact-wa-unlinked",
                channel: "whatsapp",
                provider: "evolution",
                display_name: "Marcelo Moura",
                external_identity: "5511999998888",
                canonical_phone: "5511999998888",
                avatar_url: null,
                conversation_count: 3,
                last_conversation_id: "conv-wa-3",
                last_conversation_status: "open",
                last_conversation_at: "2026-12-29T10:00:00.000Z",
                latest_conv_phone: "5511999998888",
              },
            ],
            [],
          ];
        }
        if (sql.includes("ct.display_name LIKE ?")) {
          return [
            [
              {
                contact_id: "contact-ig-unlinked",
                channel: "instagram",
                provider: "instagram",
                display_name: "Marcelo Moura (@marcelomoura)",
                external_identity: "987654321",
                canonical_phone: null,
                avatar_url: null,
                conversation_count: 1,
                last_conversation_id: "conv-ig-1",
                last_conversation_status: "bot",
                last_conversation_at: "2026-12-29T11:00:00.000Z",
                latest_conv_phone: "@marcelomoura",
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const suggestionsA = await suggestChannelsForCrmClient(
      {
        clientId: "tenant-a",
        crmClientId: "crm-1",
        companyName: "JC BoxTruss",
        responsibleName: "Marcelo Moura",
        phone: "5511999998888",
        whatsapp: "5511999998888",
      },
      mockPool
    );

    expect(suggestionsA).toHaveLength(2);
    expect(suggestionsA[0]).toMatchObject({
      contactId: "contact-wa-unlinked",
      channel: "whatsapp",
      matchReason: "phone",
    });
    expect(suggestionsA[1]).toMatchObject({
      contactId: "contact-ig-unlinked",
      channel: "instagram",
      handle: "@marcelomoura",
      matchReason: "handle",
    });

    // Isolamento multitenant: tenant-b não recebe sugestões do tenant-a
    const suggestionsB = await suggestChannelsForCrmClient(
      {
        clientId: "tenant-b",
        crmClientId: "crm-1",
        companyName: "JC BoxTruss",
        responsibleName: "Marcelo Moura",
        phone: "5511999998888",
      },
      mockPool
    );
    expect(suggestionsB).toHaveLength(0);
    expect(queries.every((q) => q.sql.includes("ct.crm_client_id IS NULL"))).toBe(true);
    expect(queries.some((q) => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql))).toBe(false);
    expect(queries.some((q) => /\bwa_/i.test(q.sql))).toBe(false);
  });

  it("busca canais disponíveis para vínculo manual respeitando filtro de canal e client_id", async () => {
    const queries: Array<{ sql: string; params?: any[] }> = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        queries.push({ sql, params });
        if (params?.[0] === "tenant-a" && params?.[1] === "instagram") {
          return [
            [
              {
                contact_id: "contact-ig-2",
                channel: "instagram",
                provider: "instagram",
                display_name: "Ana Paula (@anapaula_ig)",
                external_identity: "11223344",
                canonical_phone: null,
                avatar_url: null,
                conversation_count: 1,
                last_conversation_id: "conv-ig-9",
                last_conversation_status: "open",
                last_conversation_at: "2026-12-29T13:00:00.000Z",
                latest_conv_phone: "@anapaula_ig",
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const foundA = await searchLinkableChannelsForCrmClient(
      { clientId: "tenant-a", search: "@anapaula", channel: "instagram" },
      mockPool
    );
    expect(foundA).toHaveLength(1);
    expect(foundA[0]).toMatchObject({
      contactId: "contact-ig-2",
      channel: "instagram",
      handle: "@anapaula_ig",
      matchReason: "search",
    });

    const foundB = await searchLinkableChannelsForCrmClient(
      { clientId: "tenant-b", search: "@anapaula", channel: "instagram" },
      mockPool
    );
    expect(foundB).toHaveLength(0);
    expect(queries.every((q) => q.sql.includes("ct.crm_client_id IS NULL"))).toBe(true);
    expect(queries.some((q) => /\bwa_/i.test(q.sql))).toBe(false);
  });

  it("vincula canal explicitamente sem alterar telefone/empresa/responsável do cliente e bloqueia roubo entre clientes ou tenants", async () => {
    const executedSql: string[] = [];
    const contacts = new Map<string, { clientId: string; crmClientId: string | null }>([
      ["contact-ig-free", { clientId: "tenant-a", crmClientId: null }],
      ["contact-ig-other", { clientId: "tenant-a", crmClientId: "crm-other" }],
    ]);
    const activeClients = new Set(["tenant-a:crm-1", "tenant-a:crm-other"]);

    const mockPool = {
      async execute(sql: string, params?: any[]) {
        executedSql.push(sql);
        if (sql.includes("FROM megadesk_crm_clients")) {
          const key = `${params?.[0]}:${params?.[1]}`;
          return [activeClients.has(key) ? [{ crm_client_id: params?.[1] }] : [], []];
        }
        if (sql.includes("FROM megadesk_conversation_contacts")) {
          const c = contacts.get(params?.[1]);
          if (!c || c.clientId !== params?.[0]) return [[], []];
          return [[{ contact_id: params?.[1], crm_client_id: c.crmClientId }], []];
        }
        if (sql.startsWith("UPDATE megadesk_conversation_contacts")) {
          const [crmClientId, clientId, contactId] = params ?? [];
          const c = contacts.get(contactId);
          if (c && c.clientId === clientId && c.crmClientId === null) {
            c.crmClientId = crmClientId;
            return [{ affectedRows: 1 }, []];
          }
          return [{ affectedRows: 0 }, []];
        }
        return [[], []];
      },
    };

    // Sucesso no tenant correto
    expect(
      await linkChannelToCrmClient("tenant-a", "crm-1", "contact-ig-free", mockPool)
    ).toEqual({ linked: true, alreadyLinked: false });

    // Idempotente se já estiver vinculado ao mesmo cliente
    expect(
      await linkChannelToCrmClient("tenant-a", "crm-1", "contact-ig-free", mockPool)
    ).toEqual({ linked: true, alreadyLinked: true });

    // Bloqueia vínculo se o contato já pertence a outro cliente CRM (sem fundir/roubar)
    expect(
      await linkChannelToCrmClient("tenant-a", "crm-1", "contact-ig-other", mockPool)
    ).toEqual({ linked: false, reason: "already_linked_other_client" });

    // Bloqueia cross-tenant
    expect(
      await linkChannelToCrmClient("tenant-b", "crm-1", "contact-ig-free", mockPool)
    ).toEqual({ linked: false, reason: "crm_client_unavailable" });

    // Nunca executa UPDATE em megadesk_crm_clients (preserva telefone/empresa/responsável) nem toca em wa_*
    expect(executedSql.some((s) => /UPDATE\s+megadesk_crm_clients/i.test(s))).toBe(false);
    expect(executedSql.some((s) => /\bwa_/i.test(s))).toBe(false);
  });

  it("desvincula canal respeitando estritamente client_id e crm_client_id e limpa vínculo direto nas conversas", async () => {
    const updates: Array<{ sql: string; params?: any[] }> = [];
    const mockPool = {
      async execute(sql: string, params?: any[]) {
        updates.push({ sql, params });
        if (
          sql.startsWith("UPDATE megadesk_conversation_contacts") &&
          params?.[0] === "tenant-a" &&
          params?.[1] === "crm-1" &&
          params?.[2] === "contact-ig-1"
        ) {
          return [{ affectedRows: 1 }, []];
        }
        if (
          sql.startsWith("UPDATE megadesk_domain_conversations") &&
          params?.[0] === "tenant-a" &&
          params?.[1] === "contact-ig-1" &&
          params?.[2] === "crm-1"
        ) {
          return [{ affectedRows: 2 }, []];
        }
        return [{ affectedRows: 0 }, []];
      },
    };

    expect(
      await unlinkChannelFromCrmClient("tenant-a", "crm-1", "contact-ig-1", mockPool)
    ).toEqual({ unlinked: true });
    expect(
      updates.some((u) => u.sql.startsWith("UPDATE megadesk_domain_conversations"))
    ).toBe(true);
    expect(
      await unlinkChannelFromCrmClient("tenant-b", "crm-1", "contact-ig-1", mockPool)
    ).toEqual({ unlinked: false });
  });
});

