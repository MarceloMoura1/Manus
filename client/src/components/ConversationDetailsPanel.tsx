import React from "react";
import { Check, ChevronDown, Copy, Link2, Loader2, Lock, Pencil, Search, Target, UserPlus, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ContactAvatar } from "@/components/ContactAvatar";
import { ConversationMedia } from "@/components/ConversationMedia";
import { ConversationActivityEvent } from "@/components/ConversationActivityEvent";
import { ClientFormModal } from "@/pages/ClientesPage";
import { useDebounce } from "@/hooks/useDebounce";
import { useTheme } from "@/contexts/ThemeContext";
import { operatorDisplayName } from "@/lib/conversation-operator-name";
import { formatConversationDateTime } from "@/lib/conversationDateTime";
import { composeConversationTimeline } from "@/lib/conversationTimeline";
import { replyAuthor, replyPreview, type ConversationReplyPreview } from "@/lib/conversationQuote";
import { formatContactPhone, hasHumanContactName, normalizeContactPhone } from "../../../shared/contact-phone";

type Conversation = {
  id: string;
  publicCode?: string | null;
  contactId?: string | null;
  crmClientId?: string | null;
  channel?: string | null;
  provider?: string | null;
  name?: string | null;
  phone?: string | null;
  company?: string | null;
  companyText?: string | null;
  companyName?: string | null;
  customerType?: "person" | "company" | null;
  crmResponsibleName?: string | null;
  crmPhone?: string | null;
  crmWhatsapp?: string | null;
  crmEmail?: string | null;
  crmClientStatus?: string | null;
  crmClientTags?: string | null;
  avatarUrl?: string | null;
  status?: string | null;
  assignedTo?: string | null;
  createdAt?: string | Date | null;
  closedAt?: string | Date | null;
};

const initialSections = ["attendance", "contact", "client", "history"];

function dateTime(value?: string | Date | null) {
  return formatConversationDateTime(value, "—");
}

