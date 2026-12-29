/**
 * Bot Module — Universal Bot Dispatcher Service
 * Interface e implementação unificadas para envio de mensagens via WhatsApp
 * suportando os provedores Evolution API e Meta Cloud API (texto e mídias).
 */
import fs from "node:fs";
import path from "node:path";
import { evoSendText, evoSendAttachment } from "../../evolution/client";
import { instanceNameFor } from "../../evolution/session-store";
import { sendTextMessage } from "../whatsapp/meta/graph-api";
import { listWaAccounts } from "../whatsapp/repositories/whatsapp.repo";
import { getTypebotStorageDir, detectMimeType } from "./typebot-storage-proxy";
import { getPool } from "../../db";
import { decryptIntegrationCredential, type QueryExecutor } from "../integrations/service";
import { normalizeInstagramOutboundAudio } from "../../outbound-audio-normalization";
import { OutboundPreProviderFailureError } from "../../conversation-outbound";

function createInstagramProviderError(message: string, status?: number): Error & { status?: number } {
  const err = new Error(message) as Error & { status?: number };
  if (typeof status === "number" && Number.isFinite(status)) {
    err.status = status;
  }
  return err;
}

export type BotDispatcherProvider = "evolution" | "meta_cloud" | "instagram";

export interface WhatsAppSender {
  sendMessage(
    tenantId: string,
    toPhone: string,
    text: string,
    provider: BotDispatcherProvider
  ): Promise<{ externalMessageId?: string } | void>;
  sendTextMessage(options: {
    tenantId: string;
    to: string;
    text: string;
    provider?: BotDispatcherProvider;
  }): Promise<{ externalMessageId?: string } | void>;
  sendMediaMessage?(options: {
    tenantId: string;
    to: string;
    mediaUrl?: string;
    bytesBase64?: string;
    kind: "image" | "video" | "audio" | "document";
    caption?: string;
    fileName?: string;
    mimeType?: string;
    provider?: BotDispatcherProvider;
  }): Promise<{ externalMessageId?: string } | void>;
}

function resolveInstagramGraphAccountId(row: {
  identifier?: unknown;
  config_json?: unknown;
}): string {
  const direct = String(row.identifier ?? "").replace(/\D/g, "").trim();
  if (direct) return direct;
  let cfg: Record<string, any> = {};
  if (typeof row.config_json === "string") {
    try {
      cfg = JSON.parse(row.config_json);
    } catch {
      cfg = {};
    }
  } else if (row.config_json && typeof row.config_json === "object") {
    cfg = row.config_json as Record<string, any>;
  }
  const fromCfg = String(
    cfg.accountId ?? cfg.instagramAccountId ?? cfg.pageId ?? ""
  )
    .replace(/\D/g, "")
    .trim();
  return fromCfg || "me";
}

/**
 * Envia mensagem de texto pelo Instagram Messaging API (Graph API) usando o token cifrado
 * da integração `instagram` isolada por `client_id` (sem tocar em `wa_*`).
 */
