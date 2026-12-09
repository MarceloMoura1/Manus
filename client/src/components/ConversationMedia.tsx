import React from "react";
import { conversationMediaUrl, resolveApiUrl } from "@/lib/trpc-url";
import {
  ConversationMediaResource,
  createBrowserConversationMediaDeps,
} from "@/lib/conversation-media-resource";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

type Props = {
  conversationId: string;
  message: any;
  caption?: string;
  fallback: React.ReactNode;
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

export function extractQuotePdfCode(message: any, explicitCaption?: string): string | null {
  if (!message || typeof message !== "object") return null;

  const candidateUrls = [
    message.quotePdfUrl,
    message.mediaReference?.quotePdfUrl,
    message.mediaUrl,
    message.media_url,
    message.url,
    message.mediaData,
    message.mediaReference?.url,
    message.mediaReference?.mediaUrl,
    message.mediaReference?.media_url,
    message.mediaReference?.mediaData,
    message.documentUrl,
    message.mediaReference?.documentUrl,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  const fileName = String(
    message.fileName || message.mediaReference?.fileName || ""
  ).trim();

  const messageText = [
    explicitCaption,
    message.text,
    message.message,
    message.content,
    message.caption,
    message.mediaReference?.caption,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");

  const publicId = message.publicId || message.mediaReference?.publicId;
  const hasValidUuidPublicId = typeof publicId === "string" && UUID_REGEX.test(publicId.trim());

  const isQuotePdf =
    candidateUrls.some((u) => /\/api\/(?:crm\/quotes|erp\/sales)\//i.test(u)) ||
    /^or[çc]amento/i.test(fileName) ||
    /(?:or[çc]amento|proposta)\s+comercial/i.test(messageText) ||
    message.mediaReference?.storage === "quote_document" ||
    hasValidUuidPublicId;

  if (!isQuotePdf) {
    return null;
  }

  // 1. De orderNumber explícito (ex: "O-27")
  const orderNumber = message.orderNumber || message.mediaReference?.orderNumber;
  if (typeof orderNumber === "string" && orderNumber.trim().length > 0) {
    return orderNumber.trim();
  }

  // 2. Da URL direta /api/crm/quotes/<codigo>/pdf
  for (const rawUrl of candidateUrls) {
    const quoteUrlMatch = /\/api\/crm\/quotes\/([^/?#]+)\/pdf/i.exec(rawUrl);
    if (quoteUrlMatch?.[1]) {
      return decodeURIComponent(quoteUrlMatch[1]);
    }
  }

  // 3. Do fileName (ex: orcamento-O-27.pdf -> O-27)
  const fileMatch = /or[çc]amento-([A-Za-z0-9_-]+)\.pdf/i.exec(fileName);
  if (fileMatch?.[1]) {
    return fileMatch[1];
  }
  const embeddedOFile = /\b(O-\d+)\b/i.exec(fileName);
  if (embeddedOFile?.[1]) {
    return embeddedOFile[1].toUpperCase();
  }

  // 4. Do texto da mensagem via regex
  const textMatch =
    /or[çc]amento\s+comercial\s+\*?([A-Za-z0-9_-]+)\*?/i.exec(messageText) ||
    /proposta\s+comercial\s+\*?([A-Za-z0-9_-]+)\*?/i.exec(messageText) ||
    /\b(O-\d+)\b/i.exec(messageText);
  if (textMatch?.[1]) {
    return textMatch[1].toUpperCase();
  }

  // 5. Fallback para /api/erp/sales/<id>/pdf ou publicId
  for (const rawUrl of candidateUrls) {
    const salesUrlMatch = /\/api\/erp\/sales\/([^/?#]+)\/(?:pdf|documents)/i.exec(rawUrl);
    if (salesUrlMatch?.[1]) {
      return decodeURIComponent(salesUrlMatch[1]);
    }
  }
  if (hasValidUuidPublicId) {
    return publicId.trim();
  }

  return null;
}

export function buildDocumentCandidateUrls(params: {
  conversationId?: string | null;
  message: any;
  caption?: string;
  effectiveUrl?: string | null;
  hostname?: string;
}): string[] {
  const { conversationId, message, caption, effectiveUrl, hostname } = params;
  const host =
    hostname ??
    (typeof window === "undefined" ? "localhost" : window.location.hostname || "localhost");

  const urls: string[] = [];
  const pushResolved = (raw: string | null | undefined) => {
    if (!raw || typeof raw !== "string" || !raw.trim()) return;
    const resolved = resolveApiUrl(raw, host);
    if (resolved && !urls.includes(resolved)) {
      urls.push(resolved);
    }
  };

  const publicIdRaw = message?.publicId || message?.mediaReference?.publicId;
  const salePublicId =
    typeof publicIdRaw === "string" && UUID_REGEX.test(publicIdRaw.trim())
      ? publicIdRaw.trim()
      : null;

  const docIdRaw = message?.documentPublicId || message?.mediaReference?.documentPublicId;
  const documentPublicId =
    typeof docIdRaw === "string" && UUID_REGEX.test(docIdRaw.trim())
      ? docIdRaw.trim()
      : null;

  const docUrlRaw = message?.documentUrl || message?.mediaReference?.documentUrl;

  // 1. Snapshot imutável específico do documento (se salvo na mensagem)
  if (salePublicId && documentPublicId) {
    pushResolved(
      `/api/erp/sales/${encodeURIComponent(salePublicId)}/documents/${encodeURIComponent(documentPublicId)}?preview=1`
    );
  } else if (typeof docUrlRaw === "string" && docUrlRaw.trim()) {
    const sep = docUrlRaw.includes("?") ? "&" : "?";
    pushResolved(`${docUrlRaw.trim()}${sep}preview=1`);
  }

  // 2. Endpoint por UUID imutável da venda/orçamento (sobrevive à conversão O-27 -> V-14)
  if (salePublicId) {
    pushResolved(`/api/erp/sales/${encodeURIComponent(salePublicId)}/pdf`);
  }

  // 3. Bridge autenticado de mídia da conversa (resolve storage privado, quote_document e fallback Evolution)
  const messageId = String(message?.id || message?.mediaReference?.messageId || "").trim();
  if (conversationId && messageId) {
    const bridgeUrl = `${conversationMediaUrl(conversationId, messageId, host)}?inline=1`;
    if (!urls.includes(bridgeUrl)) {
      urls.push(bridgeUrl);
    }
  }

  // 4. URL explícita persistida na mensagem (resolvida contra a origem real da API)
  const explicitUrls = [
    message?.mediaUrl,
    message?.media_url,
    message?.url,
    message?.mediaReference?.url,
    message?.mediaReference?.mediaUrl,
    message?.mediaReference?.media_url,
    effectiveUrl,
  ];
  for (const candidate of explicitUrls) {
    if (typeof candidate === "string" && candidate.trim() && !candidate.startsWith("data:")) {
      pushResolved(candidate);
    }
  }

  // 5. Fallback por código de orçamento (ex: O-27 -> busca também em erp_sale_documents)
  const quoteCode = extractQuotePdfCode(message, caption);
  if (quoteCode) {
    pushResolved(`/api/crm/quotes/${encodeURIComponent(quoteCode)}/pdf`);
    pushResolved(`/api/erp/sales/${encodeURIComponent(quoteCode)}/pdf`);
  }

  return urls;
}

export function ConversationMedia({ conversationId, message, caption, fallback }: Props) {
  const quoteCode = React.useMemo(
    () => extractQuotePdfCode(message, caption),
    [
      message?.fileName,
      message?.text,
      message?.message,
      message?.content,
      message?.caption,
      message?.quotePdfUrl,
      message?.documentUrl,
      message?.mediaUrl,
      message?.media_url,
      message?.url,
      message?.mediaData,
      message?.publicId,
      message?.orderNumber,
      message?.mediaReference,
      caption,
    ]
  );

  const resolvedQuoteUrl = React.useMemo(
    () => (quoteCode ? resolveApiUrl(`/api/crm/quotes/${encodeURIComponent(quoteCode)}/pdf`) : null),
    [quoteCode]
  );

  const explicitDirectUrl =
    (typeof message.documentUrl === "string" && message.documentUrl) ||
    (typeof message.mediaReference?.documentUrl === "string" && message.mediaReference.documentUrl) ||
    (typeof message.mediaUrl === "string" && message.mediaUrl) ||
    (typeof message.media_url === "string" && message.media_url) ||
    (typeof message.url === "string" && message.url) ||
    (typeof message.mediaData === "string" && message.mediaData) ||
    (typeof message.mediaReference?.url === "string" && message.mediaReference.url) ||
    (typeof message.mediaReference?.mediaUrl === "string" && message.mediaReference.mediaUrl) ||
    (typeof message.mediaReference?.media_url === "string" && message.mediaReference.media_url) ||
    (typeof message.mediaReference?.mediaData === "string" && message.mediaReference.mediaData) ||
    null;

  const directUrl = explicitDirectUrl
    ? resolveApiUrl(explicitDirectUrl)
    : resolvedQuoteUrl || null;

  const [url, setUrl] = React.useState<string | null>(directUrl);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [isOpeningDocument, setIsOpeningDocument] = React.useState(false);

  React.useEffect(() => {
    if (directUrl) {
      setUrl(directUrl);
      return;
    }

    const messageId = message.mediaReference?.messageId;
    if (!messageId) {
      setUrl(null);
      return;
    }

    const resource = new ConversationMediaResource(
      {
        ...createBrowserConversationMediaDeps(window),
        mediaUrl: conversationMediaUrl,
      },
      setUrl,
    );
    void resource.resolve(conversationId, messageId);
    return () => resource.dispose();
  }, [conversationId, directUrl, message.mediaReference?.messageId]);

  const effectiveUrl = directUrl || url;
  if (!effectiveUrl) return <>{fallback}</>;
  if (message.type === "image" || message.type === "sticker") {
    const alt = message.fileName || "Imagem da conversa";
    return <>
      <button type="button" onClick={() => setPreviewOpen(true)} aria-label={`Abrir ${alt} em tamanho ampliado`} className="block cursor-zoom-in rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
        <img src={effectiveUrl} alt={alt} className={message.type === "sticker" ? "h-40 w-40 object-contain" : "max-h-80 rounded-xl object-contain"} />
      </button>
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent aria-describedby={undefined} className="w-[min(96vw,72rem)] max-w-none border-slate-700 bg-slate-950 p-3 text-white sm:p-5 [&_[data-slot=dialog-close]]:text-white">
          <DialogHeader className="sr-only"><DialogTitle>Visualização ampliada de {alt}</DialogTitle></DialogHeader>
          <img src={effectiveUrl} alt={alt} className="max-h-[85vh] w-full object-contain" />
        </DialogContent>
      </Dialog>
    </>;
  }
  if (message.type === "audio") return <audio controls preload="metadata" src={effectiveUrl} className="max-w-full" />;
  if (message.type === "video") return <video controls preload="metadata" src={effectiveUrl} className="max-h-80 rounded-xl" />;

  const triggerDownloadFallback = (blobUrl: string, downloadName: string) => {
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = downloadName;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const openDocument = async (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (isOpeningDocument) return;

    const downloadName = String(message?.fileName || message?.mediaReference?.fileName || "documento.pdf");
    const directCandidate = effectiveUrl || resolvedQuoteUrl;
    if (!directCandidate && !conversationId) return;

    if (directCandidate?.startsWith("data:")) {
      const popup = window.open("", "_blank");
      void fetch(directCandidate)
        .then(response => response.blob())
        .then(blob => {
          const blobUrl = URL.createObjectURL(blob);
          if (popup && !popup.closed) popup.location.replace(blobUrl);
          else triggerDownloadFallback(blobUrl, downloadName);
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 120_000);
        })
        .catch(() => {
          popup?.close();
          toast.error("Não foi possível abrir o documento.");
        });
      return;
    }

    // Abertura imediata da nova aba de forma síncrona antes de qualquer await para evitar bloqueio de popup
    const pdfTab = window.open("", "_blank");

    if (directCandidate?.startsWith("blob:")) {
      if (pdfTab && !pdfTab.closed) {
        pdfTab.location.replace(directCandidate);
      } else {
        triggerDownloadFallback(directCandidate, downloadName);
      }
      return;
    }

    if (pdfTab && !pdfTab.closed) {
      try {
        pdfTab.document.title = `Carregando ${downloadName}...`;
        pdfTab.document.body.innerHTML =
          '<div style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#0f172a;color:#e2e8f0;font-size:14px;">Carregando documento...</div>';
      } catch {
        // Ignora se o navegador restringir acesso ao document da nova aba
      }
    }

    setIsOpeningDocument(true);
    try {
      // Envia apenas cabeçalhos permitidos pela política de CORS (sem x-user-email)
      // A autenticação operacional ocorre via cookie httpOnly com credentials: "include".
      const headers: Record<string, string> = {};
      let validSessionToken: string | null = null;
      try {
        const storedToken = localStorage.getItem("megadesk-session-token")?.trim();
        if (storedToken && SESSION_TOKEN_REGEX.test(storedToken)) {
          validSessionToken = storedToken;
          headers["Authorization"] = `Bearer ${storedToken}`;
        }
      } catch {
        // Ignora indisponibilidade de storage
      }

      const candidateUrls = buildDocumentCandidateUrls({
        conversationId,
        message,
        caption,
        effectiveUrl,
      });

      let successfulBlobUrl: string | null = null;
      let lastErrorMessage = "";

      for (const rawUrl of candidateUrls) {
        try {
          let fetchUrl = rawUrl;
          if (validSessionToken && !fetchUrl.includes("token=")) {
            const separator = fetchUrl.includes("?") ? "&" : "?";
            fetchUrl = `${fetchUrl}${separator}token=${encodeURIComponent(validSessionToken)}`;
          }

          const res = await fetch(fetchUrl, {
            method: "GET",
            credentials: "include",
            headers,
          });

          if (!res.ok) {
            lastErrorMessage = `HTTP ${res.status}`;
            continue;
          }

          const contentType = res.headers.get("content-type") || "";
          if (contentType.toLowerCase().includes("text/html")) {
            lastErrorMessage = "Resposta inválida (HTML recebido em vez de PDF)";
            continue;
          }

          const arrayBuf = await res.arrayBuffer();
          const bytes = new Uint8Array(arrayBuf);
          if (bytes.length === 0) {
            lastErrorMessage = "Arquivo vazio (0 bytes)";
            continue;
          }

          const isPdfSignature =
            bytes.length >= 4 &&
            bytes[0] === 0x25 && // %
            bytes[1] === 0x50 && // P
            bytes[2] === 0x44 && // D
            bytes[3] === 0x46;   // F

          const isPdfExpected =
            Boolean(resolvedQuoteUrl) ||
            Boolean(quoteCode) ||
            contentType.toLowerCase().includes("pdf") ||
            /\.pdf$/i.test(downloadName);

          if (isPdfExpected && !isPdfSignature) {
            const isBinaryImage =
              (bytes[0] === 0x89 && bytes[1] === 0x50) ||
              (bytes[0] === 0xff && bytes[1] === 0xd8);
            if (!isBinaryImage) {
              lastErrorMessage = "Arquivo recebido não é um PDF válido";
              continue;
            }
          }

          const finalMime = isPdfSignature
            ? "application/pdf"
            : (contentType || "application/octet-stream");
          const blob = new Blob([arrayBuf], { type: finalMime });
          successfulBlobUrl = URL.createObjectURL(blob);
          break;
        } catch (fetchErr: any) {
          lastErrorMessage = fetchErr?.message || "Falha de rede";
        }
      }

      if (successfulBlobUrl) {
        if (pdfTab && !pdfTab.closed) {
          pdfTab.location.replace(successfulBlobUrl);
        } else {
          triggerDownloadFallback(successfulBlobUrl, downloadName);
        }
        window.setTimeout(() => URL.revokeObjectURL(successfulBlobUrl!), 120_000);
      } else {
        pdfTab?.close();
        toast.error(
          `Não foi possível abrir o documento (${lastErrorMessage || "arquivo não encontrado"}).`
        );
      }
    } catch (err: any) {
      pdfTab?.close();
      console.error("[ConversationMedia] Erro ao abrir documento autenticado:", err);
      toast.error(
        `Não foi possível abrir o documento (${err?.message || "falha de rede"}).`
      );
    } finally {
      setIsOpeningDocument(false);
    }
  };

  return (
    <a
      href={effectiveUrl}
      target="_blank"
      rel="noopener noreferrer"
      data-href={effectiveUrl}
      data-target="_blank"
      onClick={openDocument}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      aria-busy={isOpeningDocument}
      className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-black/10 dark:bg-white/10 px-3 py-2 text-sm font-semibold underline decoration-current/40 hover:bg-black/20 dark:hover:bg-white/20 hover:decoration-current transition text-left"
    >
      {isOpeningDocument ? (
        <Loader2 className="w-4 h-4 flex-shrink-0 animate-spin text-blue-500" />
      ) : (
        <FileText className="w-4 h-4 flex-shrink-0" />
      )}
      <span className="truncate max-w-[220px]">
        {isOpeningDocument ? "Abrindo documento…" : (message.fileName || "Baixar documento")}
      </span>
    </a>
  );
}
