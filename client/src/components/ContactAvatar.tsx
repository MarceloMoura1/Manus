import React, { useEffect, useState } from "react";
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

type ContactAvatarProps = {
  avatarUrl?: string | null;
  showAvatar?: boolean;
  initials: string;
  avatarColor: string;
  alt?: string;
  className?: string;
  children?: React.ReactNode;
};

export function ContactAvatar({
  avatarUrl,
  showAvatar = true,
  initials,
  avatarColor,
  alt = "",
  className,
  children,
}: ContactAvatarProps) {
  const safeUrl = resolveVisibleContactAvatarUrl(avatarUrl, showAvatar);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [safeUrl]);

  const shouldRenderPhoto = Boolean(safeUrl && !imageError);

  return (
    <span
      className={cn(
        "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white",
        avatarColor,
        className
      )}
      aria-hidden={!alt ? "true" : undefined}
    >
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
    </span>
  );
}