export async function sendInstagramDirectText(
  params: {
    clientId: string;
    recipientId: string;
    text: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
  pool: QueryExecutor = getPool()
): Promise<{ externalMessageId?: string }> {
  const safeClientId = params.clientId.trim();
  const recipientId = params.recipientId.replace(/\D/g, "").trim();
  const text = params.text.trim();
  if (!safeClientId || !recipientId || !text) {
    throw new OutboundPreProviderFailureError(
      new Error("Parâmetros obrigatórios ausentes para envio no Instagram.")
    );
  }

  const [rows] = (await pool.execute(
    `SELECT enabled, identifier, credential_encrypted, config_json
     FROM megadesk_tenant_integrations
     WHERE client_id = ? AND provider = 'instagram'
     LIMIT 1`,
    [safeClientId]
  )) as any[];
  const row = rows?.[0];
  if (!row || !Boolean(row.enabled) || !row.credential_encrypted) {
    throw new OutboundPreProviderFailureError(
      new Error(
        `Integração Instagram não está ativa ou sem token configurado para o tenant ${safeClientId}.`
      )
    );
  }

  const accessToken = decryptIntegrationCredential(row.credential_encrypted);
  if (!accessToken) {
    throw new OutboundPreProviderFailureError(
      new Error(`Falha ao decifrar token do Instagram para o tenant ${safeClientId}.`)
    );
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? 10_000;
  const graphBase = accessToken.startsWith("IG")
    ? "https://graph.instagram.com/v21.0"
    : "https://graph.facebook.com/v21.0";
  const accountId = resolveInstagramGraphAccountId(row);
  const url = `${graphBase}/${accountId}/messages`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text },
      }),
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const apiErr = body?.error?.message || `HTTP ${response.status}`;
      throw createInstagramProviderError(
        `Instagram Graph API falhou ao enviar mensagem: ${apiErr}`,
        response.status
      );
    }
    return {
      externalMessageId:
        typeof body?.message_id === "string" && body.message_id.trim()
          ? body.message_id.trim()
          : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendInstagramDirectMedia(
  params: {
    clientId: string;
    recipientId: string;
    mediaUrl?: string;
    bytes?: Buffer;
    mimeType?: string;
    fileName?: string;
    kind: "image" | "video" | "audio" | "document" | "sticker";
    caption?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    normalizeAudio?: typeof normalizeInstagramOutboundAudio;
  },
  pool: QueryExecutor = getPool()
): Promise<{ externalMessageId?: string }> {
  const safeClientId = params.clientId.trim();
  const recipientId = params.recipientId.replace(/\D/g, "").trim();
  const mediaUrl = (params.mediaUrl ?? "").trim();
  const hasBytes = Buffer.isBuffer(params.bytes) && params.bytes.length > 0;
  if (!safeClientId || !recipientId) {
    throw new Error("Parâmetros obrigatórios ausentes para envio de mídia no Instagram.");
  }

  // Instagram Graph API aceita anexos (image, video, audio) via URL HTTPS pública ou multipart filedata.
  const igAttachmentType =
    params.kind === "image" || params.kind === "video" || params.kind === "audio"
      ? params.kind
      : null;

  if (!igAttachmentType) {
    if (hasBytes) {
      throw new OutboundPreProviderFailureError(
        new Error(
          "Instagram Graph API falhou ao enviar mídia: o Instagram aceita apenas imagem, vídeo ou áudio (documentos e figurinhas não são suportados)."
        )
      );
    }
    const fallbackText = [params.caption?.trim(), /^https?:\/\//i.test(mediaUrl) ? mediaUrl : ""]
      .filter(Boolean)
      .join("\n");
    if (!fallbackText) return {};
    return sendInstagramDirectText(
      {
        clientId: safeClientId,
        recipientId,
        text: fallbackText,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
      },
      pool
    );
  }

  if (!hasBytes && !/^https:\/\//i.test(mediaUrl)) {
    const fallbackText = [params.caption?.trim(), /^https?:\/\//i.test(mediaUrl) ? mediaUrl : ""]
      .filter(Boolean)
      .join("\n");
    if (!fallbackText) return {};
    return sendInstagramDirectText(
      {
        clientId: safeClientId,
        recipientId,
        text: fallbackText,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
      },
      pool
    );
  }

  // Validação antecipada de tamanho suportado pela Meta Instagram Messaging API
  if (hasBytes && params.bytes) {
    const maxBytesByKind = {
      image: 8 * 1024 * 1024,
      audio: 25 * 1024 * 1024,
      video: 25 * 1024 * 1024,
    };
    if (params.bytes.length > maxBytesByKind[igAttachmentType]) {
      const limitMb = Math.round(maxBytesByKind[igAttachmentType] / (1024 * 1024));
      throw new OutboundPreProviderFailureError(
        new Error(
          `Instagram Graph API falhou ao enviar mídia: arquivo excede o limite de ${limitMb} MB suportado pelo Instagram.`
        )
      );
    }
  }

  const [rows] = (await pool.execute(
    `SELECT enabled, identifier, credential_encrypted, config_json
     FROM megadesk_tenant_integrations
     WHERE client_id = ? AND provider = 'instagram'
     LIMIT 1`,
    [safeClientId]
  )) as any[];
  const row = rows?.[0];
  if (!row || !Boolean(row.enabled) || !row.credential_encrypted) {
    throw new OutboundPreProviderFailureError(
      new Error(
        `Integração Instagram não está ativa ou sem token configurado para o tenant ${safeClientId}.`
      )
    );
  }
  const accessToken = decryptIntegrationCredential(row.credential_encrypted);
  if (!accessToken) {
    throw new OutboundPreProviderFailureError(
      new Error(`Falha ao decifrar token do Instagram para o tenant ${safeClientId}.`)
    );
  }

  // Converte áudios não nativos (ogg/webm/mp3) para M4A/AAC aceito pela Instagram Messaging API
  let uploadBytes = params.bytes;
  let uploadMime = (params.mimeType || "application/octet-stream").trim();
  let uploadFileName = (params.fileName || `${igAttachmentType}.bin`).trim();
  if (hasBytes && uploadBytes && igAttachmentType === "audio") {
    const normalizer = params.normalizeAudio ?? normalizeInstagramOutboundAudio;
    try {
      const normalized = await normalizer({
        bytes: uploadBytes,
        mimeType: uploadMime,
        fileName: uploadFileName,
      });
      uploadBytes = normalized.bytes;
      uploadMime = normalized.mimeType;
      uploadFileName = normalized.fileName;
    } catch (audioErr: any) {
      throw new OutboundPreProviderFailureError(
        new Error(
          `Instagram Graph API falhou ao converter áudio para M4A/AAC: ${audioErr?.message || "formato de áudio não suportado."}`
        )
      );
    }
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const defaultTimeoutByKind = { image: 20_000, audio: 30_000, video: 60_000 };
  const timeoutMs = params.timeoutMs ?? defaultTimeoutByKind[igAttachmentType];
  const graphBase = accessToken.startsWith("IG")
    ? "https://graph.instagram.com/v21.0"
    : "https://graph.facebook.com/v21.0";
  const accountId = resolveInstagramGraphAccountId(row);
  const url = `${graphBase}/${accountId}/messages`;

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let externalMessageId: string | undefined;
  try {
    let response: Response;
    if (hasBytes && uploadBytes) {
      const form = new FormData();
      form.append("recipient", JSON.stringify({ id: recipientId }));
      form.append(
        "message",
        JSON.stringify({
          attachment: {
            type: igAttachmentType,
            payload: {},
          },
        })
      );
      form.append(
        "filedata",
        new Blob([new Uint8Array(uploadBytes)], { type: uploadMime }),
        uploadFileName
      );
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: form,
        signal: controller.signal,
      });
    } else {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          recipient: { id: recipientId },
          message: {
            attachment: {
              type: igAttachmentType,
              payload: { url: mediaUrl, is_reusable: true },
            },
          },
        }),
        signal: controller.signal,
      });
    }
    const body = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const apiErr = body?.error?.message || `HTTP ${response.status}`;
      throw createInstagramProviderError(
        `Instagram Graph API falhou ao enviar mídia: ${apiErr}`,
        response.status
      );
    }
    const elapsedMs = Date.now() - startedAt;
    console.info(
      `[InstagramMedia] Enviado kind=${igAttachmentType} clientId=${safeClientId} bytes=${uploadBytes?.length ?? 0} elapsedMs=${elapsedMs}`
    );
    externalMessageId =
      typeof body?.message_id === "string" && body.message_id.trim()
        ? body.message_id.trim()
        : undefined;
  } finally {
    clearTimeout(timer);
  }

  if (params.caption?.trim()) {
    await sendInstagramDirectText(
      {
        clientId: safeClientId,
        recipientId,
        text: params.caption.trim(),
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
      },
      pool
    ).catch(() => undefined);
  }

  return { externalMessageId };
}

