import React, { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { formatDate, formatDateTime } from "@/lib/conversationDateTime";
import { toast } from "sonner";
import type { CustomerType, CrmWhatsAppIntent } from "../../../shared/crm";
import { customerTypeToCsv } from "../../../shared/crm";
import { isValidCpf, isValidCnpj, suggestCustomerType } from "../../../shared/br-documents";
import { normalizeContactPhone, sameContactPhone } from "../../../shared/contact-phone";
import { Building2, Phone, Mail, MapPin, Search, Plus, User, Tag, FileText, MessageCircle, Ticket, DollarSign, Package, Paperclip, Clock, Edit3, X, ChevronLeft, ChevronRight, MoreHorizontal, Archive, RotateCcw, Trash2, Briefcase, Hash, Globe, Instagram, Facebook, Smartphone, CheckCircle, XCircle, AlertCircle, MinusCircle, TrendingDown, UploadCloud, Download, RefreshCw, AlertTriangle, CheckCircle2, MessageSquare, PlusCircle, ShoppingCart, ShoppingBag, ExternalLink, Link2, Sparkles } from "lucide-react";
import { useDebounce } from "@/hooks/useDebounce";
import { ConversationMedia } from "@/components/ConversationMedia";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

function cn(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

function getClientInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "CL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function formatClientPhone(raw: string | null | undefined): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return String(raw || "").trim();
}

function formatClientOriginLabel(origin: string | null | undefined, tags?: string | null): string | null {
  if (String(tags || "").toLowerCase().includes("origem:prospeccao_google")) {
    return "Prospecção B2B";
  }
  switch (origin) {
    case "whatsapp":
      return "WhatsApp";
    case "site":
      return "Site";
    case "indicacao":
      return "Indicação";
    case "instagram":
      return "Instagram";
    case "facebook":
      return "Facebook";
    default:
      return null;
  }
}

function safeLifecycleMessage(error: unknown) {
  const message = typeof error === "object" && error && "message" in error ? String(error.message) : "";
  const allowed = ["Este cliente possui histórico ou vínculos e não pode ser excluído. Arquive o cadastro para preservá-los.", "O cliente foi alterado por outra pessoa. Atualize a página e tente novamente.", "Esta ação não está disponível no estado atual do cliente.", "Somente administradores podem excluir clientes definitivamente.", "Cliente não encontrado."];
  return allowed.includes(message) ? message : "Não foi possível concluir a ação. Tente novamente.";
}

// ─── Tipos ────────────────────────────────────────────────────────────────────
export type CrmClient = {
  crmClientId: string;
  companyName: string;
  customerType: CustomerType | null;
  responsibleName: string | null;
  cpfCnpj: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  cep: string | null;
  status: "lead" | "ativo" | "inativo" | "cancelado" | "inadimplente";
  origin: "whatsapp" | "instagram" | "facebook" | "site" | "indicacao" | "outro";
  internalResponsible: string | null;
  tags: string | null;
  observations: string | null;
  contactsJson: string | null;
  lastInteractionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  lifecycleState: "active" | "inactive" | "archived";
  preArchiveState: "active" | "inactive" | null;
  lifecycleChangedAt: Date | null;
  archivedAt: Date | null;
  lifecycleVersion: number;
};

type ClientTab = "geral" | "pedidos" | "chamados" | "conversas" | "timeline" | "financeiro" | "vendas" | "rastreamento" | "arquivos";
export type AdditionalContact = {
  name?: string;
  role?: string;
  email?: string;
  [key: string]: unknown;
  phone: string;
  whatsapp: string;
  description?: string;
};

// ─── Status config ─────────────────────────────────────────────────────────────
const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  lead: {
    label: "Lead",
    color: "border-blue-200 bg-blue-100 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
    icon: <TrendingDown className="w-3 h-3" />,
  },
  ativo: {
    label: "Ativo",
    color: "border-emerald-200 bg-emerald-100 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
    icon: <CheckCircle className="w-3 h-3" />,
  },
  inativo: {
    label: "Inativo",
    color: "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
    icon: <MinusCircle className="w-3 h-3" />,
  },
  cancelado: {
    label: "Cancelado",
    color: "border-red-200 bg-red-100 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300",
    icon: <XCircle className="w-3 h-3" />,
  },
  inadimplente: {
    label: "Inadimplente",
    color: "border-orange-200 bg-orange-100 text-orange-700 dark:border-orange-900 dark:bg-orange-950/50 dark:text-orange-300",
    icon: <AlertCircle className="w-3 h-3" />,
  },
};

const ORIGIN_CONFIG: Record<string, { label: string; icon: React.ReactNode }> = {
  whatsapp: {
    label: "WhatsApp",
    icon: <Smartphone className="w-3.5 h-3.5" />,
  },
  instagram: {
    label: "Instagram",
    icon: <Instagram className="w-3.5 h-3.5" />,
  },
  facebook: { label: "Facebook", icon: <Facebook className="w-3.5 h-3.5" /> },
  site: { label: "Site", icon: <Globe className="w-3.5 h-3.5" /> },
  indicacao: { label: "Indicação", icon: <User className="w-3.5 h-3.5" /> },
  outro: { label: "Outro", icon: <Hash className="w-3.5 h-3.5" /> },
};

// ─── Componente de Badge de Status ────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] ?? {
    label: status,
    color: "bg-slate-100 text-slate-600 border-slate-200",
    icon: null,
  };
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border", cfg.color)}>
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

// ─── Helpers e Modal de Visualização de Conversa do Cliente ───────────────────
export type ClientConversationSummary = {
  id: string;
  publicCode?: string | null;
  channel?: string | null;
  provider?: string | null;
  customerName?: string | null;
  phone?: string | null;
  company?: string | null;
  status?: string | null;
  lastMessage?: string | null;
  timeLabel?: string | null;
  createdAt?: string | Date | null;
  contactId?: string | null;
  contactDisplayName?: string | null;
  externalIdentity?: string | null;
  avatarUrl?: string | null;
};

export function resolveClientConversationInbox(
  status?: string | null
): "open" | "bot" | "closed" {
  const normalized = String(status || "").trim().toLowerCase();
  if (normalized === "closed") return "closed";
  if (normalized === "bot" || normalized === "waiting_human") return "bot";
  return "open";
}

export function buildClientConversationNavigationDetail(conv: {
  id: string;
  status?: string | null;
  channel?: string | null;
}) {
  return {
    route: "conversations" as const,
    conversationId: conv.id,
    conversationInbox: resolveClientConversationInbox(conv.status),
    channel: conv.channel || "whatsapp",
  };
}

export function formatChannelIdentity(params: {
  channel?: string | null;
  handle?: string | null;
  canonicalPhone?: string | null;
  phone?: string | null;
  externalIdentity?: string | null;
}): string | null {
  const normChannel = String(params.channel || "whatsapp").trim().toLowerCase();
  const handle = String(params.handle || "").trim();
  const phone = String(params.phone || "").trim();
  const canonicalPhone = String(params.canonicalPhone || "").trim();
  const externalIdentity = String(params.externalIdentity || "").trim();

  if (normChannel === "instagram") {
    if (handle.startsWith("@")) return handle;
    if (phone.startsWith("@")) return phone;
    if (handle && !/^\d+$/.test(handle)) return handle;
    if (phone && !/^\d+$/.test(phone)) return phone;
    const rawId = handle || externalIdentity || phone;
    if (!rawId) return null;
    return /^\d+$/.test(rawId) ? `ID ${rawId}` : rawId;
  }

  if (normChannel === "facebook" || normChannel === "olx") {
    return handle || phone || externalIdentity || null;
  }

  const rawPhone = canonicalPhone || handle || phone || externalIdentity;
  if (!rawPhone) return null;
  const formatted = formatClientPhone(rawPhone);
  return formatted || rawPhone;
}

