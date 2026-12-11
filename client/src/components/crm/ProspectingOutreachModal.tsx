import React, { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { OutreachCadenceMode } from "../../../../server/modules/crm/prospecting/contracts";

export interface OutreachLeadCandidate {
  crmClientId: string;
  companyName: string;
  phone?: string | null;
  whatsapp?: string | null;
  secondaryPhone?: string | null;
  city?: string | null;
  address?: string | null;
  observations?: string | null;
  tags?: string | null;
  hasConversationHistory?: boolean;
  lastConversationAt?: string | null;
}

function formatHistoryDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function resolveCandidateCity(lead: OutreachLeadCandidate): string {
  const direct = String(lead.city || "").trim();
  if (direct) return direct;
  const raw = String(lead.address || lead.observations || "").trim();
  if (raw) {
    for (const line of raw.split(/\r?\n/)) {
      const m1 = /([^,\-–]+?)\s*[-–]\s*([A-Z]{2})(?:[,\s]+\d{5}-?\d{3})?(?:[,\s]+Brasil)?$/i.exec(line.trim());
      if (m1) {
        const parsed = m1[1].trim().replace(/^.*,/, "").replace(/^Endere[çc]o:\s*/i, "").trim();
        if (parsed.length >= 2) return parsed;
      }
      const m2 = /,\s*([^,]{2,80}),\s*([A-Z]{2})(?:\s*,\s*Brasil)?$/i.exec(line.trim());
      if (m2) {
        return m2[1].trim();
      }
    }
  }
  return "sua região";
}

interface ProspectingOutreachModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leads: OutreachLeadCandidate[];
  onEnqueued?: () => void;
}

const DEFAULT_TEMPLATE =
  "{saudacao}! Tudo bem? Vi a {empresa} em {cidade} e gostaria de apresentar uma solução para ajudar na operação de {nicho}. Podemos conversar rapidamente?";

const VARIABLE_CHIPS = [
  { token: "{saudacao}", label: "Saudação automática (Bom dia / Boa tarde)" },
  { token: "{empresa}", label: "Nome da empresa" },
  { token: "{cidade}", label: "Cidade" },
  { token: "{nicho}", label: "Nicho" },
];

const CADENCE_OPTIONS: Array<{
  mode: OutreachCadenceMode;
  title: string;
  subtitle: string;
  badge?: string;
}> = [
  {
    mode: "distribute_window",
    title: "Distribuir na janela",
    subtitle: "Dilui os envios na janela escolhida (±20%).",
    badge: "Recomendado",
  },
  {
    mode: "moderate",
    title: "Moderado",
    subtitle: "1 a 2,5 min entre envios.",
  },
  {
    mode: "conservative",
    title: "Conservador / Chip Novo",
    subtitle: "3 a 5 min entre envios.",
  },
];

function extractNiche(tags?: string | null): string {
  const tokens = String(tags || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const found = tokens.find((t) => t.toLowerCase().startsWith("prospeccao:"));
  return found ? found.slice("prospeccao:".length).replace(/_/g, " ") : "seu segmento";
}

function getWhatsappTagState(tags?: string | null): "active" | "inactive" | "unknown" {
  const lower = String(tags || "").toLowerCase();
  if (lower.includes("whatsapp:ativo")) return "active";
  if (lower.includes("whatsapp:inativo")) return "inactive";
  return "unknown";
}

function formatDisplayPhone(raw?: string | null): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "Sem telefone";
  const national = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (national.length === 11) {
    return `(${national.slice(0, 2)}) ${national.slice(2, 7)}-${national.slice(7)}`;
  }
  if (national.length === 10) {
    return `(${national.slice(0, 2)}) ${national.slice(2, 6)}-${national.slice(6)}`;
  }
  return raw || digits;
}

