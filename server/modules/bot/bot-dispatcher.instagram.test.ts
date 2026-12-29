import { describe, expect, it, vi } from "vitest";
import {
  sendInstagramDirectMedia,
  sendInstagramDirectText,
} from "./bot-dispatcher.service";
import { encryptIntegrationCredential, type QueryExecutor } from "../integrations/service";
import {
  isInstagramConversation,
  resolveInstagramOutboundRecipient,
  safeOutboundProviderMessage,
} from "../../evolution/outbound-recipient";
import { isDefinitiveOutboundProviderFailure } from "../../conversation-outbound";

function createIntegrationMockPool(
  integrationsByClient: Record<
    string,
    { enabled: number; identifier?: string | null; credential_encrypted?: string | null } | null
  >
): { pool: QueryExecutor; queries: Array<{ sql: string; params?: any[] }> } {
  const queries: Array<{ sql: string; params?: any[] }> = [];
  const pool: QueryExecutor = {
    async execute(sql: string, params?: any[]) {
      queries.push({ sql, params });
      if (sql.includes("FROM megadesk_tenant_integrations")) {
        const clientId = String(params?.[0] ?? "");
        const row = integrationsByClient[clientId] ?? null;
        return [row ? [row] : [], []];
      }
      return [[], []];
    },
  };
  return { pool, queries };
}

