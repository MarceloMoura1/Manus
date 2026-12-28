import React, { useEffect, useState } from "react";
import { Download, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function resolveVisibleContactAvatarUrl(
  avatarUrl: string | null | undefined,
  showAvatar = true
): string | null {
  if (!showAvatar || typeof avatarUrl !== "string") return null;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/api/")) {
    return trimmed;
  }
  return null;
}

/**
 * Determines whether clicking a contact avatar may open the WhatsApp-style lightbox.
 * Strictly blocked whenever `showAvatar` is disabled in tenant privacy settings.
 */
export function canOpenContactAvatarLightbox(
  avatarUrl: string | null | undefined,
  showAvatar = true
): boolean {
  return Boolean(showAvatar && resolveVisibleContactAvatarUrl(avatarUrl, showAvatar));
}

type ContactAvatarProps = {
  avatarUrl?: string | null;
  showAvatar?: boolean;
  initials: string;
  avatarColor: string;
  alt?: string;
  className?: string;
  clickable?: boolean;
  contactName?: string;
  contactSubtitle?: string | null;
  children?: React.ReactNode;
};

export function ContactAvatar({
  avatarUrl,
  showAvatar = true,
  initials,
  avatarColor,
  alt = "",
  className,
  clickable = false,
  contactName,
  contactSubtitle,
  children,
}: ContactAvatarProps) {
  const safeUrl = resolveVisibleContactAvatarUrl(avatarUrl, showAvatar);
  const [imageError, setImageError] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setImageError(false);
  }, [safeUrl]);

  useEffect(() => {
    if (!showAvatar || !safeUrl || imageError) {
      setLightboxOpen(false);
    }
  }, [showAvatar, safeUrl, imageError]);

  useEffect(() => {
    if (!lightboxOpen) {
      setZoom(1);
    }
  }, [lightboxOpen]);

  const shouldRenderPhoto = Boolean(safeUrl && !imageError);
  const isInteractive = Boolean(clickable && showAvatar && shouldRenderPhoto);
  const displayName = (contactName || alt || "Foto do contato").trim();

  const handleDownloadAvatar = async () => {
    if (!safeUrl) return;
    const safeFileBase = displayName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "contato";
    const fileName = `${safeFileBase}-whatsapp.jpg`;
    try {
      const response = await fetch(safeUrl, {
        credentials: safeUrl.startsWith("/api/") ? "include" : "omit",
      });
      if (!response.ok) throw new Error("download failed");
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
    } catch {
      const link = document.createElement("a");
      link.href = safeUrl;
      link.download = fileName;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  };

  const avatarInner = (
    <>
      {shouldRenderPhoto ? (
        <img
          src={safeUrl!}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          data-testid="contact-avatar-image"
          onError={() => setImageError(true)}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span data-testid="contact-avatar-initials">{initials}</span>
      )}
      {children}
    </>
  );

  if (!isInteractive) {
    return (
      <span
        className={cn(
          "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white",
          avatarColor,
          className
        )}
        aria-hidden={!alt ? "true" : undefined}
      >
        {avatarInner}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="contact-avatar-trigger"
        onClick={(event) => {
          event.stopPropagation();
          setLightboxOpen(true);
        }}
        title={`Ver foto de ${displayName}`}
        aria-label={`Ver foto de ${displayName}`}
        className={cn(
          "relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-sm font-bold text-white transition hover:ring-2 hover:ring-blue-400/80 hover:ring-offset-2 hover:ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:ring-offset-slate-900",
          avatarColor,
          className
        )}
      >
        {avatarInner}
      </button>

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent
          aria-describedby={undefined}
          showCloseButton={false}
          overlayClassName="bg-black/80 backdrop-blur-md"
          data-testid="contact-avatar-lightbox"
          className="flex h-[min(88vh,48rem)] w-[min(94vw,48rem)] max-w-none sm:max-w-none flex-col gap-0 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-950/95 p-0 text-white shadow-2xl"
        >
          <DialogHeader className="flex flex-row items-center justify-between gap-3 border-b border-white/10 bg-slate-900/90 px-4 py-3 text-left">
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-semibold text-white">
                {displayName}
              </DialogTitle>
              {contactSubtitle && (
                <p className="truncate text-xs text-slate-400">{contactSubtitle}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label="Diminuir zoom"
                title="Diminuir zoom"
                disabled={zoom <= 0.75}
                onClick={() => setZoom((z) => Math.max(0.75, Math.round((z - 0.25) * 100) / 100))}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Resetar zoom"
                title="Resetar zoom (100%)"
                onClick={() => setZoom(1)}
                className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold tabular-nums text-slate-200 transition hover:bg-white/10 hover:text-white"
              >
                <span>{Math.round(zoom * 100)}%</span>
                {zoom !== 1 && <RotateCcw className="h-3 w-3 opacity-80" />}
              </button>
              <button
                type="button"
                aria-label="Aumentar zoom"
                title="Aumentar zoom"
                disabled={zoom >= 3}
                onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Baixar foto"
                title="Baixar foto"
                onClick={() => void handleDownloadAvatar()}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <Download className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Fechar visualização"
                title="Fechar (Esc)"
                onClick={() => setLightboxOpen(false)}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black/50 p-6">
            <img
              src={safeUrl!}
              alt={displayName}
              referrerPolicy="no-referrer"
              onClick={() => setZoom((z) => (z === 1 ? 1.75 : 1))}
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: "center center",
              }}
              className={cn(
                "max-h-full max-w-full rounded-2xl object-contain shadow-2xl transition-transform duration-200 select-none",
                zoom > 1 ? "cursor-zoom-out" : "cursor-zoom-in"
              )}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