function Section({ id, title, open, onToggle, children }: React.PropsWithChildren<{ id: string; title: string; open: boolean; onToggle: () => void }>) {
  return <section data-testid={`details-section-${id}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-900 group-data-[theme=dark]:shadow-black/30">
    <button type="button" aria-expanded={open} aria-controls={`${id}-content`} onClick={onToggle}
      className="flex min-h-11 w-full items-center justify-between px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:hover:bg-slate-800">
      <span>{title}</span><ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
    </button>
    {open && <div id={`${id}-content`} className="space-y-3 border-t border-slate-100 px-3.5 py-3 text-sm text-slate-600 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:text-slate-300">{children}</div>}
  </section>;
}

function QueryState({ loading, error, empty, emptyText, children }: React.PropsWithChildren<{ loading: boolean; error: boolean; empty: boolean; emptyText: string }>) {
  if (loading) return <p role="status" className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Carregando…</p>;
  if (error) return <p role="alert" className="text-xs text-red-600">Não foi possível carregar esta seção.</p>;
  if (empty) return <p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">{emptyText}</p>;
  return <>{children}</>;
}

function ReadonlyQuote({ replyTo }: { replyTo: ConversationReplyPreview }) {
  return <div data-testid="history-message-quote" className="mb-2 rounded-lg border-l-2 border-current bg-slate-900/10 px-2.5 py-2 text-xs opacity-90 dark:bg-black/25 group-data-[theme=dark]:bg-black/25">
    <span className="block truncate font-bold">{replyAuthor(replyTo)}</span>
    <span className="block truncate">{replyPreview(replyTo)}</span>
  </div>;
}

export function ConversationDetailsPanel({ conversation, open, canManageClients, showContactAvatars = true, onClose, onContactUpdated, onCrmLinked, onNavigate, onToast, onAssumeConversation, onOpenConversation }:
  { conversation: Conversation; open: boolean; canManageClients: boolean; showContactAvatars?: boolean; onClose: () => void; onContactUpdated: (contact: { displayName: string; companyText: string | null }) => void; onCrmLinked: (crm: { crmClientId: string | null; companyName?: string | null; crmClientStatus?: string | null }) => void; onNavigate: (route: string, detail?: Record<string, unknown>) => void; onToast: (message: string, type?: "success" | "error") => void; onAssumeConversation?: (conversationId: string) => void; onOpenConversation?: (conversationId: string, status?: string | null) => void }) {
  const { theme } = useTheme();
  const [sections, setSections] = React.useState(() => new Set(initialSections));
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const nameInputRef = React.useRef<HTMLInputElement>(null);
  const [editingName, setEditingName] = React.useState(false);
  const [name, setName] = React.useState(conversation.name ?? "");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [copiedPhone, setCopiedPhone] = React.useState(false);
  const [linking, setLinking] = React.useState(false);
  const [crmSearch, setCrmSearch] = React.useState("");
  const [crmOffset, setCrmOffset] = React.useState(0);
  const debouncedCrmSearch = useDebounce(crmSearch, 300);
  const normalizedCrmSearch = debouncedCrmSearch.trim();
  const crmSearchIsValid = normalizedCrmSearch.length >= 2;
  const crmSearchIsReady = crmSearch.trim() === normalizedCrmSearch && crmSearchIsValid;
  const crmSearchInputRef = React.useRef<HTMLInputElement>(null);
  const crmLinkButtonRef = React.useRef<HTMLButtonElement>(null);
  const [pendingCrm, setPendingCrm] = React.useState<any | null>(null);
  const [confirmUnlink, setConfirmUnlink] = React.useState(false);
  const [creatingClient, setCreatingClient] = React.useState(false);
  const [createdButUnlinked, setCreatedButUnlinked] = React.useState<{ id: string; name: string } | null>(null);
  const [historyId, setHistoryId] = React.useState<string | null>(null);
  const [historyBrowserOpen, setHistoryBrowserOpen] = React.useState(false);
  const [historyPageOffset, setHistoryPageOffset] = React.useState(0);
  const [historyPageItems, setHistoryPageItems] = React.useState<any[]>([]);
  const utils = trpc.useUtils();
  const updateContact = trpc.conversations.updateContact.useMutation();
  const linkCrm = trpc.conversations.linkCrm.useMutation();
  const claimConversation = trpc.conversations.claim.useMutation();
  const classifyLead = trpc.crm.opportunities.classifyFromConversation.useMutation();
  const candidates = trpc.conversations.companyCandidates.useQuery({ search: normalizedCrmSearch, limit: 10, offset: crmOffset }, { enabled: open && linking && crmSearchIsReady });
  const suggestedClients = trpc.conversations.suggestedClients.useQuery(
    {
      phone: conversation.phone ?? "",
      contactName: conversation.name ?? "",
      channel: conversation.channel ?? conversation.provider ?? "",
    },
    { enabled: open && !conversation.crmClientId && Boolean(conversation.phone || conversation.name) }
  );
  const linkedClientChannels = trpc.crm.getLinkedChannels.useQuery(
    { crmClientId: conversation.crmClientId ?? "" },
    { enabled: open && Boolean(conversation.crmClientId), refetchOnWindowFocus: false }
  );
  const historyDetail = trpc.conversations.historyDetail.useQuery({ contactId: conversation.contactId ?? "", conversationId: historyId ?? "" }, { enabled: !!historyId && !!conversation.contactId });
  const historyInternalNotes = trpc.conversations.listInternalNotes?.useQuery?.(
    { conversationId: historyId ?? "", limit: 200 },
    { enabled: !!historyId && !!conversation.contactId }
  );
  const history = trpc.conversations.history.useQuery({ contactId: conversation.contactId ?? "", currentConversationId: conversation.id }, { enabled: open && !!conversation.contactId });
  const historyPage = trpc.conversations.historyPage.useQuery({ contactId: conversation.contactId ?? "", currentConversationId: conversation.id, offset: historyPageOffset }, { enabled: open && historyBrowserOpen && !!conversation.contactId });
  const tickets = trpc.conversations.linkedTickets.useQuery({ conversationId: conversation.id }, { enabled: open });
  const historyComposition = React.useMemo(() => composeConversationTimeline(
    [...(historyDetail.data?.messages ?? []), ...((historyInternalNotes?.data ?? []) as any[])],
    historyDetail.data?.events ?? [],
  ), [historyDetail.data?.events, historyDetail.data?.messages, historyInternalNotes?.data]);
  const historyTimeline = historyComposition.timeline;
  const serverIndeterminateHistory = historyDetail.data?.indeterminateHistory ?? [];
  const historyIndeterminate = [
    ...(Array.isArray(serverIndeterminateHistory) ? serverIndeterminateHistory : []),
    ...historyComposition.indeterminateHistory.filter(item => item.kind === "message"),
  ];
  const toggle = (id: string) => setSections(current => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const handleClassifyLead = async () => {
    if (classifyLead.isPending) return;
    try {
      const res = await classifyLead.mutateAsync({
        conversationId: conversation.id,
        crmClientId: conversation.crmClientId ?? null,
        contactName: conversation.name ?? null,
        companyName: conversation.companyName ?? conversation.companyText ?? null,
        phone: conversation.phone ?? null,
      });
      if (res.crmClientId && res.crmClientId !== conversation.crmClientId) {
        onCrmLinked({
          crmClientId: res.crmClientId,
          companyName: res.opportunity.companyName ?? conversation.companyName ?? conversation.name ?? null,
        });
      }
      await Promise.all([
        utils.crm.opportunities.list.invalidate(),
        utils.crm.leads.list.invalidate(),
        utils.conversations.list.invalidate(),
      ]);
      onToast(
        res.alreadyExisted
          ? "Oportunidade já registrada no Funil de Vendas."
          : "Lead classificado e enviado ao Funil de Vendas!",
        "success"
      );
      navigate("crm-pipeline", {
        crmClientId: res.crmClientId,
        opportunityId: res.opportunity.publicId,
      });
    } catch (error: any) {
      onToast(error?.message || "Não foi possível classificar o lead no Funil de Vendas.", "error");
    }
  };
  const status = conversation.status === "bot" ? "BOT/Aguardando" : conversation.status === "closed" ? "Encerrada" : "Aberta";
  const navigate = (route: string, detail: Record<string, unknown> = {}) => onNavigate(route, { conversationId: conversation.id, contactId: conversation.contactId, crmClientId: conversation.crmClientId, companyName: conversation.companyName, contactName: conversation.name, phone: conversation.phone, ...detail });

  React.useEffect(() => {
    setEditingName(false); setFormError(null);
    setName(conversation.name ?? "");
    setCopied(false); setCopiedPhone(false);
    setLinking(false); setCrmSearch(""); setCrmOffset(0); setPendingCrm(null);
    setHistoryId(null); setHistoryBrowserOpen(false); setHistoryPageOffset(0); setHistoryPageItems([]);
  }, [conversation.id, conversation.name, conversation.companyText]);
  React.useEffect(() => {
    if (!open) { setLinking(false); setCrmSearch(""); setCrmOffset(0); setPendingCrm(null); }
  }, [open]);
  React.useEffect(() => { if (editingName) nameInputRef.current?.focus(); }, [editingName]);
  React.useEffect(() => { if (linking) requestAnimationFrame(() => crmSearchInputRef.current?.focus()); }, [linking]);
  React.useEffect(() => {
    if (!historyBrowserOpen || !historyPage.data) return;
    setHistoryPageItems(current => historyPageOffset === 0
      ? historyPage.data.items
      : [...current, ...historyPage.data.items.filter((item: any) => !current.some(existing => existing.id === item.id))]);
  }, [historyBrowserOpen, historyPage.data, historyPageOffset]);

  const closeCrmSearch = (restoreFocus = true) => {
    setLinking(false);
    setCrmSearch("");
    setCrmOffset(0);
    setPendingCrm(null);
    if (restoreFocus) requestAnimationFrame(() => crmLinkButtonRef.current?.focus());
  };
  const toggleCrmSearch = () => {
    if (linking) closeCrmSearch();
    else {
      setCrmSearch("");
      setCrmOffset(0);
      setPendingCrm(null);
      setLinking(true);
    }
  };
  const openClientForm = () => {
    if (linking) closeCrmSearch(false);
    setCreatingClient(true);
  };

  const save = async (fields: { displayName?: string }) => {
    if (!conversation.contactId || updateContact.isPending) return;
    setFormError(null);
    try {
      const updated = await updateContact.mutateAsync({ contactId: conversation.contactId, ...fields });
      setName(updated.displayName);
      onContactUpdated({ displayName: updated.displayName, companyText: updated.companyText });
      await utils.conversations.list.invalidate();
      setEditingName(false);
      onToast("Contato atualizado.");
    } catch {
      setFormError("Não foi possível salvar. Revise os dados e tente novamente.");
    }
  };
  const keys = (event: React.KeyboardEvent, submit: () => void, cancel: () => void) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
    if (event.key === "Enter") { event.preventDefault(); submit(); }
  };
  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(conversation.publicCode ?? "");
      setCopied(true); window.setTimeout(() => setCopied(false), 1600);
    } catch { onToast("Não foi possível copiar o ID da conversa.", "error"); }
  };
  const rawChannel = String(conversation.channel || conversation.provider || "whatsapp").trim().toLowerCase();
  const isInstagramChannel = rawChannel === "instagram";
  const isFacebookChannel = rawChannel === "facebook" || rawChannel === "messenger";
  const isOlxChannel = rawChannel === "olx";
  const isSocialChannel = isInstagramChannel || isFacebookChannel || isOlxChannel;
  const channelDisplayLabel = isInstagramChannel
    ? "Instagram"
    : isFacebookChannel
      ? "Facebook"
      : isOlxChannel
        ? "OLX"
        : "WhatsApp";
  const copyPhone = async () => {
    const rawContact = (conversation.phone ?? "").trim();
    if (isSocialChannel && rawContact) {
      try {
        await navigator.clipboard.writeText(rawContact);
        setCopiedPhone(true); window.setTimeout(() => setCopiedPhone(false), 1600);
      } catch { onToast("Não foi possível copiar o contato.", "error"); }
      return;
    }
    const normalized = normalizeContactPhone(conversation.phone);
    if (normalized.status !== "valid" || !normalized.value) { onToast("Telefone indisponível para cópia.", "error"); return; }
    try {
      await navigator.clipboard.writeText(`+${normalized.value}`);
      setCopiedPhone(true); window.setTimeout(() => setCopiedPhone(false), 1600);
    } catch { onToast("Não foi possível copiar o telefone.", "error"); }
  };
  const applyCrm = async (crmClientId: string | null, companyName?: string | null, crmClientStatus?: string | null) => {
    if (!conversation.contactId || linkCrm.isPending) return false;
    try {
      await linkCrm.mutateAsync({ contactId: conversation.contactId, crmClientId });
      onCrmLinked({ crmClientId, companyName, crmClientStatus });
      await Promise.all([utils.conversations.list.invalidate(), utils.conversations.linkedTickets.invalidate(), utils.conversations.suggestedClients.invalidate(), utils.crm.list.invalidate(), utils.crm.lifecycleCounts.invalidate(), utils.crm.getLinkedChannels.invalidate(), utils.crm.getSuggestedChannels.invalidate(), utils.crm.getConversas.invalidate()]);
      setPendingCrm(null); setLinking(false); setCrmSearch(""); setCrmOffset(0); setConfirmUnlink(false);
      onToast(crmClientId ? "Cliente vinculado ao contato." : "Vínculo removido.");
      return true;
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Não foi possível alterar o vínculo.", "error");
      return false;
    }
  };
  React.useEffect(() => {
    if (!historyId) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setHistoryId(null); };
    document.addEventListener("keydown", key); return () => document.removeEventListener("keydown", key);
  }, [historyId]);
  React.useEffect(() => {
    if (!historyBrowserOpen) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setHistoryBrowserOpen(false); };
    document.addEventListener("keydown", key); return () => document.removeEventListener("keydown", key);
  }, [historyBrowserOpen]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && window.innerWidth < 1280) onClose(); };
    window.addEventListener("keydown", onKeyDown);
    if (window.innerWidth < 1280) requestAnimationFrame(() => closeButtonRef.current?.focus());
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  const contactName = hasHumanContactName(conversation.name, conversation.phone) ? conversation.name!.trim() : "Contato sem nome";
  const contactPhone = isSocialChannel ? (conversation.phone?.trim() || "—") : formatContactPhone(conversation.phone);
  const validPhoneForCreate = normalizeContactPhone(conversation.phone);
  const cleanNameForCreate = contactName.replace(/\s*\(@[^)]+\)\s*/g, "").trim();
  const isDiscardedLead =
    conversation.crmClientStatus === "inativo" &&
    /origem:prospeccao_google|sem_demanda_atual|etapa:descartado/i.test(conversation.crmClientTags ?? "");
  const isLeadOnly = Boolean(
    conversation.crmClientId && (conversation.crmClientStatus === "lead" || isDiscardedLead)
  );
  const hasFormalCustomer = Boolean(conversation.crmClientId && !isLeadOnly);
  const openHistoryBrowser = () => {
    setHistoryPageItems([]);
    setHistoryPageOffset(0);
    setHistoryBrowserOpen(true);
  };
  const panel = <aside id="conversation-details-panel" aria-label="Detalhes da conversa" data-testid="conversation-details-panel" data-theme={theme}
    className="group absolute inset-y-0 right-0 z-50 flex w-full max-w-[340px] flex-col overflow-hidden border-l border-slate-200 bg-slate-50 shadow-2xl data-[theme=dark]:border-slate-800 data-[theme=dark]:bg-slate-950 data-[theme=dark]:shadow-black/40 min-[1280px]:relative min-[1280px]:z-auto min-[1280px]:w-[clamp(300px,24vw,340px)] min-[1280px]:flex-none min-[1280px]:shadow-none"
    style={{ paddingRight: "env(safe-area-inset-right)" }}>
    <header className="flex min-h-16 items-center justify-between border-b border-slate-200 bg-white px-4 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-900">
      <div><h2 className="font-semibold text-slate-900 group-data-[theme=dark]:text-slate-100">Detalhes da conversa</h2><p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Informações e vínculos</p></div>
      <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="Fechar detalhes da conversa" title="Fechar detalhes da conversa"
        className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-slate-300 group-data-[theme=dark]:hover:bg-slate-800 min-[1280px]:hidden"><X className="h-5 w-5" /></button>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <Section id="attendance" title="Atendimento" open={sections.has("attendance")} onToggle={() => toggle("attendance")}>
        <div className="min-w-0"><span className="block text-[11px] font-medium text-slate-500 group-data-[theme=dark]:text-slate-400">ID da conversa</span><div className="flex min-w-0 items-center gap-1.5"><span title={conversation.publicCode ?? undefined} className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-500 group-data-[theme=dark]:text-slate-400">{conversation.publicCode}</span><button type="button" aria-label="Copiar ID da conversa" title="Copiar ID da conversa" onClick={() => void copyId()} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/15"><Copy className="h-3.5 w-3.5" />{copied ? "Copiado" : "Copiar"}</button></div><span className="sr-only" role="status" aria-live="polite">{copied ? "ID da conversa copiado" : ""}</span></div>
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-2 text-xs"><dt>Status</dt><dd className="text-right font-medium text-slate-800 group-data-[theme=dark]:text-slate-100">{status}</dd><dt>Responsável</dt><dd className="text-right font-medium text-slate-800 group-data-[theme=dark]:text-slate-100">{conversation.assignedTo || "Não atribuído"}</dd><dt>Início</dt><dd className="text-right">{dateTime(conversation.createdAt)}</dd>{conversation.closedAt && <><dt>Encerramento</dt><dd className="text-right">{dateTime(conversation.closedAt)}</dd></>}</dl>
      </Section>
      <Section id="contact" title="Contato" open={sections.has("contact")} onToggle={() => toggle("contact")}>
        <div className="flex items-center gap-3 pb-1">
          <ContactAvatar
            avatarUrl={conversation.avatarUrl}
            showAvatar={showContactAvatars}
            clickable
            contactName={contactName}
            contactSubtitle={contactPhone}
            initials={contactName.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase() || "?"}
            avatarColor="bg-blue-600"
            alt={contactName}
            className="h-12 w-12 text-base"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="truncate text-sm text-slate-900 group-data-[theme=dark]:text-slate-100">{contactName}</strong>
              <span
                data-testid="details-contact-channel-badge"
                className={cn(
                  "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold",
                  isInstagramChannel
                    ? "border-pink-200 bg-pink-50 text-pink-700 group-data-[theme=dark]:border-pink-500/35 group-data-[theme=dark]:bg-pink-500/15 group-data-[theme=dark]:text-pink-300"
                    : isFacebookChannel
                      ? "border-blue-200 bg-blue-50 text-blue-700 group-data-[theme=dark]:border-blue-500/35 group-data-[theme=dark]:bg-blue-500/15 group-data-[theme=dark]:text-blue-300"
                      : isOlxChannel
                        ? "border-purple-200 bg-purple-50 text-purple-700 group-data-[theme=dark]:border-purple-500/35 group-data-[theme=dark]:bg-purple-500/15 group-data-[theme=dark]:text-purple-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700 group-data-[theme=dark]:border-emerald-500/35 group-data-[theme=dark]:bg-emerald-500/15 group-data-[theme=dark]:text-emerald-300"
                )}
              >
                {channelDisplayLabel}
              </span>
            </div>
            <span className="block truncate text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">{contactPhone}</span>
          </div>
        </div>
        {editingName && !conversation.crmClientId ? <div onKeyDown={event => keys(event, () => void save({ displayName: name }), () => { setName(conversation.name ?? ""); setEditingName(false); setFormError(null); })}>
          <label htmlFor="contact-name" className="mb-1 block text-xs font-medium">Nome</label>
          <input ref={nameInputRef} id="contact-name" value={name} maxLength={180} disabled={updateContact.isPending} onChange={event => setName(event.target.value)} className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-slate-900 outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100 group-data-[theme=dark]:disabled:bg-slate-800" />
          <div className="mt-2 flex gap-2"><button type="button" disabled={updateContact.isPending || !name.trim()} onClick={() => void save({ displayName: name })} className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-blue-600 px-2.5 text-xs font-semibold text-white disabled:opacity-60"><Check className="h-3.5 w-3.5" />{updateContact.isPending ? "Salvando…" : "Salvar"}</button><button type="button" disabled={updateContact.isPending} onClick={() => { setName(conversation.name ?? ""); setEditingName(false); setFormError(null); }} className="min-h-9 rounded-lg px-2.5 text-xs font-semibold hover:bg-slate-100 group-data-[theme=dark]:text-slate-200 group-data-[theme=dark]:hover:bg-slate-800">Cancelar</button></div>
        </div> : <div className="space-y-3"><div className="flex min-w-0 items-start justify-between gap-2"><div className="min-w-0"><span className="block text-[11px] font-medium text-slate-500 group-data-[theme=dark]:text-slate-400">Nome</span><strong className="block truncate text-slate-800 group-data-[theme=dark]:text-slate-100">{contactName}</strong>{conversation.crmClientId && <span className="block text-[11px] text-slate-500 group-data-[theme=dark]:text-slate-400">Gerenciado pelo perfil do Cliente ERP.</span>}</div>{!conversation.crmClientId && <button type="button" onClick={() => setEditingName(true)} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/15"><Pencil className="h-3.5 w-3.5" />Editar</button>}</div><div><span className="block text-[11px] font-medium text-slate-500 group-data-[theme=dark]:text-slate-400">Contato</span><div className="mt-1 flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 break-all text-sm font-medium text-slate-800 group-data-[theme=dark]:text-slate-100">{contactPhone}</span><button type="button" aria-label="Copiar telefone" title="Copiar telefone" onClick={() => void copyPhone()} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/15"><Copy className="h-3.5 w-3.5" />{copiedPhone ? "Copiado" : "Copiar"}</button></div><span className="sr-only" role="status" aria-live="polite">{copiedPhone ? "Telefone copiado" : ""}</span></div></div>}
        {conversation.companyText && <div className="border-t border-slate-100 pt-3 group-data-[theme=dark]:border-slate-800"><span className="block text-[11px] font-medium text-slate-500 group-data-[theme=dark]:text-slate-400">Empresa informada</span><span className="block truncate text-slate-800 group-data-[theme=dark]:text-slate-100">{conversation.companyText}</span><p className="text-[11px] text-slate-500 group-data-[theme=dark]:text-slate-400">Informação preservada do contato</p></div>}
        {conversation.crmClientId && <div className="rounded-lg bg-blue-50 px-2.5 py-2 text-xs text-blue-800 group-data-[theme=dark]:bg-blue-500/15 group-data-[theme=dark]:text-blue-200"><span className="block font-semibold">Cliente vinculado</span><span className="block truncate">{conversation.companyName || conversation.company || "Cadastro CRM vinculado"}</span></div>}
        {formError && <p role="alert" className="text-xs text-red-600">{formError}</p>}
      </Section>
      <Section id="client" title="Cliente" open={sections.has("client")} onToggle={() => toggle("client")}>
        {hasFormalCustomer ? <div className="space-y-3">
          <div className="rounded-xl border border-blue-200 bg-blue-700 p-3 text-white"><div className="flex items-center justify-between gap-2"><strong className="text-xs uppercase tracking-wide">Dados do cliente</strong><span className="rounded-full border border-blue-300 bg-blue-600 px-2 py-0.5 text-[10px] font-semibold uppercase">{conversation.customerType === "company" ? "Empresa" : "Pessoa física"}</span></div>{conversation.customerType === "company" ? <div className="mt-3 space-y-2 text-xs"><div><span className="block text-blue-100">Empresa / nome fantasia</span><strong className="block break-words">{conversation.companyName || "—"}</strong></div>{conversation.crmResponsibleName && <div><span className="block text-blue-100">Contato principal</span><strong className="block break-words">{conversation.crmResponsibleName}</strong></div>}<div><span className="block text-blue-100">Telefone</span><strong className="block break-all">{formatContactPhone(conversation.crmWhatsapp || conversation.crmPhone || "")}</strong></div>{conversation.crmEmail && <div><span className="block text-blue-100">E-mail</span><strong className="block break-all">{conversation.crmEmail}</strong></div>}</div> : <div className="mt-3 space-y-2 text-xs"><div><span className="block text-blue-100">Nome</span><strong className="block break-words">{conversation.crmResponsibleName || conversation.companyName || contactName}</strong></div><div><span className="block text-blue-100">Telefone</span><strong className="block break-all">{formatContactPhone(conversation.crmWhatsapp || conversation.crmPhone || "")}</strong></div>{conversation.crmEmail && <div><span className="block text-blue-100">E-mail</span><strong className="block break-all">{conversation.crmEmail}</strong></div>}</div>}
          {(linkedClientChannels.data?.channels?.length ?? 0) > 0 && (
            <div className="mt-3 border-t border-blue-500/40 pt-2.5" data-testid="details-client-linked-channels">
              <span className="block text-[10px] font-semibold uppercase tracking-wide text-blue-100">Canais vinculados</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {linkedClientChannels.data!.channels.map(ch => {
                  const isCurrentContact = Boolean(conversation.contactId && ch.contactId === conversation.contactId);
                  const channelLabel =
                    ch.channel === "instagram"
                      ? `Instagram${ch.handle ? ` · ${ch.handle}` : ""}`
                      : ch.channel === "facebook"
                        ? `Facebook${ch.handle ? ` · ${ch.handle}` : ""}`
                        : ch.channel === "olx"
                          ? `OLX${ch.handle ? ` · ${ch.handle}` : ""}`
                          : `WhatsApp${ch.canonicalPhone || ch.handle ? ` · ${formatContactPhone(ch.canonicalPhone || ch.handle || "")}` : ""}`;
                  const canSwitchToChannel = Boolean(!isCurrentContact && ch.lastConversationId);
                  if (canSwitchToChannel) {
                    return (
                      <button
                        key={ch.contactId}
                        type="button"
                        data-testid="details-linked-channel-switch"
                        title={`Abrir última conversa em ${channelLabel}`}
                        onClick={() => {
                          if (!ch.lastConversationId) return;
                          if (onOpenConversation) {
                            onOpenConversation(ch.lastConversationId, ch.lastConversationStatus);
                          } else {
                            navigate("conversations", {
                              conversationId: ch.lastConversationId,
                              conversationInbox:
                                ch.lastConversationStatus === "closed"
                                  ? "closed"
                                  : ch.lastConversationStatus === "bot" || ch.lastConversationStatus === "waiting_human"
                                    ? "bot"
                                    : "open",
                            });
                          }
                        }}
                        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-white/25 bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        <span className="truncate">{channelLabel}</span>
                      </button>
                    );
                  }
                  return (
                    <span
                      key={ch.contactId}
                      className={cn(
                        "inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white",
                        isCurrentContact ? "bg-white/25 ring-1 ring-white/40" : "bg-white/15"
                      )}
                    >
                      <span className="truncate">{channelLabel}</span>
                      {isCurrentContact && <span className="shrink-0 text-[9px] uppercase text-blue-100">Atual</span>}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
          </div>
          <button type="button" onClick={() => navigate("erp-clients", { crmClientId: conversation.crmClientId })} className="flex min-h-10 w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-200 group-data-[theme=dark]:hover:bg-slate-700">Visualizar perfil</button>
          <button ref={crmLinkButtonRef} type="button" aria-expanded={linking} aria-controls="crm-link-search" onClick={toggleCrmSearch} className="flex min-h-10 w-full items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:border-blue-500/40 group-data-[theme=dark]:bg-blue-500/15 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/25"><span className="inline-flex items-center gap-2"><Link2 className="h-4 w-4" aria-hidden="true" />Vincular contato</span><ChevronDown className={cn("h-4 w-4 transition-transform", linking && "rotate-180")} aria-hidden="true" /></button>
          <button type="button" onClick={() => setConfirmUnlink(true)} className="min-h-9 w-full rounded-lg px-3 text-xs font-semibold text-red-600 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 group-data-[theme=dark]:text-red-300 group-data-[theme=dark]:hover:bg-red-500/15">Remover vínculo</button>
        </div> : <div className="space-y-3">
          {isLeadOnly ? <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2.5 text-xs text-indigo-900 group-data-[theme=dark]:border-indigo-500/35 group-data-[theme=dark]:bg-indigo-500/15 group-data-[theme=dark]:text-indigo-200"><strong className="block">Contato registrado em Leads</strong><span className="block truncate opacity-90">{conversation.companyName || contactName} ainda não foi formalizado em CRM &gt; Clientes.</span></div> : suggestedClients.isLoading ? <p role="status" className="text-xs">Procurando correspondência…</p> : suggestedClients.data?.items.length === 1 ? <div className="rounded-lg bg-emerald-50 p-2.5 group-data-[theme=dark]:bg-emerald-500/15"><strong className="block text-emerald-900 group-data-[theme=dark]:text-emerald-200">{suggestedClients.data.items[0].matchReason === "handle" ? "Possível cliente encontrado pelo @username" : suggestedClients.data.items[0].matchReason === "name" ? "Possível cliente encontrado pelo nome" : "Cliente encontrado pelo telefone"}</strong><span className="block truncate text-xs font-medium text-emerald-800 group-data-[theme=dark]:text-emerald-300">{suggestedClients.data.items[0].name} · {suggestedClients.data.items[0].customerType === "person" ? "Pessoa" : suggestedClients.data.items[0].customerType === "company" ? "Empresa" : "Não definido"}</span>{suggestedClients.data.items[0].responsibleName && suggestedClients.data.items[0].responsibleName !== suggestedClients.data.items[0].name && <span className="block truncate text-[11px] text-emerald-700/90 group-data-[theme=dark]:text-emerald-300/80">Responsável: {suggestedClients.data.items[0].responsibleName}</span>}<button type="button" className="mt-2 min-h-9 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500" onClick={() => setPendingCrm(suggestedClients.data!.items[0])}>Vincular contato</button></div> : (suggestedClients.data?.items.length ?? 0) > 1 ? <div data-testid="details-multiple-suggested-clients" className="space-y-2 rounded-lg bg-amber-50 p-2.5 group-data-[theme=dark]:bg-amber-500/15"><strong className="block text-xs text-amber-900 group-data-[theme=dark]:text-amber-200">Encontramos possíveis cadastros compatíveis</strong><ul className="space-y-1.5">{suggestedClients.data!.items.slice(0, 4).map(item => <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white px-2 py-1.5 group-data-[theme=dark]:border-amber-500/30 group-data-[theme=dark]:bg-slate-900"><div className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-900 group-data-[theme=dark]:text-slate-100">{item.name}</span><span className="block truncate text-[11px] text-slate-500 group-data-[theme=dark]:text-slate-400">{item.responsibleName && item.responsibleName !== item.name ? `${item.responsibleName} · ` : ""}{item.matchReason === "handle" ? "@username" : item.matchReason === "name" ? "Nome" : "Telefone"}</span></div><button type="button" onClick={() => setPendingCrm(item)} className="shrink-0 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700">Vincular</button></li>)}</ul><button type="button" className="min-h-8 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/15" onClick={() => { setCrmSearch(isSocialChannel ? cleanNameForCreate : (conversation.phone ?? "")); setCrmOffset(0); setLinking(true); }}>Buscar outro cadastro</button></div> : <p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Cliente não cadastrado</p>}
          {canManageClients && <button type="button" data-testid="details-register-client-btn" onClick={openClientForm} className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-left text-xs font-semibold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 group-data-[theme=dark]:border-emerald-500/40 group-data-[theme=dark]:bg-emerald-500/15 group-data-[theme=dark]:text-emerald-200 group-data-[theme=dark]:hover:bg-emerald-500/25"><UserPlus className="h-4 w-4 text-emerald-600 group-data-[theme=dark]:text-emerald-300" aria-hidden="true" />Cadastrar cliente</button>}
          <button ref={crmLinkButtonRef} type="button" aria-expanded={linking} aria-controls="crm-link-search" onClick={toggleCrmSearch} className="flex min-h-10 w-full items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:border-blue-500/40 group-data-[theme=dark]:bg-blue-500/15 group-data-[theme=dark]:text-blue-300 group-data-[theme=dark]:hover:bg-blue-500/25"><span className="inline-flex items-center gap-2"><Link2 className="h-4 w-4" aria-hidden="true" />Vincular contato</span><ChevronDown className={cn("h-4 w-4 transition-transform", linking && "rotate-180")} aria-hidden="true" /></button>
        </div>}
        {createdButUnlinked && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs group-data-[theme=dark]:border-amber-500/40 group-data-[theme=dark]:bg-amber-500/15 group-data-[theme=dark]:text-amber-100"><p>Cliente criado, mas não foi possível vincular o contato.</p><button className="mt-2 font-semibold text-blue-700 group-data-[theme=dark]:text-blue-300" onClick={() => void applyCrm(createdButUnlinked.id, createdButUnlinked.name)}>Tentar vincular novamente</button></div>}
        {linking && <div id="crm-link-search" className="space-y-2 border-t border-slate-200 pt-3 group-data-[theme=dark]:border-slate-800"><label htmlFor="crm-search" className="block text-xs font-semibold text-slate-700 group-data-[theme=dark]:text-slate-200">Buscar</label><div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 group-data-[theme=dark]:text-slate-500" aria-hidden="true" /><input ref={crmSearchInputRef} id="crm-search" value={crmSearch} placeholder="Digite o nome da pessoa ou empresa" onChange={e => { setCrmSearch(e.target.value); setCrmOffset(0); }} className="min-h-10 w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100" /></div>{!crmSearch.trim() ? <p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Digite para buscar um cadastro.</p> : crmSearch.trim().length < 2 ? <p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Digite pelo menos 2 caracteres.</p> : !crmSearchIsReady ? <p role="status" className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Buscando…</p> : <QueryState loading={candidates.isLoading || candidates.isFetching} error={candidates.isError} empty={!candidates.data?.items.length} emptyText="Nenhum cliente encontrado."><ul className="max-h-56 space-y-2 overflow-auto pr-1">{candidates.data?.items.map((item: any) => <li key={item.id}><button type="button" onClick={() => setPendingCrm(item)} className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-left hover:border-blue-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:hover:border-blue-500/50 group-data-[theme=dark]:hover:bg-blue-500/15"><strong className="block overflow-hidden text-ellipsis text-sm font-semibold leading-5 text-slate-800 group-data-[theme=dark]:text-slate-100 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">{item.name}</strong></button></li>)}</ul>{candidates.data?.items.length ? <div className="flex items-center justify-between gap-2 pt-1 text-xs"><button type="button" disabled={!crmOffset} onClick={() => setCrmOffset(Math.max(0, crmOffset - 10))} className="min-h-9 rounded-lg px-2 font-semibold disabled:opacity-40">Anterior</button><button type="button" disabled={!candidates.data?.hasMore} onClick={() => setCrmOffset(crmOffset + 10)} className="min-h-9 rounded-lg px-2 font-semibold disabled:opacity-40">Próxima</button></div> : null}</QueryState>}</div>}
        {pendingCrm && <div role="alertdialog" aria-label="Confirmar vínculo" className="rounded-lg border border-slate-200 bg-white p-3 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800"><strong className="group-data-[theme=dark]:text-slate-100">{pendingCrm.name}</strong><p className="text-xs">Confirmar vínculo?</p><button disabled={linkCrm.isPending} onClick={() => void applyCrm(pendingCrm.id, pendingCrm.name)} className="mr-2 mt-2 rounded bg-blue-600 p-2 text-white">Confirmar</button><button onClick={() => setPendingCrm(null)} className="group-data-[theme=dark]:text-slate-200">Cancelar</button></div>}
        {confirmUnlink && <div role="alertdialog" aria-label="Confirmar remoção" className="rounded-lg border border-slate-200 bg-white p-3 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800"><p>Remover somente o vínculo CRM?</p><button disabled={linkCrm.isPending} onClick={() => void applyCrm(null)} className="mr-2 mt-2 text-red-600 group-data-[theme=dark]:text-red-300">Remover vínculo</button><button onClick={() => setConfirmUnlink(false)} className="group-data-[theme=dark]:text-slate-200">Cancelar</button></div>}
      </Section>
      <Section id="tickets" title="Chamados" open={sections.has("tickets")} onToggle={() => toggle("tickets")}>
        {!conversation.crmClientId && <p className="text-xs">Vincule o contato a uma empresa para abrir chamados pelo CRM.</p>}<div className="grid grid-cols-2 gap-2"><button type="button" disabled={!conversation.crmClientId} onClick={() => navigate("tickets", { mode: "create" })} className="min-h-10 rounded-lg bg-blue-600 px-2 text-xs font-semibold text-white disabled:opacity-50">Abrir chamado</button><button type="button" onClick={() => navigate("tickets")} className="min-h-10 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-700 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:text-slate-200">Visualizar chamados</button></div>
        <QueryState loading={tickets.isLoading} error={tickets.isError} empty={!tickets.data?.length} emptyText="Nenhum chamado vinculado."><ul className="space-y-2">{tickets.data?.map((ticket: any) => <li key={ticket.id}><button type="button" onClick={() => navigate("tickets", { ticketId: ticket.id })} className="w-full rounded-lg border border-slate-200 p-2 text-left hover:bg-slate-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:hover:bg-slate-800"><strong className="block text-xs text-slate-800 group-data-[theme=dark]:text-slate-100">CH-{ticket.number} · {ticket.title}</strong><span className="text-xs">{ticket.status}</span></button></li>)}</ul></QueryState>
      </Section>
      <div className="rounded-xl border border-slate-200 bg-white p-3 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-900">
        <button
          type="button"
          data-testid="classify-lead-shortcut"
          disabled={classifyLead.isPending}
          onClick={() => void handleClassifyLead()}
          className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-60"
        >
          {classifyLead.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Target className="h-4 w-4" aria-hidden="true" />}
          {classifyLead.isPending ? "Classificando..." : "Classificar lead"}
        </button>
      </div>
      <Section id="history" title="Histórico de conversas" open={sections.has("history")} onToggle={() => toggle("history")}>
        <QueryState loading={history.isLoading} error={history.isError} empty={!history.data?.items.length} emptyText="Nenhum atendimento anterior."><ol className="space-y-2">{history.data?.items.map((item: any) => <li key={item.id}><button type="button" onClick={() => setHistoryId(item.id)} className="w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-slate-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:hover:bg-slate-800"><strong className="block text-xs">{item.publicCode}</strong><span className="text-xs">{dateTime(item.startedAt)} · {item.status}</span></button></li>)}</ol>{history.data?.hasMore && <button type="button" onClick={openHistoryBrowser} className="min-h-9 text-xs font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group-data-[theme=dark]:text-blue-300">Ver todos os atendimentos</button>}</QueryState>
      </Section>
    </div>
  </aside>;
  const handleAssumeHistoryConversation = async () => {
    if (!historyId) return;
    try {
      await claimConversation.mutateAsync({ conversationId: historyId });
      await Promise.all([
        utils.conversations.list.invalidate(),
        utils.conversations.counts.invalidate(),
      ]);
      const targetId = historyId;
      setHistoryId(null);
      onAssumeConversation?.(targetId);
      onToast("Atendimento assumido com sucesso!", "success");
    } catch (error: any) {
      onToast(error?.message || "Não foi possível assumir o atendimento.", "error");
    }
  };
  const historyStatus = historyDetail.data?.conversation.status;
  const canAssumeHistory = Boolean(historyId && historyStatus && historyStatus !== "closed");
  const historyModal = historyId && (
    <div
      data-theme={theme}
      className="group fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-0 backdrop-blur-[1px] sm:p-4"
      onMouseDown={e => { if (e.currentTarget === e.target) setHistoryId(null); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
        className="flex h-full w-full flex-col overflow-hidden border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 group-data-[theme=dark]:border-slate-800 group-data-[theme=dark]:bg-slate-950 group-data-[theme=dark]:text-slate-100 sm:h-[88vh] sm:max-w-5xl sm:rounded-2xl"
      >
        <header className="flex justify-between border-b border-slate-200 p-4 dark:border-slate-800 group-data-[theme=dark]:border-slate-800">
          <div>
            <span className="text-xs font-semibold text-blue-700 dark:text-blue-300 group-data-[theme=dark]:text-blue-300">Somente leitura</span>
            <h2 id="history-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100 group-data-[theme=dark]:text-slate-100">
              {historyDetail.data?.conversation.customerName || "Conversa anterior"}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">
              {historyDetail.data?.conversation.publicCode} · {historyDetail.data?.conversation.status} · {dateTime(historyDetail.data?.conversation.startedAt)}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">
              Responsável: {historyDetail.data?.conversation.assignedUserName || "Não atribuído"}
            </p>
          </div>
          <button autoFocus aria-label="Fechar histórico" onClick={() => setHistoryId(null)} className="text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white group-data-[theme=dark]:text-slate-200">
            <X />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
          <QueryState loading={historyDetail.isLoading} error={historyDetail.isError} empty={!historyTimeline.length && !historyIndeterminate.length} emptyText="Nenhuma atividade ou mensagem.">
            <div className="space-y-3">
              {historyTimeline.map((item: any, i: number) => {
                if (item.kind === "activity") return <ConversationActivityEvent key={item.id || i} event={item} compact />;
                if (item.isInternalNote === true || item.type === "internal_note" || item.sender === "internal_note") {
                  return (
                    <div key={item.id || i} data-testid="history-internal-note" className="flex justify-center">
                      <div className="w-full max-w-[92%] rounded-xl border border-slate-200/90 border-l-[3px] border-l-slate-400 bg-slate-50/95 px-3.5 py-2.5 text-slate-800 shadow-xs dark:border-slate-700/80 dark:border-l-slate-500 dark:bg-slate-800/90 dark:text-slate-100 group-data-[theme=dark]:border-slate-700/80 group-data-[theme=dark]:border-l-slate-500 group-data-[theme=dark]:bg-slate-800/90 group-data-[theme=dark]:text-slate-100">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 group-data-[theme=dark]:text-slate-200">
                            <Lock className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400" />
                            <span>{item.agentName || "Equipe"}</span>
                          </div>
                          <span className="inline-flex items-center rounded-full border border-slate-200/90 bg-white/85 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-600/70 dark:bg-slate-900/70 dark:text-slate-300 group-data-[theme=dark]:border-slate-600/70 group-data-[theme=dark]:bg-slate-900/70 group-data-[theme=dark]:text-slate-300">
                            Nota interna · Apenas equipe
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-200 group-data-[theme=dark]:text-slate-200">{item.text || item.message}</p>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-400 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">
                          <span className="text-slate-400 dark:text-slate-500 group-data-[theme=dark]:text-slate-500">Não enviada ao WhatsApp</span>
                          <span>{dateTime(item.timestamp)}</span>
                        </div>
                      </div>
                    </div>
                  );
                }
                const out = item.direction === "outbound" || item.from === "agent";
                const senderName = out ? operatorDisplayName(item) : item.sender;
                return (
                  <div key={item.id || i} className={cn("flex", out ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl p-3",
                        out
                          ? "bg-blue-600 text-white"
                          : "border border-slate-200 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100"
                      )}
                    >
                      {item.replyTo && <ReadonlyQuote replyTo={item.replyTo} />}
                      {item.type === "text" || !item.type ? (
                        <p className="whitespace-pre-wrap break-words text-sm">{item.text}</p>
                      ) : (
                        <ConversationMedia conversationId={historyId} message={item} caption={item.text || item.message} fallback={<span>{item.text || "Mídia indisponível"}</span>} />
                      )}
                      <span
                        className={cn(
                          "mt-1 block text-[10px]",
                          out
                            ? "text-blue-100"
                            : "text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400"
                        )}
                      >
                        {senderName} · {dateTime(item.timestamp)}
                      </span>
                    </div>
                  </div>
                );
              })}
              {historyIndeterminate.length > 0 && (
                <section aria-label="Histórico anterior sem horário confirmado" className="space-y-3 border-t border-dashed border-slate-300 pt-4 dark:border-slate-700 group-data-[theme=dark]:border-slate-700">
                  <h3 className="text-center text-xs font-semibold text-slate-500 dark:text-slate-400 group-data-[theme=dark]:text-slate-400">Histórico anterior sem horário confirmado</h3>
                  {historyIndeterminate.map((item: any, i: number) => {
                    const out = item.direction === "outbound" || item.from === "agent";
                    return (
                      <div key={item.id || `indeterminate-history-${i}`} className={cn("flex", out ? "justify-end" : "justify-start")}>
                        <div
                          className={cn(
                            "max-w-[85%] rounded-2xl p-3",
                            out
                              ? "bg-slate-600 text-white"
                              : "border border-slate-200 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:text-slate-100"
                          )}
                        >
                          {item.type === "text" || !item.type ? (
                            <p className="whitespace-pre-wrap break-words text-sm">{item.text || item.message}</p>
                          ) : (
                            <ConversationMedia conversationId={historyId} message={item} fallback={<span>{item.text || item.message || "Mídia indisponível"}</span>} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}
            </div>
          </QueryState>
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 p-3 dark:border-slate-800 group-data-[theme=dark]:border-slate-800">
          {canAssumeHistory && (
            <button
              type="button"
              disabled={claimConversation.isPending}
              onClick={() => void handleAssumeHistoryConversation()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              {claimConversation.isPending ? "Assumindo..." : "Assumir Atendimento"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setHistoryId(null)}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 group-data-[theme=dark]:bg-slate-800 group-data-[theme=dark]:hover:bg-slate-700"
          >
            Voltar para o atendimento
          </button>
        </footer>
      </div>
    </div>
  );
  const historyBrowserModal = historyBrowserOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/40 p-0 sm:p-4" onMouseDown={event => { if (event.currentTarget === event.target) setHistoryBrowserOpen(false); }}><div role="dialog" aria-modal="true" aria-labelledby="history-browser-title" className="flex h-full w-full flex-col overflow-hidden bg-white text-slate-900 group-data-[theme=dark]:bg-slate-950 group-data-[theme=dark]:text-slate-100 sm:h-[80vh] sm:max-w-2xl sm:rounded-2xl"><header className="flex items-start justify-between border-b p-4 group-data-[theme=dark]:border-slate-800"><div><span className="text-xs font-semibold text-blue-700 group-data-[theme=dark]:text-blue-300">Atendimentos anteriores</span><h2 id="history-browser-title" className="text-lg font-semibold">Histórico de {contactName}</h2><p className="text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Selecione um atendimento para abrir em modo somente leitura.</p></div><button autoFocus aria-label="Fechar todos os atendimentos" onClick={() => setHistoryBrowserOpen(false)} className="group-data-[theme=dark]:text-slate-200"><X /></button></header><div className="min-h-0 flex-1 overflow-y-auto p-4"><QueryState loading={historyPage.isLoading && !historyPageItems.length} error={historyPage.isError} empty={!historyPageItems.length} emptyText="Nenhum atendimento anterior."><ol className="space-y-2">{historyPageItems.map(item => <li key={item.id}><button type="button" onClick={() => { setHistoryBrowserOpen(false); setHistoryId(item.id); }} className="w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-slate-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:hover:bg-slate-800"><strong className="block text-sm text-slate-800 group-data-[theme=dark]:text-slate-100">{item.publicCode}</strong><span className="block text-xs text-slate-600 group-data-[theme=dark]:text-slate-300">{dateTime(item.startedAt)} · {item.status}</span><span className="block text-xs text-slate-500 group-data-[theme=dark]:text-slate-400">Responsável: {item.assignedUserName || "Não atribuído"}</span></button></li>)}</ol>{historyPage.data?.hasMore && <button type="button" disabled={historyPage.isFetching} onClick={() => setHistoryPageOffset(offset => offset + 20)} className="mt-3 min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-700 disabled:opacity-50 group-data-[theme=dark]:border-slate-700 group-data-[theme=dark]:text-blue-300">{historyPage.isFetching ? "Carregando…" : "Carregar mais"}</button>}</QueryState></div><footer className="border-t border-slate-200 p-3 text-right group-data-[theme=dark]:border-slate-800"><button onClick={() => setHistoryBrowserOpen(false)} className="rounded bg-slate-900 px-4 py-2 text-white">Voltar para o atendimento</button></footer></div></div>;
  return <>{<button type="button" aria-label="Fechar detalhes da conversa" onClick={onClose} className="absolute inset-0 z-40 bg-slate-950/20 min-[1280px]:hidden" />}{panel}{historyBrowserModal}{historyModal}{creatingClient && <ClientFormModal initialData={{ companyName: conversation.companyName || conversation.companyText || cleanNameForCreate || "", responsibleName: conversation.crmResponsibleName ?? "", phone: conversation.crmPhone || (validPhoneForCreate.status === "valid" ? conversation.phone || "" : ""), whatsapp: conversation.crmWhatsapp || (validPhoneForCreate.status === "valid" ? conversation.phone || "" : ""), email: conversation.crmEmail ?? "", origin: isInstagramChannel ? "instagram" : isFacebookChannel ? "facebook" : "whatsapp", status: "ativo" }} onClose={() => setCreatingClient(false)} onUseExisting={client => { setCreatingClient(false); setPendingCrm({ id: client.crmClientId, name: client.companyName }); }} onViewExisting={client => { setCreatingClient(false); navigate("erp-clients", { crmClientId: client.crmClientId }); }} onSaved={async crmClientId => { if (!crmClientId) return; const linked = await applyCrm(crmClientId, conversation.companyName || cleanNameForCreate, "ativo"); if (!linked) { setCreatedButUnlinked({ id: crmClientId, name: conversation.companyName || cleanNameForCreate || "Cliente" }); throw new Error("Cliente criado, mas não foi possível vincular o contato"); } setCreatedButUnlinked(null); await Promise.all([utils.crm.list.invalidate(), utils.crm.lifecycleCounts.invalidate(), utils.crm.leads.list.invalidate(), utils.crm.getLinkedChannels.invalidate(), utils.crm.getConversas.invalidate()]); }} />}</>;
}