export class BotDispatcherService implements WhatsAppSender {
  /**
   * Envia mensagem de texto para o destinatário pelo provedor escolhido (default: evolution).
   */
  async sendTextMessage(options: {
    tenantId: string;
    to: string;
    text: string;
    provider?: BotDispatcherProvider;
  }): Promise<{ externalMessageId?: string } | void> {
    return this.sendMessage(options.tenantId, options.to, options.text, options.provider || "evolution");
  }

  /**
   * Envia mensagem de texto para o destinatário pelo provedor escolhido.
   */
  async sendMessage(
    tenantId: string,
    toPhone: string,
    text: string,
    provider: BotDispatcherProvider
  ): Promise<{ externalMessageId?: string } | void> {
    if (!tenantId || !tenantId.trim()) {
      throw new Error("tenantId é obrigatório para envio de mensagem do bot.");
    }
    if (!toPhone || !toPhone.trim()) {
      throw new Error("toPhone é obrigatório para envio de mensagem do bot.");
    }
    if (!text || !text.trim()) {
      throw new Error("text não pode ser vazio.");
    }

    const cleanPhone = toPhone.replace(/\D/g, "");
    if (!cleanPhone) {
      throw new Error("Identificador de destino inválido.");
    }

    if (provider === "evolution") {
      const externalMessageId = await this.sendViaEvolution(tenantId, cleanPhone, text);
      return { externalMessageId };
    }

    if (provider === "meta_cloud") {
      await this.sendViaMetaCloud(tenantId, cleanPhone, text);
      return;
    }

    if (provider === "instagram") {
      return sendInstagramDirectText({
        clientId: tenantId,
        recipientId: cleanPhone,
        text,
      });
    }

    throw new Error(`Provedor não suportado: ${provider}`);
  }