function ClientConversationViewerModal({
  conversation,
  onClose,
}: {
  conversation: ClientConversationSummary | null;
  onClose: () => void;
}) {
  const messagesQuery = trpc.conversations.messages.useQuery(
    {
      conversationId: conversation?.id ?? "",
      limit: 200,
    },
    {
      enabled: Boolean(conversation?.id),
      refetchOnWindowFocus: false,
    }
  );

  const messages = messagesQuery.data?.messages ?? [];

  const handleOpenInAtendimento = () => {
    if (!conversation?.id) return;
    window.dispatchEvent(
      new CustomEvent("megadesk-navigate", {
        detail: buildClientConversationNavigationDetail(conversation),
      })
    );
    onClose();
  };

  return (
    <Dialog open={conversation !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        data-testid="client-conversation-viewer-modal"
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden border-slate-200 bg-white p-0 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:max-w-3xl"
      >
        {conversation && (
          <>
            <DialogHeader className="border-b border-slate-200/80 bg-slate-50/80 px-5 py-4 text-left dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3 pr-8">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ChannelBadge channel={conversation.channel || "whatsapp"} />
                    <DialogTitle className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                      {conversation.customerName || conversation.contactDisplayName || "Contato"}
                    </DialogTitle>
                    {conversation.publicCode && (
                      <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                        {conversation.publicCode}
                      </span>
                    )}
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                        conversation.status === "open"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : conversation.status === "bot" || conversation.status === "waiting_human"
                            ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                      )}
                    >
                      {conversation.status === "open"
                        ? "Aberta"
                        : conversation.status === "bot" || conversation.status === "waiting_human"
                          ? "BOT"
                          : "Encerrada"}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                    {formatChannelIdentity({
                      channel: conversation.channel,
                      phone: conversation.phone,
                      externalIdentity: conversation.externalIdentity,
                    }) || "—"}
                    {conversation.company ? ` · ${conversation.company}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="open-conversation-in-atendimento-btn"
                    onClick={handleOpenInAtendimento}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Abrir no Atendimento
                  </button>
                </div>
              </div>
            </DialogHeader>

            <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4 dark:bg-slate-950/60">
              {messagesQuery.isLoading ? (
                <div className="flex h-48 flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
                  <RefreshCw className="h-5 w-5 animate-spin text-blue-500" />
                  <p className="text-xs font-medium">Carregando histórico completo da conversa...</p>
                </div>
              ) : messagesQuery.isError ? (
                <div className="flex h-48 flex-col items-center justify-center gap-3 text-center">
                  <AlertCircle className="h-8 w-8 text-red-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Não foi possível carregar as mensagens
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {messagesQuery.error?.message || "Tente novamente ou abra diretamente no Atendimento."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void messagesQuery.refetch()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center text-center">
                  <MessageCircle className="mb-2 h-10 w-10 text-slate-300 dark:text-slate-700" />
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    Nenhuma mensagem registrada nesta conversa
                  </p>
                  <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                    Você ainda pode abrir a conversa no Atendimento para continuar o histórico.
                  </p>
                </div>
              ) : (
                messages.map((msg: any) => {
                  const isInternalNote = Boolean(msg.isInternalNote) || msg.type === "internal_note";
                  const isOutbound =
                    !isInternalNote &&
                    (msg.direction === "outbound" ||
                      msg.sender === "agent" ||
                      msg.sender === "bot" ||
                      msg.sender === "system");
                  const senderLabel = isInternalNote
                    ? msg.agentName || "Nota interna"
                    : msg.sender === "bot"
                      ? msg.agentName || "Bot"
                      : isOutbound
                        ? msg.agentName || "Equipe"
                        : conversation.customerName || conversation.contactDisplayName || "Cliente";
                  const messageText = String(msg.text ?? msg.message ?? "").trim();
                  const hasMedia =
                    Boolean(msg.mediaReference) ||
                    (msg.type && msg.type !== "text" && msg.type !== "internal_note");
                  const statusLabel =
                    isOutbound && msg.status === "read"
                      ? "Visto"
                      : isOutbound && msg.status === "delivered"
                        ? "Entregue"
                        : isOutbound && msg.status === "sent"
                          ? "Enviada"
                          : isOutbound && msg.status === "failed"
                            ? "Falha"
                            : null;

                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        "flex flex-col",
                        isInternalNote
                          ? "items-center"
                          : isOutbound
                            ? "items-end"
                            : "items-start"
                      )}
                    >
                      <div
                        className={cn(
                          "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs",
                          isInternalNote
                            ? "border border-amber-200 bg-amber-50/90 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100"
                            : isOutbound
                              ? "rounded-tr-sm bg-blue-600 text-white dark:bg-blue-600"
                              : "rounded-tl-sm border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        )}
                      >
                        <div
                          className={cn(
                            "mb-1 flex items-center justify-between gap-3 text-[11px] font-semibold",
                            isInternalNote
                              ? "text-amber-700 dark:text-amber-300"
                              : isOutbound
                                ? "text-blue-100"
                                : "text-slate-500 dark:text-slate-400"
                          )}
                        >
                          <span>{senderLabel}</span>
                          {msg.timestamp && (
                            <span className="font-normal opacity-80">
                              {formatDateTime(msg.timestamp)}
                            </span>
                          )}
                        </div>

                        {hasMedia && (
                          <div className="mb-1.5">
                            <ConversationMedia
                              conversationId={conversation.id}
                              message={msg}
                              caption={messageText || undefined}
                              fallback={messageText || "Mídia anexada"}
                            />
                          </div>
                        )}

                        {messageText && (
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed sm:text-sm">
                            {messageText}
                          </p>
                        )}

                        {statusLabel && (
                          <p className="mt-1 text-right text-[10px] text-blue-100/85">
                            {statusLabel}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {messages.length > 0
                  ? `${messages.length} ${messages.length === 1 ? "mensagem exibida" : "mensagens exibidas"}`
                  : "Visualização rápida do histórico"}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Fechar
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── Formulário de Cadastro ────────────────────────────────────────────────────
export type CrmClientFormData = {
  customerType: CustomerType | null;
  companyName: string;
  responsibleName: string;
  cpfCnpj: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  city: string;
  state: string;
  cep: string;
  status: "lead" | "ativo" | "inativo" | "cancelado" | "inadimplente";
  origin: "whatsapp" | "instagram" | "facebook" | "site" | "indicacao" | "outro";
  internalResponsible: string;
  tags: string;
  observations: string;
  contacts: AdditionalContact[];
};

const EMPTY_FORM: CrmClientFormData = {
  customerType: null,
  companyName: "",
  responsibleName: "",
  cpfCnpj: "",
  phone: "",
  whatsapp: "",
  email: "",
  address: "",
  city: "",
  state: "",
  cep: "",
  status: "ativo",
  origin: "outro",
  internalResponsible: "",
  tags: "",
  observations: "",
  contacts: [],
};

const visualString = (value: unknown) => (typeof value === "string" ? value : "");

export function contactsForForm(value: unknown): AdditionalContact[] {
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map(contact => ({
          ...contact,
          name: visualString(contact?.name),
          role: visualString(contact?.role),
          email: visualString(contact?.email),
          phone: visualString(contact?.phone),
          whatsapp: visualString(contact?.whatsapp),
          description: visualString(contact?.description),
        }))
      : [];
  } catch {
    return [];
  }
}

function editableClient(client: CrmClient): CrmClientFormData {
  return {
    customerType: client.customerType,
    companyName: visualString(client.companyName),
    responsibleName: visualString(client.responsibleName),
    cpfCnpj: visualString(client.cpfCnpj),
    phone: visualString(client.phone),
    whatsapp: visualString(client.whatsapp),
    email: visualString(client.email),
    address: visualString(client.address),
    city: visualString(client.city),
    state: visualString(client.state),
    cep: visualString(client.cep),
    status: client.status ?? "lead",
    origin: client.origin ?? "outro",
    internalResponsible: visualString(client.internalResponsible),
    tags: visualString(client.tags),
    observations: visualString(client.observations),
    contacts: contactsForForm(client.contactsJson),
  };
}

function customerTypeLabel(customerType: CustomerType | null) {
  if (customerType === "person") return "Pessoa física";
  if (customerType === "company") return "Pessoa jurídica";
  return "Cadastro legado";
}

function lifecycleStateLabel(lifecycleState: CrmClient["lifecycleState"]) {
  if (lifecycleState === "archived") return "Arquivado";
  if (lifecycleState === "inactive") return "Inativo";
  return "Ativo";
}

function ClientInfoField({ label, children, monospaced = false }: { label: string; children: React.ReactNode; monospaced?: boolean }) {
  return (
    <div className="min-w-0">
      <span className="text-slate-400 dark:text-slate-500">{label}</span>
      <div className={cn("mt-0.5 break-words font-semibold text-slate-900 dark:text-slate-100", monospaced && "font-mono")}>{children || "—"}</div>
    </div>
  );
}

function ChannelBadge({
  channel,
  handle,
}: {
  channel: string;
  handle?: string | null;
}) {
  const norm = channel.toLowerCase();
  if (norm === "instagram") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-pink-200 bg-gradient-to-r from-pink-50 to-fuchsia-50 px-2.5 py-0.5 text-[11px] font-semibold text-pink-700 dark:border-pink-500/35 dark:from-pink-500/15 dark:to-fuchsia-500/15 dark:text-pink-300">
        <Instagram className="h-3 w-3 shrink-0" />
        <span>Instagram{handle ? ` · ${handle}` : ""}</span>
      </span>
    );
  }
  if (norm === "facebook") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300">
        <Facebook className="h-3 w-3 shrink-0" />
        <span>Facebook{handle ? ` · ${handle}` : ""}</span>
      </span>
    );
  }
  if (norm === "olx") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:border-purple-500/35 dark:bg-purple-500/15 dark:text-purple-300">
        <Globe className="h-3 w-3 shrink-0" />
        <span>OLX{handle ? ` · ${handle}` : ""}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
      <Smartphone className="h-3 w-3 shrink-0" />
      <span>WhatsApp{handle ? ` · ${handle}` : ""}</span>
    </span>
  );
}

type LinkedChannelSummary = {
  contactId: string;
  channel: "whatsapp" | "instagram" | "facebook" | "olx";
  provider: string;
  displayName: string;
  handle: string | null;
  externalIdentity: string | null;
  canonicalPhone: string | null;
  avatarUrl: string | null;
  conversationCount: number;
  lastConversationId: string | null;
  lastConversationStatus?: string | null;
  lastConversationAt: string | Date | null;
};

type SuggestedChannelSummary = LinkedChannelSummary & {
  matchReason: "phone" | "name" | "handle" | "search";
};

function ClientOverview({
  client,
  whatsappConnected,
  canStartConversation,
  onSendMessage,
  linkedChannels = [],
  linkedChannelsLoading = false,
  suggestedChannels = [],
  onOpenChannelConversations,
  onOpenChannelAtendimento,
  onLinkChannel,
  linkingContactId,
  onUnlinkChannel,
  unlinkingContactId,
}: {
  client: CrmClient;
  whatsappConnected: boolean;
  canStartConversation: boolean;
  onSendMessage?: (intent: CrmWhatsAppIntent) => void;
  linkedChannels?: LinkedChannelSummary[];
  linkedChannelsLoading?: boolean;
  suggestedChannels?: SuggestedChannelSummary[];
  onOpenChannelConversations?: (channel: "whatsapp" | "instagram" | "facebook" | "olx") => void;
  onOpenChannelAtendimento?: (channel: LinkedChannelSummary) => void;
  onLinkChannel?: (contactId: string) => void;
  linkingContactId?: string | null;
  onUnlinkChannel?: (contactId: string) => void;
  unlinkingContactId?: string | null;
}) {
  const additionalContacts = contactsForForm(client.contactsJson);
  const contactActionDisabled = !whatsappConnected || !canStartConversation;
  const origin = ORIGIN_CONFIG[client.origin];
  const [confirmUnlinkContactId, setConfirmUnlinkContactId] = useState<string | null>(null);
  const [confirmLinkContactId, setConfirmLinkContactId] = useState<string | null>(null);
  const [linkPanelOpen, setLinkPanelOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState("");
  const [linkChannelFilter, setLinkChannelFilter] = useState<"all" | "instagram" | "whatsapp">("all");
  const debouncedLinkSearch = useDebounce(linkSearch.trim(), 250);
  const canLinkChannels = client.lifecycleState === "active" && Boolean(onLinkChannel);

  useEffect(() => {
    setConfirmUnlinkContactId(null);
    setConfirmLinkContactId(null);
    setLinkPanelOpen(false);
    setLinkSearch("");
    setLinkChannelFilter("all");
  }, [client.crmClientId]);

  const linkableSearchQuery = trpc.crm.searchLinkableChannels.useQuery(
    {
      crmClientId: client.crmClientId,
      search: debouncedLinkSearch,
      channel: linkChannelFilter,
    },
    {
      enabled: canLinkChannels && linkPanelOpen && debouncedLinkSearch.length >= 2,
      refetchOnWindowFocus: false,
    }
  );

  const channelMatchReasonLabel = (reason: SuggestedChannelSummary["matchReason"]) => {
    if (reason === "phone") return "Mesmo telefone";
    if (reason === "handle") return "@username compatível";
    if (reason === "name") return "Nome compatível";
    return "Encontrado na busca";
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h4 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            <Phone className="h-3.5 w-3.5" /> Contato
          </h4>
          <div className="space-y-2.5 text-xs">
            <ClientInfoField label="Contato principal:">{client.responsibleName || "—"}</ClientInfoField>
            <ClientInfoField label="Telefone:">{client.phone || "—"}</ClientInfoField>
            <ClientInfoField label="WhatsApp:">
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 break-all">{client.whatsapp || "—"}</span>
                {client.whatsapp && canStartConversation && (
                  <button
                    type="button"
                    disabled={contactActionDisabled || normalizeContactPhone(client.whatsapp).status !== "valid"}
                    onClick={() =>
                      onSendMessage?.({
                        crmClientId: client.crmClientId,
                        phone: client.whatsapp ?? "",
                        channel: "whatsapp",
                      })
                    }
                    className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-45 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                    title={whatsappConnected ? "Iniciar atendimento pelo WhatsApp" : "WhatsApp desconectado"}
                    aria-label="Iniciar atendimento pelo WhatsApp"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            </ClientInfoField>
            <ClientInfoField label="E-mail:">
              {client.email ? (
                <a href={`mailto:${client.email}`} className="break-all text-blue-600 hover:underline dark:text-blue-400">
                  {client.email}
                </a>
              ) : (
                "—"
              )}
            </ClientInfoField>
            {additionalContacts.length > 0 && (
              <div className="space-y-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <span className="block text-slate-400 dark:text-slate-500">Contatos adicionais:</span>
                {additionalContacts.map((contact, index) => (
                  <div key={`${contact.description ?? "contato"}-${index}`} className="flex min-w-0 items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="min-w-0 flex-1 break-words font-semibold text-slate-900 dark:text-slate-100">
                      {contact.description ? `${contact.description}: ` : ""}
                      {contact.phone || contact.whatsapp || "—"}
                    </span>
                    {contact.whatsapp && canStartConversation && (
                      <button
                        type="button"
                        disabled={contactActionDisabled || normalizeContactPhone(contact.whatsapp).status !== "valid"}
                        onClick={() =>
                          onSendMessage?.({
                            crmClientId: client.crmClientId,
                            phone: contact.whatsapp,
                            channel: "whatsapp",
                          })
                        }
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-45 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                        title={whatsappConnected ? "Iniciar atendimento pelo WhatsApp" : "WhatsApp desconectado"}
                        aria-label={`Iniciar atendimento pelo WhatsApp com ${contact.description || `contato adicional ${index + 1}`}`}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h4 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            <Hash className="h-3.5 w-3.5" /> Identificação cadastral
          </h4>
          <div className="space-y-2.5 text-xs">
            <ClientInfoField label="Perfil:">{customerTypeLabel(client.customerType)}</ClientInfoField>
            <ClientInfoField label={client.customerType === "person" ? "Nome:" : "Razão social:"}>{client.companyName || "—"}</ClientInfoField>
            <ClientInfoField label={client.customerType === "person" ? "CPF:" : "CNPJ:"} monospaced>
              {client.cpfCnpj || "—"}
            </ClientInfoField>
            <ClientInfoField label="Status comercial:">
              <StatusBadge status={client.status} />
            </ClientInfoField>
          </div>
        </section>
      </div>

      <section
        data-testid="client-linked-channels-section"
        className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              <MessageCircle className="h-3.5 w-3.5" /> Canais vinculados
            </h4>
            {linkedChannels.length > 0 && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {linkedChannels.length} {linkedChannels.length === 1 ? "canal" : "canais"}
              </span>
            )}
          </div>
          {canLinkChannels && (
            <button
              type="button"
              data-testid="client-toggle-link-channel-btn"
              onClick={() => {
                setLinkPanelOpen((prev) => !prev);
                setConfirmLinkContactId(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
            >
              <Link2 className="h-3.5 w-3.5" />
              {linkPanelOpen ? "Fechar busca" : "Vincular canal"}
            </button>
          )}
        </div>
        {linkedChannelsLoading ? (
          <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            Carregando canais vinculados…
          </div>
        ) : linkedChannels.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Nenhum canal de atendimento vinculado diretamente. Use &ldquo;Vincular canal&rdquo; acima ou vincule conversas de WhatsApp e Instagram pelo painel de Atendimento.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {linkedChannels.map((ch) => {
              const formattedIdentity = formatChannelIdentity({
                channel: ch.channel,
                handle: ch.handle,
                canonicalPhone: ch.canonicalPhone,
                externalIdentity: ch.externalIdentity,
              });
              const secondaryContactName =
                ch.displayName &&
                ch.displayName !== ch.handle &&
                ch.displayName !== ch.canonicalPhone &&
                ch.displayName !== formattedIdentity
                  ? ch.displayName
                  : null;
              return (
                <div
                  key={ch.contactId}
                  data-testid={`client-linked-channel-${ch.channel}`}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <ChannelBadge channel={ch.channel} />
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {formattedIdentity || ch.displayName}
                      </p>
                      {secondaryContactName && (
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          Contato: {secondaryContactName}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 shadow-2xs dark:bg-slate-900 dark:text-slate-400">
                      {ch.conversationCount}{" "}
                      {ch.conversationCount === 1 ? "conversa" : "conversas"}
                    </span>
                  </div>

                  {confirmUnlinkContactId === ch.contactId ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] dark:border-rose-900 dark:bg-rose-950/40">
                      <span className="font-medium text-rose-700 dark:text-rose-200">
                        Desvincular este canal?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={unlinkingContactId === ch.contactId}
                          onClick={() => {
                            onUnlinkChannel?.(ch.contactId);
                            setConfirmUnlinkContactId(null);
                          }}
                          className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          Sim
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUnlinkContactId(null)}
                          className="rounded px-1.5 py-0.5 font-semibold text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Não
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenChannelConversations?.(ch.channel)}
                          className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                        >
                          Ver conversas
                        </button>
                        {ch.lastConversationId && onOpenChannelAtendimento && (
                          <button
                            type="button"
                            onClick={() => onOpenChannelAtendimento(ch)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Atendimento
                          </button>
                        )}
                      </div>
                      {onUnlinkChannel && (
                        <button
                          type="button"
                          disabled={unlinkingContactId === ch.contactId}
                          onClick={() => setConfirmUnlinkContactId(ch.contactId)}
                          className="text-[11px] font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                        >
                          Desvincular
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canLinkChannels && linkPanelOpen && (
          <div
            data-testid="client-link-channel-panel"
            className="mt-3 space-y-2.5 rounded-xl border border-blue-200/80 bg-blue-50/40 p-3 dark:border-blue-900/60 dark:bg-blue-950/20"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Buscar contato de WhatsApp ou Instagram ainda não vinculado
              </p>
              <div className="flex items-center gap-1">
                {(["all", "instagram", "whatsapp"] as const).map((channelOption) => (
                  <button
                    key={channelOption}
                    type="button"
                    onClick={() => setLinkChannelFilter(channelOption)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors",
                      linkChannelFilter === channelOption
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    )}
                  >
                    {channelOption === "all"
                      ? "Todos"
                      : channelOption === "instagram"
                        ? "Instagram"
                        : "WhatsApp"}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                data-testid="client-link-channel-search-input"
                value={linkSearch}
                onChange={(e) => {
                  setLinkSearch(e.target.value);
                  setConfirmLinkContactId(null);
                }}
                placeholder="Digite nome do contato, @username ou telefone..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              O vínculo associa somente o canal de atendimento e preserva intactos telefone principal, empresa e responsável deste cadastro.
            </p>
            {debouncedLinkSearch.length < 2 ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Digite pelo menos 2 caracteres para buscar canais disponíveis.
              </p>
            ) : linkableSearchQuery.isLoading || linkableSearchQuery.isFetching ? (
              <div className="flex items-center gap-2 py-1 text-xs text-slate-500 dark:text-slate-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Buscando canais disponíveis…
              </div>
            ) : (linkableSearchQuery.data?.items ?? []).length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Nenhum canal não vinculado encontrado para &ldquo;{debouncedLinkSearch}&rdquo;.
              </p>
            ) : (
              <div className="space-y-2">
                {(linkableSearchQuery.data?.items ?? []).map((candidate) => {
                  const candidateIdentity = formatChannelIdentity({
                    channel: candidate.channel,
                    handle: candidate.handle,
                    canonicalPhone: candidate.canonicalPhone,
                    externalIdentity: candidate.externalIdentity,
                  });
                  return (
                    <div
                      key={candidate.contactId}
                      data-testid={`client-linkable-channel-${candidate.channel}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ChannelBadge channel={candidate.channel} />
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {candidateIdentity || candidate.displayName}
                          </span>
                        </div>
                        {candidate.displayName && candidate.displayName !== candidateIdentity && (
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            Contato: {candidate.displayName} · {candidate.conversationCount}{" "}
                            {candidate.conversationCount === 1 ? "conversa" : "conversas"}
                          </p>
                        )}
                      </div>
                      {confirmLinkContactId === candidate.contactId ? (
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            disabled={linkingContactId === candidate.contactId}
                            onClick={() => {
                              onLinkChannel?.(candidate.contactId);
                              setConfirmLinkContactId(null);
                              setLinkSearch("");
                            }}
                            className="rounded-md bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmLinkContactId(null)}
                            className="rounded-md px-2 py-1 font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={linkingContactId === candidate.contactId}
                          onClick={() => setConfirmLinkContactId(candidate.contactId)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                        >
                          Vincular
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {canLinkChannels && suggestedChannels.length > 0 && (
          <div
            data-testid="client-suggested-channels-section"
            className="mt-3 space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3 dark:border-amber-900/60 dark:bg-amber-950/20"
          >
            <div className="flex items-center justify-between gap-2">
              <h5 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                <Sparkles className="h-3.5 w-3.5" /> Sugestões de canais compatíveis
              </h5>
              <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300/80">
                Requer confirmação manual
              </span>
            </div>
            <div className="space-y-2">
              {suggestedChannels.map((s) => {
                const suggestedIdentity = formatChannelIdentity({
                  channel: s.channel,
                  handle: s.handle,
                  canonicalPhone: s.canonicalPhone,
                  externalIdentity: s.externalIdentity,
                });
                return (
                  <div
                    key={s.contactId}
                    data-testid={`client-suggested-channel-${s.channel}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ChannelBadge channel={s.channel} />
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {suggestedIdentity || s.displayName}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                          {channelMatchReasonLabel(s.matchReason)}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {s.displayName} · {s.conversationCount}{" "}
                        {s.conversationCount === 1 ? "conversa" : "conversas"}
                      </p>
                    </div>
                    {confirmLinkContactId === s.contactId ? (
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          disabled={linkingContactId === s.contactId}
                          onClick={() => {
                            onLinkChannel?.(s.contactId);
                            setConfirmLinkContactId(null);
                          }}
                          className="rounded-md bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmLinkContactId(null)}
                          className="rounded-md px-2 py-1 font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={linkingContactId === s.contactId}
                        onClick={() => setConfirmLinkContactId(s.contactId)}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                      >
                        Vincular
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h4 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          <MapPin className="h-3.5 w-3.5" /> Endereço
        </h4>
        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <ClientInfoField label="Endereço:">{client.address || "—"}</ClientInfoField>
          <ClientInfoField label="Cidade / UF:">{[client.city, client.state].filter(Boolean).join(" / ") || "—"}</ClientInfoField>
          <ClientInfoField label="CEP:" monospaced>
            {client.cep || "—"}
          </ClientInfoField>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h4 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          <Briefcase className="h-3.5 w-3.5" /> Relacionamento
        </h4>
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 xl:grid-cols-5">
          <ClientInfoField label="Cliente desde:">{formatDate(client.createdAt) || "—"}</ClientInfoField>
          <ClientInfoField label="Última atualização:">{formatDate(client.updatedAt) || "—"}</ClientInfoField>
          <ClientInfoField label="Última interação:">{client.lastInteractionAt ? formatDate(client.lastInteractionAt) : "—"}</ClientInfoField>
          <ClientInfoField label="Situação:">{lifecycleStateLabel(client.lifecycleState)}</ClientInfoField>
          <ClientInfoField label="Origem:">
            <span className="inline-flex items-center gap-1.5">
              {origin?.icon}
              {origin?.label ?? client.origin ?? "—"}
            </span>
          </ClientInfoField>
          <ClientInfoField label="Responsável interno:">{client.internalResponsible || "—"}</ClientInfoField>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h4 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          <FileText className="h-3.5 w-3.5" /> Observações internas
        </h4>
        {client.observations ? <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700 dark:text-slate-300">{client.observations}</p> : <p className="text-xs italic text-slate-400 dark:text-slate-500">Nenhuma observação interna registrada.</p>}
      </section>
    </div>
  );
}

export function ClientFormModal({ onClose, onSaved, onUseExisting, onViewExisting, editData, initialData }: { onClose: () => void; onSaved: (crmClientId?: string) => void | Promise<void>; onUseExisting?: (client: { crmClientId: string; companyName: string }) => void | Promise<void>; onViewExisting?: (client: { crmClientId: string; companyName: string }) => void; editData?: CrmClient | null; initialData?: Partial<CrmClientFormData> }) {
  const titleId = React.useId();
  const [form, setForm] = useState<CrmClientFormData>(editData ? editableClient(editData) : { ...EMPTY_FORM, ...initialData });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [duplicateClient, setDuplicateClient] = useState<{
    crmClientId: string;
    companyName: string;
    matchedField: "cpfCnpj" | "phone";
  } | null>(null);
  const [sameWhatsapp, setSameWhatsapp] = useState(() => (editData ? sameContactPhone(editData.phone, editData.whatsapp) : true));
  const [showOtherWhatsapp, setShowOtherWhatsapp] = useState(() => !!editData?.whatsapp && !sameContactPhone(editData.phone, editData.whatsapp));
  const legacySuggestion = editData?.customerType === null ? suggestCustomerType(visualString(editData.cpfCnpj)) : null;

  const addContact = () => {
    setForm(prev => ({
      ...prev,
      contacts: [...prev.contacts, { phone: "", whatsapp: "", description: "" }],
    }));
  };

  const removeContact = (index: number) => {
    setForm(prev => ({
      ...prev,
      contacts: prev.contacts.filter((_, i) => i !== index),
    }));
  };

  const updateContact = (index: number, field: string, value: string) => {
    setForm(prev => ({
      ...prev,
      contacts: prev.contacts.map((c, i) => (i === index ? { ...c, [field]: value } : c)),
    }));
  };

  const createMutation = trpc.crm.create.useMutation();
  const updateMutation = trpc.crm.update.useMutation();
  const utils = trpc.useUtils();

  function setField<K extends keyof CrmClientFormData>(key: K, value: CrmClientFormData[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
    setFieldErrors(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSubmitError(null);
    setDuplicateClient(null);
  }

  function selectCustomerType(next: CustomerType) {
    if (!form.customerType || form.customerType === next) {
      setField("customerType", next);
      return;
    }
    const message = form.customerType === "company" ? "Ao mudar para Pessoa, o nome será reinterpretado, o responsável será removido e um CNPJ incompatível será limpo. Confirmar?" : "Ao mudar para Empresa, o nome será reinterpretado e um CPF incompatível será limpo. Confirmar?";
    if (!window.confirm(message)) return;
    setForm(prev => ({
      ...prev,
      customerType: next,
      responsibleName: next === "person" ? "" : prev.responsibleName,
      cpfCnpj: !prev.cpfCnpj || (next === "person" ? isValidCpf(prev.cpfCnpj) : isValidCnpj(prev.cpfCnpj)) ? prev.cpfCnpj : "",
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isLoading) return;
    const customerType = form.customerType;
    const errors: Record<string, string> = {};
    if (!customerType) errors.customerType = "Selecione Pessoa ou Empresa.";
    if (!form.companyName.trim()) errors.companyName = customerType === "person" ? "Nome completo é obrigatório." : "Nome da empresa é obrigatório.";
    if (form.cpfCnpj && !(customerType === "person" ? isValidCpf(form.cpfCnpj) : isValidCnpj(form.cpfCnpj))) {
      errors.cpfCnpj = customerType === "person" ? "CPF inválido." : "CNPJ inválido.";
    }
    const phone = normalizeContactPhone(form.phone);
    const whatsapp = sameWhatsapp ? phone : normalizeContactPhone(form.whatsapp);
    if (phone.status === "invalid") errors.phone = "Telefone inválido.";
    if (whatsapp.status === "invalid") errors.whatsapp = "WhatsApp inválido.";
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.email = "E-mail inválido.";
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setSubmitError("Revise os campos destacados.");
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return;
    }
    if (!customerType) return;
    const data = {
      ...form,
      customerType,
      companyName: form.companyName.trim(),
      responsibleName: form.responsibleName.trim(),
      cpfCnpj: form.cpfCnpj.trim(),
      phone: phone.value ?? "",
      whatsapp: whatsapp.value ?? "",
      email: form.email.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      cep: form.cep.trim(),
      internalResponsible: form.internalResponsible.trim(),
      tags: form.tags.trim(),
      observations: form.observations.trim(),
      contacts: form.contacts.map(contact => ({
        ...contact,
        phone: contact.phone.trim(),
        whatsapp: contact.whatsapp.trim(),
        description: contact.description?.trim() || "",
      })),
    };
    try {
      if (editData) {
        await updateMutation.mutateAsync({
          crmClientId: editData.crmClientId,
          data,
        });
        await onSaved(editData.crmClientId);
        toast.success("Cliente atualizado com sucesso!");
      } else {
        const result = await createMutation.mutateAsync({
          data: {
            ...data,
            status: data.status === "lead" ? "ativo" : data.status,
          },
        });
        await onSaved(result.crmClientId);
        if (result.promotedFromLead) {
          toast.success("Lead existente promovido e exibido na carteira de Clientes!");
        } else if (result.reactivated) {
          toast.success("Cliente reativado e exibido na carteira de Clientes!");
        } else if (result.deduplicated) {
          toast.info("Cliente já cadastrado com estes dados — abrindo o cadastro existente.");
        } else {
          toast.success("Cliente cadastrado com sucesso!");
        }
      }
      onClose();
    } catch (error) {
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      if (code === "CONFLICT") {
        const duplicate = await utils.crm.findDuplicate.fetch({ cpfCnpj: data.cpfCnpj, phone: data.phone }).catch(() => null);
        setDuplicateClient(duplicate);
        const duplicateField = duplicate?.matchedField ?? (data.cpfCnpj ? "cpfCnpj" : "phone");
        setFieldErrors(prev => ({
          ...prev,
          [duplicateField]: "Já existe um cadastro com este dado.",
        }));
        setSubmitError("Já existe um cadastro. Vincule ou visualize o cadastro existente, ou altere os dados do novo cadastro.");
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
        return;
      }
      const backendMsg = (error as { message?: string } | null)?.message?.trim();
      const message =
        backendMsg && !/^TRPC/i.test(backendMsg) && backendMsg.length <= 220
          ? backendMsg
          : "Não foi possível salvar o cliente. Tente novamente.";
      setSubmitError(message);
      toast.error(message);
    }
  }

  const isLoading = createMutation.isPending || updateMutation.isPending;
  const fieldInputClass =
    "w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#161f33] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto mx-4"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 dark:bg-blue-500/15 rounded-xl flex items-center justify-center">
              <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h2 id={titleId} className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {editData ? "Editar Cliente" : "Cadastrar Novo Cliente"}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">Preencha os dados do cliente</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar cadastro de cliente"
            onClick={onClose}
            className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-slate-500 dark:text-slate-400" />
          </button>
        </div>

        <form noValidate onSubmit={handleSubmit} className="p-6 space-y-6">
          {submitError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300"
            >
              <p>{submitError}</p>
              {duplicateClient && (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  {onUseExisting && (
                    <button type="button" onClick={() => void onUseExisting(duplicateClient)} className="min-h-9 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700">
                      Vincular cadastro existente
                    </button>
                  )}
                  {onViewExisting && (
                    <button
                      type="button"
                      onClick={() => onViewExisting(duplicateClient)}
                      className="min-h-9 rounded-lg border border-red-200 dark:border-red-500/40 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Visualizar perfil
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {/* Dados Básicos */}
          <section>
            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-4 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-slate-400 dark:text-slate-500" /> Dados Básicos
            </h3>
            <fieldset className="mb-4">
              <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">Tipo de cliente *</legend>
              <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Tipo de cliente">
                {(["person", "company"] as const).map(type => (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={form.customerType === type}
                    onClick={() => selectCustomerType(type)}
                    className={cn(
                      "rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      form.customerType === type
                        ? "border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/15 dark:text-blue-300"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800"
                    )}
                  >
                    {type === "person" ? "Pessoa" : "Empresa"}
                  </button>
                ))}
              </div>
              {fieldErrors.customerType && (
                <p id="customer-type-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {fieldErrors.customerType}
                </p>
              )}
              {legacySuggestion && !form.customerType && (
                <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                  Sugestão pelo documento: {legacySuggestion === "person" ? "Pessoa" : "Empresa"}. Confirme uma opção para salvar.
                </p>
              )}
            </fieldset>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{form.customerType === "person" ? "Nome completo" : "Nome da empresa"} *</label>
                <input aria-label={form.customerType === "person" ? "Nome completo" : "Nome da empresa"} aria-invalid={!!fieldErrors.companyName} aria-describedby={fieldErrors.companyName ? "company-name-error" : undefined} autoComplete={form.customerType === "person" ? "name" : "organization"} type="text" value={form.companyName} onChange={e => setField("companyName", e.target.value)} className={fieldInputClass} />
                {fieldErrors.companyName && (
                  <p id="company-name-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {fieldErrors.companyName}
                  </p>
                )}
              </div>
              {form.customerType === "company" && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Nome do Responsável</label>
                  <input aria-label="Nome do Responsável" type="text" value={form.responsibleName} onChange={e => setField("responsibleName", e.target.value)} className={fieldInputClass} />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{form.customerType === "person" ? "CPF" : "CNPJ"} (opcional)</label>
                <input aria-label={form.customerType === "person" ? "CPF" : "CNPJ"} aria-invalid={!!fieldErrors.cpfCnpj} aria-describedby={fieldErrors.cpfCnpj ? "document-error" : undefined} inputMode="numeric" type="text" value={form.cpfCnpj} onChange={e => setField("cpfCnpj", e.target.value)} className={fieldInputClass} />
                {fieldErrors.cpfCnpj && (
                  <p id="document-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {fieldErrors.cpfCnpj}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Telefone principal (opcional)</label>
                <input aria-label="Telefone principal" aria-invalid={!!fieldErrors.phone} aria-describedby={fieldErrors.phone ? "phone-error" : undefined} autoComplete="tel" inputMode="tel" type="text" value={form.phone} onChange={e => setField("phone", e.target.value)} className={fieldInputClass} />
                {fieldErrors.phone && (
                  <p id="phone-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {fieldErrors.phone}
                  </p>
                )}
              </div>
              <div className="sm:col-span-2 space-y-2">
                <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={sameWhatsapp}
                    onChange={e => {
                      setSameWhatsapp(e.target.checked);
                      if (e.target.checked) setShowOtherWhatsapp(false);
                    }}
                    className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-[#161f33] text-blue-600 focus:ring-blue-500"
                  />{" "}
                  Este número também é WhatsApp
                </label>
                {!sameWhatsapp && !showOtherWhatsapp && (
                  <button type="button" className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline" onClick={() => setShowOtherWhatsapp(true)}>
                    Adicionar outro número de WhatsApp
                  </button>
                )}
                {!sameWhatsapp && showOtherWhatsapp && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Número do WhatsApp (opcional)</label>
                    <input aria-label="Número do WhatsApp" aria-invalid={!!fieldErrors.whatsapp} aria-describedby={fieldErrors.whatsapp ? "whatsapp-error" : undefined} autoComplete="tel" inputMode="tel" value={form.whatsapp} onChange={e => setField("whatsapp", e.target.value)} className={fieldInputClass} />
                    {fieldErrors.whatsapp && (
                      <p id="whatsapp-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                        {fieldErrors.whatsapp}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">E-mail</label>
                <input aria-label="E-mail" aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email ? "email-error" : undefined} type="email" value={form.email} onChange={e => setField("email", e.target.value)} className={fieldInputClass} autoComplete="email" />
                {fieldErrors.email && (
                  <p id="email-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {fieldErrors.email}
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Endereço</label>
                <input aria-label="Endereço" type="text" value={form.address} onChange={e => setField("address", e.target.value)} className={fieldInputClass} autoComplete="street-address" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Cidade</label>
                <input aria-label="Cidade" type="text" value={form.city} onChange={e => setField("city", e.target.value)} className={fieldInputClass} autoComplete="address-level2" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Estado</label>
                  <input aria-label="Estado" type="text" value={form.state} onChange={e => setField("state", e.target.value.toUpperCase().slice(0, 2))} className={fieldInputClass} autoComplete="address-level1" maxLength={2} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">CEP</label>
                  <input aria-label="CEP" type="text" value={form.cep} onChange={e => setField("cep", e.target.value)} className={fieldInputClass} autoComplete="postal-code" />
                </div>
              </div>
            </div>
          </section>

          {/* Informações Comerciais */}
          <section>
            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-4 flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-slate-400 dark:text-slate-500" /> Informações Comerciais
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
                <select aria-label="Status" value={editData ? form.status : form.status === "lead" ? "ativo" : form.status} onChange={e => setField("status", e.target.value as CrmClientFormData["status"])} className={fieldInputClass}>
                  {editData?.status === "lead" && <option value="lead">Lead (oculto da carteira)</option>}
                  <option value="ativo">Ativo</option>
                  <option value="inativo">Inativo</option>
                  <option value="cancelado">Cancelado</option>
                  <option value="inadimplente">Inadimplente</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Origem</label>
                <select aria-label="Origem" value={form.origin} onChange={e => setField("origin", e.target.value as CrmClientFormData["origin"])} className={fieldInputClass}>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="instagram">Instagram</option>
                  <option value="facebook">Facebook</option>
                  <option value="site">Site</option>
                  <option value="indicacao">Indicação</option>
                  <option value="outro">Outro</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Responsável Interno</label>
                <input aria-label="Responsável Interno" type="text" value={form.internalResponsible} onChange={e => setField("internalResponsible", e.target.value)} className={fieldInputClass} />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Tags</label>
                <input aria-label="Tags" type="text" value={form.tags} onChange={e => setField("tags", e.target.value)} className={fieldInputClass} />
              </div>
            </div>
          </section>

          {/* Contatos Adicionais */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-2">
                <Phone className="w-4 h-4 text-slate-400 dark:text-slate-500" /> Contatos Adicionais
              </h3>
              <button
                type="button"
                onClick={addContact}
                className="px-3 py-1 bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors text-sm font-medium flex items-center gap-1"
              >
                <Plus className="w-4 h-4" /> Adicionar
              </button>
            </div>
            {form.contacts.length > 0 ? (
              <div className="space-y-4">
                {form.contacts.map((contact, idx) => (
                  <div key={idx} className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-900/60">
                    <div className="flex items-start justify-between mb-3">
                      <span className="text-sm font-medium text-slate-600 dark:text-slate-300">{contact.name ? `${contact.name}${contact.role ? ` (${contact.role})` : ""}` : `Contato ${idx + 1}`}</span>
                      <button type="button" onClick={() => removeContact(idx)} className="p-1 text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded transition-colors" title="Remover contato">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Telefone</label>
                        <input aria-label={`Telefone do contato ${idx + 1}`} type="text" value={contact.phone} onChange={e => updateContact(idx, "phone", e.target.value)} className={fieldInputClass} />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">WhatsApp</label>
                        <input aria-label={`WhatsApp do contato ${idx + 1}`} type="text" value={contact.whatsapp} onChange={e => updateContact(idx, "whatsapp", e.target.value)} className={fieldInputClass} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Descrição (opcional)</label>
                        <input aria-label={`Descrição do contato ${idx + 1}`} type="text" value={contact.description || ""} onChange={e => updateContact(idx, "description", e.target.value)} className={fieldInputClass} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-4">Nenhum contato adicional. Clique em "+ Adicionar" para adicionar um novo contato.</p>
            )}
          </section>

          {/* Observações */}
          <section>
            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-4 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-400 dark:text-slate-500" /> Observações Internas
            </h3>
            <textarea aria-label="Observações Internas" value={form.observations} onChange={e => setField("observations", e.target.value)} rows={4} className={cn(fieldInputClass, "resize-none")} />
          </section>

          {/* Botões */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors font-medium text-sm"
            >
              Cancelar
            </button>
            <button type="submit" disabled={isLoading} className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors font-medium text-sm disabled:opacity-60 flex items-center justify-center gap-2">
              {isLoading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Salvando...
                </>
              ) : (
                <>
                  {editData ? (
                    <>
                      <Edit3 className="w-4 h-4" /> Salvar Alterações
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" /> Cadastrar Cliente
                    </>
                  )}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Painel de Detalhes do Cliente ─────────────────────────────────────────────
const CLIENT_FILE_CATEGORIES = [
  { id: "all", label: "Todos" },
  { id: "contracts", label: "Contratos" },
  { id: "identification", label: "Identificação" },
  { id: "commercial", label: "Comercial" },
  { id: "other", label: "Outros" },
] as const;

type ClientFileCategoryOption = (typeof CLIENT_FILE_CATEGORIES)[number]["id"];

function formatClientFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return String(bytes) + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function clientFileCategoryBadgeClass(category: string): string {
  if (category === "contracts") return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300";
  if (category === "identification") return "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300";
  if (category === "commercial") return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300";
  return "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
}

function ClientFileUploadDialog({ client, open, pending, onClose, onSubmit }: {
  client: CrmClient;
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: (input: { crmClientId: string; fileName: string; category: Exclude<ClientFileCategoryOption, "all">; description: string | null; mimeType: string; base64: string }) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [category, setCategory] = useState<Exclude<ClientFileCategoryOption, "all">>("contracts");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const reset = () => { setSelectedFile(null); setCategory("contracts"); setDescription(""); setError(null); setDragActive(false); };
  const close = () => { if (!pending) { reset(); onClose(); } };
  const chooseFile = (file?: File) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { setError("O arquivo excede o limite máximo de 20 MB."); return; }
    setSelectedFile(file);
    setError(null);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFile) { setError("Selecione um arquivo para anexar."); return; }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Falha ao ler o arquivo."));
        reader.onerror = () => reject(new Error("Falha ao ler o arquivo."));
        reader.readAsDataURL(selectedFile);
      });
      const base64 = dataUrl.split(",")[1];
      if (!base64) throw new Error("Falha ao codificar o arquivo.");
      await onSubmit({ crmClientId: client.crmClientId, fileName: selectedFile.name, category, description: description.trim() || null, mimeType: selectedFile.type || "application/octet-stream", base64 });
      reset();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Não foi possível anexar o documento.");
    }
  };
  return (
    <Dialog open={open} onOpenChange={isOpen => !isOpen && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100"><UploadCloud className="h-4 w-4 text-blue-600" />Anexar Documento ao Cliente</DialogTitle></DialogHeader>
        <form className="space-y-4 pt-2" onSubmit={submit}>
          <input ref={inputRef} className="hidden" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={event => chooseFile(event.target.files?.[0])} />
          <button type="button" onClick={() => inputRef.current?.click()} onDragEnter={event => { event.preventDefault(); setDragActive(true); }} onDragOver={event => event.preventDefault()} onDragLeave={() => setDragActive(false)} onDrop={event => { event.preventDefault(); setDragActive(false); chooseFile(event.dataTransfer.files?.[0]); }} className={cn("flex w-full cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors", dragActive ? "border-blue-500 bg-blue-50 dark:bg-blue-950/20" : "border-slate-200 hover:border-blue-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800")}>
            <UploadCloud className="mb-2 h-7 w-7 text-blue-500" />
            {selectedFile ? <><span className="max-w-full truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{selectedFile.name}</span><span className="mt-1 text-xs text-slate-500">{formatClientFileSize(selectedFile.size)}</span></> : <><span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Selecione ou arraste um arquivo</span><span className="mt-1 text-xs text-slate-500">PDF, imagens, DOCX, XLSX, CSV ou TXT até 20 MB</span></>}
          </button>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Categoria<select value={category} onChange={event => setCategory(event.target.value as Exclude<ClientFileCategoryOption, "all">)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">{CLIENT_FILE_CATEGORIES.filter(item => item.id !== "all").map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Descrição <span className="font-normal text-slate-400">(opcional)</span><input value={description} onChange={event => setDescription(event.target.value)} maxLength={500} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" /></label>
          </div>
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
          <div className="flex justify-end gap-2 pt-1"><button type="button" disabled={pending} onClick={close} className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">Cancelar</button><button type="submit" disabled={pending || !selectedFile} className="flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">{pending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}{pending ? "Anexando..." : "Anexar documento"}</button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ClientFilesTab({ client }: { client: CrmClient }) {
  const utils = trpc.useUtils();
  const [selectedCategory, setSelectedCategory] = useState<ClientFileCategoryOption>("all");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [fileToDelete, setFileToDelete] = useState<{ publicId: string; fileName: string } | null>(null);
  const filesQuery = trpc.crm.files.list.useQuery({ crmClientId: client.crmClientId }, { refetchOnWindowFocus: false });
  const uploadMutation = trpc.crm.files.upload.useMutation({
    onSuccess: async () => { toast.success("Documento anexado com sucesso!"); setUploadOpen(false); await Promise.all([filesQuery.refetch(), utils.crm.files.list.invalidate()]); },
  });
  const deleteMutation = trpc.crm.files.delete.useMutation({
    onSuccess: async () => { toast.success("Documento excluído com sucesso!"); setFileToDelete(null); await Promise.all([filesQuery.refetch(), utils.crm.files.list.invalidate()]); },
    onError: error => toast.error(error.message || "Falha ao excluir documento."),
  });
  const allFiles = filesQuery.data ?? [];
  const filteredFiles = useMemo(() => selectedCategory === "all" ? allFiles : allFiles.filter(file => file.category === selectedCategory), [allFiles, selectedCategory]);
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allFiles.length };
    for (const category of CLIENT_FILE_CATEGORIES) counts[category.id] = category.id === "all" ? allFiles.length : allFiles.filter(file => file.category === category.id).length;
    return counts;
  }, [allFiles]);
  const canWrite = client.lifecycleState !== "archived";
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Documentos do Cliente</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Centralize contratos, identificação e materiais comerciais deste relacionamento.</p></div><button type="button" disabled={!canWrite} onClick={() => setUploadOpen(true)} className="flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"><UploadCloud className="h-3.5 w-3.5" />Anexar Documento</button></div>
      {!canWrite && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Restaure o cliente antes de anexar ou excluir documentos.</p>}
      <div className="flex flex-wrap gap-2">{CLIENT_FILE_CATEGORIES.map(category => <button key={category.id} type="button" onClick={() => setSelectedCategory(category.id)} className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition-colors", selectedCategory === category.id ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300")}>{category.label}<span className={cn("ml-1", selectedCategory === category.id ? "text-blue-100" : "text-slate-400")}>{categoryCounts[category.id] ?? 0}</span></button>)}</div>
      {filesQuery.isLoading ? <div className="flex h-40 items-center justify-center"><RefreshCw className="h-5 w-5 animate-spin text-blue-500" /></div> : filesQuery.isError ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Não foi possível carregar os documentos. <button type="button" onClick={() => void filesQuery.refetch()} className="font-semibold underline underline-offset-2">Tentar novamente</button></div> : filteredFiles.length === 0 ? <div className="flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 text-center dark:border-slate-700 dark:bg-slate-900/40"><Paperclip className="mb-3 h-10 w-10 text-slate-300 dark:text-slate-600" /><p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{selectedCategory === "all" ? "Nenhum documento anexado" : "Nenhum documento nesta categoria"}</p><p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">Anexe contratos, documentos de identificação ou materiais comerciais para manter o histórico organizado.</p>{canWrite && selectedCategory === "all" && <button type="button" onClick={() => setUploadOpen(true)} className="mt-4 flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-900 dark:bg-slate-900 dark:text-blue-300"><Plus className="h-3.5 w-3.5" />Anexar primeiro documento</button>}</div> : <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">{filteredFiles.map(file => <div key={file.publicId} className="flex items-center gap-3 border-b border-slate-100 p-3 last:border-b-0 dark:border-slate-800"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/40 dark:text-blue-300"><FileText className="h-4 w-4" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="max-w-full truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{file.fileName}</p><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", clientFileCategoryBadgeClass(file.category))}>{file.categoryLabel}</span></div><p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{file.description || (formatClientFileSize(file.sizeBytes) + " · " + file.createdByName)}</p></div><div className="flex shrink-0 items-center gap-1"><a href={file.downloadUrl + "?preview=1"} target="_blank" rel="noreferrer" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-blue-700 dark:text-slate-400 dark:hover:bg-slate-800" title="Baixar ou visualizar"><Download className="h-4 w-4" /></a>{canWrite && <button type="button" onClick={() => setFileToDelete({ publicId: file.publicId, fileName: file.fileName })} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/30" title="Excluir documento"><Trash2 className="h-4 w-4" /></button>}</div></div>)}</div>}
      <ClientFileUploadDialog client={client} open={uploadOpen} pending={uploadMutation.isPending} onClose={() => setUploadOpen(false)} onSubmit={async input => { await uploadMutation.mutateAsync(input); }} />
      <AlertDialog open={fileToDelete !== null} onOpenChange={open => !open && !deleteMutation.isPending && setFileToDelete(null)}><AlertDialogContent className="sm:max-w-md"><AlertDialogHeader><AlertDialogTitle>Excluir documento</AlertDialogTitle><AlertDialogDescription>“{fileToDelete?.fileName}” deixará de ficar disponível para este cliente.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleteMutation.isPending}>Cancelar</AlertDialogCancel><button type="button" disabled={!fileToDelete || deleteMutation.isPending} onClick={() => fileToDelete && deleteMutation.mutate({ crmClientId: client.crmClientId, filePublicId: fileToDelete.publicId })} className="min-h-10 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60">{deleteMutation.isPending ? "Excluindo..." : "Excluir documento"}</button></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div>
  );
}

const clientSaleStageLabels: Record<string, string> = {
  created: "Criada",
  confirmed: "Confirmada",
  separation: "Separação",
  shipped: "Enviado",
  received: "Recebido",
  completed: "Concluído",
};

const clientSalePaymentLabels: Record<string, string> = {
  pending: "Pendente",
  partial: "Pagamento parcial",
  paid: "Pago",
};

function ClientSalesTab({ client, onSaleNavigate }: { client: CrmClient; onSaleNavigate?: (salePublicId: string) => void }) {
  const query = trpc.erp.sales.customerSales.useQuery(
    { crmClientId: client.crmClientId },
    { refetchOnWindowFocus: true }
  );
  const sales = query.data?.sales ?? [];
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Vendas do cliente</h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Pedidos, produtos, pagamento, etapa e documentos vinculados com dados reais do ERP.</p>
      </div>
      {query.isLoading ? <div className="flex h-36 items-center justify-center"><RefreshCw className="h-5 w-5 animate-spin text-blue-500" /></div> : query.isError ? <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Não foi possível carregar as vendas deste cliente. <button type="button" className="font-semibold underline" onClick={() => void query.refetch()}>Tentar novamente</button></div> : sales.length === 0 ? <div className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 text-center dark:border-slate-700"><ShoppingCart className="mb-3 h-10 w-10 text-slate-300 dark:text-slate-600" /><p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Nenhuma venda vinculada</p><p className="mt-1 text-xs text-slate-500">As vendas associadas a este cliente aparecerão aqui.</p></div> : (
        <div className="space-y-3">
          {sales.map(sale => (
            <article key={sale.publicId} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><strong className="text-sm text-slate-900 dark:text-slate-100">{sale.orderNumber}</strong><p className="mt-1 text-xs text-slate-500">{formatDate(sale.createdAt)}</p></div>
                <div className="flex flex-wrap gap-1.5"><span className={cn("rounded-full px-2 py-1 text-[10px] font-bold", sale.paymentStatus === "paid" ? "bg-emerald-100 text-emerald-800" : sale.paymentStatus === "partial" ? "bg-amber-100 text-amber-900" : "bg-rose-100 text-rose-800")}>{clientSalePaymentLabels[sale.paymentStatus] ?? sale.paymentStatus}</span><span className="rounded-full bg-blue-100 px-2 py-1 text-[10px] font-bold text-blue-800">{clientSaleStageLabels[sale.currentStage] ?? sale.currentStage}</span>{sale.status === "cancelled" && <span className="rounded-full bg-slate-200 px-2 py-1 text-[10px] font-bold text-slate-700">Cancelada</span>}</div>
              </div>
              <div className="mt-3 flex items-end justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800"><div><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total</span><strong className="block text-base text-slate-900 dark:text-slate-100">{new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(sale.totalCents / 100)}</strong></div>{onSaleNavigate && <button type="button" className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-300" onClick={() => onSaleNavigate(sale.publicId)}>Ver venda <ChevronRight className="inline h-3.5 w-3.5" /></button>}</div>
              <div className="mt-3"><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Produtos</span><ul className="mt-1 space-y-1">{sale.items.map((item, index) => <li key={`${item.sku}-${index}`} className="flex justify-between gap-3 text-xs text-slate-600 dark:text-slate-300"><span className="min-w-0 truncate">{item.productName} · {item.sku}</span><span className="shrink-0 tabular-nums">{Number(item.quantity).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</span></li>)}</ul></div>
              <div className="mt-3"><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Documentos</span>{sale.documents.length ? <ul className="mt-1 space-y-1">{sale.documents.map(document => <li key={document.publicId} className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 truncate text-slate-600 dark:text-slate-300"><FileText className="mr-1 inline h-3.5 w-3.5 text-blue-600" />{document.fileName}</span><a href={`${document.downloadUrl}?preview=1`} target="_blank" rel="noreferrer" className="shrink-0 font-semibold text-blue-700 hover:underline dark:text-blue-300">Visualizar</a></li>)}</ul> : <p className="mt-1 text-xs text-slate-500">Nenhum documento vinculado.</p>}</div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

const restaurantOrderStageStyles: Record<string, string> = {
  "Novo Pedido": "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70",
  "Em Preparo": "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70",
  "Pronto p/ Motoboy": "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/70",
  "Em Rota com Motoboy": "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70",
  "Entregue": "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70",
  "Cancelado": "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70",
};

function ClientRestaurantOrdersTab({ client }: { client: CrmClient }) {
  const ordersQuery = trpc.delivery.customerOrders.useQuery(
    { crmClientId: client.crmClientId },
    { refetchOnWindowFocus: false }
  );
  const formatBRL = (value: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0));

  const orders = ordersQuery.data?.orders ?? [];
  const summary = ordersQuery.data?.summary ?? {
    totalOrders: 0,
    canceledOrders: 0,
    totalSpent: 0,
    averageTicket: 0,
    lastOrderAt: null,
    topItems: [],
  };

  return (
    <div data-testid="client-restaurant-orders-tab" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Pedidos feitos</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Histórico de pedidos de delivery deste cliente — base pronta para segmentação de campanhas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void ordersQuery.refetch()}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", ordersQuery.isFetching && "animate-spin")} />
          Atualizar
        </button>
      </div>

      {/* Resumo rápido (Total de pedidos, Valor acumulado e Ticket médio / Último pedido) */}
      <div data-testid="client-restaurant-orders-summary" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 p-3.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Total de pedidos
          </span>
          <p className="mt-1 text-xl font-black text-slate-900 dark:text-slate-100">
            {summary.totalOrders}
            {summary.canceledOrders > 0 && (
              <span className="ml-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                ({summary.canceledOrders} canc.)
              </span>
            )}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-3.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Valor acumulado
          </span>
          <p className="mt-1 text-xl font-black text-emerald-700 dark:text-emerald-300">
            {formatBRL(summary.totalSpent)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 p-3.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Ticket médio
          </span>
          <p className="mt-1 text-xl font-black text-slate-900 dark:text-slate-100">
            {formatBRL(summary.averageTicket)}
          </p>
          {summary.lastOrderAt && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Último: {formatDateTime(summary.lastOrderAt)}
            </p>
          )}
        </div>
      </div>

      {/* Itens mais pedidos pelo cliente (base de preferência para Campanhas) */}
      {summary.topItems.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 space-y-2">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Itens preferidos (base p/ campanhas)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {summary.topItems.map((it) => (
              <span
                key={it.name}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
              >
                {it.name}
                <span className="text-[10px] opacity-80">({it.count}x)</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {ordersQuery.isLoading ? (
        <div className="flex h-36 items-center justify-center">
          <RefreshCw className="h-5 w-5 animate-spin text-emerald-500" />
        </div>
      ) : ordersQuery.isError ? (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-800 dark:text-amber-200">
          Não foi possível carregar os pedidos deste cliente.
        </div>
      ) : orders.length === 0 ? (
        <div className="flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 px-5 text-center">
          <ShoppingBag className="mb-2.5 h-9 w-9 text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Nenhum pedido registrado ainda</p>
          <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
            Os pedidos feitos por este cliente (manual, WhatsApp ou site) aparecerão automaticamente aqui.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((order) => {
            const stageClass =
              restaurantOrderStageStyles[order.stageLabel] ??
              "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
            return (
              <div
                key={order.id}
                data-testid={`client-order-row-${order.id}`}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2 hover:border-emerald-300 dark:hover:border-emerald-800/70 transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-slate-900 dark:text-slate-100">
                      {order.ticketNumber ? `#${String(order.ticketNumber).padStart(4, "0")}` : order.ticketId}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {formatDateTime(order.createdAt)}
                    </span>
                    <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", stageClass)}>
                      {order.stageLabel}
                    </span>
                    {order.erpSalePublicId && (
                      <span className="rounded-full border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        ERP &gt; Vendas ✓
                      </span>
                    )}
                  </div>
                  <strong className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    {formatBRL(order.orderTotal)}
                  </strong>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {order.itemsSummary || "Pedido sem resumo de itens."}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span>Pagamento: <strong className="text-slate-700 dark:text-slate-200">{order.paymentMethod}</strong></span>
                  <span className="uppercase font-semibold">Origem: {order.orderSource}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ClientDetailPanel({ client, onEdit, onClose, onSendMessage, onSaleNavigate, canAccessSales, whatsappConnected, canStartConversation, canPermanentlyDelete, isRestaurantNiche = false, onLifecycleChanged, onDeleted }: { client: CrmClient; onEdit: () => void; onClose: () => void; onSendMessage?: (intent: CrmWhatsAppIntent) => void; onSaleNavigate?: (salePublicId: string) => void; canAccessSales: boolean; whatsappConnected: boolean; canStartConversation: boolean; canPermanentlyDelete: boolean; isRestaurantNiche?: boolean; onLifecycleChanged: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [activeTab, setActiveTab] = useState<ClientTab>("geral");
  const [newTimelineNote, setNewTimelineNote] = useState("");
  const [riskAction, setRiskAction] = useState<"deactivate" | "reactivate" | "archive" | "restore" | "delete" | null>(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [riskError, setRiskError] = useState<string | null>(null);
  useEffect(() => {
    if (!canAccessSales && activeTab === "vendas") setActiveTab("geral");
    if (!isRestaurantNiche && activeTab === "pedidos") setActiveTab("geral");
  }, [activeTab, canAccessSales, isRestaurantNiche]);
  const lifecycleMutation = trpc.crm.changeLifecycle.useMutation();
  const deleteMutation = trpc.crm.deletePermanently.useMutation();
  const riskPending = lifecycleMutation.isPending || deleteMutation.isPending;
  const lifecycleLabel = lifecycleStateLabel(client.lifecycleState);
  const whatsappPhone = client.whatsapp || client.phone || "";
  const normalizedWhatsApp = normalizeContactPhone(whatsappPhone);
  const hasValidWhatsApp = normalizedWhatsApp.status === "valid";
  const openRiskAction = (action: NonNullable<typeof riskAction>) => {
    setRiskError(null);
    setDeletePhrase("");
    setRiskAction(action);
  };
  const runRiskAction = async () => {
    if (!riskAction || riskPending) return;
    try {
      if (riskAction === "delete") {
        if (deletePhrase !== "EXCLUIR") return;
        await deleteMutation.mutateAsync({
          crmClientId: client.crmClientId,
          expectedVersion: client.lifecycleVersion,
        });
        toast.success("Cliente excluído definitivamente.");
        setRiskAction(null);
        setDeletePhrase("");
        setRiskError(null);
        await onDeleted();
        return;
      } else {
        await lifecycleMutation.mutateAsync({
          crmClientId: client.crmClientId,
          action: riskAction,
          expectedVersion: client.lifecycleVersion,
        });
        toast.success("Estado do cliente atualizado.");
        await onLifecycleChanged();
      }
      setRiskAction(null);
      setDeletePhrase("");
    } catch (error) {
      const message = safeLifecycleMessage(error);
      setRiskError(message);
      toast.error(message);
    }
  };

  const allTabs: { id: ClientTab; label: string; icon: React.ReactNode }[] = [
    { id: "geral", label: "Geral", icon: <User className="w-4 h-4" /> },
    { id: "pedidos", label: "Pedidos feitos", icon: <ShoppingBag className="w-4 h-4" /> },
    { id: "chamados", label: "Chamados", icon: <Ticket className="w-4 h-4" /> },
    {
      id: "conversas",
      label: "Conversas",
      icon: <MessageCircle className="w-4 h-4" />,
    },
    { id: "timeline", label: "Timeline", icon: <Clock className="w-4 h-4" /> },
    {
      id: "financeiro",
      label: "Financeiro",
      icon: <DollarSign className="w-4 h-4" />,
    },
    {
      id: "vendas",
      label: "Vendas",
      icon: <ShoppingCart className="w-4 h-4" />,
    },
    {
      id: "rastreamento",
      label: "Rastreamento",
      icon: <Package className="w-4 h-4" />,
    },
    {
      id: "arquivos",
      label: "Arquivos",
      icon: <Paperclip className="w-4 h-4" />,
    },
  ];
  const tabs = allTabs.filter(
    tab => (canAccessSales || tab.id !== "vendas") && (isRestaurantNiche || tab.id !== "pedidos")
  );

  // Queries das abas
  const utils = trpc.useUtils();
  const [conversationChannelFilter, setConversationChannelFilter] = useState<
    "all" | "whatsapp" | "instagram" | "facebook" | "olx"
  >("all");
  const [selectedConversation, setSelectedConversation] =
    useState<ClientConversationSummary | null>(null);
  const [unlinkingContactId, setUnlinkingContactId] = useState<string | null>(null);
  const [linkingContactId, setLinkingContactId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedConversation(null);
    setConversationChannelFilter("all");
  }, [client.crmClientId]);
  const linkedChannelsQuery = trpc.crm.getLinkedChannels.useQuery(
    { crmClientId: client.crmClientId },
    { refetchOnWindowFocus: false }
  );
  const suggestedChannelsQuery = trpc.crm.getSuggestedChannels.useQuery(
    { crmClientId: client.crmClientId },
    { enabled: client.lifecycleState === "active", refetchOnWindowFocus: false }
  );
  const linkChannelMutation = trpc.crm.linkChannel.useMutation({
    onSuccess: async (res) => {
      setLinkingContactId(null);
      toast.success(
        res.alreadyLinked ? "Canal já estava vinculado a este cliente." : "Canal vinculado ao cliente."
      );
      await Promise.all([
        linkedChannelsQuery.refetch(),
        suggestedChannelsQuery.refetch(),
        conversasQuery.refetch(),
        utils.conversations.list.invalidate(),
      ]);
    },
    onError: (err) => {
      setLinkingContactId(null);
      toast.error(err.message || "Não foi possível vincular o canal.");
    },
  });
  const unlinkChannelMutation = trpc.crm.unlinkChannel.useMutation({
    onSuccess: async () => {
      setUnlinkingContactId(null);
      toast.success("Canal desvinculado do cliente.");
      await Promise.all([
        linkedChannelsQuery.refetch(),
        suggestedChannelsQuery.refetch(),
        conversasQuery.refetch(),
        utils.conversations.list.invalidate(),
      ]);
    },
    onError: (err) => {
      setUnlinkingContactId(null);
      toast.error(err.message || "Não foi possível desvincular o canal.");
    },
  });
  const chamadosQuery = trpc.crm.getChamados.useQuery({ crmClientId: client.crmClientId }, { enabled: activeTab === "chamados", refetchOnWindowFocus: false });
  const conversasQuery = trpc.crm.getConversas.useQuery({ crmClientId: client.crmClientId }, { enabled: activeTab === "conversas", refetchOnWindowFocus: false });
  const timelineQuery = trpc.crm.getTimeline.useQuery({ crmClientId: client.crmClientId }, { enabled: activeTab === "timeline", refetchOnWindowFocus: false });
  const addTimelineMutation = trpc.crm.addTimelineEntry.useMutation({
    onSuccess() {
      timelineQuery.refetch();
      setNewTimelineNote("");
      toast.success("Nota adicionada!");
    },
    onError(err) {
      toast.error(err.message);
    },
  });

  const tags = client.tags
    ? client.tags
        .split(",")
        .map(t => t.trim())
        .filter(Boolean)
    : [];
  const clientTimelineEvents = useMemo(() => {
    type ClientTimelineEvent = {
      id: string;
      date: Date | string;
      title: string;
      description: string;
      actor: string;
      icon: React.ReactNode;
      color: string;
    };

    const persistedEntries = timelineQuery.data?.entries ?? [];
    const events: ClientTimelineEvent[] = [
      {
        id: `client-created-${client.crmClientId}`,
        date: client.createdAt,
        title: "Cliente cadastrado",
        description: `Cadastro inicial de ${client.companyName} concluído.`,
        actor: "Sistema",
        icon: <Building2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
        color: "bg-blue-100 dark:bg-blue-950/60",
      },
    ];

    const hasPersistedUpdate = persistedEntries.some(entry => entry.type === "edit" || entry.type === "status_change");
    if (new Date(client.updatedAt).getTime() > new Date(client.createdAt).getTime() && !hasPersistedUpdate) {
      events.push({
        id: `client-updated-${client.crmClientId}`,
        date: client.updatedAt,
        title: "Cadastro atualizado",
        description: "Informações cadastrais ou de relacionamento foram atualizadas.",
        actor: "Sistema",
        icon: <Edit3 className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />,
        color: "bg-slate-100 dark:bg-slate-800",
      });
    }

    const entryStyles: Record<string, Omit<ClientTimelineEvent, "id" | "date" | "description" | "actor">> = {
      note: {
        title: "Nota registrada",
        icon: <MessageSquare className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
        color: "bg-amber-100 dark:bg-amber-950/60",
      },
      call: {
        title: "Ligação registrada",
        icon: <Phone className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
        color: "bg-blue-100 dark:bg-blue-950/60",
      },
      meeting: {
        title: "Reunião registrada",
        icon: <User className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />,
        color: "bg-purple-100 dark:bg-purple-950/60",
      },
      email: {
        title: "E-mail registrado",
        icon: <Mail className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />,
        color: "bg-indigo-100 dark:bg-indigo-950/60",
      },
      edit: {
        title: "Cadastro atualizado",
        icon: <Edit3 className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />,
        color: "bg-slate-100 dark:bg-slate-800",
      },
      status_change: {
        title: "Status atualizado",
        icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
        color: "bg-emerald-100 dark:bg-emerald-950/60",
      },
      lifecycle_deactivate: {
        title: "Cliente inativado",
        icon: <XCircle className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />,
        color: "bg-slate-100 dark:bg-slate-800",
      },
      lifecycle_reactivate: {
        title: "Cliente reativado",
        icon: <CheckCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
        color: "bg-emerald-100 dark:bg-emerald-950/60",
      },
      lifecycle_archive: {
        title: "Cliente arquivado",
        icon: <Archive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
        color: "bg-amber-100 dark:bg-amber-950/60",
      },
      lifecycle_restore: {
        title: "Cliente restaurado",
        icon: <RotateCcw className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
        color: "bg-blue-100 dark:bg-blue-950/60",
      },
      other: {
        title: "Atividade registrada",
        icon: <Clock className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />,
        color: "bg-slate-100 dark:bg-slate-800",
      },
    };

    for (const entry of persistedEntries) {
      const style = entryStyles[String(entry.type)] ?? entryStyles.other;
      events.push({
        id: entry.id,
        date: entry.createdAt,
        title: style.title,
        description: entry.description,
        actor: entry.author || "Sistema",
        icon: style.icon,
        color: style.color,
      });
    }

    return events.sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime());
  }, [client, timelineQuery.data?.entries]);

  return (
    <div className="flex flex-col h-full">
      {/* Header do painel */}
      <div className="border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-white p-4 dark:border-slate-800 dark:from-slate-900 dark:to-slate-900/90 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <button type="button" onClick={onClose} className="mr-1 mt-1 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-400 dark:hover:bg-slate-800 lg:hidden" title="Voltar para a lista" aria-label="Voltar para a lista de clientes">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-blue-200/60 bg-blue-100 text-blue-700 shadow-xs dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300">
              <Building2 className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold leading-tight tracking-tight text-slate-950 dark:text-slate-50">{client.companyName}</h2>
              <p className="mt-0.5 flex items-center gap-1 truncate text-xs font-medium text-slate-500 dark:text-slate-400">
                <User className="h-3.5 w-3.5 shrink-0" /> {client.responsibleName || customerTypeLabel(client.customerType)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-slate-200/60 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">{customerTypeLabel(client.customerType)}</span>
                <span className={cn("rounded-full border px-2.5 py-0.5 text-[11px] font-bold", client.lifecycleState === "active" ? "border-emerald-200/60 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : client.lifecycleState === "inactive" ? "border-slate-200/60 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400" : "border-amber-200/60 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300")}>{lifecycleLabel}</span>
                <StatusBadge status={client.status} />
                {client.origin && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/60 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                    {ORIGIN_CONFIG[client.origin]?.icon}
                    {ORIGIN_CONFIG[client.origin]?.label ?? client.origin}
                  </span>
                )}
                {(linkedChannelsQuery.data?.channels ?? []).map(ch => {
                  const formattedHandle = formatChannelIdentity({
                    channel: ch.channel,
                    handle: ch.handle,
                    canonicalPhone: ch.canonicalPhone,
                    externalIdentity: ch.externalIdentity,
                  });
                  return (
                    <button
                      key={`hdr-${ch.contactId}`}
                      type="button"
                      onClick={() => {
                        setConversationChannelFilter(ch.channel);
                        setActiveTab("conversas");
                      }}
                      title={`Ver conversas de ${ch.channel === "instagram" ? "Instagram" : ch.channel === "facebook" ? "Facebook" : ch.channel === "olx" ? "OLX" : "WhatsApp"}`}
                      className="cursor-pointer rounded-full transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <ChannelBadge
                        channel={ch.channel}
                        handle={formattedHandle}
                      />
                    </button>
                  );
                })}
                {tags.map(tag => (
                  <span key={tag} className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-100 px-2.5 py-0.5 text-[11px] font-medium text-purple-700 dark:border-purple-900 dark:bg-purple-950/50 dark:text-purple-300">
                    <Tag className="h-3 w-3" /> {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {hasValidWhatsApp && (
              <button
                type="button"
                disabled={!whatsappConnected || !canStartConversation}
                onClick={() =>
                  onSendMessage?.({
                    crmClientId: client.crmClientId,
                    phone: normalizedWhatsApp.value,
                    channel: "whatsapp",
                  })
                }
                className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 shadow-xs transition-colors hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/80"
                title={!whatsappConnected ? "WhatsApp desconectado" : !canStartConversation ? "Sem permissão para iniciar conversas" : "Conversar pelo WhatsApp"}
              >
                <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            )}
            <button type="button" disabled={client.lifecycleState === "archived"} onClick={onEdit} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700" title={client.lifecycleState === "archived" ? "Restaure o cliente antes de editar" : "Editar cliente"}>
              <Edit3 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span>Editar</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 shadow-xs transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700" title="Mais ações" aria-label="Mais ações administrativas">
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                <DropdownMenuLabel className="text-xs text-slate-500 dark:text-slate-400">Mais ações</DropdownMenuLabel>
                {client.lifecycleState === "active" && (
                  <DropdownMenuItem onSelect={() => openRiskAction("deactivate")}>
                    <XCircle className="h-4 w-4" /> Inativar cliente
                  </DropdownMenuItem>
                )}
                {client.lifecycleState === "inactive" && (
                  <DropdownMenuItem onSelect={() => openRiskAction("reactivate")}>
                    <CheckCircle className="h-4 w-4" /> Ativar cliente
                  </DropdownMenuItem>
                )}
                {client.lifecycleState !== "archived" && (
                  <DropdownMenuItem onSelect={() => openRiskAction("archive")}>
                    <Archive className="h-4 w-4" /> Arquivar cliente
                  </DropdownMenuItem>
                )}
                {client.lifecycleState === "archived" && (
                  <DropdownMenuItem onSelect={() => openRiskAction("restore")}>
                    <RotateCcw className="h-4 w-4" /> Restaurar cliente
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator className="bg-slate-200 dark:bg-slate-700" />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!canPermanentlyDelete}
                  onSelect={() => canPermanentlyDelete && openRiskAction("delete")}
                  title={canPermanentlyDelete ? "Excluir cliente definitivamente" : "Somente administradores podem excluir clientes definitivamente"}
                >
                  <Trash2 className="h-4 w-4" />
                  <span className="flex flex-col">
                    <span>Excluir cliente</span>
                    {!canPermanentlyDelete && <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">Somente administradores</span>}
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" onClick={onClose} className="hidden rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-slate-800 dark:hover:text-slate-300 lg:flex" title="Fechar painel" aria-label="Fechar perfil do cliente">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Abas */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200/80 bg-white px-4 pt-2 dark:border-slate-800 dark:bg-slate-900">
        {tabs.map(tab => (
          <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-t-lg border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors", activeTab === tab.id ? "border-blue-600 bg-blue-50/70 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300" : "border-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200")}>
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Conteúdo das abas */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {activeTab === "geral" && (
          <ClientOverview
            client={client}
            whatsappConnected={whatsappConnected}
            canStartConversation={canStartConversation}
            onSendMessage={onSendMessage}
            linkedChannels={(linkedChannelsQuery.data?.channels ?? []) as LinkedChannelSummary[]}
            linkedChannelsLoading={linkedChannelsQuery.isLoading}
            suggestedChannels={(suggestedChannelsQuery.data?.suggestions ?? []) as SuggestedChannelSummary[]}
            onOpenChannelConversations={(channel) => {
              setConversationChannelFilter(channel);
              setActiveTab("conversas");
            }}
            onOpenChannelAtendimento={(ch) => {
              if (!ch.lastConversationId) return;
              window.dispatchEvent(
                new CustomEvent("megadesk-navigate", {
                  detail: buildClientConversationNavigationDetail({
                    id: ch.lastConversationId,
                    status: ch.lastConversationStatus,
                    channel: ch.channel,
                  }),
                })
              );
            }}
            onLinkChannel={(contactId) => {
              setLinkingContactId(contactId);
              linkChannelMutation.mutate({ crmClientId: client.crmClientId, contactId });
            }}
            linkingContactId={linkingContactId}
            onUnlinkChannel={(contactId) => {
              setUnlinkingContactId(contactId);
              unlinkChannelMutation.mutate({ crmClientId: client.crmClientId, contactId });
            }}
            unlinkingContactId={unlinkingContactId}
          />
        )}

        {activeTab === "pedidos" && isRestaurantNiche && (
          <ClientRestaurantOrdersTab client={client} />
        )}

        {activeTab === "chamados" && (
          <div className="space-y-3">
            {chamadosQuery.isLoading ? (
              <div className="flex items-center justify-center h-32">
                <RefreshCw className="w-5 h-5 text-blue-400 animate-spin" />
              </div>
            ) : (chamadosQuery.data?.chamados ?? []).length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center">
                <Ticket className="w-12 h-12 text-slate-200 mb-3" />
                <p className="text-slate-500 font-medium text-sm">Nenhum chamado vinculado</p>
                <p className="text-slate-400 text-xs mt-1">Chamados com o nome ou empresa deste cliente aparecerão aqui.</p>
              </div>
            ) : (
              (chamadosQuery.data?.chamados ?? []).map(c => (
                <div key={c.id} className="border border-slate-200 rounded-xl p-3 hover:bg-slate-50 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-slate-900 text-sm truncate">
                        #{c.number} — {c.title}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {c.customerName} · {c.company}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={cn("px-2 py-0.5 rounded-full text-xs font-medium", c.status === "open" ? "bg-blue-100 text-blue-700" : c.status === "in_progress" ? "bg-yellow-100 text-yellow-700" : c.status === "waiting" ? "bg-orange-100 text-orange-700" : "bg-slate-100 text-slate-600")}>{c.status === "open" ? "Aberto" : c.status === "in_progress" ? "Em andamento" : c.status === "waiting" ? "Aguardando" : "Fechado"}</span>
                      <span className={cn("px-2 py-0.5 rounded-full text-xs font-medium", c.priority === "critica" ? "bg-red-100 text-red-700" : c.priority === "alta" ? "bg-orange-100 text-orange-700" : c.priority === "media" ? "bg-yellow-100 text-yellow-700" : "bg-slate-100 text-slate-600")}>{c.priority}</span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">{formatDate(c.createdAt)}</p>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "conversas" && (() => {
          const allConversas = conversasQuery.data?.conversas ?? [];
          const availableChannels = Array.from(new Set(allConversas.map(c => c.channel || "whatsapp")));
          const visibleConversas =
            conversationChannelFilter === "all"
              ? allConversas
              : allConversas.filter(c => (c.channel || "whatsapp") === conversationChannelFilter);
          return (
            <div className="space-y-3" data-testid="client-conversations-tab">
              {availableChannels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConversationChannelFilter("all")}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                      conversationChannelFilter === "all"
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                    )}
                  >
                    Todos ({allConversas.length})
                  </button>
                  {availableChannels.map(ch => {
                    const count = allConversas.filter(c => (c.channel || "whatsapp") === ch).length;
                    const label =
                      ch === "instagram"
                        ? "Instagram"
                        : ch === "facebook"
                          ? "Facebook"
                          : ch === "olx"
                            ? "OLX"
                            : "WhatsApp";
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setConversationChannelFilter(ch as any)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                          conversationChannelFilter === ch
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                        )}
                      >
                        {label} ({count})
                      </button>
                    );
                  })}
                </div>
              )}

              {conversasQuery.isLoading ? (
                <div className="flex h-32 items-center justify-center">
                  <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
                </div>
              ) : visibleConversas.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center text-center">
                  <MessageCircle className="mb-3 h-12 w-12 text-slate-200 dark:text-slate-700" />
                  <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    Nenhuma conversa vinculada
                  </p>
                  <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                    Conversas de WhatsApp, Instagram e outros canais vinculados a este cliente aparecerão aqui.
                  </p>
                </div>
              ) : (
                visibleConversas.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`client-conversation-item-${c.channel || "whatsapp"}`}
                    onClick={() => setSelectedConversation(c)}
                    className="group block w-full cursor-pointer rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-all hover:border-blue-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-700 dark:hover:bg-slate-800/70"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <ChannelBadge channel={c.channel || "whatsapp"} />
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {c.customerName || c.contactDisplayName || "Contato"}
                          </p>
                          {c.publicCode && (
                            <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                              {c.publicCode}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {formatChannelIdentity({
                            channel: c.channel,
                            phone: c.phone,
                            externalIdentity: c.externalIdentity,
                          }) || "—"}
                          {c.company ? ` · ${c.company}` : ""}
                        </p>
                        {c.lastMessage && (
                          <p className="mt-1.5 truncate text-xs text-slate-600 dark:text-slate-300">
                            {c.lastMessage}
                          </p>
                        )}
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                          c.status === "open"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                            : c.status === "bot" || c.status === "waiting_human"
                              ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        )}
                      >
                        {c.status === "open"
                          ? "Aberta"
                          : c.status === "bot" || c.status === "waiting_human"
                            ? "BOT"
                            : "Encerrada"}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        {c.timeLabel ?? formatDate(c.createdAt)}
                      </p>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 transition-transform group-hover:translate-x-0.5 dark:text-blue-400">
                        Ver conversa
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          );
        })()}

        {activeTab === "timeline" && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Timeline de relacionamento</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Registro factual das interações e marcos deste cliente.</p>
            </div>
            <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300" htmlFor="client-timeline-note">
                Adicionar nota ou registro
              </label>
              <textarea id="client-timeline-note" value={newTimelineNote} onChange={event => setNewTimelineNote(event.target.value)} placeholder="Descreva uma interação, ligação, reunião..." disabled={client.lifecycleState === "archived"} className="mt-2 w-full resize-none rounded-lg border border-slate-200 bg-white p-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder-slate-500 dark:disabled:bg-slate-800" rows={2} />
              {client.lifecycleState === "archived" && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Restaure o cliente antes de adicionar registros.</p>}
              <button
                type="button"
                onClick={() => {
                  if (!newTimelineNote.trim()) return;
                  addTimelineMutation.mutate({
                    crmClientId: client.crmClientId,
                    description: newTimelineNote.trim(),
                    type: "note",
                  });
                }}
                disabled={client.lifecycleState === "archived" || addTimelineMutation.isPending || !newTimelineNote.trim()}
                className="mt-2 flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:focus-visible:ring-offset-slate-900"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {addTimelineMutation.isPending ? "Salvando..." : "Adicionar"}
              </button>
            </section>

            {timelineQuery.isLoading ? (
              <div className="flex h-32 items-center justify-center">
                <RefreshCw className="h-5 w-5 animate-spin text-blue-500" />
              </div>
            ) : timelineQuery.isError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                Não foi possível carregar a timeline.{" "}
                <button type="button" onClick={() => void timelineQuery.refetch()} className="font-semibold underline underline-offset-2">
                  Tentar novamente
                </button>
              </div>
            ) : clientTimelineEvents.length === 0 ? (
              <div className="flex h-32 flex-col items-center justify-center text-center">
                <Clock className="mb-2 h-10 w-10 text-slate-200 dark:text-slate-700" />
                <p className="text-sm text-slate-400 dark:text-slate-500">Nenhum registro ainda</p>
              </div>
            ) : (
              <div className="space-y-3 pt-2">
                {clientTimelineEvents.map((event, index) => (
                  <div key={event.id} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <div className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full", event.color)}>{event.icon}</div>
                      {index !== clientTimelineEvents.length - 1 && <div className="mt-1 w-px flex-1 bg-slate-200 dark:bg-slate-800" />}
                    </div>
                    <div className="min-w-0 flex-1 pb-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{event.title}</p>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">{formatDateTime(event.date)}</span>
                      </div>
                      <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-600 dark:text-slate-300">{event.description}</p>
                      <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">Responsável: {event.actor}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "financeiro" && (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <DollarSign className="w-12 h-12 text-slate-200 mb-3" />
            <p className="text-slate-500 font-medium text-sm">Histórico Financeiro</p>
            <p className="text-slate-400 text-xs mt-1">Disponível quando o ERP estiver integrado.</p>
          </div>
        )}

        {activeTab === "vendas" && canAccessSales && (
          <ClientSalesTab client={client} onSaleNavigate={onSaleNavigate} />
        )}

        {activeTab === "rastreamento" && (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <Package className="w-12 h-12 text-slate-200 mb-3" />
            <p className="text-slate-500 font-medium text-sm">Rastreamento de Pedidos</p>
            <p className="text-slate-400 text-xs mt-1">Os pedidos e rastreamentos deste cliente aparecerão aqui.</p>
          </div>
        )}

        {activeTab === "arquivos" && (
          <ClientFilesTab client={client} />
        )}
      </div>
      <ClientConversationViewerModal
        conversation={selectedConversation}
        onClose={() => setSelectedConversation(null)}
      />
      <AlertDialog
        open={riskAction !== null}
        onOpenChange={open => {
          if (!open && !riskPending) {
            setRiskAction(null);
            setDeletePhrase("");
            setRiskError(null);
          }
        }}
      >
        {riskAction && (
          <AlertDialogContent className="border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle className={riskAction === "delete" ? "text-red-700 dark:text-red-300" : undefined}>{riskAction === "delete" ? "Excluir cliente" : `${riskAction === "archive" ? "Arquivar" : riskAction === "restore" ? "Restaurar" : riskAction === "deactivate" ? "Inativar" : "Ativar"} cliente`}</AlertDialogTitle>
              <AlertDialogDescription className="leading-relaxed text-slate-600 dark:text-slate-300">{riskAction === "delete" ? "Esta ação é destrutiva e só será concluída se o cadastro não possuir histórico ou vínculos. Caso contrário, arquive o cliente para preservar os dados." : riskAction === "archive" ? "O cliente sairá das buscas padrão, preservando todo o histórico e os vínculos existentes." : riskAction === "deactivate" ? "Novos vínculos e operações ficarão bloqueados até a reativação." : "O cadastro voltará ao estado operacional seguro correspondente."}</AlertDialogDescription>
            </AlertDialogHeader>
            {riskError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {riskError}
              </div>
            )}
            {riskAction === "delete" && (
              <label className="block text-sm font-semibold text-slate-800 dark:text-slate-200" htmlFor="client-delete-confirmation">
                Para confirmar, digite <span className="font-mono">EXCLUIR</span>
                <input id="client-delete-confirmation" autoFocus autoComplete="off" value={deletePhrase} onChange={event => setDeletePhrase(event.target.value)} className="mt-2 min-h-10 w-full rounded-lg border border-red-300 bg-white px-3 text-slate-900 outline-none transition-colors focus:border-red-500 focus:ring-2 focus:ring-red-500/20 dark:border-red-900 dark:bg-slate-950 dark:text-slate-100" />
              </label>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel
                disabled={riskPending}
                onClick={() => {
                  setRiskAction(null);
                  setDeletePhrase("");
                  setRiskError(null);
                }}
                className="border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancelar
              </AlertDialogCancel>
              <button type="button" disabled={riskPending || (riskAction === "delete" && deletePhrase !== "EXCLUIR")} onClick={() => void runRiskAction()} className={cn("min-h-10 rounded-lg px-4 text-sm font-semibold text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900", riskAction === "delete" ? "bg-red-700 hover:bg-red-800 focus-visible:ring-red-600" : "bg-blue-600 hover:bg-blue-700 focus-visible:ring-blue-500")}>
                {riskPending ? "Processando..." : riskAction === "delete" ? "Excluir cliente definitivamente" : "Confirmar"}
              </button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}

// ─── Página Principal ──────────────────────────────────────────────────────────
export function ClientesPage({
  initialSelectedId,
  onNavigate,
  whatsappConnected = false,
  canStartConversation = false,
  canPermanentlyDelete = false,
  canAccessSales = false,
  isRestaurantNiche = false,
  onSaleNavigate,
}: {
  initialSelectedId?: string;
  onNavigate?: (intent: CrmWhatsAppIntent) => void;
  whatsappConnected?: boolean;
  canStartConversation?: boolean;
  canPermanentlyDelete?: boolean;
  canAccessSales?: boolean;
  isRestaurantNiche?: boolean;
  onSaleNavigate?: (salePublicId: string) => void;
} = {}) {
  const handleSendMessage = useCallback(
    (intent: CrmWhatsAppIntent) => {
      if (onNavigate) {
        onNavigate(intent);
      }
    },
    [onNavigate]
  );

  const [search, setSearch] = useState("");
  const [lifecycleFilter, setLifecycleFilter] = useState<"active" | "inactive" | "archived" | "all">("active");
  const [sortBy, setSortBy] = useState<"recent" | "name">("recent");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<15 | 25>(15);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialSelectedId ?? null);
  const [showModal, setShowModal] = useState(false);
  const [editClient, setEditClient] = useState<CrmClient | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResult, setCsvResult] = useState<{
    imported: number;
    errors: number;
    errorMessages: string[];
  } | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const importCsvMutation = trpc.crm.importCsv.useMutation({
    onSuccess(result) {
      setCsvResult(result);
      setCsvImporting(false);
      void utils.crm.list.invalidate();
      void utils.crm.lifecycleCounts.invalidate();
      void refetch();
      toast.success(`Importação concluída: ${result.imported} clientes importados${result.errors > 0 ? `, ${result.errors} erros` : "."}`);
    },
    onError(err) {
      setCsvImporting(false);
      toast.error(err.message);
    },
  });
  const exportCsvQuery = trpc.crm.exportCsv.useQuery(undefined, {
    enabled: false,
  });

  const handleCsvExport = useCallback(async () => {
    const result = await exportCsvQuery.refetch();
    if (result.error || !result.data) {
      toast.error(result.error?.message ?? "Não foi possível exportar os clientes.");
      return;
    }
    const headers = ["empresa", "tipo", "responsavel", "cpf_cnpj", "telefone", "whatsapp", "email", "endereco", "cidade", "estado", "cep", "status", "origem", "observacoes"];
    const safeCell = (value: unknown) => {
      const raw = String(value ?? "");
      const formulaSafe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${formulaSafe.replace(/"/g, '""')}"`;
    };
    const rows = result.data.rows.map(row => [row.companyName, customerTypeToCsv(row.customerType), row.responsibleName, row.cpfCnpj, row.phone, row.whatsapp, row.email, row.address, row.city, row.state, row.cep, row.status, row.origin, row.observations].map(safeCell).join(";"));
    const blob = new Blob([`\uFEFF${headers.join(";")}\n${rows.join("\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "clientes.csv";
    link.click();
    URL.revokeObjectURL(url);
  }, [exportCsvQuery]);

  const handleCsvFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setCsvImporting(true);
      const reader = new FileReader();
      reader.onload = ev => {
        const text = ev.target?.result as string;
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) {
          toast.error("CSV vazio ou sem dados.");
          setCsvImporting(false);
          return;
        }
        const headers = lines[0].split(";").map(h => h.trim().toLowerCase());
        const rows = lines
          .slice(1)
          .map(line => {
            const cols = line.split(";");
            const obj: Record<string, string> = {};
            headers.forEach((h, i) => {
              obj[h] = (cols[i] ?? "").trim();
            });
            return obj;
          })
          .filter(r => r["empresa"] || r["companyname"] || r["nome_empresa"]);
        if (rows.length === 0) {
          toast.error("Nenhum dado válido encontrado. Verifique o CSV.");
          setCsvImporting(false);
          return;
        }
        const mapped = rows.map(r => ({
          companyName: r["empresa"] || r["companyname"] || r["nome_empresa"] || "",
          customerType: r["tipo"] || r["type"] || "",
          responsibleName: r["responsavel"] || r["responsiblename"] || r["contato"] || "",
          cpfCnpj: r["cnpj"] || r["cpf"] || r["cpfcnpj"] || "",
          phone: r["telefone"] || r["phone"] || "",
          whatsapp: r["whatsapp"] || "",
          email: r["email"] || "",
          address: r["endereco"] || r["address"] || "",
          city: r["cidade"] || r["city"] || "",
          state: (r["estado"] || r["state"] || "").slice(0, 2),
          cep: r["cep"] || "",
          status: r["status"] || "lead",
          origin: r["origem"] || r["origin"] || "outro",
          observations: r["observacoes"] || r["observations"] || "",
        }));
        importCsvMutation.mutate({ rows: mapped });
      };
      reader.readAsText(file, "UTF-8");
      e.target.value = "";
    },
    [importCsvMutation]
  );

  const { data, isLoading, isError, error, refetch } = trpc.crm.list.useQuery({ search: search.trim() || undefined, lifecycle: lifecycleFilter }, { refetchOnWindowFocus: false });
  const countsQuery = trpc.crm.lifecycleCounts.useQuery(undefined, { refetchOnWindowFocus: false });
  const lifecycleCounts = countsQuery.data;

  const clients: CrmClient[] = (data?.clients ?? []) as unknown as CrmClient[];

  const filteredClients = useMemo(() => {
    if (sortBy === "name") {
      return [...clients].sort((a, b) =>
        (a.companyName || "").localeCompare(b.companyName || "", "pt-BR", { sensitivity: "base" })
      );
    }
    return clients;
  }, [clients, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredClients.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedClients = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredClients.slice(start, start + pageSize);
  }, [filteredClients, safePage, pageSize]);

  const walletStats = useMemo(() => {
    const companies = filteredClients.filter(c => c.customerType === "company").length;
    const persons = filteredClients.filter(c => c.customerType === "person").length;
    const withWhatsapp = filteredClients.filter(
      c => normalizeContactPhone(c.whatsapp || c.phone || "").status === "valid"
    ).length;
    return {
      total: filteredClients.length,
      companies,
      persons,
      withWhatsapp,
    };
  }, [filteredClients]);

  const directLookupId = selectedClientId || initialSelectedId || "";
  const inFilteredList = filteredClients.find(c => c.crmClientId === selectedClientId) ?? null;
  const directClientQuery = trpc.crm.getById.useQuery(
    { crmClientId: directLookupId },
    {
      enabled: Boolean(directLookupId) && !inFilteredList,
      retry: false,
      refetchOnWindowFocus: false,
    }
  );
  const directClient = (directClientQuery.data?.client as unknown as CrmClient | undefined) ?? null;
  const selectedClient = inFilteredList ?? (directClient && directClient.crmClientId === (selectedClientId || initialSelectedId) ? directClient : null);

  const handledInitialIdRef = useRef<string | null>(null);
  const adjustedLifecycleForInitialIdRef = useRef<string | null>(null);

  // Quando initialSelectedId é passado (ex.: "Visualizar perfil" no Atendimento ou deep-link de Proposta),
  // seleciona o cliente apenas uma vez por ID sem travar a barra de busca ou sobrescrever filtros do usuário.
  useEffect(() => {
    if (!initialSelectedId) {
      handledInitialIdRef.current = null;
      adjustedLifecycleForInitialIdRef.current = null;
      return;
    }
    if (handledInitialIdRef.current === initialSelectedId) return;
    handledInitialIdRef.current = initialSelectedId;
    adjustedLifecycleForInitialIdRef.current = null;
    setSelectedClientId(initialSelectedId);
    setSearch("");
    setPage(1);
  }, [initialSelectedId]);

  useEffect(() => {
    if (!initialSelectedId) return;
    if (adjustedLifecycleForInitialIdRef.current === initialSelectedId) return;
    if (!directClient || directClient.crmClientId !== initialSelectedId) return;
    adjustedLifecycleForInitialIdRef.current = initialSelectedId;
    if (directClient.lifecycleState === "archived") {
      setLifecycleFilter("archived");
    } else if (directClient.lifecycleState === "inactive") {
      setLifecycleFilter("inactive");
    }
  }, [initialSelectedId, directClient]);

  return (
    <div data-testid="clients-page" className="flex h-full min-w-0 flex-col gap-0 overflow-hidden rounded-[24px] border border-slate-200/80 bg-slate-100/70 shadow-sm dark:border-slate-800 dark:bg-slate-950/70 lg:flex-row">
      {/* ─── Lista de Clientes (esquerda) ─── */}
      <div className={cn("flex min-h-0 min-w-0 w-full flex-col bg-white transition-all duration-200 dark:bg-[#0B1120] lg:w-[390px] xl:w-[420px] lg:shrink-0 lg:border-r lg:border-slate-200/80 dark:lg:border-slate-800", selectedClient ? "hidden lg:flex" : "flex")}>
        {/* Header da lista */}
        <div className="border-b border-slate-200/80 bg-slate-50/90 p-4 dark:border-slate-800 dark:bg-[#0B1120]/95">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-slate-950 dark:text-slate-50">Clientes</h2>
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold tabular-nums text-blue-800 dark:bg-blue-500/20 dark:text-blue-300">
                {filteredClients.length}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <input ref={csvInputRef} type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                disabled={csvImporting}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Importar clientes via CSV"
              >
                {csvImporting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{csvImporting ? "Importando..." : "CSV"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCsvExport()}
                disabled={exportCsvQuery.isFetching}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Exportar clientes em CSV"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Exportar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditClient(null);
                  setShowModal(true);
                }}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo
              </button>
            </div>
          </div>

          {/* Busca + Ordenação */}
          <div className="mb-3 flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Buscar por nome, telefone, CPF/CNPJ..."
                className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:placeholder-slate-500"
              />
            </div>
            <select
              aria-label="Ordenar clientes"
              value={sortBy}
              onChange={e => {
                setSortBy(e.target.value as "recent" | "name");
                setPage(1);
              }}
              className="h-8 shrink-0 rounded-xl border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="recent">Mais recentes</option>
              <option value="name">Nome (A–Z)</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-1" aria-label="Filtrar clientes por estado">
            {(
              [
                ["active", "Ativos", lifecycleCounts?.active],
                ["inactive", "Inativos", lifecycleCounts?.inactive],
                ["archived", "Arquivados", lifecycleCounts?.archived],
                ["all", "Todos", lifecycleCounts?.all],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                aria-pressed={lifecycleFilter === value}
                onClick={() => {
                  setLifecycleFilter(value);
                  setSelectedClientId(null);
                  setPage(1);
                }}
                className={cn("inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors", lifecycleFilter === value ? "bg-blue-600 text-white shadow-xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700")}
              >
                <span>{label}</span>
                {typeof count === "number" && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                      lifecycleFilter === value
                        ? "bg-white/20 text-white"
                        : "bg-slate-200/80 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Lista em Cards Individuais Clicáveis */}
        <div className="flex-1 space-y-2.5 overflow-y-auto bg-slate-50/50 p-3 dark:bg-[#080D1A]/60">
          {isLoading ? (
            <div className="space-y-2.5">
              {[1, 2, 3, 4].map(n => (
                <div key={n} className="h-20 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
              ))}
            </div>
          ) : isError ? (
            <div className="flex flex-col items-center justify-center h-48 text-center p-4" role="alert">
              <AlertTriangle className="w-10 h-10 text-amber-500 mb-3" />
              <p className="text-slate-700 dark:text-slate-200 font-medium text-sm">Não foi possível carregar os clientes</p>
              <p className="text-slate-400 text-xs mt-1">{error.message}</p>
              <button type="button" onClick={() => void refetch()} className="mt-3 px-3 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium">
                Tentar novamente
              </button>
            </div>
          ) : paginatedClients.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-center p-4">
              <Building2 className="w-12 h-12 text-slate-300 dark:text-slate-700 mb-3" />
              <p className="text-slate-600 dark:text-slate-300 font-medium text-sm">{search ? "Nenhum cliente encontrado" : "Nenhum cliente cadastrado"}</p>
              <p className="text-slate-400 text-xs mt-1">{search ? "Tente outro termo de busca" : 'Clique em "+ Novo" para cadastrar'}</p>
            </div>
          ) : (
            paginatedClients.map(client => {
              const isSelected = selectedClientId === client.crmClientId;
              const isPerson = client.customerType === "person";
              const isCompany = client.customerType === "company";
              const formattedPhone = formatClientPhone(client.whatsapp || client.phone);
              const cityUf = [client.city?.trim(), client.state?.trim()].filter(Boolean).join("/");
              const subtitle =
                [formattedPhone, cityUf].filter(Boolean).join(" • ") ||
                client.email?.trim() ||
                "Sem contato cadastrado";
              const originLabel = formatClientOriginLabel(client.origin, client.tags);
              const singleStatusBadge =
                client.lifecycleState === "archived"
                  ? { label: "Arquivado", cls: "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300" }
                  : client.lifecycleState === "inactive"
                    ? { label: "Inativo", cls: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300" }
                    : client.status === "inadimplente"
                      ? { label: "Inadimplente", cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300" }
                      : client.status === "cancelado"
                        ? { label: "Cancelado", cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300" }
                        : { label: "Ativo", cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300" };

              return (
                <button
                  key={client.crmClientId}
                  type="button"
                  onClick={() => setSelectedClientId(client.crmClientId)}
                  className={cn(
                    "group relative w-full cursor-pointer rounded-xl border p-3.5 text-left transition-all",
                    isSelected
                      ? "border-blue-500 border-l-4 border-l-blue-500 bg-blue-50/80 ring-1 ring-blue-500/40 shadow-sm dark:bg-blue-950/35"
                      : "border-slate-200/90 bg-white hover:border-blue-400/70 hover:bg-slate-50/90 hover:shadow-sm dark:border-slate-800/90 dark:bg-[#0F172A]/90 dark:hover:border-blue-500/60 dark:hover:bg-slate-800/60"
                  )}
                >
                  <div className="flex items-start gap-3">
                    {/* Avatar com iniciais */}
                    <div
                      className={cn(
                        "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold",
                        isPerson
                          ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-500/30"
                          : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30"
                      )}
                    >
                      {getClientInitials(client.companyName)}
                      <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-slate-100 text-slate-600 dark:border-slate-900 dark:bg-slate-800 dark:text-slate-300">
                        {isPerson ? <User className="h-2.5 w-2.5" /> : <Building2 className="h-2.5 w-2.5" />}
                      </span>
                    </div>

                    {/* Centro + Status único */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {client.companyName}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                            {subtitle}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                              singleStatusBadge.cls
                            )}
                          >
                            {singleStatusBadge.label}
                          </span>
                          <ChevronRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 dark:text-slate-500" />
                        </div>
                      </div>

                      {/* Linha 2: Metadados discretos */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {isPerson ? "Pessoa Física" : isCompany ? "Empresa" : "Legado"}
                        </span>
                        {originLabel && (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {originLabel}
                          </span>
                        )}
                        {client.internalResponsible && (
                          <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            • Resp: {client.internalResponsible}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Rodapé de Paginação Compacto */}
        {filteredClients.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 bg-white px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-400">
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate">
                Pág. <strong className="text-slate-900 dark:text-slate-100">{safePage}</strong> de{" "}
                <strong className="text-slate-900 dark:text-slate-100">{totalPages}</strong> ({filteredClients.length})
              </span>
              <select
                aria-label="Clientes por página"
                value={pageSize}
                onChange={e => {
                  setPageSize(Number(e.target.value) as 15 | 25);
                  setPage(1);
                }}
                className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value={15}>15</option>
                <option value={25}>25</option>
              </select>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Próxima
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ─── Painel de Detalhes (direita) ─── */}
      {selectedClient ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-slate-900">
          <ClientDetailPanel
            client={selectedClient}
            onEdit={() => {
              setEditClient(selectedClient);
              setShowModal(true);
            }}
            onClose={() => setSelectedClientId(null)}
            onSendMessage={handleSendMessage}
            onSaleNavigate={onSaleNavigate}
            canAccessSales={canAccessSales}
            whatsappConnected={whatsappConnected}
            canStartConversation={canStartConversation}
            canPermanentlyDelete={canPermanentlyDelete}
            isRestaurantNiche={isRestaurantNiche}
            onLifecycleChanged={async () => {
              await Promise.all([
                utils.crm.list.invalidate(),
                utils.crm.lifecycleCounts.invalidate(),
                utils.crm.leads.list.invalidate(),
                utils.crm.leads.summary.invalidate(),
                utils.crm.reports.invalidate(),
              ]);
              await refetch();
            }}
            onDeleted={async () => {
              setSelectedClientId(null);
              await Promise.all([
                utils.crm.list.invalidate(),
                utils.crm.lifecycleCounts.invalidate(),
                utils.crm.leads.list.invalidate(),
                utils.crm.leads.summary.invalidate(),
                utils.crm.reports.invalidate(),
              ]);
              await refetch();
            }}
          />
        </div>
      ) : (
        <div className="hidden flex-1 items-center justify-center bg-slate-50/70 p-8 dark:bg-[#070B14] lg:flex">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200/90 bg-white p-7 text-center shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Building2 className="h-7 w-7" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Visão Rápida da Carteira
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Selecione um cliente na lista ao lado para visualizar histórico, chamados, vendas, financeiro e arquivos.
            </p>

            <div className="mt-6 grid grid-cols-3 gap-3 text-left">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Na aba atual</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {walletStats.total}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Empresas / PF</p>
                <p className="mt-1 text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {walletStats.companies} PJ • {walletStats.persons} PF
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Com WhatsApp</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {walletStats.withWhatsapp}
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setEditClient(null);
                  setShowModal(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Cadastrar Novo Cliente
              </button>
              {filteredClients.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedClientId(filteredClients[0].crmClientId)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Abrir Primeiro Cliente
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal de Cadastro/Edição ─── */}
      {showModal && (
        <ClientFormModal
          onClose={() => {
            setShowModal(false);
            setEditClient(null);
          }}
          onSaved={async (savedCrmClientId) => {
            if (!editClient) {
              setSearch("");
              setLifecycleFilter("active");
              setPage(1);
            }
            if (savedCrmClientId) {
              setSelectedClientId(savedCrmClientId);
            }
            await Promise.all([
              utils.crm.list.invalidate(),
              utils.crm.getById.invalidate(),
              utils.crm.lifecycleCounts.invalidate(),
              utils.crm.leads.list.invalidate(),
              utils.crm.leads.summary.invalidate(),
              utils.crm.reports.invalidate(),
            ]);
            await refetch();
          }}
          onViewExisting={client => {
            setSelectedClientId(client.crmClientId);
            setShowModal(false);
            setEditClient(null);
          }}
          editData={editClient}
        />
      )}
    </div>
  );
}