function parseHHMMToMinutes(hhmm: string, fallback: number): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatDurationHuman(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} seg`;
  const mins = seconds / 60;
  if (mins < 60) {
    const rounded = Math.round(mins * 10) / 10;
    return `${rounded.toLocaleString("pt-BR")} min`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = Math.round(mins % 60);
  return remMins > 0 ? `${hours}h ${remMins}min` : `${hours}h`;
}

function resolveGreetingForHour(hour: number): string {
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

function estimateSmartSchedule(params: {
  count: number;
  windowStart: string;
  windowEnd: string;
  cadenceMode: OutreachCadenceMode;
  dailyLimit: number;
  allowSaturdayMorning: boolean;
}) {
  const openMin = parseHHMMToMinutes(params.windowStart, 8 * 60 + 30);
  const closeMin = Math.max(openMin + 15, parseHHMMToMinutes(params.windowEnd, 18 * 60 + 30));
  const windowSec = (closeMin - openMin) * 60;
  const perDay = Math.max(1, Math.min(params.count, Math.max(1, params.dailyLimit)));

  let avgSeconds: number;
  if (params.cadenceMode === "moderate") {
    avgSeconds = 105; // média de 60..150s
  } else if (params.cadenceMode === "conservative") {
    avgSeconds = 240; // média de 180..300s
  } else {
    avgSeconds = perDay <= 1 ? 90 : Math.max(60, Math.floor(windowSec / perDay));
  }

  const now = new Date();
  const isWorkday = (d: Date) => {
    const wd = d.getDay();
    return (wd >= 1 && wd <= 5) || (params.allowSaturdayMorning && wd === 6);
  };

  const nextWindowStart = (from: Date): Date => {
    const mins = from.getHours() * 60 + from.getMinutes();
    const openH = Math.floor(openMin / 60);
    const openM = openMin % 60;
    if (isWorkday(from) && mins < openMin) {
      const same = new Date(from);
      same.setHours(openH, openM, 0, 0);
      return same;
    }
    for (let offset = 1; offset <= 7; offset++) {
      const probe = new Date(from.getTime() + offset * 86_400_000);
      if (isWorkday(probe)) {
        probe.setHours(openH, openM, 0, 0);
        return probe;
      }
    }
    const fallback = new Date(from.getTime() + 86_400_000);
    fallback.setHours(openH, openM, 0, 0);
    return fallback;
  };

  const nowMins = now.getHours() * 60 + now.getMinutes();
  const inWindowNow = isWorkday(now) && nowMins >= openMin && nowMins <= closeMin;
  const startDate = inWindowNow ? new Date(now) : nextWindowStart(now);

  let cursor = new Date(startDate);
  let sentInDay = 0;
  for (let i = 0; i < params.count; i++) {
    if (i > 0) {
      cursor = new Date(cursor.getTime() + avgSeconds * 1000);
    }
    const cMins = cursor.getHours() * 60 + cursor.getMinutes();
    if (!isWorkday(cursor) || cMins < openMin || cMins > closeMin || sentInDay >= params.dailyLimit) {
      cursor = nextWindowStart(cursor);
      sentInDay = 0;
    }
    sentInDay++;
  }

  const fmt = (d: Date) => {
    const sameDay =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();
    const timeStr = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    if (sameDay) return `hoje às ${timeStr}`;
    const dayStr = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    return `${dayStr} às ${timeStr}`;
  };

  return {
    avgIntervalLabel: formatDurationHuman(avgSeconds),
    startPreview: fmt(startDate),
    endPreview: fmt(cursor),
    validWindow: parseHHMMToMinutes(params.windowEnd, 0) > parseHHMMToMinutes(params.windowStart, 0),
  };
}

export function ProspectingOutreachModal({
  open,
  onOpenChange,
  leads,
  onEnqueued,
}: ProspectingOutreachModalProps) {
  const utils = trpc.useUtils();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [windowStart, setWindowStart] = useState("08:30");
  const [windowEnd, setWindowEnd] = useState("18:30");
  const [cadenceMode, setCadenceMode] = useState<OutreachCadenceMode>("distribute_window");
  const [dailyLimit, setDailyLimit] = useState(40);
  const [allowSaturdayMorning, setAllowSaturdayMorning] = useState(false);

  const [removedLeadIds, setRemovedLeadIds] = useState<string[]>([]);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [customMessagesByLeadId, setCustomMessagesByLeadId] = useState<Record<string, string>>({});
  const [selectedPhonesByLeadId, setSelectedPhonesByLeadId] = useState<Record<string, string>>({});
  const [localStatusByLead, setLocalStatusByLead] = useState<
    Record<string, "active" | "inactive">
  >({});

  // Ao abrir com um novo conjunto de leads, limpa remoções e seleciona o 1º item
  useEffect(() => {
    if (open) {
      setRemovedLeadIds([]);
      setEditingLeadId(null);
      setSelectedPhonesByLeadId({});
      setSelectedPreviewId(leads[0]?.crmClientId ?? null);
    }
  }, [open, leads]);

  const validateMutation = trpc.crm.prospecting.validateWhatsapp.useMutation({
    onSuccess: (data) => {
      const nextMap: Record<string, "active" | "inactive"> = { ...localStatusByLead };
      for (const lead of leads) {
        const raw = selectedPhonesByLeadId[lead.crmClientId] || lead.whatsapp || lead.phone || lead.secondaryPhone || "";
        const digits = raw.replace(/\D/g, "");
        const with55 =
          (digits.length === 10 || digits.length === 11) && !digits.startsWith("55")
            ? `55${digits}`
            : digits;
        const found = data.results[raw] || data.results[with55];
        if (found) {
          nextMap[lead.crmClientId] = found.hasWhatsapp ? "active" : "inactive";
        }
      }
      setLocalStatusByLead(nextMap);
      utils.crm.leads.list.invalidate();
      toast.success(
        `Validação concluída: ${data.activeCount} com WhatsApp ativo e ${data.inactiveCount} sem WhatsApp.`
      );
    },
    onError: (err) => {
      toast.error(err.message || "Não foi possível validar os números no WhatsApp.");
    },
  });

  const enqueueMutation = trpc.crm.prospecting.enqueueOutreach.useMutation({
    onSuccess: (data) => {
      utils.crm.prospecting.queueStatus.invalidate();
      utils.crm.prospecting.getSavedSearch.invalidate();
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      if (data.queuedCount > 0) {
        toast.success(
          `${data.queuedCount} disparo(s) agendado(s) na fila segura!${
            data.skippedCount > 0 ? ` (${data.skippedCount} ignorado(s))` : ""
          }`
        );
      } else {
        toast.info(
          "Nenhum lead elegível foi enfileirado (sem WhatsApp ativo ou já abordado nos últimos 30 dias)."
        );
      }
      onEnqueued?.();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao enfileirar campanha de abordagem.");
    },
  });

  const classifiedLeads = useMemo(() => {
    const removedSet = new Set(removedLeadIds);
    return leads
      .filter((l) => !removedSet.has(l.crmClientId))
      .map((lead) => {
        const primaryPhone = String(lead.whatsapp || lead.phone || "").trim();
        const secondaryPhone = String(lead.secondaryPhone || "").trim();
        const primaryDigits = primaryPhone.replace(/\D/g, "");
        const secondaryDigits = secondaryPhone.replace(/\D/g, "");
        const hasDistinctSecondary = Boolean(
          secondaryDigits.length >= 8 && secondaryDigits !== primaryDigits
        );
        const chosenPhone = selectedPhonesByLeadId[lead.crmClientId] || primaryPhone || secondaryPhone;
        const usingSecondaryPhone = Boolean(
          hasDistinctSecondary && selectedPhonesByLeadId[lead.crmClientId] === secondaryPhone
        );
        const override = localStatusByLead[lead.crmClientId] as
          | "active"
          | "inactive"
          | undefined;
        const state: "active" | "inactive" | "unknown" =
          override ?? (usingSecondaryPhone ? "unknown" : getWhatsappTagState(lead.tags));
        return {
          ...lead,
          primaryPhone,
          secondaryPhone,
          hasDistinctSecondary,
          activePhone: chosenPhone,
          usingSecondaryPhone,
          waState: state,
          nicheLabel: extractNiche(lead.tags),
          hasCustomMessage: Boolean(customMessagesByLeadId[lead.crmClientId]?.trim()),
        };
      });
  }, [leads, removedLeadIds, localStatusByLead, customMessagesByLeadId, selectedPhonesByLeadId]);

  const activeLeads = classifiedLeads.filter((l) => l.waState === "active");
  const unknownLeads = classifiedLeads.filter((l) => l.waState === "unknown");
  const inactiveLeads = classifiedLeads.filter((l) => l.waState === "inactive");
  const eligibleForEnqueue = classifiedLeads.filter((l) => l.waState !== "inactive");
  const leadsWithHistory = classifiedLeads.filter((l) => Boolean(l.hasConversationHistory));

  const previewLead =
    classifiedLeads.find((l) => l.crmClientId === selectedPreviewId) ||
    activeLeads[0] ||
    eligibleForEnqueue[0] ||
    classifiedLeads[0];

  const editingLead = editingLeadId
    ? classifiedLeads.find((l) => l.crmClientId === editingLeadId) ?? null
    : null;

  const activeEditorValue = editingLead
    ? customMessagesByLeadId[editingLead.crmClientId] ?? template
    : template;

  const handleEditorChange = (nextVal: string) => {
    if (editingLead) {
      setCustomMessagesByLeadId((prev) => ({
        ...prev,
        [editingLead.crmClientId]: nextVal,
      }));
    } else {
      setTemplate(nextVal);
    }
  };

  const handleInsertVariableAtCursor = (token: string) => {
    const el = textareaRef.current;
    const current = activeEditorValue;
    if (!el) {
      handleEditorChange(`${current}${current.endsWith(" ") || !current ? "" : " "}${token}`);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
    const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
    const inserted = `${needsLeadingSpace ? " " : ""}${token}${needsTrailingSpace ? " " : ""}`;
    const updated = `${before}${inserted}${after}`;
    handleEditorChange(updated);

    requestAnimationFrame(() => {
      el.focus();
      const caret = start + inserted.length;
      el.setSelectionRange(caret, caret);
    });
  };

  const livePreview = useMemo(() => {
    if (!previewLead) return template;
    const rawMsg =
      customMessagesByLeadId[previewLead.crmClientId]?.trim() || template;
    const startHour = Math.floor(parseHHMMToMinutes(windowStart, 8 * 60 + 30) / 60);
    return rawMsg
      .replace(/\{saudacao\}/gi, resolveGreetingForHour(startHour))
      .replace(/\{empresa\}/gi, previewLead.companyName || "Empresa Exemplo")
      .replace(/\{cidade\}/gi, resolveCandidateCity(previewLead))
      .replace(/\{nicho\}/gi, previewLead.nicheLabel || "seu segmento");
  }, [previewLead, template, customMessagesByLeadId, windowStart]);

  const scheduleSummary = useMemo(
    () =>
      estimateSmartSchedule({
        count: eligibleForEnqueue.length,
        windowStart,
        windowEnd,
        cadenceMode,
        dailyLimit,
        allowSaturdayMorning,
      }),
    [
      eligibleForEnqueue.length,
      windowStart,
      windowEnd,
      cadenceMode,
      dailyLimit,
      allowSaturdayMorning,
    ]
  );

  const handleRemoveLead = (crmClientId: string) => {
    setRemovedLeadIds((prev) => [...prev, crmClientId]);
    if (editingLeadId === crmClientId) setEditingLeadId(null);
    if (selectedPreviewId === crmClientId) {
      const next = classifiedLeads.find((l) => l.crmClientId !== crmClientId);
      setSelectedPreviewId(next?.crmClientId ?? null);
    }
  };

  const handleRemoveLeadsWithHistory = () => {
    const historyIds = new Set(leadsWithHistory.map((l) => l.crmClientId));
    if (historyIds.size === 0) return;
    setRemovedLeadIds((prev) => Array.from(new Set([...prev, ...historyIds])));
    if (editingLeadId && historyIds.has(editingLeadId)) setEditingLeadId(null);
    if (selectedPreviewId && historyIds.has(selectedPreviewId)) {
      const next = classifiedLeads.find((l) => !historyIds.has(l.crmClientId));
      setSelectedPreviewId(next?.crmClientId ?? null);
    }
  };

  const handleValidatePending = () => {
    const phones = unknownLeads
      .map((l) => l.activePhone || "")
      .filter((p) => p.replace(/\D/g, "").length >= 8);
    if (phones.length === 0) {
      toast.info("Todos os leads da lista já possuem status de WhatsApp verificado.");
      return;
    }
    validateMutation.mutate({
      phones,
      leadIds: unknownLeads.map((l) => l.crmClientId),
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (eligibleForEnqueue.length === 0) {
      toast.error("Nenhum destinatário restante possui WhatsApp ativo.");
      return;
    }
    if (template.trim().length < 5) {
      toast.error("Digite uma mensagem padrão com pelo menos 5 caracteres.");
      return;
    }
    if (!scheduleSummary.validWindow) {
      toast.error("O horário final da janela deve ser maior que o horário inicial.");
      return;
    }

    const eligibleIdSet = new Set(eligibleForEnqueue.map((l) => l.crmClientId));
    const cleanedCustom: Record<string, string> = {};
    for (const [leadId, msg] of Object.entries(customMessagesByLeadId)) {
      const trimmed = msg.trim();
      if (eligibleIdSet.has(leadId) && trimmed.length >= 5 && trimmed !== template.trim()) {
        cleanedCustom[leadId] = trimmed;
      }
    }

    const cleanedSelectedPhones: Record<string, string> = {};
    for (const [leadId, chosenPhone] of Object.entries(selectedPhonesByLeadId)) {
      const trimmed = chosenPhone.trim();
      if (eligibleIdSet.has(leadId) && trimmed.length >= 8) {
        cleanedSelectedPhones[leadId] = trimmed;
      }
    }

    enqueueMutation.mutate({
      leadIds: eligibleForEnqueue.map((l) => l.crmClientId),
      messageTemplate: template.trim(),
      dailyLimit: Math.min(100, Math.max(1, dailyLimit)),
      allowSaturdayMorning,
      windowStart,
      windowEnd,
      cadenceMode,
      customMessagesByLeadId: cleanedCustom,
      selectedPhonesByLeadId: cleanedSelectedPhones,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl !max-w-6xl w-[95vw] p-0 gap-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 shadow-2xl">
        <form onSubmit={handleSubmit} className="flex flex-col">
          {/* Cabeçalho Compacto e Alinhado */}
          <DialogHeader className="px-6 py-4 pr-12 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <DialogTitle className="flex items-center gap-2.5 text-base font-bold text-slate-900 dark:text-slate-100">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                Iniciar Abordagem Segura via WhatsApp
              </DialogTitle>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1 font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                  <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  {classifiedLeads.length} destinatário(s) •{" "}
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {activeLeads.length} WhatsApp Ativo
                  </span>
                </span>
                {unknownLeads.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={validateMutation.isPending}
                    onClick={handleValidatePending}
                    className="h-7 gap-1.5 rounded-full px-3 text-[11px] border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/70"
                  >
                    {validateMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    Validar {unknownLeads.length} pendente(s)
                  </Button>
                )}
              </div>
            </div>
          </DialogHeader>

          {leadsWithHistory.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-50/80 dark:bg-amber-950/30 px-6 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <History className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  {leadsWithHistory.length === 1
                    ? "1 contato selecionado já possui histórico de conversa anterior no WhatsApp."
                    : `${leadsWithHistory.length} contatos selecionados já possuem histórico de conversa anterior no WhatsApp.`}{" "}
                  Você pode prosseguir normalmente ou removê-los desta abordagem.
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleRemoveLeadsWithHistory}
                className="h-7 shrink-0 rounded-lg border-amber-400/60 dark:border-amber-700 bg-white/80 dark:bg-amber-950/50 px-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
              >
                Remover contatos com histórico
              </Button>
            </div>
          )}

          {/* Grid Horizontal em 3 Blocos Bem Proporcionados */}
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* COLUNA 1 — Destinatários (lg:col-span-3) */}
            <div className="lg:col-span-3 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800/80 px-4 py-2.5 bg-slate-100/60 dark:bg-slate-900/70">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Destinatários ({classifiedLeads.length})
                </h4>
                {inactiveLeads.length > 0 && (
                  <span className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                    {inactiveLeads.length} sem WA
                  </span>
                )}
              </div>

              <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {classifiedLeads.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    <Building2 className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                    Todos os contatos foram removidos.
                  </div>
                ) : (
                  classifiedLeads.map((lead) => {
                    const isSelected = previewLead?.crmClientId === lead.crmClientId;
                    const isEditing = editingLeadId === lead.crmClientId;
                    return (
                      <div
                        key={lead.crmClientId}
                        onClick={() => setSelectedPreviewId(lead.crmClientId)}
                        className={`px-3.5 py-2.5 transition cursor-pointer ${
                          isEditing
                            ? "bg-indigo-50/80 dark:bg-indigo-950/40 border-l-2 border-indigo-500"
                            : isSelected
                              ? "bg-blue-50/70 dark:bg-blue-950/30 border-l-2 border-blue-500"
                              : "hover:bg-white/80 dark:hover:bg-slate-800/40"
                        } ${lead.waState === "inactive" ? "opacity-60" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p
                              className="truncate text-xs font-bold text-slate-900 dark:text-slate-100"
                              title={lead.companyName}
                            >
                              {lead.companyName}
                            </p>
                            <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {formatDisplayPhone(lead.activePhone)}
                            </p>
                            {lead.hasDistinctSecondary && (
                              <div
                                className="inline-flex items-center gap-1 pt-0.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPhonesByLeadId((prev) => {
                                      const next = { ...prev };
                                      delete next[lead.crmClientId];
                                      return next;
                                    });
                                    setLocalStatusByLead((prev) => {
                                      const next = { ...prev };
                                      delete next[lead.crmClientId];
                                      return next;
                                    });
                                  }}
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                    !lead.usingSecondaryPhone
                                      ? "bg-blue-600 text-white"
                                      : "bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700"
                                  }`}
                                  title={`Usar 1º telefone: ${formatDisplayPhone(lead.primaryPhone)}`}
                                >
                                  1º Tel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPhonesByLeadId((prev) => ({
                                      ...prev,
                                      [lead.crmClientId]: lead.secondaryPhone,
                                    }));
                                    setLocalStatusByLead((prev) => {
                                      const next = { ...prev };
                                      delete next[lead.crmClientId];
                                      return next;
                                    });
                                  }}
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                    lead.usingSecondaryPhone
                                      ? "bg-indigo-600 text-white"
                                      : "bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700"
                                  }`}
                                  title={`Usar 2º telefone: ${formatDisplayPhone(lead.secondaryPhone)}`}
                                >
                                  2º Tel
                                </button>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {lead.waState === "active" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Ativo
                                </span>
                              )}
                              {lead.waState === "unknown" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-950/70 px-1.5 py-0.2 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                  <Clock className="h-2.5 w-2.5" /> Pendente
                                </span>
                              )}
                              {lead.waState === "inactive" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 dark:bg-rose-950/70 px-1.5 py-0.2 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                  <XCircle className="h-2.5 w-2.5" /> Sem WA
                                </span>
                              )}
                              {lead.hasCustomMessage && (
                                <span className="rounded-full bg-indigo-100 dark:bg-indigo-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                                  Custom
                                </span>
                              )}
                              {lead.hasConversationHistory && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                                  title={
                                    lead.lastConversationAt
                                      ? `Histórico de conversa no WhatsApp (última interação em ${formatHistoryDate(lead.lastConversationAt)})`
                                      : "Histórico de conversa no WhatsApp"
                                  }
                                >
                                  <History className="h-2.5 w-2.5" /> Histórico
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {lead.waState !== "inactive" && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedPreviewId(lead.crmClientId);
                                  setEditingLeadId(isEditing ? null : lead.crmClientId);
                                }}
                                title="Personalizar mensagem só para este cliente"
                                className={`rounded-lg p-1 transition ${
                                  isEditing || lead.hasCustomMessage
                                    ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                                    : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                                }`}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveLead(lead.crmClientId);
                              }}
                              title="Remover da fila"
                              className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950/70 dark:hover:text-rose-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* COLUNA 2 — Mensagem & Prévia Ao Vivo (lg:col-span-5) */}
            <div className="lg:col-span-5 flex flex-col gap-3.5 p-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800">
              <div className="space-y-2">
                {editingLead ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-200">
                    <span className="truncate">
                      Personalizando: <strong>{editingLead.companyName}</strong>
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {customMessagesByLeadId[editingLead.crmClientId] !== undefined && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomMessagesByLeadId((prev) => {
                              const copy = { ...prev };
                              delete copy[editingLead.crmClientId];
                              return copy;
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 dark:border-indigo-700 px-2 py-0.5 text-[11px] font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-900/60"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Padrão
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingLeadId(null)}
                        className="rounded-lg bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
                      >
                        Concluir
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Mensagem Padrão da Campanha
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {VARIABLE_CHIPS.map((chip) => (
                        <button
                          key={chip.token}
                          type="button"
                          onClick={() => handleInsertVariableAtCursor(chip.token)}
                          title={chip.label}
                          className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer transition"
                        >
                          + {chip.token}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  rows={4}
                  value={activeEditorValue}
                  onChange={(e) => handleEditorChange(e.target.value)}
                  placeholder="Escreva a mensagem inicial de prospecção..."
                  className="w-full resize-none rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* Box Prévia Ao Vivo */}
              <div className="flex-1 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">
                      Prévia para: {previewLead?.companyName || "Exemplo"}
                    </span>
                  </p>
                  {previewLead?.hasCustomMessage && (
                    <span className="shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                      Individual
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                  {livePreview}
                </p>
              </div>
            </div>

            {/* COLUNA 3 — Agendamento & Cadência (lg:col-span-4) */}
            <div className="lg:col-span-4 flex flex-col gap-3.5 p-5">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Agendamento &amp; Cadência
                </h4>
              </div>

              {/* Linha de Horários e Limite */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Das
                  </label>
                  <input
                    type="time"
                    value={windowStart}
                    onChange={(e) => setWindowStart(e.target.value)}
                    className="w-full min-w-[105px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Até
                  </label>
                  <input
                    type="time"
                    value={windowEnd}
                    onChange={(e) => setWindowEnd(e.target.value)}
                    className="w-full min-w-[105px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Limite/dia
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={dailyLimit}
                    onChange={(e) =>
                      setDailyLimit(Math.min(100, Math.max(1, Number(e.target.value) || 40)))
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Ritmo de Envio — 3 cards-linha horizontais compactos */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Ritmo de Envio
                </span>
                <div className="space-y-2">
                  {CADENCE_OPTIONS.map((opt) => {
                    const active = cadenceMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        onClick={() => setCadenceMode(opt.mode)}
                        className={`w-full flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          active
                            ? "border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 ring-1 ring-blue-500/35"
                            : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {opt.title}
                            </span>
                            {opt.badge && (
                              <span className="rounded-full bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.2 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {opt.subtitle}
                          </p>
                        </div>
                        <span
                          className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                            active
                              ? "border-blue-600 bg-blue-600 ring-2 ring-blue-200 dark:ring-blue-900"
                              : "border-slate-300 dark:border-slate-600"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSaturdayMorning}
                  onChange={(e) => setAllowSaturdayMorning(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                />
                Incluir sábados (08:30–12:00)
              </label>

              {/* Resumo Inteligente Compacto */}
              <div
                className={`mt-auto flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[11px] leading-snug ${
                  scheduleSummary.validWindow
                    ? "border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200"
                    : "border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200"
                }`}
              >
                {scheduleSummary.validWindow ? (
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <p>
                  {!scheduleSummary.validWindow ? (
                    "O término da janela precisa ser posterior ao início."
                  ) : eligibleForEnqueue.length === 0 ? (
                    "Nenhum destinatário elegível para envio."
                  ) : (
                    <>
                      <strong className="tabular-nums">{eligibleForEnqueue.length}</strong> envio(s)
                      entre <strong>{windowStart}</strong> e <strong>{windowEnd}</strong> (~
                      <strong>{scheduleSummary.avgIntervalLabel}</strong>). Início{" "}
                      <strong>{scheduleSummary.startPreview}</strong> • término{" "}
                      <strong>{scheduleSummary.endPreview}</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Rodapé Fixo Limpo */}
          <DialogFooter className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              Proteção anti-banimento ativa • Bloqueio de reenvio em 30 dias
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={enqueueMutation.isPending}
                className="rounded-xl border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={
                  enqueueMutation.isPending ||
                  eligibleForEnqueue.length === 0 ||
                  !scheduleSummary.validWindow
                }
                className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold gap-2"
              >
                {enqueueMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Agendando...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Iniciar Fila Segura ({eligibleForEnqueue.length})
                  </>
                )}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