  /**
   * Envia mídia (imagem, vídeo, áudio ou documento PDF) para o destinatário via Evolution API ou Instagram.
   */
  async sendMediaMessage(options: {
    tenantId: string;
    to: string;
    mediaUrl?: string;
    bytesBase64?: string;
    kind: "image" | "video" | "audio" | "document";
    caption?: string;
    fileName?: string;
    mimeType?: string;
    provider?: BotDispatcherProvider;
  }): Promise<{ externalMessageId?: string } | void> {
    const { tenantId, to, mediaUrl = "", bytesBase64, kind, caption, fileName, mimeType, provider = "evolution" } = options;

    if (!tenantId || !tenantId.trim()) throw new Error("tenantId é obrigatório.");
    if (!to || !to.trim()) throw new Error("to é obrigatório.");
    if (!mediaUrl.trim() && !bytesBase64?.trim()) throw new Error("mediaUrl ou bytesBase64 é obrigatório.");

    const cleanPhone = to.replace(/\D/g, "");
    if (!cleanPhone) throw new Error("Identificador de destino inválido.");

    if (provider === "instagram") {
      return sendInstagramDirectMedia({
        clientId: tenantId,
        recipientId: cleanPhone,
        mediaUrl,
        kind,
        caption,
      });
    }

    if (provider === "evolution") {
      const instanceName = instanceNameFor(tenantId);

      let base64 = bytesBase64 ? bytesBase64.replace(/^data:[^;]+;base64,/i, "").trim() : "";
      let resolvedMime =
        mimeType ||
        (kind === "document"
          ? "application/pdf"
          : kind === "image"
            ? "image/png"
            : kind === "audio"
              ? "audio/ogg; codecs=opus"
              : "video/mp4");

      // 1. Tenta ler do armazenamento local se for URL interna /api/typebot-media/
      if (!base64 && mediaUrl.includes("/api/typebot-media/")) {
        try {
          const relPath = decodeURIComponent(mediaUrl.split("/api/typebot-media/")[1]);
          const localPath = path.join(getTypebotStorageDir(), relPath);
          if (fs.existsSync(localPath)) {
            const buf = fs.readFileSync(localPath);
            base64 = buf.toString("base64");
            resolvedMime = mimeType || detectMimeType(localPath);
            console.log(`[BotDispatcher] Mídia local carregada: ${localPath} (${buf.length} bytes)`);
          }
        } catch (err: any) {
          console.warn(`[BotDispatcher] Falha ao ler mídia do disco local:`, err?.message || err);
        }
      }

      // 2. Se não encontrou localmente e é URL HTTP/HTTPS, tenta baixar como Buffer
      if (!base64 && (mediaUrl.startsWith("http://") || mediaUrl.startsWith("https://"))) {
        try {
          const fetchRes = await fetch(mediaUrl, { signal: AbortSignal.timeout(15000) });
          if (fetchRes.ok) {
            const buf = Buffer.from(await fetchRes.arrayBuffer());
            base64 = buf.toString("base64");
            const headerMime = fetchRes.headers.get("content-type");
            if (headerMime) resolvedMime = headerMime.split(";")[0].trim();
            console.log(`[BotDispatcher] Mídia remota baixada: ${mediaUrl} (${buf.length} bytes)`);
          }
        } catch (fetchErr: any) {
          console.warn(`[BotDispatcher] Não foi possível baixar mídia remota ${mediaUrl}:`, fetchErr?.message || fetchErr);
        }
      }

      // 3. Fallback: para documentos PDF envia base64 puro (padrão Evolution v2), senão dataUrl/URL
      const dataUrl =
        kind === "document" && base64
          ? base64
          : base64
            ? `data:${resolvedMime};base64,${base64}`
            : mediaUrl;
      const defaultExt =
        kind === "document" ? "pdf" : kind === "audio" ? "ogg" : kind === "image" ? "png" : "mp4";

      console.log(`[BotDispatcher] Despachando ${kind} para Evolution API conv instance=${instanceName} phone=${cleanPhone}`);
      const ref = await evoSendAttachment({
        instanceName,
        number: cleanPhone,
        kind,
        dataUrl,
        mimeType: resolvedMime,
        fileName: fileName || `midia-${Date.now()}.${defaultExt}`,
        caption,
      });
      return { externalMessageId: ref?.key?.id };
    }

    throw new Error(`Envio de mídia para o provedor ${provider} não suportado.`);
  }

