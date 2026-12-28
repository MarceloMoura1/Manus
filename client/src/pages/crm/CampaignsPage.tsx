import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { resolveApiUrl } from "@/lib/trpc-url";
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  Filter,
  Image as ImageIcon,
  Layers,
  Loader2,
  Megaphone,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Ticket,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";

type CampaignObjective = "reactivation" | "quote_rescue" | "custom_segment";
type CampaignSource = "clients" | "sales" | "funnel" | "tickets";
type CampaignPeriod = "all" | "yesterday" | "7d" | "15_30d" | "30d_plus" | "60d_plus" | "custom";
type CampaignStatus = "draft" | "scheduled" | "running" | "paused" | "completed" | "cancelled";
type CampaignScheduleMode = "now" | "scheduled";

interface CampaignFilterState {
  source: CampaignSource;
  period: CampaignPeriod;
  customStart: string;
  customEnd: string;
  search: string;
  stageId: number | null;
  status: string;
  productId: number | null;
  cooldownDays: number;
  excludeOptOut: boolean;
  selectedPhones?: string[] | null;
  allowWeekends?: boolean;
  ignoreBusinessWindow?: boolean;
}

interface AudienceContact {
  crmClientId: string | null;
  sourceRecordId: string;
  name: string;
  phone: string;
  phoneNormalized: string;
  source: CampaignSource;
  lastService: string;
  lastPurchaseDate: string | null;
  valueCents: number;
  stageOrStatus: string;
}

interface PreviewResponse {
  summary: {
    totalMatched: number;
    validCount: number;
    excludedOptOut: number;
    excludedNoPhone: number;
    excludedCooldown: number;
    excludedDuplicate: number;
  };
  page: number;
  pageSize: number;
  totalPages: number;
  items: AudienceContact[];
}

interface CampaignMetrics {
  totalRecipients: number;
  sent: number;
  failed: number;
  replied: number;
  skipped: number;
  pending: number;
}

interface CampaignItem {
  id: number;
  publicId: string;
  name: string;
  objective: CampaignObjective;
  status: CampaignStatus;
  source: CampaignSource;
  filter: CampaignFilterState;
  messageTemplate: string;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  mediaFileName: string | null;
  scheduleMode: CampaignScheduleMode;
  scheduledFor: string | null;
  windowStart: string;
  windowEnd: string;
  allowSaturday: boolean;
  allowWeekends?: boolean;
  ignoreBusinessWindow?: boolean;
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  dailyLimit: number;
  metrics: CampaignMetrics;
  createdAt: string;
  updatedAt: string;
}

interface CampaignRecipient {
  id: number;
  contactName: string;
  phoneNormalized: string;
  lastServiceLabel: string | null;
  lastPurchaseDate: string | null;
  renderedMessage: string;
  status: "pending" | "sending" | "sent" | "failed" | "replied" | "skipped" | "cancelled";
  scheduledFor: string | null;
  sentAt: string | null;
  repliedAt: string | null;
  lastError: string | null;
}

interface CampaignDetail extends CampaignItem {
  recipients: CampaignRecipient[];
}

interface FilterOptions {
  stages: Array<{ id: number; name: string; color: string }>;
  products: Array<{ id: number; name: string; category: string | null }>;
  ticketStatuses: Array<{ value: string; label: string }>;
  saleStatuses: Array<{ value: string; label: string }>;
  clientStatuses: Array<{ value: string; label: string }>;
}

const OBJECTIVES: Array<{
  id: CampaignObjective;
  title: string;
  subtitle: string;
  defaultSource: CampaignSource;
  defaultPeriod: CampaignPeriod;
  defaultTemplate: string;
}> = [
  {
    id: "reactivation",
    title: "Reativação / Oferta",
    subtitle: "Reative clientes que já compraram com uma condição especial ou novidade.",
    defaultSource: "sales",
    defaultPeriod: "30d_plus",
    defaultTemplate:
      "Olá {nome}! Tudo bem? Vimos que sua última compra ({ultimo_servico}) foi em {data_ultima_compra}. Preparamos uma oferta especial para você hoje — quer conferir?",
  },
  {
    id: "quote_rescue",
    title: "Resgate de Orçamento / Lead frio",
    subtitle: "Retome oportunidades paradas no Funil de Vendas e feche negócios em aberto.",
    defaultSource: "funnel",
    defaultPeriod: "15_30d",
    defaultTemplate:
      "Oi {nome}, tudo bem? Passando para saber se ainda faz sentido avançarmos com {ultimo_servico}. Posso atualizar a proposta ou tirar alguma dúvida?",
  },
  {
    id: "custom_segment",
    title: "Segmento livre",
    subtitle: "Escolha contatos da base de Clientes cadastrados, Vendas, Funil ou Tickets.",
    defaultSource: "clients",
    defaultPeriod: "all",
    defaultTemplate:
      "Olá {nome}! Tudo bem? Passando com uma novidade especial da nossa equipe para você. Qualquer dúvida, estamos à disposição por aqui!",
  },
];

const PERIOD_OPTIONS: Array<{ value: CampaignPeriod; label: string }> = [
  { value: "all", label: "Todo o período" },
  { value: "yesterday", label: "Ontem" },
  { value: "7d", label: "Últimos 7 dias" },
  { value: "15_30d", label: "15 a 30 dias" },
  { value: "30d_plus", label: "30+ dias" },
  { value: "60d_plus", label: "60+ dias" },
  { value: "custom", label: "Personalizado" },
];

const STATUS_META: Record<CampaignStatus, { label: string; className: string }> = {
  draft: {
    label: "Rascunho",
    className: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  },
  scheduled: {
    label: "Agendada",
    className: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30",
  },
  running: {
    label: "Em disparo",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  },
  paused: {
    label: "Pausada",
    className: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  },
  completed: {
    label: "Concluída",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30",
  },
  cancelled: {
    label: "Cancelada",
    className: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30",
  },
};

const SOURCE_LABELS: Record<CampaignSource, string> = {
  clients: "Clientes cadastrados",
  sales: "Vendas / Pedidos",
  funnel: "Funil de Vendas",
  tickets: "Tickets",
};

const RECIPIENT_STATUS_META: Record<
  CampaignRecipient["status"],
  { label: string; className: string }
