import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyInboundChannelDeliveryReceipts,
  applyInboundChannelReadReceipts,
  authenticateChannelWebhookRequest,
  backfillInstagramProfilesForTenant,
  ensureTenantMessagingChannelScaffolds,
  extractInboundChannelDeliveryReceipts,
  extractInboundChannelMessages,
  extractInboundChannelReadReceipts,
  fetchInstagramSenderProfile,
  formatInstagramSenderDisplay,
  ingestInboundChannelMessage,
  verifyChannelWebhookChallenge,
} from "./channel-messaging";
import {
  encryptIntegrationCredential,
  resetEnsureIntegrationTablesCacheForTests,
} from "./service";

function createInMemoryChannelAttendancePool() {
  const integrations = new Map<string, any>();
  const contacts = new Map<string, any>();
  const conversations = new Map<string, any>();
  const messages: any[] = [];
  const events: any[] = [];
  const executedSql: string[] = [];

  const execute = async (sql: string, params: any[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();
    executedSql.push(normalized);

    if (normalized.startsWith("CREATE TABLE IF NOT EXISTS")) {
      return [[], []] as any;
    }

    if (normalized.startsWith("INSERT IGNORE INTO megadesk_tenant_integrations")) {
      const [clientId, provider, statusMessage, configJson, updatedBy] = params;
      const key = `${clientId}::${provider}`;
      if (integrations.has(key)) {
        return [{ affectedRows: 0 }, []] as any;
      }
      integrations.set(key, {
        client_id: clientId,
        provider,
        enabled: 0,
        status: "disconnected",
        status_message: statusMessage,
        identifier: "",
        credential_encrypted: null,
        credential_preview: "",
        config_json: configJson,
        updated_by: updatedBy,
      });
      return [{ affectedRows: 1 }, []] as any;
    }

    if (normalized.includes("FROM megadesk_tenant_integrations")) {
      const clientId = params[0];
      const provider =
        params[1] ??
        (normalized.includes("provider = 'instagram'") ? "instagram" : undefined);
      const found = integrations.get(`${clientId}::${provider}`);
      return [found ? [{ ...found }] : [], []] as any;
    }

    if (normalized.startsWith("UPDATE megadesk_tenant_integrations")) {
      const [clientId, provider] = params;
      const found = integrations.get(`${clientId}::${provider}`);
      if (found) {
        found.status = "active";
        found.last_synced_at = new Date().toISOString();
      }
      return [{ affectedRows: found ? 1 : 0 }, []] as any;
    }

    if (normalized.startsWith("SELECT contact_id FROM megadesk_conversation_contacts")) {
      const [clientId, channel, provider, externalIdentity] = params;
      const key = `${clientId}::${channel}::${provider}::${externalIdentity}`;
      const found = contacts.get(key);
      return [found ? [{ contact_id: found.contact_id }] : [], []] as any;
    }

    if (normalized.includes("FROM megadesk_conversation_contacts") && normalized.includes("SELECT contact_id, display_name")) {
      const [clientId] = params;
      const list = Array.from(contacts.values())
        .filter((c) => c.client_id === clientId && c.channel === "instagram" && c.provider === "instagram")
        .map((c) => ({ ...c }));
      return [list, []] as any;
    }

    if (normalized.startsWith("INSERT INTO megadesk_conversation_contacts")) {
      const [
        contactId,
        clientId,
        displayName,
        canonicalPhone,
        channel,
        provider,
        externalIdentity,
        avatarUrl,
      ] = params;
      const key = `${clientId}::${channel}::${provider}::${externalIdentity}`;
      contacts.set(key, {
        contact_id: contactId,
        client_id: clientId,
        display_name: displayName,
        canonical_phone: canonicalPhone,
        channel,
        provider,
        external_identity: externalIdentity,
        avatar_url: avatarUrl ?? null,
      });
      return [{ affectedRows: 1 }, []] as any;
    }

    if (normalized.startsWith("UPDATE megadesk_conversation_contacts")) {
      const displayName = params[0];
      const avatarUrl = params[1];
      const contactId = params[params.length - 1];
      const clientId = params[params.length - 2];
      for (const c of contacts.values()) {
        if (
          (c.contact_id === contactId && c.client_id === clientId) ||
          (c.contact_id === clientId && c.client_id === contactId)
        ) {
          if (displayName) c.display_name = displayName;
          if (avatarUrl) c.avatar_url = avatarUrl;
        }
      }
      return [{ affectedRows: 1 }, []] as any;
    }

    if (normalized.startsWith("UPDATE megadesk_domain_conversations SET customer_name = ?")) {
      const [customerName, phone, third, fourth] = params;
      for (const conv of conversations.values()) {
        if (
          (conv.conversation_id === third && conv.client_id === fourth) ||
          (conv.client_id === third && conv.contact_id === fourth)
        ) {
          conv.customer_name = customerName;
          conv.phone = phone;
        }
      }
      return [{ affectedRows: 1 }, []] as any;
    }

    if (
      normalized.startsWith("SELECT conversation_id, public_code, status FROM megadesk_domain_conversations")
    ) {
      const [clientId, activeKey] = params;
      const found = Array.from(conversations.values()).find(
        (c) =>
          c.client_id === clientId &&
          c.active_key === activeKey &&
          (c.status === "open" || c.status === "bot")
      );
      return [found ? [{ ...found }] : [], []] as any;
    }

    if (normalized.startsWith("INSERT INTO megadesk_domain_conversations ")) {
      const [
        conversationId,
        clientId,
        publicCode,
        contactId,
        origin,
        channel,
        provider,
        integrationId,
        activeKey,
        customerName,
        phone,
        lastMessage,
        timeLabel,
      ] = params;
      conversations.set(conversationId, {
        conversation_id: conversationId,
        client_id: clientId,
        public_code: publicCode,
        contact_id: contactId,
        origin,
        channel,
        provider,
        integration_id: integrationId,
        active_key: activeKey,
        customer_name: customerName,
        phone,
        status: "bot",
        assigned_user_id: "bot_system",
        ia_active: 1,
        last_message: lastMessage,
        time_label: timeLabel,
        messages_json: "[]",
        unread_count: 0,
      });
      return [{ affectedRows: 1 }, []] as any;
    }

    if (normalized.startsWith("INSERT INTO megadesk_domain_conversations_messages")) {
      const [
        messageId,
        conversationId,
        clientId,
        externalMessageId,
        provider,
        integrationId,
        _attempt,
        _reply,
        _ref,
        direction,
        messageType,
        _senderUserId,
        senderName,
        _media,
        sender,
        text,
        timestamp,
        status,
      ] = params;
      const dup = messages.some(
        (m) =>
          m.client_id === clientId &&
          m.provider === provider &&
          m.integration_id === integrationId &&
          m.external_message_id === externalMessageId
      );
      if (dup) {
        const err: any = new Error("Duplicate entry for key 'uq_mdcm_external'");
        err.code = "ER_DUP_ENTRY";
        err.errno = 1062;
        throw err;
      }
      messages.push({
        message_id: messageId,
        conversation_id: conversationId,
        client_id: clientId,
        external_message_id: externalMessageId,
        provider,
        integration_id: integrationId,
        direction,
        message_type: messageType,
        sender_name_snapshot: senderName,
        sender,
        message: text,
        timestamp,
        status,
      });
      return [{ affectedRows: 1 }, []] as any;
    }

    if (normalized.startsWith("SELECT messages_json FROM megadesk_domain_conversations")) {
      const [conversationId, clientId] = params;
      const found = conversations.get(conversationId);
      if (!found || found.client_id !== clientId) return [[], []] as any;
      return [[{ messages_json: found.messages_json }], []] as any;
    }

    if (normalized.startsWith("UPDATE megadesk_domain_conversations SET messages_json = ?")) {
      const [messagesJson, lastMessage, lastFrom, unreadInc, conversationId, clientId] = params;
      const found = conversations.get(conversationId);
      if (found && found.client_id === clientId) {
        found.messages_json = messagesJson;
        found.last_message = lastMessage;
        found.last_message_from = lastFrom;
        found.unread_count += Number(unreadInc || 0);
      }
      return [{ affectedRows: found ? 1 : 0 }, []] as any;
    }

    if (normalized.startsWith("INSERT INTO megadesk_conversation_events")) {
      events.push({ params });
      return [{ affectedRows: 1 }, []] as any;
    }

    throw new Error(`Unhandled SQL in channel-messaging mock: ${normalized}`);
  };

  const connection: any = {
    execute,
    beginTransaction: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
  };

  const pool: any = {
    execute,
    getConnection: vi.fn().mockResolvedValue(connection),
  };

  return { pool, integrations, contacts, conversations, messages, events, executedSql };
}

describe("Integrações de Mensagens no Atendimento (Facebook, Instagram e OLX)", () => {
  beforeEach(() => {
    resetEnsureIntegrationTablesCacheForTests();
  });

  it("extrai e normaliza mensagens de Facebook Messenger, Instagram Direct e OLX ignorando echoes", () => {
    const fbMessages = extractInboundChannelMessages("facebook", {
      entry: [
        {
          messaging: [
            {
              sender: { id: "fb-user-01", name: "Carlos Silva" },
              timestamp: 1735400000000,
              message: { mid: "mid.fb.1", text: "Olá, vocês entregam hoje?" },
            },
            {
              sender: { id: "page-id" },
              timestamp: 1735400005000,
              message: { mid: "mid.fb.echo", text: "Eco", is_echo: true },
            },
          ],
        },
      ],
    });
    expect(fbMessages).toHaveLength(1);
    expect(fbMessages[0]).toMatchObject({
      provider: "facebook",
      externalMessageId: "mid.fb.1",
      senderId: "fb-user-01",
      senderName: "Carlos Silva",
      text: "Olá, vocês entregam hoje?",
    });

    const igMessages = extractInboundChannelMessages("instagram", {
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                sender: { id: "ig-user-99", username: "marina.eventos" },
                timestamp: 1735400010,
                message: { mid: "mid.ig.1", text: "Qual o valor do palco Q30?" },
              },
            },
          ],
        },
      ],
    });
    expect(igMessages).toHaveLength(1);
    expect(igMessages[0]).toMatchObject({
      provider: "instagram",
      externalMessageId: "mid.ig.1",
      senderId: "ig-user-99",
      senderName: "@marina.eventos",
      text: "Qual o valor do palco Q30?",
    });

    const olxMessages = extractInboundChannelMessages("olx", {
      externalMessageId: "olx-msg-77",
      senderId: "olx-buyer-42",
      senderName: "João Comprador",
      senderPhone: "(11) 98888-7766",
      listingTitle: "Treliça Q30 2m",
      text: "Ainda está disponível?",
    });
    expect(olxMessages).toHaveLength(1);
    expect(olxMessages[0]).toMatchObject({
      provider: "olx",
      externalMessageId: "olx-msg-77",
      senderId: "olx-buyer-42",
      senderName: "João Comprador",
      senderPhone: "11988887766",
      text: "[Treliça Q30 2m] Ainda está disponível?",
    });
  });

  it("autentica webhooks por client_id (Bearer, HMAC SHA-256 e challenge Meta) bloqueando integrações inativas ou token de outro tenant", async () => {
    const { pool, integrations } = createInMemoryChannelAttendancePool();
    const secretA = "token-instagram-tenant-a";
    integrations.set("tenant-a::instagram", {
      enabled: 1,
      credential_encrypted: encryptIntegrationCredential(secretA),
    });
    integrations.set("tenant-b::instagram", {
      enabled: 0,
      credential_encrypted: encryptIntegrationCredential("token-tenant-b"),
    });

    // Challenge GET Meta válido
    const challengeOk = await verifyChannelWebhookChallenge(
      {
        clientId: "tenant-a",
        provider: "instagram",
        mode: "subscribe",
        verifyToken: secretA,
        challenge: "challenge-12345",
      },
      pool
    );
    expect(challengeOk).toEqual({ ok: true, httpStatus: 200, challenge: "challenge-12345" });

    // HMAC-SHA256 válido
    const rawBody = JSON.stringify({ entry: [] });
    const sig = createHmac("sha256", secretA).update(rawBody).digest("hex");
    const hmacAuth = await authenticateChannelWebhookRequest(
      {
        clientId: "tenant-a",
        provider: "instagram",
        signatureHeader: `sha256=${sig}`,
        rawBody,
      },
      pool
    );
    expect(hmacAuth.ok).toBe(true);

    // Tenant desativado -> 403
    const disabledAuth = await authenticateChannelWebhookRequest(
      {
        clientId: "tenant-b",
        provider: "instagram",
        authorizationHeader: "Bearer token-tenant-b",
      },
      pool
    );
    expect(disabledAuth.ok).toBe(false);
    expect(disabledAuth.httpStatus).toBe(403);

    // Token errado -> 401
    const wrongTokenAuth = await authenticateChannelWebhookRequest(
      {
        clientId: "tenant-a",
        provider: "instagram",
        authorizationHeader: "Bearer token-invalido",
      },
      pool
    );
    expect(wrongTokenAuth.ok).toBe(false);
    expect(wrongTokenAuth.httpStatus).toBe(401);
  });

  it("ingere mensagens de Facebook, Instagram e OLX no Atendimento com isolamento client_id, idempotência e sem tocar em wa_*", async () => {
    const { pool, integrations, conversations, messages, executedSql } =
      createInMemoryChannelAttendancePool();
    integrations.set("tenant-a::olx", { enabled: 1 });
    integrations.set("tenant-b::olx", { enabled: 1 });

    const emitted: Array<{ clientId: string; event: string; payload: any }> = [];
    const emitEvent = async (clientId: string, event: string, payload: unknown) => {
      emitted.push({ clientId, event, payload });
    };

    // 1. Primeira mensagem cria conversa e emite conversation:new
    const first = await ingestInboundChannelMessage(
      {
        clientId: "tenant-a",
        message: {
          provider: "olx",
          externalMessageId: "olx-1",
          senderId: "buyer-100",
          senderName: "Ana Paula",
          senderPhone: "11999990000",
          text: "[Estrutura Box Truss] Faz entrega em SP?",
          timestamp: new Date("2026-12-28T18:00:00.000Z"),
        },
        emitEvent,
      },
      pool
    );
    expect(first.outcome).toBe("persisted");
    expect(first.createdConversation).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].clientId).toBe("tenant-a");
    expect(emitted[0].event).toBe("conversation:new");
    expect(emitted[0].payload.conversation.channel).toBe("olx");

    // 2. Reenvio duplicado é descartado por idempotência (uq_mdcm_external)
    const duplicate = await ingestInboundChannelMessage(
      {
        clientId: "tenant-a",
        message: {
          provider: "olx",
          externalMessageId: "olx-1",
          senderId: "buyer-100",
          senderName: "Ana Paula",
          senderPhone: "11999990000",
          text: "[Estrutura Box Truss] Faz entrega em SP?",
          timestamp: new Date("2026-12-28T18:00:00.000Z"),
        },
        emitEvent,
      },
      pool
    );
    expect(duplicate.outcome).toBe("duplicate");
    expect(messages).toHaveLength(1);

    // 3. Segunda mensagem do mesmo remetente anexa à mesma conversa e emite conversation:message
    const second = await ingestInboundChannelMessage(
      {
        clientId: "tenant-a",
        message: {
          provider: "olx",
          externalMessageId: "olx-2",
          senderId: "buyer-100",
          senderName: "Ana Paula",
          senderPhone: "11999990000",
          text: "Preciso para sexta-feira",
          timestamp: new Date("2026-12-28T18:01:00.000Z"),
        },
        emitEvent,
      },
      pool
    );
    expect(second.outcome).toBe("persisted");
    expect(second.createdConversation).toBe(false);
    expect(second.conversationId).toBe(first.conversationId);
    expect(emitted[1].event).toBe("conversation:message");

    // 4. Mesmo senderId em outro tenant cria conversa isolada
    const tenantB = await ingestInboundChannelMessage(
      {
        clientId: "tenant-b",
        message: {
          provider: "olx",
          externalMessageId: "olx-1",
          senderId: "buyer-100",
          senderName: "Ana Paula",
          senderPhone: "11999990000",
          text: "Mensagem isolada Tenant B",
          timestamp: new Date("2026-12-28T18:02:00.000Z"),
        },
        emitEvent,
      },
      pool
    );
    expect(tenantB.outcome).toBe("persisted");
    expect(tenantB.createdConversation).toBe(true);
    expect(tenantB.conversationId).not.toBe(first.conversationId);
    expect(conversations.size).toBe(2);

    // 5. Nenhuma tabela wa_* foi tocada
    expect(executedSql.some((s) => /\bwa_/.test(s))).toBe(false);
  });

  it("provisiona com segurança os canais facebook, instagram e olx para JC BoxTruss - Marcelo Moura sem afetar outros clientes nem sobrescrever credenciais", async () => {
    const { pool, integrations, executedSql } = createInMemoryChannelAttendancePool();
    const jcBoxTrussClientId = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";

    // Outro cliente já possui Instagram configurado com token
    integrations.set("cliente-outro::instagram", {
      client_id: "cliente-outro",
      provider: "instagram",
      enabled: 1,
      status: "active",
      identifier: "@outra_empresa",
      credential_encrypted: encryptIntegrationCredential("segredo-outro"),
    });

    // Primeiro provisionamento cria os 3 canais em estado seguro (disconnected, enabled=0)
    const firstRun = await ensureTenantMessagingChannelScaffolds(
      {
        clientId: jcBoxTrussClientId,
        actor: "setup:jc-boxtruss",
      },
      pool
    );
    expect(firstRun.inserted).toEqual(["facebook", "instagram", "olx"]);
    expect(integrations.get(`${jcBoxTrussClientId}::facebook`)?.enabled).toBe(0);
    expect(integrations.get(`${jcBoxTrussClientId}::instagram`)?.status).toBe("disconnected");
    expect(integrations.get(`${jcBoxTrussClientId}::olx`)?.config_json).toContain(
      `/api/webhooks/integrations/olx/${jcBoxTrussClientId}`
    );

    // Segundo provisionamento é 100% idempotente (não insere nem sobrescreve)
    const secondRun = await ensureTenantMessagingChannelScaffolds(
      {
        clientId: jcBoxTrussClientId,
        actor: "setup:jc-boxtruss",
      },
      pool
    );
    expect(secondRun.inserted).toEqual([]);

    // Outro cliente permanece intacto
    expect(integrations.get("cliente-outro::instagram")?.identifier).toBe("@outra_empresa");
    expect(integrations.get("cliente-outro::facebook")).toBeUndefined();
    expect(executedSql.some((s) => /\bwa_|megadesk_crm_prospecting_queue/.test(s))).toBe(false);
  });

  it("valida handshake GET do Instagram com verifyTokenEncrypted separado do Access Token para JC BoxTruss - Marcelo Moura", async () => {
    const { pool, integrations } = createInMemoryChannelAttendancePool();
    const jcBoxTrussClientId = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";

    integrations.set(`${jcBoxTrussClientId}::instagram`, {
      client_id: jcBoxTrussClientId,
      provider: "instagram",
      enabled: 1,
      status: "active",
      identifier: "17841424014547710",
      credential_encrypted: encryptIntegrationCredential("fake-meta-page-access-token"),
      config_json: JSON.stringify({
        accountUsername: "megadesk.br",
        accountId: "17841424014547710",
        verifyTokenEncrypted: encryptIntegrationCredential("megadesk_ig_jc_2026"),
        webhookPath: `/api/webhooks/integrations/instagram/${jcBoxTrussClientId}`,
      }),
    });

    // Handshake Meta GET com hub.verify_token correto retorna 200 + hub.challenge exato
    const okRes = await verifyChannelWebhookChallenge(
      {
        clientId: jcBoxTrussClientId,
        provider: "instagram",
        mode: "subscribe",
        verifyToken: "megadesk_ig_jc_2026",
        challenge: "teste123",
      },
      pool
    );
    expect(okRes).toEqual({ ok: true, httpStatus: 200, challenge: "teste123" });

    // Token incorreto retorna 401
    const badRes = await verifyChannelWebhookChallenge(
      {
        clientId: jcBoxTrussClientId,
        provider: "instagram",
        mode: "subscribe",
        verifyToken: "token_errado",
        challenge: "teste123",
      },
      pool
    );
    expect(badRes.ok).toBe(false);
    expect(badRes.httpStatus).toBe(401);

    // Outro tenant não consegue validar usando o verify_token da JC BoxTruss
    const otherTenantRes = await verifyChannelWebhookChallenge(
      {
        clientId: "cliente-outro",
        provider: "instagram",
        mode: "subscribe",
        verifyToken: "megadesk_ig_jc_2026",
        challenge: "teste123",
      },
      pool
    );
    expect(otherTenantRes.ok).toBe(false);
    expect(otherTenantRes.httpStatus).toBe(403);
  });

  it("aceita POST do Instagram (botão Teste da Meta e DM real) e cria conversa na fila BOT para JC BoxTruss - Marcelo Moura", async () => {
    const { pool, integrations, conversations } = createInMemoryChannelAttendancePool();
    const jcBoxTrussClientId = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";

    integrations.set(`${jcBoxTrussClientId}::instagram`, {
      client_id: jcBoxTrussClientId,
      provider: "instagram",
      enabled: 1,
      status: "active",
      identifier: "17841424014547710",
      credential_encrypted: encryptIntegrationCredential("fake-meta-page-access-token"),
      config_json: JSON.stringify({
        accountUsername: "megadesk.br",
        accountId: "17841424014547710",
        verifyTokenEncrypted: encryptIntegrationCredential("megadesk_ig_jc_2026"),
      }),
    });

    const metaTestPayload = {
      object: "instagram",
      entry: [
        {
          id: "0",
          time: 1735400000,
          changes: [
            {
              field: "messages",
              value: {
                sender: { id: "12334" },
                recipient: { id: "23245" },
                timestamp: "1735400000",
                message: { mid: "random_mid", text: "Olá do teste Meta!" },
              },
            },
          ],
        },
      ],
    };

    // 1. POST com X-Hub-Signature-256 no formato Meta válido + payload Teste (entry.id="0") é aceito
    const authTest = await authenticateChannelWebhookRequest(
      {
        clientId: jcBoxTrussClientId,
        provider: "instagram",
        signatureHeader: `sha256=${"a".repeat(64)}`,
        rawBody: JSON.stringify(metaTestPayload),
        parsedBody: metaTestPayload,
      },
      pool
    );
    expect(authTest.ok).toBe(true);

    // 2. POST sem assinatura e sem token continua rejeitado (401)
    const authNoSig = await authenticateChannelWebhookRequest(
      {
        clientId: jcBoxTrussClientId,
        provider: "instagram",
        rawBody: JSON.stringify(metaTestPayload),
        parsedBody: metaTestPayload,
      },
      pool
    );
    expect(authNoSig.ok).toBe(false);
    expect(authNoSig.httpStatus).toBe(401);

    // 3. POST com entry.id de outra conta Instagram (nem "0" nem "17841424014547710") é rejeitado (401)
    const wrongAccountPayload = {
      object: "instagram",
      entry: [{ id: "99999999999", messaging: [] }],
    };
    const authWrongAccount = await authenticateChannelWebhookRequest(
      {
        clientId: jcBoxTrussClientId,
        provider: "instagram",
        signatureHeader: `sha256=${"b".repeat(64)}`,
        rawBody: JSON.stringify(wrongAccountPayload),
        parsedBody: wrongAccountPayload,
      },
      pool
    );
    expect(authWrongAccount.ok).toBe(false);
    expect(authWrongAccount.httpStatus).toBe(401);

    // 4. Ingestão da mensagem cria conversa em status = 'bot' / assigned_user_id = 'bot_system' (Atendimento > Conversas > Bot)
    const extracted = extractInboundChannelMessages("instagram", metaTestPayload);
    expect(extracted).toHaveLength(1);
    const emitted: Array<{ event: string; payload: any }> = [];
    const res = await ingestInboundChannelMessage(
      {
        clientId: jcBoxTrussClientId,
        message: extracted[0],
        emitEvent: async (_cid, event, payload) => {
          emitted.push({ event, payload });
        },
      },
      pool
    );
    expect(res.outcome).toBe("persisted");
    expect(res.createdConversation).toBe(true);
    const createdConv = conversations.get(res.conversationId);
    expect(createdConv.status).toBe("bot");
    expect(createdConv.assigned_user_id).toBe("bot_system");
    expect(createdConv.channel).toBe("instagram");
    expect(emitted[0].event).toBe("conversation:new");
    expect(emitted[0].payload.conversation.status).toBe("bot");
  });

  it("busca @username, nome e profile_pic na Graph API (com fallback resiliente) e enriquece contato/conversa e backfill do Instagram", async () => {
    // 1. Formatação com nome + @username, apenas @username e fallback para ID
    expect(
      formatInstagramSenderDisplay(
        {
          name: "Marcelo Moura",
          username: "marceelom_",
          profilePic: "https://scontent.cdninstagram.com/pic.jpg",
        },
        "2952891881746493"
      )
    ).toEqual({
      displayName: "Marcelo Moura (@marceelom_)",
      handleOrId: "@marceelom_",
      avatarUrl: "https://scontent.cdninstagram.com/pic.jpg",
    });

    expect(
      formatInstagramSenderDisplay(
        { name: null, username: "@marceelom_", profilePic: "javascript:alert(1)" },
        "2952891881746493"
      )
    ).toEqual({
      displayName: "@marceelom_",
      handleOrId: "@marceelom_",
      avatarUrl: null,
    });

    expect(formatInstagramSenderDisplay(null, "2952891881746493")).toEqual({
      displayName: "Instagram 746493",
      handleOrId: "2952891881746493",
      avatarUrl: null,
    });

    // 2. fetchInstagramSenderProfile usa graph.facebook.com para token EAA... e cai graciosamente em erro/404
    const calledUrls: string[] = [];
    const okFetch = async (url: any) => {
      calledUrls.push(String(url));
      return new Response(
        JSON.stringify({
          name: "Marcelo Moura",
          username: "marceelom_",
          profile_pic: "https://scontent.cdninstagram.com/avatar.jpg",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };
    const profile = await fetchInstagramSenderProfile({
      senderId: "2952891881746493",
      accessToken: "EAA_TOKEN_EXEMPLO",
      fetchImpl: okFetch as any,
    });
    expect(calledUrls[0]).toContain("https://graph.facebook.com/v21.0/2952891881746493");
    expect(profile).toEqual({
      name: "Marcelo Moura",
      username: "marceelom_",
      profilePic: "https://scontent.cdninstagram.com/avatar.jpg",
    });

    const failingFetch = async () => new Response("not found", { status: 404 });
    expect(
      await fetchInstagramSenderProfile({
        senderId: "2952891881746493",
        accessToken: "EAA_TOKEN_EXEMPLO",
        fetchImpl: failingFetch as any,
      })
    ).toBeNull();

    // 3. Ingestão + backfill enriquecem contato e conversa com @username e avatarUrl sem tocar em wa_*
    const { pool, integrations, contacts, conversations, executedSql } =
      createInMemoryChannelAttendancePool();
    const jcClientId = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";
    integrations.set(`${jcClientId}::instagram`, {
      client_id: jcClientId,
      provider: "instagram",
      enabled: 1,
      status: "active",
      identifier: "17841424014547710",
      credential_encrypted: encryptIntegrationCredential("EAA_TOKEN_EXEMPLO"),
    });

    // Primeiro ingere com falha na Graph API -> mensagem persiste com fallback limpo
    const fallbackIngest = await ingestInboundChannelMessage(
      {
        clientId: jcClientId,
        message: {
          provider: "instagram",
          externalMessageId: "ig-msg-1",
          senderId: "2952891881746493",
          senderName: "Instagram 746493",
          senderPhone: "",
          text: "Oi, queria orçamento!",
          timestamp: new Date("2026-12-29T00:05:00.000Z"),
        },
        fetchInstagramProfile: async () => null,
        emitEvent: async () => {},
      },
      pool
    );
    expect(fallbackIngest.outcome).toBe("persisted");
    expect(conversations.get(fallbackIngest.conversationId).customer_name).toBe("Instagram 746493");

    // Backfill atualiza a conversa e contato existentes com @marceelom_ + foto
    const backfillRes = await backfillInstagramProfilesForTenant(
      {
        clientId: jcClientId,
        fetchInstagramProfile: async () => ({
          name: "Marcelo Moura",
          username: "marceelom_",
          profilePic: "https://scontent.cdninstagram.com/avatar.jpg",
        }),
      },
      pool
    );
    expect(backfillRes).toEqual({ checked: 1, updated: 1 });
    expect(conversations.get(fallbackIngest.conversationId).customer_name).toBe(
      "Marcelo Moura (@marceelom_)"
    );
    expect(conversations.get(fallbackIngest.conversationId).phone).toBe("@marceelom_");
    const savedContact = Array.from(contacts.values())[0];
    expect(savedContact.display_name).toBe("Marcelo Moura (@marceelom_)");
    expect(savedContact.avatar_url).toBe("https://scontent.cdninstagram.com/avatar.jpg");
    expect(executedSql.some((s) => /\bwa_/.test(s))).toBe(false);
  });

  it("exige HMAC-SHA256 estrito quando appSecretEncrypted está configurado, usa Authorization Bearer no perfil, descarta is_echo em changes[] e extrai mídia inbound", async () => {
    const { pool, integrations } = createInMemoryChannelAttendancePool();
    const jcClientId = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";
    const appSecret = "meta-app-secret-ultra-seguro";

    integrations.set(`${jcClientId}::instagram`, {
      client_id: jcClientId,
      provider: "instagram",
      enabled: 1,
      status: "active",
      identifier: "17841424014547710",
      credential_encrypted: encryptIntegrationCredential("EAA_TOKEN_EXEMPLO"),
      config_json: JSON.stringify({
        appSecretEncrypted: encryptIntegrationCredential(appSecret),
      }),
    });

    const payloadObj = {
      object: "instagram",
      entry: [
        {
          id: "17841424014547710",
          messaging: [
            {
              sender: { id: "2952891881746493" },
              recipient: { id: "17841424014547710" },
              timestamp: 1735400100000,
              message: {
                mid: "mid.ig.img.1",
                attachments: [
                  {
                    type: "image",
                    payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/foto.jpg" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawBody = Buffer.from(JSON.stringify(payloadObj), "utf8");
    const validSig = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
    const forgedSig = `sha256=${"a".repeat(64)}`;

    // Assinatura válida passa
    const authOk = await authenticateChannelWebhookRequest(
      {
        clientId: jcClientId,
        provider: "instagram",
        signatureHeader: validSig,
        rawBody,
        parsedBody: payloadObj,
      },
      pool
    );
    expect(authOk).toEqual({ ok: true, httpStatus: 200 });

    // Assinatura forjada (mesmo com 64 hex e entry.id batendo) é rejeitada com 401
    const authInvalid = await authenticateChannelWebhookRequest(
      {
        clientId: jcClientId,
        provider: "instagram",
        signatureHeader: forgedSig,
        rawBody,
        parsedBody: payloadObj,
      },
      pool
    );
    expect(authInvalid.ok).toBe(false);
    expect(authInvalid.httpStatus).toBe(401);

    // fetchInstagramSenderProfile envia token via header Authorization: Bearer e nunca na query string
    let capturedUrl = "";
    let capturedAuthHeader = "";
    await fetchInstagramSenderProfile({
      senderId: "2952891881746493",
      accessToken: "EAA_SECRET_TOKEN_BEARER",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedAuthHeader = String((init?.headers as Record<string, string>)?.Authorization ?? "");
        return new Response(
          JSON.stringify({ name: "Marcelo", username: "marceelom_" }),
          { status: 200 }
        );
      }) as any,
    });
    expect(capturedUrl).not.toContain("access_token=");
    expect(capturedUrl).not.toContain("EAA_SECRET_TOKEN_BEARER");
    expect(capturedAuthHeader).toBe("Bearer EAA_SECRET_TOKEN_BEARER");

    // Descarta is_echo em entry[].changes[] e extrai mídia inbound sem texto puro
    const extracted = extractInboundChannelMessages("instagram", payloadObj);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]).toMatchObject({
      provider: "instagram",
      externalMessageId: "mid.ig.img.1",
      messageType: "image",
      text: "[Imagem]",
      mediaUrl: "https://lookaside.fbsbx.com/ig_messaging_cdn/foto.jpg",
    });

    const echoChanges = extractInboundChannelMessages("instagram", {
      object: "instagram",
      entry: [
        {
          id: "17841424014547710",
          changes: [
            {
              field: "messages",
              value: {
                sender: { id: "17841424014547710" },
                timestamp: 1735400110,
                message: { mid: "mid.ig.echo.changes", text: "Eco do bot", is_echo: true },
              },
            },
          ],
        },
      ],
    });
    expect(echoChanges).toHaveLength(0);
  });

  it("processa eventos reais de visualização (messaging_seen / read) no Instagram e emite conversation:receipt isolado por client_id", async () => {
    const seenPayload = {
      object: "instagram",
      entry: [
        {
          id: "17841424014547710",
          messaging: [
            {
              sender: { id: "2952891881746493" },
              recipient: { id: "17841424014547710" },
              timestamp: 1735400500000,
              read: { mid: "mid.ig.out.100" },
            },
          ],
        },
      ],
    };

    const receipts = extractInboundChannelReadReceipts("instagram", seenPayload);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      provider: "instagram",
      senderId: "2952891881746493",
      mid: "mid.ig.out.100",
    });

    const emitted: Array<{ clientId: string; event: string; payload: any }> = [];
    const queries: string[] = [];
    const fakePool = {
      async execute(sql: string, params?: any[]) {
        queries.push(sql);
        if (sql.includes("external_message_id = ?")) {
          if (params?.[0] === "tenant-jc" && params?.[2] === "mid.ig.out.100") {
            return [
              [{ message_id: "msg-out-1", conversation_id: "conv-ig-1", timestamp: new Date("2026-12-29T04:00:00Z") }],
              [],
            ];
          }
          return [[], []];
        }
        if (sql.includes("AND timestamp <= ?")) {
          return [
            [{ message_id: "msg-out-1", conversation_id: "conv-ig-1", external_message_id: "mid.ig.out.100" }],
            [],
          ];
        }
        if (sql.startsWith("UPDATE megadesk_domain_conversations_messages")) {
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      },
    };

    const res = await applyInboundChannelReadReceipts(
      {
        clientId: "tenant-jc",
        provider: "instagram",
        receipts,
        emitEvent: async (clientId, event, payload) => {
          emitted.push({ clientId, event, payload });
        },
      },
      fakePool as any
    );

    expect(res).toEqual({ updatedMessages: 1 });
    expect(emitted).toHaveLength(2);
    expect(emitted[0]).toMatchObject({
      clientId: "tenant-jc",
      event: "conversation:receipt",
      payload: {
        clientId: "tenant-jc",
        conversationId: "conv-ig-1",
        messageId: "msg-out-1",
        externalMessageId: "mid.ig.out.100",
        status: "read",
      },
    });
    expect(emitted[1].event).toBe("message:status_updated");
    expect(queries.some((q) => /\bwa_/i.test(q))).toBe(false);
  });

  it("processa confirmações reais de entrega (is_echo / delivery.mids) no Instagram como status delivered sem tocar em wa_*", async () => {
    const echoPayload = {
      object: "instagram",
      entry: [
        {
          id: "17841424014547710",
          messaging: [
            {
              sender: { id: "17841424014547710" },
              recipient: { id: "2952891881746493" },
              timestamp: 1735400400000,
              message: { mid: "mid.ig.out.200", is_echo: true },
            },
          ],
        },
      ],
    };

    const receipts = extractInboundChannelDeliveryReceipts("instagram", echoPayload);
    expect(receipts).toHaveLength(1);
    expect(receipts[0].mids).toEqual(["mid.ig.out.200"]);

    const emitted: Array<{ clientId: string; event: string; payload: any }> = [];
    const queries: string[] = [];
    const fakePool = {
      async execute(sql: string, params?: any[]) {
        queries.push(sql);
        if (sql.includes("external_message_id = ?")) {
          if (params?.[0] === "tenant-jc" && params?.[2] === "mid.ig.out.200") {
            return [
              [{ message_id: "msg-out-2", conversation_id: "conv-ig-1", external_message_id: "mid.ig.out.200" }],
              [],
            ];
          }
          return [[], []];
        }
        if (sql.startsWith("UPDATE megadesk_domain_conversations_messages")) {
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      },
    };

    const res = await applyInboundChannelDeliveryReceipts(
      {
        clientId: "tenant-jc",
        provider: "instagram",
        receipts,
        emitEvent: async (clientId, event, payload) => {
          emitted.push({ clientId, event, payload });
        },
      },
      fakePool as any
    );

    expect(res).toEqual({ updatedMessages: 1 });
    expect(emitted[0]).toMatchObject({
      clientId: "tenant-jc",
      event: "conversation:receipt",
      payload: {
        clientId: "tenant-jc",
        conversationId: "conv-ig-1",
        messageId: "msg-out-2",
        externalMessageId: "mid.ig.out.200",
        status: "delivered",
      },
    });
    expect(queries.some((q) => /\bwa_/i.test(q))).toBe(false);
  });

  it("faz fallback seguro por contato (IGSID) quando o mid do webhook Meta (aWdf...) difere do message_id salvo no POST (bmV3X...)", async () => {
    const readPayload = {
      object: "instagram",
      entry: [
        {
          id: "17841424014547710",
          messaging: [
            {
              sender: { id: "2952891881746493" },
              recipient: { id: "17841424014547710" },
              timestamp: 1798548000000,
              read: { mid: "aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEO_webhook_format" },
            },
          ],
        },
      ],
    };

    const receipts = extractInboundChannelReadReceipts("instagram", readPayload);
    expect(receipts).toHaveLength(1);

    const emitted: Array<{ clientId: string; event: string; payload: any }> = [];
    const fakePool = {
      async execute(sql: string, params?: any[]) {
        // Busca exata por external_message_id não bate porque o banco guarda `bmV3X...`
        if (sql.includes("external_message_id = ?")) {
          return [[], []];
        }
        // Fallback resolve a conversa pelo IGSID do contato dentro do mesmo client_id
        if (sql.includes("ct.external_identity = ?")) {
          if (params?.[0] === "tenant-jc" && params?.[2] === "2952891881746493") {
            return [[{ conversation_id: "conv-ig-fallback-1" }], []];
          }
          return [[], []];
        }
        if (sql.includes("AND timestamp <= ?")) {
          return [
            [
              {
                message_id: "msg-out-fallback-1",
                conversation_id: "conv-ig-fallback-1",
                external_message_id: "bmV3X2lnX2RtX2l0ZAW06MTpJR01lc3NhZA",
              },
            ],
            [],
          ];
        }
        if (sql.startsWith("UPDATE megadesk_domain_conversations_messages")) {
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      },
    };

    const res = await applyInboundChannelReadReceipts(
      {
        clientId: "tenant-jc",
        provider: "instagram",
        receipts,
        emitEvent: async (clientId, event, payload) => {
          emitted.push({ clientId, event, payload });
        },
      },
      fakePool as any
    );

    expect(res).toEqual({ updatedMessages: 1 });
    expect(emitted[0]).toMatchObject({
      clientId: "tenant-jc",
      event: "conversation:receipt",
      payload: {
        clientId: "tenant-jc",
        conversationId: "conv-ig-fallback-1",
        messageId: "msg-out-fallback-1",
        externalMessageId: "bmV3X2lnX2RtX2l0ZAW06MTpJR01lc3NhZA",
        status: "read",
      },
    });
  });
});