  /**
   * Envio via Evolution API (Baileys/QR Code).
   */
  private async sendViaEvolution(tenantId: string, phone: string, text: string): Promise<string | undefined> {
    const instanceName = instanceNameFor(tenantId);
    try {
      const ref = await evoSendText(instanceName, phone, text);
      return ref?.key?.id;
    } catch (error: any) {
      console.error(`[BotDispatcher] Falha ao enviar via Evolution API para tenant=${tenantId}:`, error?.message || error);
      throw error;
    }
  }

  /**
   * Envio via Meta WhatsApp Cloud API (Graph API).
   */
  private async sendViaMetaCloud(tenantId: string, phone: string, text: string): Promise<void> {
    const accounts = await listWaAccounts(tenantId).catch(() => []);
    const activeAccount = accounts.find((acc) => acc.status === "active" && acc.phoneNumberId && acc.accessToken);

    if (!activeAccount) {
      throw new Error(
        `Nenhuma conta Meta Cloud WhatsApp conectada e ativa encontrada para o tenant ${tenantId}.`
      );
    }

    try {
      await sendTextMessage(
        activeAccount.phoneNumberId,
        activeAccount.accessToken,
        phone,
        text
      );
    } catch (error: any) {
      console.error(`[BotDispatcher] Falha ao enviar via Meta Cloud API para tenant=${tenantId}:`, error?.message || error);
      throw error;
    }
  }
}

export const botDispatcher: BotDispatcherService = new BotDispatcherService();
export const botDispatcherService = botDispatcher;