describe("Instagram Bot Dispatcher (sendInstagramDirectText / sendInstagramDirectMedia)", () => {
  it("envia DM de texto via graph.facebook.com/v21.0 para token EAA e retorna message_id sem consultar wa_*", async () => {
    const encrypted = encryptIntegrationCredential("EAATestPageAccessToken123");
    const { pool, queries } = createIntegrationMockPool({
      "tenant-jc": {
        enabled: 1,
        identifier: "17841424014547710",
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        recipient_id: "2952891881746493",
        message_id: "m_ig_out_001",
      }),
    });

    const res = await sendInstagramDirectText(
      {
        clientId: "tenant-jc",
        recipientId: "2952891881746493",
        text: "Olá! Bem-vindo à JC BoxTruss.",
        fetchImpl: mockFetch as any,
      },
      pool
    );

    expect(res).toEqual({ externalMessageId: "m_ig_out_001" });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v21.0/17841424014547710/messages");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer EAATestPageAccessToken123");
    expect(JSON.parse(init.body)).toEqual({
      recipient: { id: "2952891881746493" },
      message: { text: "Olá! Bem-vindo à JC BoxTruss." },
    });

    // Garante isolamento: zero acesso a tabelas wa_*
    expect(queries.some((q) => /\bwa_/i.test(q.sql))).toBe(false);
    expect(queries[0].params).toEqual(["tenant-jc"]);
  });

  it("usa graph.instagram.com/v21.0 automaticamente quando o token começa com IG", async () => {
    const encrypted = encryptIntegrationCredential("IGQTestInstagramToken456");
    const { pool } = createIntegrationMockPool({
      "tenant-ig": {
        enabled: 1,
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message_id: "m_ig_native_002" }),
    });

    const res = await sendInstagramDirectText(
      {
        clientId: "tenant-ig",
        recipientId: "1234567890",
        text: "Resposta direta via Instagram Login",
        fetchImpl: mockFetch as any,
      },
      pool
    );

    expect(res).toEqual({ externalMessageId: "m_ig_native_002" });
    expect(mockFetch.mock.calls[0][0]).toBe("https://graph.instagram.com/v21.0/me/messages");
  });

  it("respeita isolamento estrito por client_id e bloqueia envio quando o tenant não tem Instagram ativo", async () => {
    const encrypted = encryptIntegrationCredential("EAATestOnlyTenantA");
    const { pool } = createIntegrationMockPool({
      "tenant-a": {
        enabled: 1,
        credential_encrypted: encrypted,
      },
      "tenant-b": {
        enabled: 0,
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn();

    await expect(
      sendInstagramDirectText(
        {
          clientId: "tenant-b",
          recipientId: "2952891881746493",
          text: "Não deve enviar",
          fetchImpl: mockFetch as any,
        },
        pool
      )
    ).rejects.toThrow(/não está ativa ou sem token configurado/i);

    await expect(
      sendInstagramDirectText(
        {
          clientId: "tenant-inexistente",
          recipientId: "2952891881746493",
          text: "Não deve enviar",
          fetchImpl: mockFetch as any,
        },
        pool
      )
    ).rejects.toThrow(/não está ativa ou sem token configurado/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("propaga erro descritivo quando a Graph API retorna falha", async () => {
    const encrypted = encryptIntegrationCredential("EAATestExpired");
    const { pool } = createIntegrationMockPool({
      "tenant-jc": {
        enabled: 1,
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: { message: "(#10) This message is sent outside of allowed window." },
      }),
    });

    await expect(
      sendInstagramDirectText(
        {
          clientId: "tenant-jc",
          recipientId: "2952891881746493",
          text: "Teste fora da janela",
          fetchImpl: mockFetch as any,
        },
        pool
      )
    ).rejects.toThrow(/outside of allowed window/i);
  });

  it("envia anexo de imagem HTTPS e legenda opcional via sendInstagramDirectMedia", async () => {
    const encrypted = encryptIntegrationCredential("EAATestMediaToken");
    const { pool } = createIntegrationMockPool({
      "tenant-jc": {
        enabled: 1,
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ message_id: "m_ig_img_001" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ message_id: "m_ig_caption_001" }),
      });

    const res = await sendInstagramDirectMedia(
      {
        clientId: "tenant-jc",
        recipientId: "2952891881746493",
        mediaUrl: "https://cdn.megadesk.online/catalogo.jpg",
        kind: "image",
        caption: "Confira nosso catálogo!",
        fetchImpl: mockFetch as any,
      },
      pool
    );

    expect(res).toEqual({ externalMessageId: "m_ig_img_001" });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      recipient: { id: "2952891881746493" },
      message: {
        attachment: {
          type: "image",
          payload: {
            url: "https://cdn.megadesk.online/catalogo.jpg",
            is_reusable: true,
          },
        },
      },
    });
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
      recipient: { id: "2952891881746493" },
      message: { text: "Confira nosso catálogo!" },
    });
  });

  it("identifica conversas Instagram, resolve IGSID e preserva mensagens de erro seguras sem confundir com WhatsApp", () => {
    expect(isInstagramConversation({ channel: "instagram", provider: "instagram" })).toBe(true);
    expect(isInstagramConversation({ channel: "whatsapp", provider: "evolution" })).toBe(false);

    expect(
      resolveInstagramOutboundRecipient({
        contactExternalIdentity: "2952891881746493",
        conversationPhone: "2952891881746493",
      })
    ).toBe("2952891881746493");

    expect(() =>
      resolveInstagramOutboundRecipient({
        contactExternalIdentity: "",
        conversationPhone: "",
      })
    ).toThrow(/IGSID/i);

    expect(
      safeOutboundProviderMessage(
        new Error("Instagram Graph API falhou ao enviar mensagem: (#10) outside allowed window")
      )
    ).toContain("Instagram Graph API falhou");
  });

  it("envia anexo binário via multipart FormData (image/video/audio) e bloqueia tipos não suportados no Instagram", async () => {
    const encrypted = encryptIntegrationCredential("EAATestMultipartToken");
    const { pool } = createIntegrationMockPool({
      "tenant-jc": {
        enabled: 1,
        identifier: "17841424014547710",
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message_id: "m_ig_bin_001" }),
    });

    const res = await sendInstagramDirectMedia(
      {
        clientId: "tenant-jc",
        recipientId: "2952891881746493",
        bytes: Buffer.from("fake-jpeg-bytes"),
        mimeType: "image/jpeg",
        fileName: "orcamento.jpg",
        kind: "image",
        fetchImpl: mockFetch as any,
      },
      pool
    );

    expect(res).toEqual({ externalMessageId: "m_ig_bin_001" });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v21.0/17841424014547710/messages");
    expect(init.headers.Authorization).toBe("Bearer EAATestMultipartToken");
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("recipient")).toBe(
      JSON.stringify({ id: "2952891881746493" })
    );

    await expect(
      sendInstagramDirectMedia(
        {
          clientId: "tenant-jc",
          recipientId: "2952891881746493",
          bytes: Buffer.from("pdf-bytes"),
          mimeType: "application/pdf",
          fileName: "proposta.pdf",
          kind: "document",
          fetchImpl: mockFetch as any,
        },
        pool
      )
    ).rejects.toThrow(/imagem, vídeo ou áudio/i);
  });

  it("normaliza áudio ogg/webm para M4A/AAC antes do upload no Instagram e valida limite de tamanho para vídeo", async () => {
    const encrypted = encryptIntegrationCredential("EAATestAudioVideoToken");
    const { pool } = createIntegrationMockPool({
      "tenant-jc": {
        enabled: 1,
        identifier: "17841424014547710",
        credential_encrypted: encrypted,
      },
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message_id: "m_ig_audio_m4a_001" }),
    });
    const mockNormalizeAudio = vi.fn().mockResolvedValue({
      bytes: Buffer.from("converted-m4a-bytes"),
      mimeType: "audio/mp4",
      fileName: "audio-gravado.m4a",
      transcoded: true,
    });

    const audioRes = await sendInstagramDirectMedia(
      {
        clientId: "tenant-jc",
        recipientId: "2952891881746493",
        bytes: Buffer.from("raw-webm-audio"),
        mimeType: "audio/webm",
        fileName: "audio-gravado.webm",
        kind: "audio",
        fetchImpl: mockFetch as any,
        normalizeAudio: mockNormalizeAudio as any,
      },
      pool
    );

    expect(audioRes).toEqual({ externalMessageId: "m_ig_audio_m4a_001" });
    expect(mockNormalizeAudio).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    const form = init.body as FormData;
    const uploadedFile = form.get("filedata") as File;
    expect(uploadedFile.name).toBe("audio-gravado.m4a");
    expect(uploadedFile.type).toBe("audio/mp4");

    // Vídeo acima de 25 MB é rejeitado imediatamente antes de chamar a Graph API como falha definitiva
    const oversizedVideo = Buffer.alloc(26 * 1024 * 1024);
    let capturedErr: unknown = null;
    try {
      await sendInstagramDirectMedia(
        {
          clientId: "tenant-jc",
          recipientId: "2952891881746493",
          bytes: oversizedVideo,
          mimeType: "video/mp4",
          fileName: "video-grande.mp4",
          kind: "video",
          fetchImpl: mockFetch as any,
        },
        pool
      );
    } catch (err) {
      capturedErr = err;
    }
    expect(capturedErr).toBeInstanceOf(Error);
    expect((capturedErr as Error).message).toMatch(/excede o limite de 25 MB/i);
    expect(isDefinitiveOutboundProviderFailure(capturedErr)).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

