import React from "react";
import {
  CreditCard,
  FileSpreadsheet,
  Globe,
  Plug,
  Receipt,
  Store,
  UtensilsCrossed,
  Webhook,
} from "lucide-react";
import type { IntegrationPlatformId } from "@shared/integrations-catalog";
import { cn } from "@/lib/utils";

interface IntegrationPlatformIconProps {
  platformId: IntegrationPlatformId;
  className?: string;
}

/**
 * Ícones vetoriais nítidos e reconhecíveis para cada plataforma de integração,
 * sem dependências externas e compatíveis com temas claro e escuro.
 */
export function IntegrationPlatformIcon({
  platformId,
  className = "h-4 w-4",
}: IntegrationPlatformIconProps) {
  switch (platformId) {
    case "facebook":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M13.5 21v-7.5h2.55l.38-2.95H13.5V8.67c0-.85.24-1.43 1.46-1.43h1.56V4.6c-.27-.04-1.2-.12-2.28-.12-2.26 0-3.8 1.38-3.8 3.91v2.16H7.9v2.95h2.54V21h3.06Z" />
        </svg>
      );

    case "instagram":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      );

    case "olx":
      return (
        <svg viewBox="0 0 32 24" fill="none" className={className} aria-hidden="true">
          <circle cx="8" cy="12" r="5" stroke="currentColor" strokeWidth="2.8" />
          <path d="M16.5 6.5V17.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M21 8.5L27 15.5M27 8.5L21 15.5" stroke="#F28000" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );

    case "mercado_livre":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <ellipse cx="12" cy="12" rx="9" ry="6.5" />
          <path d="M7.5 11.5c1.2-1 2.7-1 4.5 0s3.3 1 4.5 0" />
          <path d="M9.5 14c.8.6 1.7.8 2.5.8s1.7-.2 2.5-.8" />
        </svg>
      );

    case "amazon":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.4 13.6c0-1.6 1.4-2.5 3.6-2.5h1.2v-.6c0-1.1-.6-1.7-1.8-1.7-1 0-1.7.4-2 1l-1.5-.7C8.5 7.8 9.9 7 11.7 7c2.3 0 3.7 1.2 3.7 3.5V15h-2.1v-.9c-.6.7-1.5 1.1-2.6 1.1-1.4 0-2.3-.7-2.3-1.6Zm4.8-.8v-.6H12c-1 0-1.5.4-1.5 1 0 .5.4.8 1.1.8 1 0 1.6-.5 1.6-1.2Z"
            fill="currentColor"
          />
          <path
            d="M5.5 17.2c3.8 2.1 9.2 2.1 13 0"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M17.2 16.3l2 .5-.8 1.9"
            stroke="#F59E0B"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "shopee":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M6 8h12l-1 12H7L6 8Z" />
          <path d="M9 8a3 3 0 0 1 6 0" />
          <path d="M14 11.7c-.4-.5-1.1-.8-2-.8-1.1 0-1.8.5-1.8 1.2 0 .8.8 1.1 1.9 1.4 1.2.3 2 .7 2 1.6 0 .9-.9 1.5-2.1 1.5-1 0-1.8-.3-2.2-.9" />
        </svg>
      );

    case "ifood":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="9" cy="8.5" r="1.4" fill="currentColor" />
          <path d="M9 11.2v4.3" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M13 15.5V9.2c0-.9.6-1.5 1.5-1.5h1.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 11.8h3" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M6.5 17.5c3.5 2.2 7.5 2.2 11 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );

    case "99food":
      return (
        <span className={cn("font-black tracking-tighter leading-none text-[11px] flex items-center justify-center", className)} aria-hidden="true">
          99
        </span>
      );

    case "client_website":
      return <Globe className={className} aria-hidden="true" />;
    case "bling":
      return <Store className={className} aria-hidden="true" />;
    case "fiscal_gateway":
      return <Receipt className={className} aria-hidden="true" />;
    case "mercado_pago":
      return <CreditCard className={className} aria-hidden="true" />;
    case "google_sheets":
      return <FileSpreadsheet className={className} aria-hidden="true" />;
    case "webhook_http":
      return <Webhook className={className} aria-hidden="true" />;
    default:
      return <Plug className={className} aria-hidden="true" />;
  }
}

