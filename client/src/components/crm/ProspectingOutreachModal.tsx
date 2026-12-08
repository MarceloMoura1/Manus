import React, { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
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

export interface OutreachLeadCandidate {
  crmClientId: string;
  companyName: string;
  phone?: string | null;
  whatsapp?: string | null;
  city?: string | null;
  tags?: string | null;
}

interface ProspectingOutreachModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leads: OutreachLeadCandidate[];
  onEnqueued?: () => void;
}

const DEFAULT_TEMPLATE =
  "{saudacao}! Tudo bem? Vi a {empresa} em {cidade} e gostaria de apresentar uma solução para otimizar a operação de {nicho}. Podemos conversar rapidamente?";

const VARIABLE_CHIPS = [
  { token: "{saudacao}", label: "Saudação automática" },
  { token: "{empresa}", label: "Nome da empresa" },
  { token: "{cidade}", label: "Cidade" },
  { token: "{nicho}", label: "Nicho" },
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

function resolveGreetingPreview(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

export function ProspectingOutreachModal({
  open,
  onOpenChange,
  leads,
  onEnqueued,
}: ProspectingOutreachModalProps) {
  const utils = trpc.useUtils();
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [minDelaySeconds, setMinDelaySeconds] = useState(60);
  const [maxDelaySeconds, setMaxDelaySeconds] = useState(150);
  const [dailyLimit, setDailyLimit] = useState(40);
  const [allowSaturdayMorning, setAllowSaturdayMorning] = useState(false);
  const [localStatusByLead, setLocalStatusByLead] = useState<
    Record<string, "active" | "inactive">
  >({});

  const validateMutation = trpc.crm.prospecting.validateWhatsapp.useMutation({
    onSuccess: (data) => {
      const nextMap: Record<string, "active" | "inactive"> = { ...localStatusByLead };
      for (const lead of leads) {
        const raw = lead.whatsapp || lead.phone || "";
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
    return leads.map((lead) => {
      const override = localStatusByLead[lead.crmClientId] as
        | "active"
        | "inactive"
        | undefined;
      const state: "active" | "inactive" | "unknown" =
        override ?? getWhatsappTagState(lead.tags);
      return { ...lead, waState: state };
    });
  }, [leads, localStatusByLead]);

  const activeLeads = classifiedLeads.filter((l) => l.waState === "active");
  const unknownLeads = classifiedLeads.filter((l) => l.waState === "unknown");
  const inactiveLeads = classifiedLeads.filter((l) => l.waState === "inactive");
  const eligibleForEnqueue = classifiedLeads.filter((l) => l.waState !== "inactive");

  const previewLead = activeLeads[0] || eligibleForEnqueue[0] || leads[0];
  const livePreview = useMemo(() => {
    if (!previewLead) return template;
    return template
      .replace(/\{saudacao\}/gi, resolveGreetingPreview())
      .replace(/\{empresa\}/gi, previewLead.companyName || "Empresa Exemplo")
      .replace(/\{cidade\}/gi, previewLead.city?.trim() || "sua região")
      .replace(/\{nicho\}/gi, extractNiche(previewLead.tags));
  }, [previewLead, template]);

  const handleValidatePending = () => {
    const phones = unknownLeads
      .map((l) => l.whatsapp || l.phone || "")
      .filter((p) => p.replace(/\D/g, "").length >= 8);
    if (phones.length === 0) {
      toast.info("Todos os leads selecionados já possuem status de WhatsApp verificado.");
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
      toast.error("Nenhum lead selecionado possui WhatsApp ativo.");
      return;
    }
    if (template.trim().length < 5) {
      toast.error("Digite uma mensagem com pelo menos 5 caracteres.");
      return;
    }
    enqueueMutation.mutate({
      leadIds: eligibleForEnqueue.map((l) => l.crmClientId),
      messageTemplate: template.trim(),
      minDelaySeconds: Math.max(45, minDelaySeconds),
      maxDelaySeconds: Math.max(Math.max(45, minDelaySeconds), maxDelaySeconds),
      dailyLimit: Math.min(100, Math.max(1, dailyLimit)),
      allowSaturdayMorning,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-2xl shadow-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-lg font-bold text-slate-900 dark:text-slate-100">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </span>
            Iniciar Abordagem Segura via WhatsApp
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 pt-2">
          {/* Alerta educativo anti-banimento */}
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold">Proteção Anti-Banimento &amp; Aquecimento de Chip Ativa</p>
              <p className="text-amber-800 dark:text-amber-300/90 leading-relaxed">
                Os disparos são escalonados automaticamente com intervalo aleatório em horário comercial (08:30–18:30, seg–sex), respeitam o limite diário da instância e bloqueiam reenvios para o mesmo telefone em 30 dias.
              </p>
            </div>
          </div>

          {/* Resumo dos leads selecionados */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {leads.length} lead(s) selecionado(s):
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {activeLeads.length} WhatsApp Ativo
                </span>
                {unknownLeads.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-950/70 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                    <Clock className="h-3 w-3" />
                    {unknownLeads.length} Não validado(s)
                  </span>
                )}
                {inactiveLeads.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 dark:bg-slate-800 px-2 py-0.5 font-medium text-slate-600 dark:text-slate-400">
                    <XCircle className="h-3 w-3" />
                    {inactiveLeads.length} Sem WhatsApp (ignorados)
                  </span>
                )}
              </div>

              {unknownLeads.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={validateMutation.isPending}
                  onClick={handleValidatePending}
                  className="h-7 gap-1.5 text-xs border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                >
                  {validateMutation.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3 text-emerald-500" />
                  )}
                  Validar {unknownLeads.length} agora
                </Button>
              )}
            </div>
          </div>

          {/* Template de mensagem + chips */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Mensagem de Abordagem
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {VARIABLE_CHIPS.map((chip) => (
                  <button
                    key={chip.token}
                    type="button"
                    onClick={() => setTemplate((prev) => `${prev}${prev.endsWith(" ") ? "" : " "}${chip.token}`)}
                    title={chip.label}
                    className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer transition"
                  >
                    + {chip.token}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={4}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              placeholder="Escreva a mensagem inicial de prospecção..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Prévia ao vivo */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-1.5">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <MessageSquare className="h-3.5 w-3.5 text-emerald-500" />
              Prévia da mensagem ({previewLead?.companyName || "Exemplo"})
            </p>
            <p className="whitespace-pre-wrap text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
              {livePreview}
            </p>
          </div>

          {/* Cadência e Limite Diário */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Intervalo mínimo (seg)
              </label>
              <input
                type="number"
                min={45}
                max={600}
                value={minDelaySeconds}
                onChange={(e) => setMinDelaySeconds(Math.max(45, Number(e.target.value) || 45))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Intervalo máximo (seg)
              </label>
              <input
                type="number"
                min={60}
                max={900}
                value={maxDelaySeconds}
                onChange={(e) => setMaxDelaySeconds(Math.max(60, Number(e.target.value) || 60))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Limite diário (máx. 100)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={dailyLimit}
                onChange={(e) =>
                  setDailyLimit(Math.min(100, Math.max(1, Number(e.target.value) || 40)))
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={allowSaturdayMorning}
              onChange={(e) => setAllowSaturdayMorning(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600"
            />
            Permitir disparos também aos sábados pela manhã (08:30–12:00)
          </label>

          <DialogFooter className="gap-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={enqueueMutation.isPending}
              className="border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={enqueueMutation.isPending || eligibleForEnqueue.length === 0}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold gap-2"
            >
              {enqueueMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Agendando Fila Segura...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  Iniciar Fila Segura ({eligibleForEnqueue.length})
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