> = {
  pending: {
    label: "Pendente",
    className: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
  sending: {
    label: "Enviando",
    className: "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  },
  sent: {
    label: "Enviado",
    className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  replied: {
    label: "Respondeu",
    className: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  },
  failed: {
    label: "Falha",
    className: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  },
  skipped: {
    label: "Ignorado",
    className: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  },
  cancelled: {
    label: "Cancelado",
    className: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
  },
};

export interface CampaignPreviewCardModel {
  rawTemplate: string;
  resolvedExampleText: string;
  sampleLabel: string;
  isIllustrativeSample: boolean;
  hasImage: boolean;
  mediaUrl: string | null;
  mediaFileName: string | null;
  mediaMimeType: string | null;
  detectedVariables: string[];
}

export function buildCampaignPreviewCardModel(input: {
  messageTemplate: string;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  mediaFileName?: string | null;
  sampleContact?: Pick<AudienceContact, "name" | "lastService" | "lastPurchaseDate"> | null;
}): CampaignPreviewCardModel {
  const rawTemplate = String(input.messageTemplate || "").trim();
  const hasRealSample = Boolean(input.sampleContact?.name?.trim());
  const sampleForRender: AudienceContact | null = hasRealSample
    ? {
        crmClientId: null,
        sourceRecordId: "sample",
        name: input.sampleContact!.name,
        phone: "",
        phoneNormalized: "",
        source: "clients",
        lastService: input.sampleContact!.lastService || "Pedido / Serviço recente",
        lastPurchaseDate: input.sampleContact!.lastPurchaseDate || "12/11/2026",
        valueCents: 0,
        stageOrStatus: "ativo",
      }
    : null;

  const resolvedExampleText = rawTemplate
    ? renderClientPreviewMessage(rawTemplate, sampleForRender)
    : "Nenhuma mensagem escrita ainda.";

  const detectedVariables = Array.from(
    new Set(
      (rawTemplate.match(/\{\s*(?:nome|ultimo_servico|data_ultima_compra)\s*\}/gi) || []).map((v) =>
        v.replace(/\s+/g, "").toLowerCase()
      )
    )
  );

  const cleanMediaUrl = input.mediaUrl && input.mediaUrl.trim() ? input.mediaUrl.trim() : null;

  return {
    rawTemplate,
    resolvedExampleText,
    sampleLabel: hasRealSample
      ? input.sampleContact!.name
      : "Maria Silva (exemplo ilustrativo)",
    isIllustrativeSample: !hasRealSample,
    hasImage: Boolean(cleanMediaUrl),
    mediaUrl: cleanMediaUrl,
    mediaFileName: input.mediaFileName?.trim() || null,
    mediaMimeType: input.mediaMimeType?.trim() || null,
    detectedVariables,
  };
}

function CampaignMessagePreviewPanel({
  model,
  onEditMessage,
}: {
  model: CampaignPreviewCardModel;
  onEditMessage?: () => void;
}) {
  return (
    <div className="space-y-4">
      {/* Card 1: Exemplo pronto estilo WhatsApp */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <MessageSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Exemplo de mensagem pronta (WhatsApp)
          </div>
          <span
            className={`truncate rounded-full px-2 py-0.5 text-[11px] font-medium ${
              model.isIllustrativeSample
                ? "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            }`}
          >
            {model.sampleLabel}
          </span>
        </div>

        <div className="bg-[#efeae2] p-4 dark:bg-[#0b141a]">
          <div className="ml-auto max-w-[95%] overflow-hidden rounded-2xl rounded-tr-sm bg-[#d9fdd3] p-2.5 text-slate-900 shadow-sm dark:bg-[#005c4b] dark:text-slate-50">
            {model.hasImage && model.mediaUrl && (
              <div className="mb-2.5 overflow-hidden rounded-xl bg-black/5 dark:bg-black/20">
                <img
                  src={model.mediaUrl}
                  alt={model.mediaFileName || "Imagem da campanha"}
                  className="max-h-64 w-full object-cover"
                />
              </div>
            )}
            <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
              {model.resolvedExampleText}
            </p>
            <div className="mt-1.5 flex items-center justify-end gap-1 text-[10px] opacity-75">
              <span>14:32</span>
              <CheckCheck className="h-3.5 w-3.5 text-sky-500" />
            </div>
          </div>
        </div>
      </div>

      {/* Card 2: Mensagem completa escrita + Mídia anexada */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Mensagem configurada & Mídia
          </div>
          {onEditMessage && (
            <button
              type="button"
              onClick={onEditMessage}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-blue-600 transition hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"
            >
              <Edit3 className="h-3 w-3" />
              Editar
            </button>
          )}
        </div>

        <div className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap break-words dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200">
          {model.rawTemplate || "Nenhuma mensagem preenchida."}
        </div>

        {model.detectedVariables.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Variáveis usadas:</span>
            {model.detectedVariables.map((v) => (
              <span
                key={v}
                className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
              >
                {v}
              </span>
            ))}
          </div>
        )}

        <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          {model.hasImage && model.mediaUrl ? (
            <div className="flex items-center gap-3">
              <img
                src={model.mediaUrl}
                alt={model.mediaFileName || "Miniatura da mídia"}
                className="h-14 w-14 shrink-0 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2 py-0.5 text-[10px] font-semibold text-purple-700 dark:bg-purple-500/15 dark:text-purple-300">
                    <ImageIcon className="h-3 w-3" />
                    Imagem anexada
                  </span>
                  {model.mediaMimeType && (
                    <span className="text-[11px] text-slate-400">{model.mediaMimeType}</span>
                  )}
                </div>
                <div className="mt-1 truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                  {model.mediaFileName || "Imagem da campanha"}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ImageIcon className="h-3.5 w-3.5 opacity-60" />
              <span>Somente texto (nenhuma imagem anexada)</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function toggleSelectedPhone(current: string[], phone: string): string[] {
  return current.includes(phone)
    ? current.filter((p) => p !== phone)
    : [...current, phone];
}

export function selectAllVisiblePhones(current: string[], visiblePhones: string[]): string[] {
  const next = new Set(current);
  for (const phone of visiblePhones) {
    if (phone) next.add(phone);
  }
  return Array.from(next);
}

export function clearSelectedPhones(): string[] {
  return [];
}

/** Converte ISO UTC do servidor para o valor local esperado por <input type="datetime-local">. */
export function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function datetimeLocalToIso(localVal: string | null | undefined): string | null {
  if (!localVal || !localVal.trim()) return null;
  const d = new Date(localVal);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

const WIZARD_STEPS = [
  { num: 1, label: "Objetivo" },
  { num: 2, label: "Público & Filtros" },
  { num: 3, label: "Mensagem & Mídia" },
  { num: 4, label: "Agendamento & Cadência" },
  { num: 5, label: "Resumo & Acompanhamento" },
] as const;

export function renderClientPreviewMessage(
  template: string,
  sample?: AudienceContact | null
): string {
  const firstName = sample?.name?.trim().split(/\s+/)[0] || "Maria";
  const ultimoServico = sample?.lastService || "Pedido / Serviço recente";
  const dataUltimaCompra = sample?.lastPurchaseDate || "12/11/2026";
  return template
    .replace(/\{\s*nome\s*\}/gi, firstName)
    .replace(/\{\s*ultimo_servico\s*\}/gi, ultimoServico)
    .replace(/\{\s*data_ultima_compra\s*\}/gi, dataUltimaCompra);
}

function formatDateTimePtBr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMoneyBrl(cents: number): string {
  return (Number(cents || 0) / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resolvedUrl = resolveApiUrl(url);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  const res = await fetch(resolvedUrl, {
    ...init,
    credentials: "include",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Erro HTTP ${res.status}`);
  }
  return data as T;
}

export function CampaignsPage({ whatsappConnected }: { whatsappConnected: boolean }) {
  const [viewMode, setViewMode] = useState<"list" | "wizard" | "detail">("list");
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [options, setOptions] = useState<FilterOptions>({
    stages: [],
    products: [],
    ticketStatuses: [
      { value: "all", label: "Todos os status" },
      { value: "open", label: "Aberto" },
      { value: "in_progress", label: "Em andamento" },
      { value: "waiting", label: "Aguardando" },
      { value: "closed", label: "Encerrado" },
    ],
    saleStatuses: [
      { value: "all", label: "Vendas ativas / concluídas" },
      { value: "completed", label: "Concluída" },
      { value: "active", label: "Ativa / Confirmada" },
      { value: "negotiation", label: "Em negociação / Orçamento" },
      { value: "approved", label: "Aprovada" },
    ],
    clientStatuses: [
      { value: "all", label: "Todos os clientes" },
      { value: "ativo", label: "Ativo" },
      { value: "lead", label: "Lead" },
      { value: "inativo", label: "Inativo" },
    ],
  });

  // Estado do formulário do wizard (5 passos)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("Campanha de Reativação");
  const [objective, setObjective] = useState<CampaignObjective>("reactivation");
  const [filter, setFilter] = useState<CampaignFilterState>({
    source: "clients",
    period: "all",
    customStart: "",
    customEnd: "",
    search: "",
    stageId: null,
    status: "all",
    productId: null,
    cooldownDays: 15,
    excludeOptOut: true,
  });
  const [selectedPhones, setSelectedPhones] = useState<string[]>([]);
  const [hasCustomizedSelection, setHasCustomizedSelection] = useState(false);
  const [messageTemplate, setMessageTemplate] = useState(OBJECTIVES[0].defaultTemplate);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaMimeType, setMediaMimeType] = useState<string | null>(null);
  const [mediaFileName, setMediaFileName] = useState<string | null>(null);
  const [scheduleMode, setScheduleMode] = useState<CampaignScheduleMode>("scheduled");
  const [scheduledFor, setScheduledFor] = useState("");
  const [windowStart, setWindowStart] = useState("08:30");
  const [windowEnd, setWindowEnd] = useState("18:30");
  const [allowWeekends, setAllowWeekends] = useState(true);
  const [ignoreBusinessWindow, setIgnoreBusinessWindow] = useState(false);
  const [minIntervalSeconds, setMinIntervalSeconds] = useState(45);
  const [maxIntervalSeconds, setMaxIntervalSeconds] = useState(90);
  const [dailyLimit, setDailyLimit] = useState(100);

  // Prévia de público
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Detalhe / acompanhamento
  const [activeDetail, setActiveDetail] = useState<CampaignDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadCampaigns = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await apiJson<{ items: CampaignItem[] }>("/api/campaigns");
      setCampaigns(res.items || []);
    } catch (err: any) {
      toast.error(err?.message || "Erro ao carregar campanhas.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadOptions = useCallback(async () => {
    try {
      const res = await apiJson<FilterOptions>("/api/campaigns/options");
      setOptions((prev) => ({
        ...prev,
        ...res,
        clientStatuses: res.clientStatuses?.length ? res.clientStatuses : prev.clientStatuses,
      }));
    } catch {
      // mantém fallbacks locais
    }
  }, []);

  useEffect(() => {
    loadCampaigns();
    loadOptions();
  }, [loadCampaigns, loadOptions]);

  const runPreview = useCallback(
    async (pageToLoad = 1) => {
      setLoadingPreview(true);
      try {
        const res = await apiJson<PreviewResponse>("/api/campaigns/preview", {
          method: "POST",
          body: JSON.stringify({
            source: filter.source,
            period: filter.period,
            customStart: filter.period === "custom" ? filter.customStart || null : null,
            customEnd: filter.period === "custom" ? filter.customEnd || null : null,
            search: filter.search.trim() || null,
            stageId: filter.source === "funnel" ? filter.stageId : null,
            status: filter.status || "all",
            productId: filter.source === "sales" ? filter.productId : null,
            cooldownDays: filter.cooldownDays,
            excludeOptOut: filter.excludeOptOut,
            page: pageToLoad,
            pageSize: 15,
          }),
        });
        setPreview(res);
        setPreviewPage(res.page);
        if (!hasCustomizedSelection && pageToLoad === 1) {
          setSelectedPhones(res.items.map((c) => c.phoneNormalized));
        }
      } catch (err: any) {
        toast.error(err?.message || "Erro ao calcular prévia do público.");
      } finally {
        setLoadingPreview(false);
      }
    },
    [filter, hasCustomizedSelection]
  );

  useEffect(() => {
    if (viewMode === "wizard" && (step === 2 || step === 5)) {
      const timer = setTimeout(() => {
        runPreview(1);
      }, 220);
      return () => clearTimeout(timer);
    }
  }, [viewMode, step, filter, runPreview]);

  const startNewCampaign = () => {
    setEditingId(null);
    setActiveDetail(null);
    setName("Campanha de Reativação");
    setObjective("reactivation");
    setFilter({
      source: "clients",
      period: "all",
      customStart: "",
      customEnd: "",
      search: "",
      stageId: null,
      status: "all",
      productId: null,
      cooldownDays: 15,
      excludeOptOut: true,
    });
    setSelectedPhones([]);
    setHasCustomizedSelection(false);
    setMessageTemplate(OBJECTIVES[0].defaultTemplate);
    setMediaUrl(null);
    setMediaMimeType(null);
    setMediaFileName(null);
    setScheduleMode("scheduled");
    setScheduledFor("");
    setWindowStart("08:30");
    setWindowEnd("18:30");
    setAllowWeekends(true);
    setIgnoreBusinessWindow(false);
    setMinIntervalSeconds(45);
    setMaxIntervalSeconds(90);
    setDailyLimit(100);
    setPreview(null);
    setStep(1);
    setViewMode("wizard");
  };

  const openEditCampaign = async (item: CampaignItem, initialStep: 1 | 2 | 3 | 4 | 5 = 1) => {
    setEditingId(item.publicId);
    setName(item.name);
    setObjective(item.objective);
    setFilter({
      source: item.filter?.source || item.source || "clients",
      period: item.filter?.period || "all",
      customStart: item.filter?.customStart || "",
      customEnd: item.filter?.customEnd || "",
      search: item.filter?.search || "",
      stageId: item.filter?.stageId ?? null,
      status: item.filter?.status || "all",
      productId: item.filter?.productId ?? null,
      cooldownDays: item.filter?.cooldownDays ?? 15,
      excludeOptOut: item.filter?.excludeOptOut ?? true,
    });
    if (Array.isArray(item.filter?.selectedPhones)) {
      setSelectedPhones(item.filter.selectedPhones);
      setHasCustomizedSelection(true);
    } else {
      setSelectedPhones([]);
      setHasCustomizedSelection(false);
    }
    setMessageTemplate(item.messageTemplate);
    setMediaUrl(item.mediaUrl);
    setMediaMimeType(item.mediaMimeType);
    setMediaFileName(item.mediaFileName);
    setScheduleMode(item.scheduleMode);
    setScheduledFor(isoToDatetimeLocal(item.scheduledFor));
    setWindowStart(item.windowStart);
    setWindowEnd(item.windowEnd);
    setAllowWeekends(item.allowWeekends ?? item.filter?.allowWeekends ?? item.allowSaturday ?? true);
    setIgnoreBusinessWindow(Boolean(item.ignoreBusinessWindow ?? item.filter?.ignoreBusinessWindow));
    setMinIntervalSeconds(item.minIntervalSeconds);
    setMaxIntervalSeconds(item.maxIntervalSeconds);
    setDailyLimit(item.dailyLimit);
    setStep(initialStep);
    setViewMode("wizard");
    // Carrega o detalhe completo (destinatários + métricas atualizadas) para o painel de acompanhamento do Passo 5
    apiJson<CampaignDetail>(`/api/campaigns/${encodeURIComponent(item.publicId)}`)
      .then((detail) => setActiveDetail(detail))
      .catch(() => {});
  };

  const openCampaignDetail = async (publicId: string) => {
    try {
      const detail = await apiJson<CampaignDetail>(`/api/campaigns/${encodeURIComponent(publicId)}`);
      setActiveDetail(detail);
      setViewMode("detail");
    } catch (err: any) {
      toast.error(err?.message || "Erro ao carregar detalhes da campanha.");
    }
  };

  useEffect(() => {
    let targetCampaignId: string | null = null;
    try {
      targetCampaignId =
        sessionStorage.getItem("MEGADESK_CAMPAIGN_OPEN_ID") ||
        new URLSearchParams(window.location.search).get("campaignId");
      if (sessionStorage.getItem("MEGADESK_CAMPAIGN_OPEN_ID")) {
        sessionStorage.removeItem("MEGADESK_CAMPAIGN_OPEN_ID");
      }
    } catch {
      targetCampaignId = null;
    }
    if (targetCampaignId) {
      void openCampaignDetail(targetCampaignId);
    }
  }, []);

  const handleSelectObjective = (objId: CampaignObjective) => {
    const preset = OBJECTIVES.find((o) => o.id === objId);
    setObjective(objId);
    if (!editingId && preset) {
      setFilter((prev) => ({
        ...prev,
        source: preset.defaultSource,
        period: preset.defaultPeriod,
        search: "",
        stageId: null,
        productId: null,
        status: "all",
      }));
      setSelectedPhones([]);
      setHasCustomizedSelection(false);
      setMessageTemplate(preset.defaultTemplate);
    }
  };

  const handleResetFilters = (targetSource?: CampaignSource) => {
    setFilter((prev) => ({
      ...prev,
      source: targetSource ?? prev.source,
      period: "all",
      customStart: "",
      customEnd: "",
      search: "",
      stageId: null,
      productId: null,
      status: "all",
      cooldownDays: 0,
      excludeOptOut: true,
    }));
    setHasCustomizedSelection(false);
    setSelectedPhones([]);
  };

  const handleToggleContact = (phoneNormalized: string) => {
    setHasCustomizedSelection(true);
    setSelectedPhones((prev) => toggleSelectedPhone(prev, phoneNormalized));
  };

  const handleSelectAllVisible = () => {
    if (!preview?.items?.length) return;
    setHasCustomizedSelection(true);
    setSelectedPhones((prev) =>
      selectAllVisiblePhones(
        prev,
        preview.items.map((c) => c.phoneNormalized)
      )
    );
  };

  const handleClearSelection = () => {
    setHasCustomizedSelection(true);
    setSelectedPhones(clearSelectedPhones());
  };

  const insertVariable = (variable: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessageTemplate((prev) => `${prev}${prev.endsWith(" ") || !prev ? "" : " "}${variable}`);
      return;
    }
    const start = el.selectionStart ?? messageTemplate.length;
    const end = el.selectionEnd ?? messageTemplate.length;
    const next = `${messageTemplate.slice(0, start)}${variable}${messageTemplate.slice(end)}`;
    setMessageTemplate(next);
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + variable.length, start + variable.length);
    }, 0);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Envie apenas imagens (PNG, JPG ou WEBP).");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error("A imagem deve ter no máximo 3 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setMediaUrl(reader.result);
        setMediaMimeType(file.type);
        setMediaFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCampaign = async (launch: boolean) => {
    if (!name.trim() || name.trim().length < 2) {
      toast.error("Informe um nome para a campanha.");
      setStep(1);
      return;
    }
    if (!messageTemplate.trim() || messageTemplate.trim().length < 5) {
      toast.error("Escreva o texto da mensagem da campanha.");
      setStep(3);
      return;
    }
    if (launch && selectedPhones.length === 0) {
      toast.error("Selecione ao menos 1 contato no Passo 2 para iniciar ou agendar a campanha.");
      setStep(2);
      return;
    }
    if (launch && scheduleMode === "scheduled" && !scheduledFor) {
      toast.error("Escolha a data e hora do agendamento ou selecione 'Enviar agora'.");
      setStep(4);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        objective,
        filter: {
          source: filter.source,
          period: filter.period,
          customStart: filter.period === "custom" ? filter.customStart || null : null,
          customEnd: filter.period === "custom" ? filter.customEnd || null : null,
          search: filter.search.trim() || null,
          stageId: filter.source === "funnel" ? filter.stageId : null,
          status: filter.status || "all",
          productId: filter.source === "sales" ? filter.productId : null,
          cooldownDays: filter.cooldownDays,
          excludeOptOut: filter.excludeOptOut,
          selectedPhones,
          allowWeekends,
          ignoreBusinessWindow,
        },
        messageTemplate: messageTemplate.trim(),
        mediaUrl,
        mediaMimeType,
        mediaFileName,
        scheduleMode,
        scheduledFor: scheduleMode === "scheduled" ? datetimeLocalToIso(scheduledFor) : null,
        windowStart,
        windowEnd,
        allowSaturday: allowWeekends,
        allowWeekends,
        ignoreBusinessWindow,
        minIntervalSeconds,
        maxIntervalSeconds: Math.max(minIntervalSeconds, maxIntervalSeconds),
        dailyLimit,
        launch,
      };

      const saved = editingId
        ? await apiJson<CampaignDetail>(`/api/campaigns/${encodeURIComponent(editingId)}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          })
        : await apiJson<CampaignDetail>("/api/campaigns", {
            method: "POST",
            body: JSON.stringify(payload),
          });

      toast.success(
        launch
          ? saved.status === "running"
            ? "Campanha iniciada na fila segura!"
            : "Campanha agendada com sucesso!"
          : "Rascunho de campanha salvo!"
      );
      setActiveDetail(saved);
      setEditingId(saved.publicId);
      await loadCampaigns();
      setViewMode("detail");
    } catch (err: any) {
      toast.error(err?.message || "Erro ao salvar campanha.");
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePauseResume = async (item: CampaignItem) => {
    const action = item.status === "running" || item.status === "scheduled" ? "pause" : "resume";
    setTogglingId(item.publicId);
    try {
      const updated = await apiJson<CampaignDetail>(
        `/api/campaigns/${encodeURIComponent(item.publicId)}/${action}`,
        { method: "POST" }
      );
      toast.success(action === "pause" ? "Campanha pausada com segurança." : "Campanha retomada na fila segura.");
      if (activeDetail?.publicId === updated.publicId) {
        setActiveDetail(updated);
      }
      await loadCampaigns();
    } catch (err: any) {
      toast.error(err?.message || "Não foi possível atualizar o status da campanha.");
    } finally {
      setTogglingId(null);
    }
  };

  const kpis = useMemo(() => {
    return campaigns.reduce(
      (acc, c) => {
        if (c.status === "running" || c.status === "scheduled") acc.active += 1;
        acc.sent += c.metrics.sent;
        acc.replied += c.metrics.replied;
        acc.failed += c.metrics.failed;
        return acc;
      },
      { active: 0, sent: 0, replied: 0, failed: 0 }
    );
  }, [campaigns]);

  const selectedPhoneSet = useMemo(() => new Set(selectedPhones), [selectedPhones]);
  const selectedCount = selectedPhones.length;
  const visiblePhones = useMemo(
    () => (preview?.items ?? []).map((c) => c.phoneNormalized),
    [preview]
  );
  const allVisibleSelected =
    visiblePhones.length > 0 && visiblePhones.every((p) => selectedPhoneSet.has(p));

  const sampleContact = useMemo(() => {
    const items = preview?.items ?? [];
    return items.find((c) => selectedPhoneSet.has(c.phoneNormalized)) ?? items[0] ?? null;
  }, [preview, selectedPhoneSet]);
  const whatsappPreviewText = useMemo(
    () => renderClientPreviewMessage(messageTemplate, sampleContact),
    [messageTemplate, sampleContact]
  );

  const wizardPreviewModel = useMemo(
    () =>
      buildCampaignPreviewCardModel({
        messageTemplate,
        mediaUrl,
        mediaMimeType,
        mediaFileName,
        sampleContact,
      }),
    [messageTemplate, mediaUrl, mediaMimeType, mediaFileName, sampleContact]
  );

  const detailPreviewModel = useMemo(() => {
    if (!activeDetail) return null;
    const firstRec = activeDetail.recipients?.[0];
    return buildCampaignPreviewCardModel({
      messageTemplate: activeDetail.messageTemplate,
      mediaUrl: activeDetail.mediaUrl,
      mediaMimeType: activeDetail.mediaMimeType,
      mediaFileName: activeDetail.mediaFileName,
      sampleContact: firstRec
        ? {
            name: firstRec.contactName,
            lastService: firstRec.lastServiceLabel || "Pedido / Serviço recente",
            lastPurchaseDate: firstRec.lastPurchaseDate,
          }
        : null,
    });
  }, [activeDetail]);

  return (
    <div className="space-y-6 pb-8">
      {/* Cabeçalho principal */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
            <Megaphone className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Campanhas CRM
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Cadência Segura
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Segmente contatos de Vendas, Funil e Tickets com envio escalonado, mídia e travas de opt-out/cooldown.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {viewMode !== "list" && (
            <button
              type="button"
              onClick={() => {
                setViewMode("list");
                loadCampaigns();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ChevronLeft className="h-4 w-4" />
              Minhas Campanhas
            </button>
          )}
          <button
            type="button"
            onClick={startNewCampaign}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Nova Campanha
          </button>
        </div>
      </div>

      {!whatsappConnected && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <strong>WhatsApp desconectado:</strong> você pode montar, pré-visualizar e salvar rascunhos normalmente. Para iniciar o disparo efetivo na fila segura, conecte seu WhatsApp em Configurações.
          </div>
        </div>
      )}

      {/* ==================== MODO LISTA ==================== */}
      {viewMode === "list" && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ativas / Agendadas</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">{kpis.active}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Mensagens enviadas</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">{kpis.sent}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Respostas</div>
              <div className="mt-1 text-2xl font-bold text-blue-600 dark:text-blue-400">{kpis.replied}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Falhas</div>
              <div className="mt-1 text-2xl font-bold text-rose-600 dark:text-rose-400">{kpis.failed}</div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Campanhas Criadas ({campaigns.length})
              </h2>
              <button
                type="button"
                onClick={loadCampaigns}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} />
                Atualizar
              </button>
            </div>

            {loadingList ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Carregando campanhas...
              </div>
            ) : campaigns.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <Megaphone className="h-6 w-6" />
                </div>
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                  Nenhuma campanha criada ainda
                </h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  Crie sua primeira campanha em 5 passos simples usando clientes de Vendas, Funil de Vendas ou Tickets.
                </p>
                <button
                  type="button"
                  onClick={startNewCampaign}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-4 w-4" />
                  Criar primeira campanha
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {campaigns.map((item) => {
                  const statusMeta = STATUS_META[item.status] || STATUS_META.draft;
                  const canPause = item.status === "running" || item.status === "scheduled";
                  const canResume = item.status === "paused" || item.status === "draft";
                  return (
                    <div
                      key={item.publicId}
                      className="flex flex-col gap-4 px-5 py-4 transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40 lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {item.name}
                          </span>
                          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.className}`}>
                            {statusMeta.label}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {SOURCE_LABELS[item.source]}
                          </span>
                          {item.mediaUrl && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-700 dark:bg-purple-500/15 dark:text-purple-300">
                              <ImageIcon className="h-3 w-3" />
                              Com imagem
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span>Janela: {item.ignoreBusinessWindow ? "Livre (24h)" : `${item.windowStart}–${item.windowEnd}`}</span>
                          <span>Cadência: {item.minIntervalSeconds}s–{item.maxIntervalSeconds}s</span>
                          {item.scheduledFor && (item.status === "scheduled" || item.status === "running") && (
                            <span className="font-medium text-blue-600 dark:text-blue-400">
                              Previsto: {formatDateTimePtBr(item.scheduledFor)}
                            </span>
                          )}
                          <span>Criada em {formatDateTimePtBr(item.createdAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <div className="grid grid-cols-4 gap-3 text-center text-xs">
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white">{item.metrics.totalRecipients}</div>
                            <div className="text-[11px] text-slate-500">Total</div>
                          </div>
                          <div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">{item.metrics.sent}</div>
                            <div className="text-[11px] text-slate-500">Enviados</div>
                          </div>
                          <div>
                            <div className="font-bold text-blue-600 dark:text-blue-400">{item.metrics.replied}</div>
                            <div className="text-[11px] text-slate-500">Respostas</div>
                          </div>
                          <div>
                            <div className="font-bold text-rose-600 dark:text-rose-400">{item.metrics.failed}</div>
                            <div className="text-[11px] text-slate-500">Falhas</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCampaignDetail(item.publicId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Acompanhar
                          </button>
                          {item.status !== "completed" && item.status !== "cancelled" && (
                            <button
                              type="button"
                              onClick={() => openEditCampaign(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Editar
                            </button>
                          )}
                          {(canPause || canResume) && (
                            <button
                              type="button"
                              disabled={togglingId === item.publicId}
                              onClick={() => handleTogglePauseResume(item)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white transition ${
                                canPause
                                  ? "bg-amber-600 hover:bg-amber-700"
                                  : "bg-emerald-600 hover:bg-emerald-700"
                              }`}
                            >
                              {togglingId === item.publicId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : canPause ? (
                                <Pause className="h-3.5 w-3.5" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                              {canPause ? "Pausar" : "Retomar"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== MODO WIZARD (5 PASSOS) ==================== */}
      {viewMode === "wizard" && (
        <div className="space-y-5">
          {/* Stepper */}
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-5">
            {WIZARD_STEPS.map((s) => {
              const active = step === s.num;
              const completed = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => setStep(s.num)}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition ${
                    active
                      ? "bg-blue-600 text-white shadow-sm"
                      : completed
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-slate-50 text-slate-600 hover:bg-slate-100 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                      active
                        ? "bg-white/20 text-white"
                        : completed
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {completed ? <Check className="h-3 w-3" /> : s.num}
                  </span>
                  <span className="truncate">{s.label}</span>
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {/* PASSO 1: OBJETIVO */}
            {step === 1 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Passo 1 — Defina o objetivo da campanha
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Escolha o objetivo principal para receber uma sugestão inicial de público e mensagem.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Nome interno da campanha
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Reativação Clientes 30+ dias — Dezembro"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  {OBJECTIVES.map((obj) => {
                    const selected = objective === obj.id;
                    return (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => handleSelectObjective(obj.id)}
                        className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                          selected
                            ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 dark:border-blue-500 dark:bg-blue-500/10"
                            : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-slate-600"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
                            {obj.id === "reactivation" ? (
                              <Sparkles className="h-4 w-4" />
                            ) : obj.id === "quote_rescue" ? (
                              <Filter className="h-4 w-4" />
                            ) : (
                              <Layers className="h-4 w-4" />
                            )}
                          </span>
                          {selected && <CheckCircle2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />}
                        </div>
                        <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">{obj.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {obj.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* PASSO 2: PÚBLICO & FILTROS */}
            {step === 2 && (
              <div className="space-y-6">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Passo 2 — Público, Seleção Individual e Travas de Segurança
                    </h2>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Escolha a origem (Clientes cadastrados, Vendas, Funil ou Tickets), filtre e marque exatamente quais contatos receberão a campanha.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResetFilters()}
                    className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Limpar filtros
                  </button>
                </div>

                {/* Origem (4 fontes: Clientes cadastrados + Vendas + Funil + Tickets) */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(
                    [
                      { id: "clients", label: "Clientes cadastrados", desc: "Base completa de clientes do CRM", icon: Users },
                      { id: "sales", label: "Vendas / Pedidos", desc: "Clientes por data da compra e produto", icon: ShoppingBag },
                      { id: "funnel", label: "Funil de Vendas (CRM)", desc: "Leads e oportunidades por estágio", icon: Filter },
                      { id: "tickets", label: "Tickets / Atendimento", desc: "Clientes por status de atendimento", icon: Ticket },
                    ] as const
                  ).map((src) => {
                    const Icon = src.icon;
                    const selected = filter.source === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => {
                          setFilter((prev) => ({
                            ...prev,
                            source: src.id,
                            period: src.id === "clients" ? "all" : prev.period,
                            stageId: null,
                            productId: null,
                            status: "all",
                          }));
                          setSelectedPhones([]);
                          setHasCustomizedSelection(false);
                        }}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600/30 dark:border-blue-500 dark:bg-blue-500/10"
                            : "border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/40"
                        }`}
                      >
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-blue-600 dark:text-blue-400" : "text-slate-400"}`} />
                        <div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">{src.label}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{src.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Busca rápida + Período */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-5">
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Buscar por nome ou telefone
                    </label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={filter.search}
                        onChange={(e) => setFilter((prev) => ({ ...prev, search: e.target.value }))}
                        placeholder="Ex.: Maria, 41 99999..."
                        className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                      {filter.search && (
                        <button
                          type="button"
                          aria-label="Limpar busca"
                          onClick={() => setFilter((prev) => ({ ...prev, search: "" }))}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-7">
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Período da última compra / interação
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {PERIOD_OPTIONS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setFilter((prev) => ({ ...prev, period: p.value }))}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                            filter.period === p.value
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    {filter.period === "custom" && (
                      <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-xs text-slate-500">Data inicial</label>
                          <input
                            type="date"
                            value={filter.customStart}
                            onChange={(e) => setFilter((prev) => ({ ...prev, customStart: e.target.value }))}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-slate-500">Data final</label>
                          <input
                            type="date"
                            value={filter.customEnd}
                            onChange={(e) => setFilter((prev) => ({ ...prev, customEnd: e.target.value }))}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Filtros específicos + travas */}
                <div className="grid gap-4 md:grid-cols-3">
                  {filter.source === "clients" && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Status do cliente
                      </label>
                      <select
                        value={filter.status}
                        onChange={(e) => setFilter((prev) => ({ ...prev, status: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {options.clientStatuses.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {filter.source === "sales" && (
                    <>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Produto específico (opcional)
                        </label>
                        <select
                          value={filter.productId ?? ""}
                          onChange={(e) =>
                            setFilter((prev) => ({
                              ...prev,
                              productId: e.target.value ? Number(e.target.value) : null,
                            }))
                          }
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">Todos os produtos</option>
                          {options.products.map((prod) => (
                            <option key={prod.id} value={prod.id}>
                              {prod.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Status da venda
                        </label>
                        <select
                          value={filter.status}
                          onChange={(e) => setFilter((prev) => ({ ...prev, status: e.target.value }))}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          {options.saleStatuses.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  {filter.source === "funnel" && (
                    <>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Estágio do Funil (opcional)
                        </label>
                        <select
                          value={filter.stageId ?? ""}
                          onChange={(e) =>
                            setFilter((prev) => ({
                              ...prev,
                              stageId: e.target.value ? Number(e.target.value) : null,
                            }))
                          }
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">Todos os estágios</option>
                          {options.stages.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Status da oportunidade
                        </label>
                        <select
                          value={filter.status}
                          onChange={(e) => setFilter((prev) => ({ ...prev, status: e.target.value }))}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="all">Todas</option>
                          <option value="open">Em aberto</option>
                          <option value="lost">Perdidas (resgate)</option>
                          <option value="won">Ganhas</option>
                        </select>
                      </div>
                    </>
                  )}

                  {filter.source === "tickets" && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Status do Ticket
                      </label>
                      <select
                        value={filter.status}
                        onChange={(e) => setFilter((prev) => ({ ...prev, status: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {options.ticketStatuses.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Cooldown anti-spam (dias)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={filter.cooldownDays}
                      onChange={(e) =>
                        setFilter((prev) => ({
                          ...prev,
                          cooldownDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={filter.excludeOptOut}
                    onChange={(e) => setFilter((prev) => ({ ...prev, excludeOptOut: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    <strong>Trava de Opt-out ativa:</strong> bloquear automaticamente contatos marcados como opt-out, não perturbe ou inativos.
                  </span>
                </label>

                {/* Prévia instantânea + Seleção Individual */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                        <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                        Seleção de Contatos
                      </span>
                      <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                        {selectedCount} selecionado{selectedCount === 1 ? "" : "s"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={visiblePhones.length === 0}
                        onClick={handleSelectAllVisible}
                        className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-40 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
                      >
                        Selecionar todos (visíveis)
                      </button>
                      <button
                        type="button"
                        disabled={selectedCount === 0}
                        onClick={handleClearSelection}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        Limpar seleção
                      </button>
                      <button
                        type="button"
                        onClick={() => runPreview(previewPage)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? "animate-spin" : ""}`} />
                        Recalcular
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 dark:border-blue-500/30 dark:bg-blue-500/15">
                      <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">Selecionados</div>
                      <div className="text-xl font-bold text-blue-700 dark:text-blue-300">{selectedCount}</div>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Válidos no filtro</div>
                      <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300">
                        {preview?.summary.validCount ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Excluídos opt-out</div>
                      <div className="text-xl font-bold text-slate-900 dark:text-white">
                        {preview?.summary.excludedOptOut ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Sem telefone válido</div>
                      <div className="text-xl font-bold text-slate-900 dark:text-white">
                        {preview?.summary.excludedNoPhone ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Em cooldown ({filter.cooldownDays}d)</div>
                      <div className="text-xl font-bold text-slate-900 dark:text-white">
                        {preview?.summary.excludedCooldown ?? 0}
                      </div>
                    </div>
                  </div>

                  {loadingPreview ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Calculando contatos elegíveis...
                    </div>
                  ) : preview && preview.items.length > 0 ? (
                    <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                          <tr>
                            <th className="w-10 px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label="Selecionar todos visíveis"
                                checked={allVisibleSelected}
                                onChange={() => {
                                  if (allVisibleSelected) {
                                    setHasCustomizedSelection(true);
                                    const visSet = new Set(visiblePhones);
                                    setSelectedPhones((prev) => prev.filter((p) => !visSet.has(p)));
                                  } else {
                                    handleSelectAllVisible();
                                  }
                                }}
                                className="h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600"
                              />
                            </th>
                            <th className="px-3 py-2.5 font-semibold">Contato</th>
                            <th className="px-3 py-2.5 font-semibold">WhatsApp</th>
                            <th className="px-3 py-2.5 font-semibold">Último Serviço / Origem</th>
                            <th className="px-3 py-2.5 font-semibold">Data</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Valor</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {preview.items.map((c) => {
                            const isChecked = selectedPhoneSet.has(c.phoneNormalized);
                            return (
                              <tr
                                key={`${c.sourceRecordId}-${c.phoneNormalized}`}
                                onClick={() => handleToggleContact(c.phoneNormalized)}
                                className={`cursor-pointer transition ${
                                  isChecked
                                    ? "bg-blue-50/50 hover:bg-blue-50 dark:bg-blue-500/10 dark:hover:bg-blue-500/15"
                                    : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                }`}
                              >
                                <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    aria-label={`Selecionar ${c.name}`}
                                    checked={isChecked}
                                    onChange={() => handleToggleContact(c.phoneNormalized)}
                                    className="h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600"
                                  />
                                </td>
                                <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-white">{c.name}</td>
                                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{c.phoneNormalized}</td>
                                <td className="max-w-[240px] truncate px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                  {c.lastService}
                                </td>
                                <td className="px-3 py-2.5 text-slate-500">{c.lastPurchaseDate || "—"}</td>
                                <td className="px-3 py-2.5 text-right font-medium text-slate-700 dark:text-slate-200">
                                  {c.valueCents > 0 ? formatMoneyBrl(c.valueCents) : "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {preview.totalPages > 1 && (
                        <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                          <span className="text-slate-500">
                            Página {preview.page} de {preview.totalPages} ({selectedCount} selecionado{selectedCount === 1 ? "" : "s"} no total)
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={preview.page <= 1}
                              onClick={() => runPreview(preview.page - 1)}
                              className="rounded-lg border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                            >
                              Anterior
                            </button>
                            <button
                              type="button"
                              disabled={preview.page >= preview.totalPages}
                              onClick={() => runPreview(preview.page + 1)}
                              className="rounded-lg border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                            >
                              Próxima
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-white/80 px-4 py-7 text-center dark:border-slate-700 dark:bg-slate-900/50">
                      <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                        Nenhum contato elegível encontrado para este recorte
                      </div>
                      <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                        Tente ampliar o período para &ldquo;Todo o período&rdquo;, limpar os filtros ou consultar diretamente sua base de Clientes cadastrados.
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleResetFilters()}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Limpar filtros
                        </button>
                        {filter.source !== "clients" && (
                          <button
                            type="button"
                            onClick={() => handleResetFilters("clients")}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Users className="h-3.5 w-3.5" />
                            Ver Clientes cadastrados
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* PASSO 3: MENSAGEM & MÍDIA */}
            {step === 3 && (
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-7">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Passo 3 — Mensagem & Mídia
                    </h2>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Personalize o texto com variáveis dinâmicas e adicione uma imagem promocional opcional.
                    </p>
                  </div>

                  <div>
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Inserir variável:</span>
                      {["{nome}", "{ultimo_servico}", "{data_ultima_compra}"].map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => insertVariable(token)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
                        >
                          {token}
                        </button>
                      ))}
                    </div>
                    <textarea
                      ref={textareaRef}
                      rows={6}
                      value={messageTemplate}
                      onChange={(e) => setMessageTemplate(e.target.value)}
                      placeholder="Escreva a mensagem que será enviada pelo WhatsApp..."
                      className="w-full rounded-xl border border-slate-200 bg-white p-3.5 text-sm leading-relaxed text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <div className="mt-1 flex justify-between text-xs text-slate-400">
                      <span>Evite textos excessivamente longos para aumentar a taxa de resposta.</span>
                      <span>{messageTemplate.length} / 4000</span>
                    </div>
                  </div>

                  {/* Upload de imagem */}
                  <div className="rounded-xl border border-dashed border-slate-300 p-4 dark:border-slate-700">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                    {mediaUrl ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={mediaUrl}
                            alt="Prévia da mídia"
                            className="h-14 w-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                              {mediaFileName || "Imagem da campanha"}
                            </div>
                            <div className="text-xs text-slate-500">{mediaMimeType || "image/*"}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMediaUrl(null);
                            setMediaMimeType(null);
                            setMediaFileName(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remover
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 py-2 text-center">
                        <Upload className="h-5 w-5 text-slate-400" />
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          Imagem opcional para acompanhar a mensagem (PNG, JPG ou WEBP até 3 MB)
                        </div>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Selecionar imagem
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Preview estilo WhatsApp */}
                <div className="lg:col-span-5">
                  <div className="rounded-2xl border border-slate-200 bg-[#efeae2] p-4 dark:border-slate-800 dark:bg-[#0b141a]">
                    <div className="mb-3 flex items-center justify-between border-b border-black/10 pb-2 text-xs font-semibold text-slate-700 dark:border-white/10 dark:text-slate-200">
                      <span className="flex items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
                        Prévia no WhatsApp
                      </span>
                      <span className="text-[11px] font-normal opacity-75">
                        Exemplo: {sampleContact?.name || "Maria Silva"}
                      </span>
                    </div>
                    <div className="ml-auto max-w-[92%] overflow-hidden rounded-2xl rounded-tr-sm bg-[#d9fdd3] p-2.5 text-slate-900 shadow-sm dark:bg-[#005c4b] dark:text-slate-50">
                      {mediaUrl && (
                        <img
                          src={mediaUrl}
                          alt="Anexo da campanha"
                          className="mb-2 max-h-52 w-full rounded-xl object-cover"
                        />
                      )}
                      <p className="whitespace-pre-wrap text-[13px] leading-relaxed">
                        {whatsappPreviewText || "Sua mensagem aparecerá aqui..."}
                      </p>
                      <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-70">
                        <span>14:32</span>
                        <CheckCheck className="h-3.5 w-3.5 text-sky-500" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PASSO 4: AGENDAMENTO & CADÊNCIA */}
            {step === 4 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Passo 4 — Agendamento & Cadência Segura
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Defina quando iniciar e o ritmo orgânico entre envios para proteger a reputação do número no WhatsApp.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setScheduleMode("now")}
                    className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                      scheduleMode === "now"
                        ? "border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-500/10"
                        : "border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    <Send className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Enviar agora (fila segura)
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Inicia imediatamente respeitando a janela comercial e o intervalo configurado.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setScheduleMode("scheduled")}
                    className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                      scheduleMode === "scheduled"
                        ? "border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-500/10"
                        : "border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    <CalendarClock className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Agendar data e horário
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Programa o início dos envios para a data escolhida (horário de Brasília).
                      </div>
                    </div>
                  </button>
                </div>

                {scheduleMode === "scheduled" && (
                  <div className="max-w-xs">
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Data e horário de início
                    </label>
                    <input
                      type="datetime-local"
                      value={scheduledFor}
                      onChange={(e) => setScheduledFor(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Início janela (BRT)
                    </label>
                    <input
                      type="time"
                      value={windowStart}
                      onChange={(e) => setWindowStart(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Fim janela (BRT)
                    </label>
                    <input
                      type="time"
                      value={windowEnd}
                      onChange={(e) => setWindowEnd(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Intervalo mín. (seg)
                    </label>
                    <input
                      type="number"
                      min={20}
                      max={600}
                      value={minIntervalSeconds}
                      onChange={(e) => setMinIntervalSeconds(Math.max(20, Number(e.target.value) || 45))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Intervalo máx. (seg)
                    </label>
                    <input
                      type="number"
                      min={25}
                      max={900}
                      value={maxIntervalSeconds}
                      onChange={(e) => setMaxIntervalSeconds(Math.max(minIntervalSeconds, Number(e.target.value) || 90))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Teto diário
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(Math.max(1, Math.min(300, Number(e.target.value) || 100)))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={allowWeekends}
                      onChange={(e) => setAllowWeekends(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Permitir disparos também aos finais de semana (sábados e domingos dentro da janela)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={ignoreBusinessWindow}
                      onChange={(e) => setIgnoreBusinessWindow(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Ignorar janela comercial (enviar imediatamente ou exatamente no horário agendado, mesmo à noite/madrugada)</span>
                  </label>
                </div>
              </div>
            )}

            {/* PASSO 5: RESUMO & ACOMPANHAMENTO (2 COLUNAS COM PREVIEW REAL AO LADO) */}
            {step === 5 && (
              <div className="space-y-6">
                <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Passo 5 — Resumo & Acompanhamento
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                      Revise público, cadência e a prévia real da mensagem com imagem antes de salvar ou iniciar o disparo.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveCampaign(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                      {editingId ? "Salvar Alterações" : "Salvar Rascunho"}
                    </button>
                    <button
                      type="button"
                      disabled={saving || selectedCount === 0}
                      onClick={() => handleSaveCampaign(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      {scheduleMode === "now"
                        ? `Iniciar Campanha (${selectedCount})`
                        : `Agendar Campanha (${selectedCount})`}
                    </button>
                  </div>
                </div>

                {selectedCount === 0 && (
                  <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      <strong>Atenção:</strong> nenhum contato selecionado para envio. Volte ao Passo 2 e marque ao menos 1 contato.
                    </span>
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="shrink-0 self-start rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 sm:self-auto"
                    >
                      Ir para Passo 2
                    </button>
                  </div>
                )}

                <div className="grid items-start gap-6 lg:grid-cols-12">
                  {/* Coluna Esquerda: Parâmetros & Acompanhamento */}
                  <div className="space-y-4 lg:col-span-7">
                    {/* Bloco Campanha & Público */}
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                          Campanha & Público
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setStep(1)}
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Objetivo
                          </button>
                          <button
                            type="button"
                            onClick={() => setStep(2)}
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-600 transition hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"
                          >
                            Editar público
                          </button>
                        </div>
                      </div>

                      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Nome da campanha</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">{name || "—"}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Objetivo</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {OBJECTIVES.find((o) => o.id === objective)?.title}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Origem dos dados</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {SOURCE_LABELS[filter.source]}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Período / Filtro</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {PERIOD_OPTIONS.find((p) => p.value === filter.period)?.label || filter.period}
                            {filter.search.trim() ? ` • Busca "${filter.search.trim()}"` : ""}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Contatos selecionados</dt>
                          <dd className="mt-0.5 font-bold text-blue-600 dark:text-blue-400">
                            {selectedCount} selecionado{selectedCount === 1 ? "" : "s"}{" "}
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              (de {preview?.summary.validCount ?? selectedCount} válido{(preview?.summary.validCount ?? selectedCount) === 1 ? "" : "s"})
                            </span>
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Travas de proteção</dt>
                          <dd className="mt-0.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                            {filter.excludeOptOut ? "Opt-out bloqueado" : "Sem trava opt-out"} • Cooldown {filter.cooldownDays}d
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Bloco Agendamento & Cadência */}
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          <CalendarClock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          Agendamento & Cadência
                        </div>
                        <button
                          type="button"
                          onClick={() => setStep(4)}
                          className="rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-600 transition hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"
                        >
                          Editar data / cadência
                        </button>
                      </div>

                      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Modo de disparo</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {scheduleMode === "now" ? "Enviar agora (fila segura)" : "Agendado"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {scheduleMode === "scheduled" ? "Data / hora agendada" : "Próximo envio previsto"}
                          </dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {scheduleMode === "scheduled"
                              ? scheduledFor
                                ? formatDateTimePtBr(datetimeLocalToIso(scheduledFor))
                                : "Não definida"
                              : activeDetail?.scheduledFor && editingId === activeDetail.publicId
                                ? formatDateTimePtBr(activeDetail.scheduledFor)
                                : ignoreBusinessWindow
                                  ? "Imediato ao iniciar"
                                  : `Dentro da janela (${windowStart}–${windowEnd})`}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Janela & Dias</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {ignoreBusinessWindow
                              ? "Livre 24h (ignora janela comercial)"
                              : `${windowStart} às ${windowEnd} BRT (${allowWeekends ? "seg–dom" : "seg–sex"})`}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Intervalo & Limite diário</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {minIntervalSeconds}s – {Math.max(minIntervalSeconds, maxIntervalSeconds)}s • Teto {dailyLimit}/dia
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Painel inline de Acompanhamento quando editando campanha já existente */}
                    {editingId && activeDetail && activeDetail.publicId === editingId && (
                      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                              Acompanhamento atual
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                (STATUS_META[activeDetail.status] || STATUS_META.draft).className
                              }`}
                            >
                              {(STATUS_META[activeDetail.status] || STATUS_META.draft).label}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {(activeDetail.status === "running" || activeDetail.status === "scheduled") && (
                              <button
                                type="button"
                                disabled={togglingId === activeDetail.publicId}
                                onClick={() => handleTogglePauseResume(activeDetail)}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                              >
                                <Pause className="h-3.5 w-3.5" />
                                Pausar
                              </button>
                            )}
                            {(activeDetail.status === "paused" || activeDetail.status === "draft") && (
                              <button
                                type="button"
                                disabled={togglingId === activeDetail.publicId}
                                onClick={() => handleTogglePauseResume(activeDetail)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                <Play className="h-3.5 w-3.5" />
                                Retomar
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                          <div className="rounded-xl border border-slate-200 p-2.5 text-center dark:border-slate-800">
                            <div className="text-base font-bold text-slate-900 dark:text-white">{activeDetail.metrics.totalRecipients}</div>
                            <div className="text-[10px] text-slate-500">Total</div>
                          </div>
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 text-center dark:border-emerald-500/20 dark:bg-emerald-500/10">
                            <div className="text-base font-bold text-emerald-700 dark:text-emerald-300">{activeDetail.metrics.sent}</div>
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-300">Enviados</div>
                          </div>
                          <div className="rounded-xl border border-slate-200 p-2.5 text-center dark:border-slate-800">
                            <div className="text-base font-bold text-slate-700 dark:text-slate-300">{activeDetail.metrics.pending}</div>
                            <div className="text-[10px] text-slate-500">Pendentes</div>
                          </div>
                          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5 text-center dark:border-rose-500/20 dark:bg-rose-500/10">
                            <div className="text-base font-bold text-rose-700 dark:text-rose-300">
                              {activeDetail.metrics.failed + activeDetail.metrics.skipped}
                            </div>
                            <div className="text-[10px] text-rose-700 dark:text-rose-300">Falhas / Ign.</div>
                          </div>
                          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-2.5 text-center dark:border-blue-500/20 dark:bg-blue-500/10">
                            <div className="text-base font-bold text-blue-700 dark:text-blue-300">{activeDetail.metrics.replied}</div>
                            <div className="text-[10px] text-blue-700 dark:text-blue-300">Respostas</div>
                          </div>
                        </div>

                        {activeDetail.recipients.length > 0 && (
                          <div className="mt-3 max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-left text-xs">
                              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                                <tr>
                                  <th className="px-3 py-2 font-semibold">Contato</th>
                                  <th className="px-3 py-2 font-semibold">Status</th>
                                  <th className="px-3 py-2 font-semibold">Horário</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {activeDetail.recipients.map((rec) => {
                                  const rm = RECIPIENT_STATUS_META[rec.status] || RECIPIENT_STATUS_META.pending;
                                  return (
                                    <tr key={rec.id}>
                                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                                        {rec.contactName}
                                        <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                                          {rec.phoneNormalized}
                                        </span>
                                      </td>
                                      <td className="px-3 py-2">
                                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${rm.className}`}>
                                          {rm.label}
                                        </span>
                                      </td>
                                      <td className="px-3 py-2 text-slate-500">
                                        {formatDateTimePtBr(rec.sentAt || rec.scheduledFor)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Coluna Direita: Prévia Real da Mensagem & Imagem (Estilo WhatsApp) */}
                  <div className="lg:sticky lg:top-4 lg:col-span-5">
                    <CampaignMessagePreviewPanel
                      model={wizardPreviewModel}
                      onEditMessage={() => setStep(3)}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Rodapé de navegação do Wizard */}
            <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                disabled={step === 1}
                onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4 | 5)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" />
                Voltar
              </button>
              {step < 5 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(5, s + 1) as 1 | 2 | 3 | 4 | 5)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Próximo passo
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODO ACOMPANHAMENTO / DETALHE (2 COLUNAS COM PREVIEW REAL) ==================== */}
      {viewMode === "detail" && activeDetail && (
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Coluna Esquerda: Resumo, Métricas, Ações & Destinatários */}
          <div className="space-y-5 lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">{activeDetail.name}</h2>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        (STATUS_META[activeDetail.status] || STATUS_META.draft).className
                      }`}
                    >
                      {(STATUS_META[activeDetail.status] || STATUS_META.draft).label}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>Origem: <strong>{SOURCE_LABELS[activeDetail.source]}</strong></span>
                    <span>
                      Janela:{" "}
                      <strong>
                        {activeDetail.ignoreBusinessWindow
                          ? "Livre (24h)"
                          : `${activeDetail.windowStart}–${activeDetail.windowEnd} (${activeDetail.allowWeekends ? "seg–dom" : "seg–sex"})`}
                      </strong>
                    </span>
                    <span>Cadência: <strong>{activeDetail.minIntervalSeconds}s–{activeDetail.maxIntervalSeconds}s</strong></span>
                    {activeDetail.scheduledFor && (
                      <span className="font-semibold text-blue-600 dark:text-blue-400">
                        Próximo envio: {formatDateTimePtBr(activeDetail.scheduledFor)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeDetail.status !== "completed" && activeDetail.status !== "cancelled" && (
                    <button
                      type="button"
                      onClick={() => openEditCampaign(activeDetail, 4)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
                    >
                      <CalendarClock className="h-3.5 w-3.5" />
                      Editar Data / Cadência
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openCampaignDetail(activeDetail.publicId)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Atualizar
                  </button>
                  {(activeDetail.status === "running" || activeDetail.status === "scheduled") && (
                    <button
                      type="button"
                      disabled={togglingId === activeDetail.publicId}
                      onClick={() => handleTogglePauseResume(activeDetail)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Pausar
                    </button>
                  )}
                  {(activeDetail.status === "paused" || activeDetail.status === "draft") && (
                    <button
                      type="button"
                      disabled={togglingId === activeDetail.publicId}
                      onClick={() => handleTogglePauseResume(activeDetail)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {activeDetail.status === "draft" ? "Iniciar Agora" : "Retomar"}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Total na fila</div>
                  <div className="text-xl font-bold text-slate-900 dark:text-white">{activeDetail.metrics.totalRecipients}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Enviados</div>
                  <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300">{activeDetail.metrics.sent}</div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Pendentes</div>
                  <div className="text-xl font-bold text-slate-700 dark:text-slate-300">{activeDetail.metrics.pending}</div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 dark:border-rose-500/20 dark:bg-rose-500/10">
                  <div className="text-[11px] text-rose-700 dark:text-rose-300">Falhas / Ign.</div>
                  <div className="text-xl font-bold text-rose-700 dark:text-rose-300">
                    {activeDetail.metrics.failed + activeDetail.metrics.skipped}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 dark:border-blue-500/20 dark:bg-blue-500/10">
                  <div className="text-[11px] text-blue-700 dark:text-blue-300">Respostas</div>
                  <div className="text-xl font-bold text-blue-700 dark:text-blue-300">{activeDetail.metrics.replied}</div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                Destinatários ({activeDetail.recipients.length})
              </div>
              {activeDetail.recipients.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Os destinatários serão materializados na fila assim que a campanha for iniciada ou agendada.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Contato</th>
                        <th className="px-4 py-2.5 font-semibold">WhatsApp</th>
                        <th className="px-4 py-2.5 font-semibold">Status</th>
                        <th className="px-4 py-2.5 font-semibold">Previsto / Enviado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeDetail.recipients.map((rec) => {
                        const rm = RECIPIENT_STATUS_META[rec.status] || RECIPIENT_STATUS_META.pending;
                        return (
                          <tr key={rec.id}>
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{rec.contactName}</td>
                            <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{rec.phoneNormalized}</td>
                            <td className="px-4 py-2.5">
                              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${rm.className}`}>
                                <Clock className="h-3 w-3" />
                                {rm.label}
                              </span>
                              {rec.lastError && (
                                <div className="mt-0.5 text-[11px] text-rose-500">{rec.lastError}</div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {formatDateTimePtBr(rec.sentAt || rec.scheduledFor)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Coluna Direita: Prévia Real da Mensagem & Imagem */}
          {detailPreviewModel && (
            <div className="lg:sticky lg:top-4 lg:col-span-5">
              <CampaignMessagePreviewPanel
                model={detailPreviewModel}
                onEditMessage={
                  activeDetail.status !== "completed" && activeDetail.status !== "cancelled"
                    ? () => openEditCampaign(activeDetail, 3)
                    : undefined
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

