import React, { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useQueryClient } from "@tanstack/react-query";
import { getActiveTenantClientId } from "@/lib/tenant-session";
import {
  fetchCitiesByUf,
  filterCitiesByQuery,
  getCachedOrFallbackCitiesByUf,
  resolveCityForStateChange,
} from "@/lib/brazil-cities";
import { useCrmLiveSync } from "@/hooks/useCrmLiveSync";
import { toast } from "sonner";
import type { CrmWhatsAppIntent } from "../../../../shared/crm";
import { formatContactPhone, normalizeContactPhone } from "../../../../shared/contact-phone";
import {
  AlertTriangle,
  Ban,
  Bot,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  History,
  Info,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  PauseCircle,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Target,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ProspectingOutreachModal,
  type OutreachLeadCandidate,
} from "@/components/crm/ProspectingOutreachModal";
import type {
  ConversationHistoryFilter,
  ProspectedPlaceView,
  ProspectingQueueItemView,
  ProspectingQueueTab,
  ProspectingSearchMeta,
  WebsiteFilter,
} from "../../../../server/modules/crm/prospecting/contracts";

interface ProspectingPageProps {
  onNavigate?: (section: any) => void;
  onClientNavigate?: (intent: CrmWhatsAppIntent) => void;
}

function formatConversationHistoryDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function toDatetimeLocalValue(raw?: string | Date | null): string {
  if (!raw) return "";
  const date =
    raw instanceof Date
      ? raw
      : new Date(
          typeof raw === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw.trim())
            ? `${raw.trim().replace(" ", "T")}Z`
            : raw
        );
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

const BRAZILIAN_STATES = [
  { uf: "", label: "Todos os estados" },
  { uf: "AC", label: "AC - Acre" },
  { uf: "AL", label: "AL - Alagoas" },
  { uf: "AP", label: "AP - Amapá" },
  { uf: "AM", label: "AM - Amazonas" },
  { uf: "BA", label: "BA - Bahia" },
  { uf: "CE", label: "CE - Ceará" },
  { uf: "DF", label: "DF - Distrito Federal" },
  { uf: "ES", label: "ES - Espírito Santo" },
  { uf: "GO", label: "GO - Goiás" },
  { uf: "MA", label: "MA - Maranhão" },
  { uf: "MT", label: "MT - Mato Grosso" },
  { uf: "MS", label: "MS - Mato Grosso do Sul" },
  { uf: "MG", label: "MG - Minas Gerais" },
  { uf: "PA", label: "PA - Pará" },
  { uf: "PB", label: "PB - Paraíba" },
  { uf: "PR", label: "PR - Paraná" },
  { uf: "PE", label: "PE - Pernambuco" },
  { uf: "PI", label: "PI - Piauí" },
  { uf: "RJ", label: "RJ - Rio de Janeiro" },
  { uf: "RN", label: "RN - Rio Grande do Norte" },
  { uf: "RS", label: "RS - Rio Grande do Sul" },
  { uf: "RO", label: "RO - Rondônia" },
  { uf: "RR", label: "RR - Roraima" },
  { uf: "SC", label: "SC - Santa Catarina" },
  { uf: "SP", label: "SP - São Paulo" },
  { uf: "SE", label: "SE - Sergipe" },
  { uf: "TO", label: "TO - Tocantins" },
];

const QUICK_NICHES = [
  "Produtoras de Eventos",
  "Buffets & Espaços",
  "Construtoras",
  "Clínicas",
  "Supermercados",
  "Transportadoras",
];

export function ProspectingPage({ onNavigate, onClientNavigate }: ProspectingPageProps) {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 60_000, retry: false });
  const activeClientId = getActiveTenantClientId(meQuery.data);
  const [activeTab, setActiveTab] = useState<"search" | "queue" | "ai_profile">("search");
  const [queueTab, setQueueTab] = useState<ProspectingQueueTab | undefined>(undefined);
  const [queueSearch, setQueueSearch] = useState("");
  const [queuePage, setQueuePage] = useState(1);
  const [queuePageSize, setQueuePageSize] = useState<15 | 25 | 50>(25);
  const [previewQueueItem, setPreviewQueueItem] = useState<ProspectingQueueItemView | null>(null);
  const [editingQueueItem, setEditingQueueItem] = useState<ProspectingQueueItemView | null>(null);
  const [editScheduledFor, setEditScheduledFor] = useState("");
  const [editMessageText, setEditMessageText] = useState("");
  const [outreachModalOpen, setOutreachModalOpen] = useState(false);
  const [directOutreachLeads, setDirectOutreachLeads] = useState<OutreachLeadCandidate[] | null>(null);
  const [preparingPlaceId, setPreparingPlaceId] = useState<string | null>(null);
  const [validateOnImport, setValidateOnImport] = useState(true);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const [hydratedSearchId, setHydratedSearchId] = useState<string | null>(null);

  const statusQuery = trpc.crm.prospecting.status.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    staleTime: 60_000,
    retry: false,
  });

  const quotaStatusQuery = trpc.crm.prospecting.quotaStatus.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    staleTime: 30_000,
    retry: false,
  });

  const aiProfileQuery = trpc.crm.prospecting.getAiProfile.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    staleTime: 0,
    retry: false,
  });

  const [aiPresentation, setAiPresentation] = useState("");
  const [aiObjective, setAiObjective] = useState("");
  const [aiToneAndRules, setAiToneAndRules] = useState("");
  const [aiQualification, setAiQualification] = useState("");
  const [aiHandoffMessage, setAiHandoffMessage] = useState("");
  const [aiConversationStyle, setAiConversationStyle] = useState<
    "natural_consultivo" | "direto_objetivo" | "cordial_proximo"
  >("natural_consultivo");
  const [aiResponseLength, setAiResponseLength] = useState<
    "curto" | "equilibrado" | "detalhado"
  >("curto");
  const [aiAutoGreeting, setAiAutoGreeting] = useState(true);
  const [aiCompanyPhone, setAiCompanyPhone] = useState("");
  const [aiCompanyEmail, setAiCompanyEmail] = useState("");
  const [aiCompanyWebsite, setAiCompanyWebsite] = useState("");
  const [aiCompanySummary, setAiCompanySummary] = useState("");
  const [aiPortfolioTriggers, setAiPortfolioTriggers] = useState(
    "portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais"
  );
  const [aiProfileHydratedForClient, setAiProfileHydratedForClient] = useState<string | null>(null);
  const portfolioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Isolamento rigoroso em memória ao trocar de tenant na mesma aba/navegador
  useEffect(() => {
    setResults([]);
    setSearchMeta(null);
    setHasSearched(false);
    setActiveSearchId(null);
    setHydratedSearchId(null);
    setSelectedPlaceIds([]);
    setAiProfileHydratedForClient(null);
    setAiPresentation("");
    setAiObjective("");
    setAiToneAndRules("");
    setAiQualification("");
    setAiHandoffMessage("");
    setAiConversationStyle("natural_consultivo");
    setAiResponseLength("curto");
    setAiAutoGreeting(true);
    setAiCompanyPhone("");
    setAiCompanyEmail("");
    setAiCompanyWebsite("");
    setAiCompanySummary("");
    setAiPortfolioTriggers(
      "portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais"
    );
    if (activeClientId) {
      void queryClient.invalidateQueries({ queryKey: [["crm", "prospecting"]] });
    }
  }, [activeClientId, queryClient]);

  useEffect(() => {
    const profile = aiProfileQuery.data;
    if (profile && activeClientId && aiProfileHydratedForClient !== activeClientId) {
      setAiPresentation(profile.companyPresentation);
      setAiObjective(profile.outreachObjective);
      setAiToneAndRules(profile.toneAndRules);
      setAiQualification(profile.qualificationCriteria);
      setAiHandoffMessage(profile.handoffMessage || "");
      setAiConversationStyle(profile.conversationStyle || "natural_consultivo");
      setAiResponseLength(profile.responseLength || "curto");
      setAiAutoGreeting(profile.autoGreeting !== false);
      setAiCompanyPhone(profile.companyPhone || "");
      setAiCompanyEmail(profile.companyEmail || "");
      setAiCompanyWebsite(profile.companyWebsite || "");
      setAiCompanySummary(profile.companySummary || "");
      setAiPortfolioTriggers(
        profile.portfolioTriggers ||
          "portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais"
      );
      setAiProfileHydratedForClient(activeClientId);
    }
  }, [aiProfileQuery.data, activeClientId, aiProfileHydratedForClient]);

  const saveAiProfileMutation = trpc.crm.prospecting.saveAiProfile.useMutation({
    onSuccess: (saved) => {
      setAiPresentation(saved.companyPresentation);
      setAiObjective(saved.outreachObjective);
      setAiToneAndRules(saved.toneAndRules);
      setAiQualification(saved.qualificationCriteria);
      setAiHandoffMessage(saved.handoffMessage || "");
      setAiConversationStyle(saved.conversationStyle || "natural_consultivo");
      setAiResponseLength(saved.responseLength || "curto");
      setAiAutoGreeting(saved.autoGreeting !== false);
      setAiCompanyPhone(saved.companyPhone || "");
      setAiCompanyEmail(saved.companyEmail || "");
      setAiCompanyWebsite(saved.companyWebsite || "");
      setAiCompanySummary(saved.companySummary || "");
      setAiPortfolioTriggers(saved.portfolioTriggers || "");
      if (activeClientId) setAiProfileHydratedForClient(activeClientId);
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("Instruções da IA Comercial salvas com sucesso!");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao salvar instruções da IA Comercial.");
    },
  });

  const uploadPortfolioPdfMutation = trpc.crm.prospecting.uploadPortfolioPdf.useMutation({
    onSuccess: () => {
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("PDF do portfólio anexado com sucesso!");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao anexar PDF do portfólio.");
    },
  });

  const deletePortfolioPdfMutation = trpc.crm.prospecting.deletePortfolioPdf.useMutation({
    onSuccess: () => {
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("PDF removido do portfólio.");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao remover PDF do portfólio.");
    },
  });

  const handlePortfolioFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      toast.error("Selecione apenas arquivos no formato PDF (.pdf).");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("O arquivo PDF excede o limite de 10 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64Data = result.includes(",") ? result.split(",")[1] : result;
      if (!base64Data) {
        toast.error("Não foi possível ler o arquivo PDF selecionado.");
        return;
      }
      uploadPortfolioPdfMutation.mutate({
        fileName: file.name,
        mimeType: file.type || "application/pdf",
        base64Data,
      });
    };
    reader.onerror = () => {
      toast.error("Erro ao ler o arquivo PDF.");
    };
    reader.readAsDataURL(file);
  };

  const savedSearchesQuery = trpc.crm.prospecting.listSavedSearches.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    staleTime: 0,
    retry: false,
  });

  const activeSavedSearchQuery = trpc.crm.prospecting.getSavedSearch.useQuery(
    activeSearchId ? { searchId: activeSearchId } : undefined,
    {
      enabled: Boolean(activeClientId),
      staleTime: 0,
      retry: false,
    }
  );

  useCrmLiveSync({
    invalidateOpportunities: true,
    invalidateLeads: true,
    invalidateProspectingQueue: true,
  });

  const queueStatusQuery = trpc.crm.prospecting.queueStatus.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    refetchInterval: activeTab === "queue" ? 8_000 : 30_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const queueListQuery = trpc.crm.prospecting.listQueue.useQuery(
    {
      tab: queueTab,
      search: queueSearch || undefined,
      page: queuePage,
      pageSize: queuePageSize,
    },
    {
      enabled: Boolean(activeClientId) && activeTab === "queue",
      refetchInterval: activeTab === "queue" ? 8_000 : false,
      refetchIntervalInBackground: false,
      retry: false,
    }
  );

  const importedLeadsQuery = trpc.crm.leads.list.useQuery(
    { page: 1, pageSize: 50, origin: "prospeccao_google" },
    { enabled: Boolean(activeClientId) && (activeTab === "queue" || outreachModalOpen), staleTime: 15_000 }
  );

  // Filtros de busca
  const [niche, setNiche] = useState("");
  const [extraTerms, setExtraTerms] = useState<string[]>([]);
  const [suggestedSynonyms, setSuggestedSynonyms] = useState<string[]>([]);
  const [synonymSource, setSynonymSource] = useState<"dictionary" | "ai" | null>(null);
  const [stateUf, setStateUf] = useState("PR");
  const [city, setCity] = useState("Curitiba");
  const [ufCities, setUfCities] = useState<string[]>(() => getCachedOrFallbackCitiesByUf("PR"));
  const [loadingCities, setLoadingCities] = useState(false);
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
  const cityDropdownRef = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState<number>(40);
  const [maxCreditsPerSearch, setMaxCreditsPerSearch] = useState<number>(15);
  const [websiteFilter, setWebsiteFilter] = useState<WebsiteFilter>("all");
  const [onlyWithPhone, setOnlyWithPhone] = useState<boolean>(false);
  const [excludeWithConversationHistory, setExcludeWithConversationHistory] = useState<boolean>(false);

  // Resultados, metadados e filtros locais instantâneos (zero créditos)
  const [results, setResults] = useState<ProspectedPlaceView[]>([]);
  const [searchMeta, setSearchMeta] = useState<ProspectingSearchMeta | null>(null);
  const [localSearch, setLocalSearch] = useState("");
  const [localQuickFilter, setLocalQuickFilter] = useState<"all" | "with_phone" | "without_website" | "rating_4_plus">("all");
  const [conversationHistoryFilter, setConversationHistoryFilter] = useState<ConversationHistoryFilter>("all");
  const [lastQuery, setLastQuery] = useState<string>("");
  const [hasSearched, setHasSearched] = useState(false);
  const [configWarning, setConfigWarning] = useState<string | null>(null);
  const [selectedPlaceIds, setSelectedPlaceIds] = useState<string[]>([]);
  const [lastImportedCount, setLastImportedCount] = useState<number>(0);

  const suggestSynonymsMutation = trpc.crm.prospecting.suggestSynonyms.useMutation({
    onSuccess: (data) => {
      setSuggestedSynonyms(data.suggestions);
      setSynonymSource(data.source);
      if (data.suggestions.length === 0) {
        toast.info("Nenhum sinônimo adicional encontrado para este termo.");
      } else {
        toast.success(
          `${data.suggestions.length} sinônimo(s) sugerido(s) (${data.source === "dictionary" ? "Dicionário Comercial" : "IA Gemini"}).`
        );
      }
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao sugerir sinônimos.");
    },
  });

  const searchMutation = trpc.crm.prospecting.search.useMutation({
    onSuccess: (data) => {
      setHasSearched(true);
      setLastQuery(data.query);
      setSearchMeta(data.meta ?? null);
      setLocalSearch("");
      setLocalQuickFilter("all");
      setConversationHistoryFilter("all");
      if (!data.configured) {
        setConfigWarning(
          data.configurationMessage ||
            "Configure GOOGLE_PLACES_API_KEY ou SERPER_API_KEY nas variáveis de ambiente da VPS."
        );
        setResults([]);
        setSelectedPlaceIds([]);
        return;
      }
      setConfigWarning(null);
      setResults(data.items);
      if (data.searchId) {
        setActiveSearchId(data.searchId);
        setHydratedSearchId(data.searchId);
      }
      setSelectedPlaceIds([]);
      setLastImportedCount(0);
      void utils.crm.prospecting.quotaStatus.invalidate();
      void utils.crm.prospecting.listSavedSearches.invalidate();
      void utils.crm.prospecting.getSavedSearch.invalidate();
      if (data.items.length === 0) {
        toast.info("Nenhuma empresa encontrada com os filtros informados.");
      } else {
        toast.success(
          `${data.items.length} empresa(s) única(s) encontrada(s) (${data.meta?.creditsUsed ?? 1} crédito(s))!`
        );
      }
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao pesquisar empresas.");
    },
  });

  const deleteSavedSearchMutation = trpc.crm.prospecting.deleteSavedSearch.useMutation({
    onSuccess: () => {
      toast.success("Pesquisa removida do histórico.");
      setActiveSearchId(null);
      setHydratedSearchId(null);
      setResults([]);
      setHasSearched(false);
      setSelectedPlaceIds([]);
      void utils.crm.prospecting.listSavedSearches.invalidate();
      void utils.crm.prospecting.getSavedSearch.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Não foi possível excluir a pesquisa salva.");
    },
  });

  const prepareDirectOutreachMutation = trpc.crm.prospecting.prepareDirectOutreach.useMutation({
    onSuccess: (data) => {
      setPreparingPlaceId(null);
      if (data.validationWarning) {
        toast.warning(data.validationWarning);
      }
      if (data.leads.length === 0) {
        toast.info("Nenhuma empresa elegível preparada para abordagem.");
        return;
      }
      setDirectOutreachLeads(data.leads);
      setOutreachModalOpen(true);
      void utils.crm.leads.list.invalidate();
      void utils.crm.leads.summary.invalidate();
      void utils.crm.prospecting.getSavedSearch.invalidate();
    },
    onError: (err) => {
      setPreparingPlaceId(null);
      toast.error(err.message || "Falha ao preparar empresas para abordagem.");
    },
  });

  // Auto-carrega última pesquisa salva (ou pesquisa selecionada no dropdown) sem gastar créditos
  useEffect(() => {
    const saved = activeSavedSearchQuery.data;
    if (!saved) return;
    if (hydratedSearchId === saved.id && results.length === saved.items.length) {
      // Atualiza flags de status em tempo real (alreadyImported / alreadyQueued / whatsappStatus)
      setResults(saved.items);
      return;
    }
    setActiveSearchId(saved.id);
    setHydratedSearchId(saved.id);
    setResults(saved.items);
    setHasSearched(true);
    setConfigWarning(null);
    setLastQuery(
      [saved.niche, [saved.city, saved.state].filter(Boolean).join("/")].filter(Boolean).join(" • ")
    );
    if (!niche.trim() && saved.niche) {
      setNiche(saved.niche);
    }
    if (saved.city) setCity(saved.city);
    if (saved.state) setStateUf(saved.state);
  }, [activeSavedSearchQuery.data]);

  const validateWhatsappMutation = trpc.crm.prospecting.validateWhatsapp.useMutation({
    onSuccess: (data) => {
      setResults((prev) =>
        prev.map((item) => {
          const found = item.phone ? data.results[item.phone] : undefined;
          if (!found) return item;
          return {
            ...item,
            whatsappStatus: found.hasWhatsapp ? "active" : "inactive",
            whatsappJid: found.jid,
          };
        })
      );
      setSelectedPlaceIds((prev) =>
        prev.filter((placeId) => {
          const item = results.find((r) => r.placeId === placeId);
          if (!item?.phone || normalizeContactPhone(item.phone).status !== "valid") return false;
          const normalized = normalizeContactPhone(item.phone).value || item.phone;
          const found = data.results[item.phone] || data.results[normalized];
          return found ? found.hasWhatsapp : true;
        })
      );
      toast.success(
        `WhatsApp validado: ${data.activeCount} ativo(s), ${data.inactiveCount} sem WhatsApp / fixo.`
      );
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao validar números no WhatsApp.");
    },
  });

  const invalidateQueueQueries = () => {
    utils.crm.prospecting.queueStatus.invalidate();
    utils.crm.prospecting.listQueue.invalidate();
  };

  const cancelQueueMutation = trpc.crm.prospecting.cancelPendingQueue.useMutation({
    onSuccess: (data) => {
      invalidateQueueQueries();
      toast.success(`${data.cancelledCount} disparo(s) pendente(s) cancelado(s).`);
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao cancelar fila pendente.");
    },
  });

  const cancelQueueItemMutation = trpc.crm.prospecting.cancelQueueItem.useMutation({
    onSuccess: (data) => {
      invalidateQueueQueries();
      if (data.cancelled) toast.success("Disparo cancelado.");
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao cancelar disparo.");
    },
  });

  const updateQueueItemMutation = trpc.crm.prospecting.updateQueueItem.useMutation({
    onSuccess: () => {
      invalidateQueueQueries();
      setEditingQueueItem(null);
      toast.success("Agendamento e mensagem atualizados com sucesso.");
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao atualizar item da fila.");
    },
  });

  const handleOpenEditQueueItem = (item: ProspectingQueueItemView) => {
    setEditingQueueItem(item);
    setEditScheduledFor(toDatetimeLocalValue(item.scheduledFor));
    setEditMessageText(item.messageText || "");
  };

  const handlePullQueueItemToNow = () => {
    const inTwoMinutes = new Date(Date.now() + 2 * 60 * 1000);
    setEditScheduledFor(toDatetimeLocalValue(inTwoMinutes));
  };

  const handleSaveEditQueueItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQueueItem) return;
    if (!editScheduledFor) {
      toast.error("Informe a data e hora do disparo.");
      return;
    }
    const parsed = new Date(editScheduledFor);
    if (Number.isNaN(parsed.getTime())) {
      toast.error("Data e hora inválidas.");
      return;
    }
    const trimmedMsg = editMessageText.trim();
    if (!trimmedMsg) {
      toast.error("A mensagem de abordagem não pode ficar vazia.");
      return;
    }
    updateQueueItemMutation.mutate({
      id: editingQueueItem.id,
      scheduledFor: parsed.toISOString(),
      message: trimmedMsg,
    });
  };

  const retryFailedItemMutation = trpc.crm.prospecting.retryFailedQueueItem.useMutation({
    onSuccess: () => {
      invalidateQueueQueries();
      toast.success("Disparo reagendado para a próxima janela comercial.");
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao reagendar disparo.");
    },
  });

  const clearFinishedQueueMutation = trpc.crm.prospecting.clearFinishedQueue.useMutation({
    onSuccess: (data) => {
      invalidateQueueQueries();
      setQueuePage(1);
      toast.success(`${data.deletedCount} registro(s) removido(s) do histórico da fila.`);
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao limpar histórico da fila.");
    },
  });

  const removeQueueItemMutation = trpc.crm.prospecting.removeQueueItem.useMutation({
    onSuccess: (data) => {
      invalidateQueueQueries();
      if (data.deleted) toast.success("Registro removido da fila.");
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao remover item da fila.");
    },
  });

  const importMutation = trpc.crm.prospecting.importLeads.useMutation({
    onSuccess: (data, variables) => {
      const importedSet = new Set(data.importedPlaceIds);
      setResults((prev) =>
        prev.map((item) =>
          importedSet.has(item.placeId) || selectedPlaceIds.includes(item.placeId)
            ? { ...item, alreadyInCrm: true, alreadyImported: true }
            : item
        )
      );
      setSelectedPlaceIds([]);
      setLastImportedCount(data.importedCount);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      utils.crm.prospecting.getSavedSearch.invalidate();

      if (validateOnImport && data.importedCount > 0) {
        const phonesToCheck = variables.items
          .map((it) => it.phone)
          .filter((p): p is string => Boolean(p && p.replace(/\D/g, "").length >= 8));
        if (phonesToCheck.length > 0) {
          validateWhatsappMutation.mutate({
            phones: phonesToCheck,
            searchId: activeSearchId ?? undefined,
          });
        }
      }

      if (data.importedCount > 0 && data.skippedDuplicatesCount > 0) {
        toast.success(
          `${data.importedCount} lead(s) importado(s) e ${data.skippedDuplicatesCount} duplicado(s) ignorado(s).`
        );
      } else if (data.importedCount > 0) {
        toast.success(`${data.importedCount} lead(s) importado(s) para a aba Leads!`);
      } else {
        toast.info("Todos os contatos selecionados já existiam no CRM.");
      }
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao importar empresas para Leads.");
    },
  });

  const activeTermsList = useMemo(() => {
    const parts = [
      ...niche
        .split(/[,;]+/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 2),
      ...extraTerms,
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of parts) {
      const k = p.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(p);
      }
      if (out.length >= 6) break;
    }
    return out;
  }, [niche, extraTerms]);

  const localFilterCounts = useMemo(() => {
    const withPhone = results.filter(
      (r) => normalizeContactPhone(r.phone).status === "valid" && r.whatsappStatus !== "inactive"
    ).length;
    const withoutWebsite = results.filter((r) => !r.website || !r.website.trim()).length;
    const rating4Plus = results.filter((r) => typeof r.rating === "number" && r.rating >= 4.0).length;
    const withoutHistory = results.filter((r) => !r.hasConversationHistory).length;
    const withHistory = results.filter((r) => Boolean(r.hasConversationHistory)).length;
    return { total: results.length, withPhone, withoutWebsite, rating4Plus, withoutHistory, withHistory };
  }, [results]);

  const displayedResults = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    return results.filter((item) => {
      if (conversationHistoryFilter === "without_history" && item.hasConversationHistory) return false;
      if (conversationHistoryFilter === "with_history" && !item.hasConversationHistory) return false;
      if (
        localQuickFilter === "with_phone" &&
        (normalizeContactPhone(item.phone).status !== "valid" || item.whatsappStatus === "inactive")
      ) {
        return false;
      }
      if (localQuickFilter === "without_website" && item.website && item.website.trim()) return false;
      if (localQuickFilter === "rating_4_plus" && !(typeof item.rating === "number" && item.rating >= 4.0)) return false;
      if (q) {
        const hay = `${item.name} ${item.address} ${item.category} ${item.matchedTerm || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [results, localSearch, localQuickFilter, conversationHistoryFilter]);

  useEffect(() => {
    const visibleSet = new Set(displayedResults.map((item) => item.placeId));
    setSelectedPlaceIds((prev) => {
      const next = prev.filter((id) => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [displayedResults]);

  const selectableItems = useMemo(
    () =>
      displayedResults.filter(
        (item) => !item.alreadyQueued && item.whatsappStatus !== "inactive"
      ),
    [displayedResults]
  );

  const selectedNewForImportCount = useMemo(
    () =>
      displayedResults.filter(
        (item) =>
          selectedPlaceIds.includes(item.placeId) &&
          !item.alreadyInCrm &&
          !item.alreadyImported
      ).length,
    [displayedResults, selectedPlaceIds]
  );

  const extractPlaceCity = (address?: string | null, fallbackCity?: string): string => {
    const cleanFallback = String(fallbackCity || "").trim();
    const rawAddr = String(address || "").trim();
    if (rawAddr) {
      const m1 = /([^,\-–]+?)\s*[-–]\s*([A-Z]{2})(?:[,\s]+\d{5}-?\d{3})?(?:[,\s]+Brasil)?$/i.exec(rawAddr);
      if (m1) {
        const parsed = m1[1].trim().replace(/^.*,/, "").trim();
        if (parsed.length >= 2) return cleanFallback || parsed;
      }
      const m2 = /,\s*([^,]{2,80}),\s*([A-Z]{2})(?:\s*,\s*Brasil)?$/i.exec(rawAddr);
      if (m2) {
        return cleanFallback || m2[1].trim();
      }
    }
    return cleanFallback;
  };

  const mapPlaceToPayload = (item: ProspectedPlaceView) => ({
    placeId: item.placeId,
    name: item.name,
    phone: item.phone,
    website: item.website,
    address: item.address,
    city: extractPlaceCity(item.address, city),
    state: stateUf,
    category: item.category,
    rating: item.rating,
    userRatingCount: item.userRatingCount,
    googleMapsUri: item.googleMapsUri,
  });

  const handleDirectOutreachSingle = (item: ProspectedPlaceView) => {
    setPreparingPlaceId(item.placeId);
    prepareDirectOutreachMutation.mutate({
      niche: item.matchedTerm || niche.trim() || "Prospecção B2B",
      city: extractPlaceCity(item.address, city),
      state: stateUf,
      searchId: activeSearchId ?? undefined,
      items: [mapPlaceToPayload(item)],
    });
  };

  const handleDirectOutreachBatch = () => {
    const itemsToPrepare = displayedResults.filter(
      (item) =>
        selectedPlaceIds.includes(item.placeId) &&
        normalizeContactPhone(item.phone).status === "valid" &&
        item.whatsappStatus !== "inactive"
    );
    if (itemsToPrepare.length === 0) {
      toast.info("Nenhuma empresa selecionada possui telefone válido com WhatsApp ativo.");
      return;
    }
    setPreparingPlaceId("__batch__");
    prepareDirectOutreachMutation.mutate({
      niche: niche.trim() || "Prospecção B2B",
      city: city.trim(),
      state: stateUf,
      searchId: activeSearchId ?? undefined,
      items: itemsToPrepare.map(mapPlaceToPayload),
    });
  };

  const allNewSelected =
    selectableItems.length > 0 &&
    selectableItems.every((item) => selectedPlaceIds.includes(item.placeId));

  const handleToggleExtraTerm = (term: string) => {
    const norm = term.trim().toLowerCase();
    setExtraTerms((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === norm);
      if (exists) return prev.filter((t) => t.toLowerCase() !== norm);
      if (prev.length >= 5) {
        toast.info("Máximo de 6 termos ativos por busca atingido.");
        return prev;
      }
      return [...prev, term.trim()];
    });
  };

  const handleSuggestSynonyms = () => {
    const base = niche.split(/[,;]+/)[0]?.trim() || "";
    if (base.length < 2) {
      toast.error("Digite um nicho principal (mín. 2 letras) para sugerir sinônimos.");
      return;
    }
    suggestSynonymsMutation.mutate({
      niche: base,
      city: city.trim() || undefined,
    });
  };

  useEffect(() => {
    let cancelled = false;
    if (!stateUf) {
      setUfCities([]);
      setLoadingCities(false);
      return;
    }

    const immediate = getCachedOrFallbackCitiesByUf(stateUf);
    setUfCities(immediate);
    setLoadingCities(true);

    void fetchCitiesByUf(stateUf)
      .then((loaded) => {
        if (!cancelled) {
          setUfCities(loaded);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingCities(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [stateUf]);

  useEffect(() => {
    if (!cityDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        cityDropdownRef.current &&
        !cityDropdownRef.current.contains(event.target as Node)
      ) {
        setCityDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [cityDropdownOpen]);

  const filteredUfCities = useMemo(
    () => filterCitiesByQuery(ufCities, city, 80),
    [ufCities, city]
  );

  const handleStateUfChange = (nextUf: string) => {
    setStateUf(nextUf);
    setCityDropdownOpen(false);
    if (!nextUf) {
      return;
    }
    const nextFallbackCities = getCachedOrFallbackCitiesByUf(nextUf);
    const matched = resolveCityForStateChange(city, nextFallbackCities);
    setCity(matched);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!niche.trim() || niche.trim().length < 2) {
      toast.error("Informe o nicho ou tipo de empresa para pesquisar.");
      return;
    }
    searchMutation.mutate({
      niche: niche.trim(),
      extraTerms,
      state: stateUf,
      city: city.trim(),
      limit,
      maxCreditsPerSearch,
      websiteFilter,
      onlyWithPhone,
      excludeWithConversationHistory,
    });
  };

  const handleToggleSelectAllNew = () => {
    if (allNewSelected) {
      setSelectedPlaceIds([]);
    } else {
      setSelectedPlaceIds(selectableItems.map((item) => item.placeId));
    }
  };

  const handleToggleItem = (placeId: string) => {
    setSelectedPlaceIds((prev) =>
      prev.includes(placeId) ? prev.filter((id) => id !== placeId) : [...prev, placeId]
    );
  };

  const handleImportSelected = () => {
    const itemsToImport = displayedResults.filter(
      (item) => selectedPlaceIds.includes(item.placeId) && !item.alreadyInCrm
    );
    if (itemsToImport.length === 0) return;

    importMutation.mutate({
      niche: niche.trim() || "Prospecção B2B",
      city: city.trim(),
      state: stateUf,
      items: itemsToImport.map((item) => mapPlaceToPayload(item)),
    });
  };

  const inputClass =
    "w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none";

  return (
    <div className="space-y-6 pb-20" data-testid="crm-prospecting-page">
      {/* Cabeçalho */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Prospecção B2B
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
              <Sparkles className="h-3 w-3" />
              Buscador de Empresas
            </span>
            {statusQuery.data && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  statusQuery.data.configured
                    ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                }`}
              >
                {statusQuery.data.configured
                  ? `Provedor: ${statusQuery.data.provider === "google_places" ? "Google Places API" : "Serper.dev"}`
                  : "Chave de API pendente"}
              </span>
            )}
            {quotaStatusQuery.data && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                  quotaStatusQuery.data.monthlyLimit <= 0 ||
                  quotaStatusQuery.data.percentUsed >= 100
                    ? "border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300"
                    : quotaStatusQuery.data.percentUsed >= 80
                      ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                      : "border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300"
                }`}
              >
                Franquia mensal: {quotaStatusQuery.data.usedThisMonth} / {quotaStatusQuery.data.monthlyLimit} créditos
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Pesquise empresas reais por nicho e região, filtre por telefone ou site e importe selecionados para Leads com deduplicação automática.
          </p>
        </div>

        {onNavigate && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setDirectOutreachLeads(null);
                setOutreachModalOpen(true);
              }}
              className="gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
            >
              <Send className="h-4 w-4" />
              Abordagem Segura WhatsApp
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onNavigate("leads")}
              className="gap-1.5 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Users className="h-4 w-4" />
              Abrir Aba Leads
            </Button>
          </div>
        )}
      </header>

      {/* Sub-abas da Prospecção B2B */}
      <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-1">
        <button
          type="button"
          onClick={() => setActiveTab("search")}
          className={`flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
            activeTab === "search"
              ? "bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 shadow-xs"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
          }`}
        >
          <Search className="h-3.5 w-3.5" />
          Buscador de Empresas
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("queue")}
          className={`flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
            activeTab === "queue"
              ? "bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 shadow-xs"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          Fila de Disparo Seguro
          {(queueStatusQuery.data?.pending ?? 0) > 0 && (
            <span className="rounded-full bg-blue-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
              {queueStatusQuery.data?.pending}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("ai_profile")}
          className={`flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
            activeTab === "ai_profile"
              ? "bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 shadow-xs"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
          }`}
        >
          <Bot className="h-3.5 w-3.5 text-indigo-500" />
          Personalidade da IA Comercial
        </button>
      </div>

      {activeTab === "ai_profile" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveAiProfileMutation.mutate({
              companyPresentation: aiPresentation,
              outreachObjective: aiObjective,
              toneAndRules: aiToneAndRules,
              qualificationCriteria: aiQualification,
              handoffMessage: aiHandoffMessage,
              conversationStyle: aiConversationStyle,
              responseLength: aiResponseLength,
              autoGreeting: aiAutoGreeting,
              companyPhone: aiCompanyPhone,
              companyEmail: aiCompanyEmail,
              companyWebsite: aiCompanyWebsite,
              companySummary: aiCompanySummary,
              portfolioTriggers: aiPortfolioTriggers,
            });
          }}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Personalidade &amp; Diretrizes da IA Comercial (Prospecção B2B)
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Personalize como a IA do MegaDesk deve responder leads abordados via Prospecção B2B — incluindo navegação automática em URAs/menus numéricos do WhatsApp até chegar ao setor comercial ou de compras.
              </p>
            </div>
            {aiProfileQuery.data?.configured && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Perfil Personalizado Ativo
              </span>
            )}
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                1. Apresentação da Nossa Empresa
              </label>
              <textarea
                rows={4}
                value={aiPresentation}
                onChange={(e) => setAiPresentation(e.target.value)}
                placeholder="Ex.: Somos a FaYerS, distribuidora especializada em insumos de manutenção e EPIs para redes de supermercados e indústrias no Paraná..."
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Quem somos, o que vendemos/fazemos e principais diferenciais.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                2. Objetivo da Prospecção
              </label>
              <textarea
                rows={4}
                value={aiObjective}
                onChange={(e) => setAiObjective(e.target.value)}
                placeholder="Ex.: Identificar o comprador ou gerente responsável, entender demanda para cotação semanal e agendar envio de catálogo / proposta comercial..."
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                O que a IA deve buscar alcançar na conversa inicial (e qual setor escolher em URAs).
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                3. Tom de Voz e Regras Comerciais
              </label>
              <textarea
                rows={4}
                value={aiToneAndRules}
                onChange={(e) => setAiToneAndRules(e.target.value)}
                placeholder="Ex.: Tom consultivo, cordial e direto. Nunca inventar preços sem tabela; responder com mensagens curtas de WhatsApp; respeitar menus automáticos..."
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Estilo de comunicação, objeções frequentes e o que nunca dizer.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                4. Quando Qualificar e Transferir para Humano
              </label>
              <textarea
                rows={4}
                value={aiQualification}
                onChange={(e) => setAiQualification(e.target.value)}
                placeholder="Ex.: Assim que o lead informar nome do comprador, produto/demanda ou pedir tabela de preços/orçamento, qualificar no Funil e chamar nosso consultor..."
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Critérios mínimos para mover automaticamente para o Funil de Vendas.
              </p>
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                5. Mensagem de Encaminhamento (após qualificar)
              </label>
              <textarea
                rows={3}
                value={aiHandoffMessage}
                onChange={(e) => setAiHandoffMessage(e.target.value)}
                placeholder="Perfeito! Já anotei as informações aqui e passei para o nosso time comercial preparar seu orçamento. Em instantes um consultor já te chama por aqui!"
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Opcional: deixe vazio para a própria IA responder de forma contextualizada com base na conversa, ou preencha uma mensagem fixa (aceita <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-[10px]">{"{empresa}"}</code> e <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-[10px]">{"{contato}"}</code>).
              </p>
            </div>
          </div>

          {/* 6. Comportamento Humanizado, Anti-Textão & Saudação Brasília */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                6. Comportamento Humanizado, Anti-Textão &amp; Saudação (Brasília)
              </h3>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Estilo da Conversa
                </label>
                <select
                  value={aiConversationStyle}
                  onChange={(e) => setAiConversationStyle(e.target.value as any)}
                  className={inputClass}
                >
                  <option value="natural_consultivo">Natural e Consultivo (recomendado)</option>
                  <option value="direto_objetivo">Direto e Objetivo</option>
                  <option value="cordial_proximo">Cordial e Próximo</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tamanho das Respostas (Anti-Textão)
                </label>
                <select
                  value={aiResponseLength}
                  onChange={(e) => setAiResponseLength(e.target.value as any)}
                  className={inputClass}
                >
                  <option value="curto">Curto — estilo WhatsApp (1 a 3 frases)</option>
                  <option value="equilibrado">Equilibrado — 2 a 4 frases</option>
                  <option value="detalhado">Detalhado controlado</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Saudação Automática (America/Sao_Paulo)
                </label>
                <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiAutoGreeting}
                    onChange={(e) => setAiAutoGreeting(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    Ajustar Bom dia / Boa tarde / Boa noite no horário real de Brasília
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* 7. Dados Oficiais da Empresa (evita placeholders inventados pela IA) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-4">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  7. Dados Oficiais da Empresa (Fonte Única da IA)
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                A IA usará exclusivamente os contatos informados abaixo e nunca inventará telefones ou e-mails fictícios.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Phone className="h-3.5 w-3.5 text-emerald-500" />
                  Telefone / WhatsApp Oficial
                </label>
                <input
                  type="text"
                  value={aiCompanyPhone}
                  onChange={(e) => setAiCompanyPhone(e.target.value)}
                  placeholder="Ex.: (41) 99999-0000"
                  className={inputClass}
                />
              </div>
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Mail className="h-3.5 w-3.5 text-indigo-500" />
                  E-mail Comercial
                </label>
                <input
                  type="email"
                  value={aiCompanyEmail}
                  onChange={(e) => setAiCompanyEmail(e.target.value)}
                  placeholder="Ex.: comercial@suaempresa.com.br"
                  className={inputClass}
                />
              </div>
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Globe className="h-3.5 w-3.5 text-sky-500" />
                  Site / Portfólio Web
                </label>
                <input
                  type="text"
                  value={aiCompanyWebsite}
                  onChange={(e) => setAiCompanyWebsite(e.target.value)}
                  placeholder="Ex.: https://suaempresa.com.br"
                  className={inputClass}
                />
              </div>
              <div className="space-y-1.5 md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Resumo Essencial da Empresa (produtos, diferenciais e condições gerais)
                </label>
                <textarea
                  rows={3}
                  value={aiCompanySummary}
                  onChange={(e) => setAiCompanySummary(e.target.value)}
                  placeholder="Ex.: Atendemos Curitiba e região com entrega e montagem inclusa. Trabalhamos com estruturas Q15 metálicas, unifilas e backdrops sob medida..."
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {/* 8. Portfólio em PDF & Gatilho de Envio Automático */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    8. Portfólio em PDF &amp; Gatilhos de Envio Automático
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Quando o lead mencionar um dos gatilhos abaixo ou solicitar o material, a IA envia automaticamente o PDF pelo WhatsApp com uma mensagem curta.
                </p>
              </div>
              <div>
                <input
                  ref={portfolioFileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={handlePortfolioFileSelected}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadPortfolioPdfMutation.isPending}
                  onClick={() => portfolioFileInputRef.current?.click()}
                  className="gap-1.5 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300"
                >
                  {uploadPortfolioPdfMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {uploadPortfolioPdfMutation.isPending ? "Enviando PDF..." : "Anexar PDF do Portfólio"}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Palavras / Gatilhos para Envio Automático (separados por vírgula)
              </label>
              <input
                type="text"
                value={aiPortfolioTriggers}
                onChange={(e) => setAiPortfolioTriggers(e.target.value)}
                placeholder="portfolio, portfólio, catálogo, apresentação, pdf, materiais"
                className={inputClass}
              />
            </div>

            {(aiProfileQuery.data?.portfolioFiles?.length ?? 0) > 0 ? (
              <div className="space-y-2">
                {aiProfileQuery.data!.portfolioFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="h-4 w-4 text-rose-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {file.fileName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          PDF • {(file.byteSize / 1024).toFixed(file.byteSize >= 1024 * 1024 ? 0 : 1)} KB
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={file.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-3 w-3" />
                        Visualizar
                      </a>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={deletePortfolioPdfMutation.isPending}
                        onClick={() => deletePortfolioPdfMutation.mutate({ fileId: file.id })}
                        className="h-7 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum PDF de portfólio anexado ainda. Clique em <strong>Anexar PDF do Portfólio</strong> (máx. 10 MB, até 5 arquivos por empresa).
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Navegação automática em menus WhatsApp (URA) já está ativada nas diretrizes da IA B2B.
            </span>
            <Button
              type="submit"
              disabled={saveAiProfileMutation.isPending}
              className="gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
            >
              {saveAiProfileMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {saveAiProfileMutation.isPending ? "Salvando..." : "Salvar Instruções da IA"}
            </Button>
          </div>
        </form>
      ) : activeTab === "queue" ? (
        (() => {
          const queueData = queueListQuery.data;
          const counts = queueData?.counts ?? {
            scheduled: queueStatusQuery.data?.pending ?? 0,
            sent: Math.max(
              0,
              (queueStatusQuery.data?.sentTotal ?? 0) -
                (queueStatusQuery.data?.conversion?.qualified ?? 0) -
                (queueStatusQuery.data?.conversion?.dismissed ?? 0)
            ),
            completed:
              (queueStatusQuery.data?.conversion?.qualified ?? 0) +
              (queueStatusQuery.data?.conversion?.dismissed ?? 0),
            failed:
              (queueStatusQuery.data?.failed ?? 0) +
              (queueStatusQuery.data?.cancelled ?? 0) +
              (queueStatusQuery.data?.skipped ?? 0),
            all:
              (queueStatusQuery.data?.pending ?? 0) +
              (queueStatusQuery.data?.sentTotal ?? 0) +
              (queueStatusQuery.data?.failed ?? 0) +
              (queueStatusQuery.data?.cancelled ?? 0) +
              (queueStatusQuery.data?.skipped ?? 0),
          };
          const resolvedTab: ProspectingQueueTab =
            queueTab ?? queueData?.activeTab ?? (counts.scheduled > 0 ? "scheduled" : "all");
          const queueItems = queueData?.items ?? [];
          const totalQueueItems = queueData?.totalCount ?? 0;
          const totalQueuePages = queueData?.totalPages ?? 1;
          const fromQueueIdx = totalQueueItems === 0 ? 0 : (queuePage - 1) * queuePageSize + 1;
          const toQueueIdx = Math.min(queuePage * queuePageSize, totalQueueItems);

          const formatBrDateTime = (raw: string | null | undefined) => {
            if (!raw) return "—";
            const d = new Date(raw);
            if (Number.isNaN(d.getTime())) return "—";
            const dayMonth = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
            const hhmm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
            return `${dayMonth} às ${hhmm}`;
          };

          const formatBrPhone = (raw: string) => {
            const digits = String(raw || "").replace(/\D/g, "");
            const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
            if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
            if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
            return raw ? `+${digits || raw}` : "—";
          };

          const queuePageNumbers = (() => {
            if (totalQueuePages <= 7) {
              return Array.from({ length: totalQueuePages }, (_, i) => i + 1);
            }
            const pages: Array<number | "ellipsis"> = [1];
            const start = Math.max(2, queuePage - 1);
            const end = Math.min(totalQueuePages - 1, queuePage + 1);
            if (start > 2) pages.push("ellipsis");
            for (let p = start; p <= end; p++) pages.push(p);
            if (end < totalQueuePages - 1) pages.push("ellipsis");
            pages.push(totalQueuePages);
            return pages;
          })();

          return (
            <div className="space-y-5">
              {/* 4 KPI Cards Executivos */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Na Fila (Agendados)
                    </p>
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                      <Clock className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {counts.scheduled}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Envios hoje: {queueStatusQuery.data?.sentToday ?? 0} / {queueStatusQuery.data?.dailyLimit ?? 40}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Disparados / Respondidos
                    </p>
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                      <Send className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {counts.sent}
                  </p>
                  <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                    {queueStatusQuery.data?.conversion?.replied ?? 0} respondido(s) no WhatsApp
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Qualificados no Funil
                    </p>
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                      <CheckCircle2 className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {queueStatusQuery.data?.conversion?.qualified ?? counts.completed}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {queueStatusQuery.data?.conversion?.dismissed ?? 0} sem interesse
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Falhas / Cancelados
                    </p>
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                      <XCircle className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {counts.failed}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {queueStatusQuery.data?.failed ?? 0} falha(s) • {queueStatusQuery.data?.cancelled ?? 0} cancelado(s)
                  </p>
                </div>
              </div>

              {/* Barra de Controle do Motor & Ações Rápidas */}
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    </span>
                    Motor ativo
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {queueStatusQuery.data?.withinBusinessWindow
                      ? "Janela comercial ativa — envios cadenciados com jitter automático"
                      : "Fora da janela comercial — próximos envios retomam automaticamente no próximo horário"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setOutreachModalOpen(true)}
                    className="gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Nova Campanha
                  </Button>

                  {counts.scheduled > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={cancelQueueMutation.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Cancelar todos os ${counts.scheduled} disparo(s) pendente(s) na fila?`
                          )
                        ) {
                          cancelQueueMutation.mutate();
                        }
                      }}
                      className="gap-1.5 text-xs font-semibold"
                    >
                      <PauseCircle className="h-3.5 w-3.5" />
                      Cancelar Pendentes ({counts.scheduled})
                    </Button>
                  )}

                  {(counts.failed > 0 || counts.completed > 0 || counts.sent > 0) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={clearFinishedQueueMutation.isPending}
                      onClick={() => {
                        if (counts.failed > 0) {
                          if (
                            window.confirm(
                              `Limpar ${counts.failed} registro(s) com falha/cancelado do histórico da fila? (Os leads no CRM permanecem preservados)`
                            )
                          ) {
                            clearFinishedQueueMutation.mutate({ scope: "failed_and_cancelled" });
                          }
                        } else if (
                          window.confirm(
                            "Limpar todos os disparos já finalizados do histórico da fila? (Os leads e conversas no CRM permanecem preservados)"
                          )
                        ) {
                          clearFinishedQueueMutation.mutate({ scope: "all_finished" });
                        }
                      }}
                      className="gap-1.5 border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Limpar Histórico
                    </Button>
                  )}

                  {onNavigate && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onNavigate("pipeline")}
                      className="gap-1.5 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
                    >
                      <Target className="h-3.5 w-3.5 text-blue-500" />
                      Abrir Funil de Vendas
                    </Button>
                  )}
                </div>
              </div>

              {/* Abas por Status + Busca + Itens por página */}
              <div className="space-y-3 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                  <div
                    role="tablist"
                    aria-label="Filtrar fila por status"
                    className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/90 p-1 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {(
                      [
                        { id: "scheduled" as const, label: "Aguardando Envio", count: counts.scheduled },
                        { id: "sent" as const, label: "Enviados & Respondidos", count: counts.sent },
                        { id: "completed" as const, label: "Triagem Concluída", count: counts.completed },
                        { id: "failed" as const, label: "Falhas & Cancelados", count: counts.failed },
                        { id: "all" as const, label: "Todos", count: counts.all },
                      ] as const
                    ).map((tabItem) => {
                      const active = resolvedTab === tabItem.id;
                      return (
                        <button
                          key={tabItem.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setQueueTab(tabItem.id);
                            setQueuePage(1);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                            active
                              ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                              : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                          }`}
                        >
                          <span>{tabItem.label}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                              active
                                ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                                : "bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                            }`}
                          >
                            {tabItem.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 sm:w-72 sm:flex-none">
                      <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Buscar empresa, telefone ou mensagem..."
                        value={queueSearch}
                        onChange={(e) => {
                          setQueueSearch(e.target.value);
                          setQueuePage(1);
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
                      />
                    </div>

                    <select
                      aria-label="Itens por página na fila"
                      value={queuePageSize}
                      onChange={(e) => {
                        setQueuePageSize(Number(e.target.value) as 15 | 25 | 50);
                        setQueuePage(1);
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                    >
                      <option value={15}>15 / pág.</option>
                      <option value={25}>25 / pág.</option>
                      <option value={50}>50 / pág.</option>
                    </select>
                  </div>
                </div>

                {/* Tabela Estruturada e Compacta */}
                <div className="overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-800">
                  {queueListQuery.isLoading ? (
                    <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      Carregando fila de disparo...
                    </div>
                  ) : queueItems.length === 0 ? (
                    <div className="p-10 text-center space-y-2">
                      <ShieldCheck className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Nenhum disparo encontrado nesta aba
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {queueSearch
                          ? "Tente ajustar o termo de busca ou alternar de aba."
                          : "Importe leads ou selecione empresas na busca para iniciar uma campanha segura."}
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                            <th className="px-4 py-2.5">Empresa &amp; Telefone</th>
                            <th className="px-3 py-2.5">Prévia da Mensagem</th>
                            <th className="px-3 py-2.5">Horário / Timeline</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-4 py-2.5 text-right">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                          {queueItems.map((item) => (
                            <tr
                              key={item.id}
                              className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/40"
                            >
                              {/* Empresa & Telefone */}
                              <td className="px-4 py-3 align-middle">
                                <p className="max-w-[230px] truncate text-sm font-semibold text-slate-900 dark:text-slate-100" title={item.companyName}>
                                  {item.companyName}
                                </p>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="font-mono">{formatBrPhone(item.phone)}</span>
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    {item.windowStart}–{item.windowEnd}
                                  </span>
                                </div>
                              </td>

                              {/* Prévia da Mensagem */}
                              <td className="px-3 py-3 align-middle max-w-[300px]">
                                <p
                                  className="line-clamp-2 text-xs text-slate-600 dark:text-slate-300"
                                  title={item.messageText}
                                >
                                  {item.messageText || "—"}
                                </p>
                                {item.messageText && item.messageText.length > 80 && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewQueueItem(item)}
                                    className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                                  >
                                    <Eye className="h-3 w-3" />
                                    Ver completo
                                  </button>
                                )}
                              </td>

                              {/* Horário / Timeline */}
                              <td className="px-3 py-3 align-middle whitespace-nowrap">
                                {item.effectiveStatus === "pending" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                                    <Clock className="h-3 w-3" />
                                    Agendado: {formatBrDateTime(item.scheduledFor)}
                                  </span>
                                ) : item.effectiveStatus === "failed" ||
                                  item.effectiveStatus === "cancelled" ||
                                  item.effectiveStatus === "skipped" ? (
                                  <div className="space-y-0.5 max-w-[230px] whitespace-normal">
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                      Agendado: {formatBrDateTime(item.scheduledFor)}
                                    </p>
                                    {item.errorMessage && (
                                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 line-clamp-2" title={item.errorMessage}>
                                        {item.errorMessage}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex flex-col gap-1">
                                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                      Enviado: {formatBrDateTime(item.sentAt || item.scheduledFor)}
                                    </span>
                                    {item.repliedAt && (
                                      <span className="inline-flex w-fit items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                                        Respondido
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>

                              {/* Status */}
                              <td className="px-3 py-3 align-middle whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                    item.effectiveStatus === "qualified"
                                      ? "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                                      : item.effectiveStatus === "replied"
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                                        : item.effectiveStatus === "sent"
                                          ? "border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                          : item.effectiveStatus === "pending"
                                            ? "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                                            : item.effectiveStatus === "failed"
                                              ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                                              : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                                  }`}
                                >
                                  {item.effectiveStatus === "pending"
                                    ? "Agendado"
                                    : item.effectiveStatus === "sent"
                                      ? "Enviado"
                                      : item.effectiveStatus === "replied"
                                        ? "Respondido"
                                        : item.effectiveStatus === "qualified"
                                          ? "Qualificado"
                                          : item.effectiveStatus === "dismissed"
                                            ? "Sem Interesse"
                                            : item.effectiveStatus === "failed"
                                              ? "Falha"
                                              : item.effectiveStatus === "cancelled"
                                                ? "Cancelado"
                                                : "Pulado"}
                                </span>
                              </td>

                              {/* Ações Rápidas */}
                              <td className="px-4 py-3 align-middle text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {item.effectiveStatus === "pending" && (
                                    <>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        title="Editar agendamento e mensagem"
                                        disabled={updateQueueItemMutation.isPending}
                                        onClick={() => handleOpenEditQueueItem(item)}
                                        className="h-7 gap-1 border-blue-200 px-2 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950/50"
                                      >
                                        <Pencil className="h-3 w-3" />
                                        Editar
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={cancelQueueItemMutation.isPending}
                                        onClick={() => cancelQueueItemMutation.mutate({ queueId: item.id })}
                                        className="h-7 gap-1 border-amber-200 px-2 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-400 dark:hover:bg-amber-950/50"
                                      >
                                        <Ban className="h-3 w-3" />
                                        Cancelar
                                      </Button>
                                    </>
                                  )}

                                  {(item.effectiveStatus === "sent" ||
                                    item.effectiveStatus === "replied") && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        if (onClientNavigate) {
                                          onClientNavigate({
                                            crmClientId: item.leadId,
                                            phone: item.phone,
                                            channel: "whatsapp",
                                          });
                                        } else {
                                          onNavigate?.("leads");
                                        }
                                      }}
                                      className="h-7 gap-1 border-emerald-200 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                                    >
                                      <MessageSquare className="h-3 w-3" />
                                      Abrir Conversa
                                    </Button>
                                  )}

                                  {item.effectiveStatus === "qualified" && onNavigate && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => onNavigate("pipeline")}
                                      className="h-7 gap-1 border-indigo-200 px-2 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
                                    >
                                      <Target className="h-3 w-3" />
                                      Ver no Funil
                                    </Button>
                                  )}

                                  {(item.effectiveStatus === "failed" ||
                                    item.effectiveStatus === "cancelled" ||
                                    item.effectiveStatus === "skipped") && (
                                    <>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={retryFailedItemMutation.isPending}
                                        onClick={() =>
                                          retryFailedItemMutation.mutate({ queueId: item.id })
                                        }
                                        className="h-7 gap-1 border-blue-200 px-2 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-400 dark:hover:bg-blue-950/50"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Reenviar
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={removeQueueItemMutation.isPending}
                                        onClick={() =>
                                          removeQueueItemMutation.mutate({ queueId: item.id })
                                        }
                                        className="h-7 gap-1 border-rose-200 px-2 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        Remover
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Barra de Paginação no Rodapé */}
                <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    Mostrando{" "}
                    <strong className="font-semibold text-slate-900 dark:text-slate-100">
                      {fromQueueIdx}–{toQueueIdx}
                    </strong>{" "}
                    de{" "}
                    <strong className="font-semibold text-slate-900 dark:text-slate-100">
                      {totalQueueItems}
                    </strong>{" "}
                    disparos
                  </span>

                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={queuePage <= 1}
                      onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                      className="h-8 gap-1 px-2.5 text-xs dark:border-slate-800"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Anterior
                    </Button>

                    {queuePageNumbers.map((pItem, idx) =>
                      pItem === "ellipsis" ? (
                        <span key={`q-el-${idx}`} className="px-1.5 text-xs text-slate-400">
                          ...
                        </span>
                      ) : (
                        <button
                          key={pItem}
                          type="button"
                          onClick={() => setQueuePage(pItem)}
                          className={`h-8 min-w-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                            queuePage === pItem
                              ? "bg-blue-600 text-white shadow-xs"
                              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                          }`}
                        >
                          {pItem}
                        </button>
                      )
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={queuePage >= totalQueuePages}
                      onClick={() => setQueuePage((p) => Math.min(totalQueuePages, p + 1))}
                      className="h-8 gap-1 px-2.5 text-xs dark:border-slate-800"
                    >
                      Próxima
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>

              {/* Modal discreto para ver mensagem completa */}
              <Dialog
                open={Boolean(previewQueueItem)}
                onOpenChange={(open) => {
                  if (!open) setPreviewQueueItem(null);
                }}
              >
                <DialogContent className="sm:max-w-lg bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800">
                  <DialogHeader>
                    <DialogTitle className="text-slate-900 dark:text-slate-100">
                      {previewQueueItem?.companyName}
                    </DialogTitle>
                    <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
                      Mensagem da campanha de prospecção B2B
                    </DialogDescription>
                  </DialogHeader>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 text-xs whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                    {previewQueueItem?.messageText}
                  </div>
                </DialogContent>
              </Dialog>

              {/* Modal de edição de agendamento e mensagem do item pendente da fila */}
              <Dialog
                open={Boolean(editingQueueItem)}
                onOpenChange={(open) => {
                  if (!open && !updateQueueItemMutation.isPending) {
                    setEditingQueueItem(null);
                  }
                }}
              >
                <DialogContent className="sm:max-w-xl bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                  <form onSubmit={handleSaveEditQueueItem} className="space-y-4">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400">
                          <Pencil className="h-4 w-4" />
                        </span>
                        Editar Disparo Agendado
                      </DialogTitle>
                      <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
                        {editingQueueItem?.companyName}
                        {editingQueueItem?.phone
                          ? ` • ${formatBrPhone(editingQueueItem.phone)}`
                          : ""}
                      </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3.5">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="queue-edit-scheduled-for"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Data e Hora do Disparo
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            id="queue-edit-scheduled-for"
                            type="datetime-local"
                            value={editScheduledFor}
                            onChange={(e) => setEditScheduledFor(e.target.value)}
                            required
                            className="h-9 flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handlePullQueueItemToNow}
                            className="h-9 shrink-0 gap-1.5 rounded-xl border-emerald-300 dark:border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/40 px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                          >
                            <Clock className="h-3.5 w-3.5" />
                            Puxar para agora (próximos 2 min)
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="queue-edit-message"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Mensagem de Abordagem
                        </label>
                        <textarea
                          id="queue-edit-message"
                          rows={6}
                          value={editMessageText}
                          onChange={(e) => setEditMessageText(e.target.value)}
                          placeholder="Digite a mensagem que será enviada para esta empresa..."
                          required
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        />
                      </div>
                    </div>

                    <DialogFooter className="gap-2 sm:gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={updateQueueItemMutation.isPending}
                        onClick={() => setEditingQueueItem(null)}
                        className="rounded-xl border-slate-200 dark:border-slate-700 text-xs"
                      >
                        Cancelar
                      </Button>
                      <Button
                        type="submit"
                        disabled={updateQueueItemMutation.isPending}
                        className="gap-1.5 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500"
                      >
                        {updateQueueItemMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        Salvar alterações
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          );
        })()
      ) : (
        <>

      {/* Banner de configuração pendente */}
      {(configWarning || (statusQuery.data && !statusQuery.data.configured)) && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-semibold text-sm">Provedor de busca B2B não configurado</p>
            <p className="text-amber-800 dark:text-amber-300">
              {configWarning ||
                "Para ativar a pesquisa de empresas reais, configure GOOGLE_PLACES_API_KEY (primário) ou SERPER_API_KEY (alternativo) nas variáveis de ambiente da VPS."}
            </p>
          </div>
        </div>
      )}

      {/* Card de Filtros */}
      <form
        onSubmit={handleSearch}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4"
      >
        {/* Campo Multi-Termo + Sugerir Sinônimos */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Nicho / Palavra-chave (aceita múltiplos termos separados por vírgula) *
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Até 6 termos simultâneos
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Ex.: Mercado, Supermercado, Minimercado ou Oficina Mecânica..."
              className={`${inputClass} flex-1`}
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleSuggestSynonyms}
              disabled={suggestSynonymsMutation.isPending || niche.trim().length < 2}
              className="shrink-0 gap-1.5 rounded-xl border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-xs font-semibold"
            >
              {suggestSynonymsMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Sugerir Sinônimos
            </Button>
          </div>

          {/* Chips de termos extras ativos */}
          {extraTerms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                Sinônimos ativos:
              </span>
              {extraTerms.map((term) => (
                <span
                  key={term}
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-200"
                >
                  {term}
                  <button
                    type="button"
                    onClick={() => handleToggleExtraTerm(term)}
                    className="rounded-full p-0.5 hover:bg-indigo-200/70 dark:hover:bg-indigo-800/70"
                    title={`Remover ${term}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Chips sugeridos clicáveis */}
          {suggestedSynonyms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 px-3 py-2">
              <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 mr-1">
                {synonymSource === "ai" ? "Sugestões IA:" : "Sinônimos:"}
              </span>
              {suggestedSynonyms.map((syn) => {
                const isAdded = extraTerms.some((t) => t.toLowerCase() === syn.toLowerCase());
                return (
                  <button
                    key={syn}
                    type="button"
                    onClick={() => handleToggleExtraTerm(syn)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                      isAdded
                        ? "border-indigo-500 bg-indigo-600 text-white"
                        : "border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 hover:border-indigo-400"
                    }`}
                  >
                    {isAdded ? <CheckCircle2 className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    {syn}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Sugestões rápidas:</span>
            {QUICK_NICHES.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => {
                  setNiche(suggestion);
                  setSuggestedSynonyms([]);
                }}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  niche === suggestion
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                    : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-300"
                }`}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>

        {/* Grid de filtros regionais e critérios */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="prospecting-state-select"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300"
            >
              Estado (UF)
            </label>
            <select
              id="prospecting-state-select"
              value={stateUf}
              onChange={(e) => handleStateUfChange(e.target.value)}
              className={inputClass}
            >
              {BRAZILIAN_STATES.map((st) => (
                <option key={st.uf || "all"} value={st.uf}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 relative" ref={cityDropdownRef}>
            <label
              htmlFor="prospecting-city-combobox"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300"
            >
              Cidade
            </label>
            <div className="relative">
              <input
                id="prospecting-city-combobox"
                type="text"
                role="combobox"
                aria-expanded={cityDropdownOpen}
                aria-autocomplete="list"
                aria-controls="prospecting-city-listbox"
                value={city}
                onFocus={() => setCityDropdownOpen(true)}
                onChange={(e) => {
                  setCity(e.target.value);
                  setCityDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setCityDropdownOpen(false);
                  } else if (e.key === "ArrowDown" && !cityDropdownOpen) {
                    setCityDropdownOpen(true);
                  }
                }}
                placeholder={
                  stateUf
                    ? `Filtrar ou digitar cidade (${stateUf})...`
                    : "Digite o nome da cidade..."
                }
                autoComplete="off"
                className={`${inputClass} pr-14`}
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {loadingCities && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                )}
                {city && (
                  <button
                    type="button"
                    aria-label="Limpar cidade"
                    onClick={() => {
                      setCity("");
                      setCityDropdownOpen(true);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Abrir lista de cidades"
                  onClick={() => setCityDropdownOpen((prev) => !prev)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${
                      cityDropdownOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </div>
            </div>

            {cityDropdownOpen && (
              <div
                id="prospecting-city-listbox"
                role="listbox"
                aria-label="Cidades disponíveis"
                className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-xl"
              >
                {!stateUf ? (
                  <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Selecione um Estado (UF) para listar os municípios ou digite a cidade livremente.
                  </div>
                ) : filteredUfCities.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Nenhuma cidade encontrada para &quot;{city}&quot; em {stateUf}. Você pode manter o texto digitado.
                  </div>
                ) : (
                  <>
                    <div className="sticky top-0 border-b border-slate-100 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Municípios de {stateUf} ({ufCities.length})
                    </div>
                    {filteredUfCities.map((cityName) => {
                      const isCurrent =
                        cityName.toLowerCase() === city.trim().toLowerCase();
                      return (
                        <button
                          key={cityName}
                          type="button"
                          role="option"
                          aria-selected={isCurrent}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setCity(cityName);
                            setCityDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition cursor-pointer ${
                            isCurrent
                              ? "bg-blue-50 dark:bg-blue-950/60 font-semibold text-blue-700 dark:text-blue-300"
                              : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                        >
                          <span className="truncate">{cityName}</span>
                          {isCurrent && (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                          )}
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Quantidade
            </label>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className={inputClass}
            >
              <option value={20}>Até 20 empresas</option>
              <option value={40}>Até 40 empresas</option>
              <option value={60}>Até 60 empresas</option>
              <option value={100}>Até 100 empresas</option>
              <option value={150}>Até 150 empresas</option>
              <option value={200}>Até 200 empresas</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Teto de créditos (busca)
            </label>
            <input
              type="number"
              min={5}
              max={50}
              step={1}
              value={maxCreditsPerSearch}
              onChange={(e) =>
                setMaxCreditsPerSearch(
                  Math.max(1, Math.min(60, Number.parseInt(e.target.value || "15", 10) || 15))
                )
              }
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Filtro de Site
            </label>
            <select
              value={websiteFilter}
              onChange={(e) => setWebsiteFilter(e.target.value as WebsiteFilter)}
              className={inputClass}
            >
              <option value="all">Todos</option>
              <option value="with_website">Apenas com site</option>
              <option value="without_website">Apenas sem site</option>
            </select>
          </div>
        </div>

        {/* Rodapé do Card de Filtros */}
        <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithPhone}
                  onChange={(e) => setOnlyWithPhone(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                />
                Apenas empresas com telefone
              </label>

              <label
                className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                title="Exclui empresas que já possuem histórico de conversa no MegaDesk para trazer empresas novas logo na busca"
              >
                <input
                  type="checkbox"
                  checked={excludeWithConversationHistory}
                  onChange={(e) => setExcludeWithConversationHistory(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-amber-500 focus:ring-amber-500"
                />
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>Sem histórico de conversa</span>
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    (exclui empresas já conversadas no MegaDesk)
                  </span>
                </span>
              </label>
            </div>

            <Button
              type="submit"
              disabled={searchMutation.isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white font-semibold gap-2 px-5"
            >
              {searchMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Pesquisando Empresas...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Pesquisar Empresas
                </>
              )}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              Termos ativos: <strong className="text-slate-700 dark:text-slate-200">{Math.max(1, activeTermsList.length)}</strong>
            </span>
            <span>•</span>
            <span>
              Limite: <strong className="text-slate-700 dark:text-slate-200">{limit} empresas</strong>
            </span>
            <span>•</span>
            <span>
              Teto: <strong className="text-slate-700 dark:text-slate-200">até {maxCreditsPerSearch} créditos</strong>
            </span>
            {quotaStatusQuery.data && (
              <>
                <span>•</span>
                <span>
                  Saldo: <strong className="text-slate-700 dark:text-slate-200">{quotaStatusQuery.data.remainingThisMonth} créditos</strong>
                </span>
              </>
            )}
          </div>
        </div>
      </form>

      {/* Banner de confirmação pós-importação */}
      {lastImportedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/35 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lastImportedCount} empresa(s) importada(s) para a aba Leads com sucesso!
            </span>
          </div>
          {onNavigate && (
            <Button
              type="button"
              size="sm"
              onClick={() => onNavigate("leads")}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1.5"
            >
              <Users className="h-3.5 w-3.5" />
              Abrir Aba Leads
            </Button>
          )}
        </div>
      )}

      {/* Banner informativo de Resumo da Busca (termos, regiões e motivo de encerramento) */}
      {searchMeta && (
        <div
          data-testid="prospecting-search-meta-banner"
          className="flex items-start gap-3 rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/80 dark:bg-blue-950/30 px-4 py-3 text-xs text-blue-900 dark:text-blue-200"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <div className="space-y-1 min-w-0">
            <p>
              <strong className="tabular-nums">{searchMeta.uniqueFound}</strong> empresa(s) única(s) encontrada(s) usando{" "}
              <strong className="tabular-nums">{searchMeta.creditsUsed}</strong> crédito(s).{" "}
              {searchMeta.stopReason === "monthly_quota_reached"
                ? "Parada suave: seu saldo mensal de créditos foi utilizado integralmente."
                : searchMeta.stopReason === "credit_cap_reached"
                  ? "Parada suave: teto de créditos por busca atingido. Para ampliar ainda mais, aumente o teto."
                  : searchMeta.stopReason === "exhausted"
                    ? "Cobertura concluída: não foram encontradas novas empresas únicas para os filtros informados."
                    : "Limite solicitado atingido com sucesso."}
            </p>
            <p className="text-[11px] text-blue-800/90 dark:text-blue-300/90">
              <strong>Termos usados:</strong> {searchMeta.searchedTerms.join(", ")}
              {searchMeta.expandedTerms && searchMeta.expandedTerms.length > 0 && (
                <span> (expansão automática: {searchMeta.expandedTerms.join(", ")})</span>
              )}
              {searchMeta.searchedRegions && searchMeta.searchedRegions.length > 0 && (
                <>
                  {" · "}
                  <strong>Regiões:</strong> {searchMeta.searchedRegions.join(", ")}
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Seletor de Pesquisas Salvas (zero créditos) */}
      {(savedSearchesQuery.data?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 shrink-0">
              <History className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Pesquisas Salvas ({savedSearchesQuery.data?.length ?? 0})
            </span>
            <select
              value={activeSearchId || savedSearchesQuery.data?.[0]?.id || ""}
              onChange={(e) => {
                const nextId = e.target.value;
                setActiveSearchId(nextId || null);
                setHydratedSearchId(null);
                setSelectedPlaceIds([]);
                setSearchMeta(null);
              }}
              className="h-9 min-w-[260px] flex-1 max-w-xl rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              {savedSearchesQuery.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.niche} • {[s.city, s.state].filter(Boolean).join("/") || "Brasil"} ({s.resultsCount} empresas) —{" "}
                  {new Date(s.createdAt).toLocaleDateString("pt-BR")}
                </option>
              ))}
            </select>
          </div>
          {activeSearchId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={deleteSavedSearchMutation.isPending}
              onClick={() => {
                if (window.confirm("Excluir esta pesquisa salva do histórico?")) {
                  deleteSavedSearchMutation.mutate({ searchId: activeSearchId });
                }
              }}
              className="h-8 gap-1.5 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir pesquisa
            </Button>
          )}
        </div>
      )}

      {/* Resultados */}
      {hasSearched && !configWarning && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allNewSelected}
                  disabled={selectableItems.length === 0}
                  onChange={handleToggleSelectAllNew}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                />
                Selecionar Todos ({selectableItems.length})
              </label>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                • {displayedResults.length} de {results.length} resultado(s) para &quot;{lastQuery}&quot;
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {results.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={validateWhatsappMutation.isPending}
                  onClick={() => {
                    const targetPhones = (
                      selectedPlaceIds.length > 0
                        ? results.filter((r) => selectedPlaceIds.includes(r.placeId))
                        : displayedResults
                    )
                      .map((r) => r.phone)
                      .filter(Boolean);
                    if (targetPhones.length === 0) {
                      toast.info("Nenhuma empresa com telefone para validar.");
                      return;
                    }
                    validateWhatsappMutation.mutate({
                      phones: targetPhones,
                      searchId: activeSearchId ?? undefined,
                    });
                  }}
                  className="gap-1.5 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold"
                >
                  {validateWhatsappMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Smartphone className="h-3.5 w-3.5 text-emerald-500" />
                  )}
                  Validar WhatsApp ({selectedPlaceIds.length > 0 ? selectedPlaceIds.length : displayedResults.filter((r) => Boolean(r.phone)).length})
                </Button>
              )}

              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={validateOnImport}
                  onChange={(e) => setValidateOnImport(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-emerald-600"
                />
                Validar ao importar
              </label>

              {selectedPlaceIds.length > 0 && (
                <>
                  {selectedNewForImportCount > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleImportSelected}
                      disabled={importMutation.isPending}
                      className="border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold gap-1.5"
                    >
                      {importMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      Salvar em Leads ({selectedNewForImportCount})
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleDirectOutreachBatch}
                    disabled={prepareDirectOutreachMutation.isPending}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold gap-1.5"
                  >
                    {prepareDirectOutreachMutation.isPending && preparingPlaceId === "__batch__" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Abordar Selecionadas ({selectedPlaceIds.length})
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Barra de Filtros Instantâneos Locais (zero créditos) */}
          {results.length > 0 && (
            <div className="flex flex-col gap-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-5 py-3">
              <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    placeholder={`Filtrar nos ${results.length} resultados por nome, bairro ou endereço...`}
                    className="h-8 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: "all", label: `Todos (${localFilterCounts.total})` },
                      { key: "with_phone", label: `Com WhatsApp/Tel (${localFilterCounts.withPhone})` },
                      { key: "without_website", label: `Sem Site (${localFilterCounts.withoutWebsite})` },
                      { key: "rating_4_plus", label: `Nota 4.0+ (${localFilterCounts.rating4Plus})` },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setLocalQuickFilter(pill.key)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer tabular-nums ${
                        localQuickFilter === pill.key
                          ? "border-blue-500 bg-blue-600 text-white"
                          : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600"
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {displayedResults.length === 0 ? (
            <div className="p-12 text-center">
              <Building2 className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhuma empresa encontrada
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {results.length > 0
                  ? "Nenhum resultado corresponde ao filtro instantâneo aplicado acima."
                  : "Tente ampliar o nicho, adicionar sinônimos ou testar outra cidade."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {displayedResults.map((item) => {
                const isSelected = selectedPlaceIds.includes(item.placeId);
                const score = item.leadScore ?? 0;
                const scoreLabel = score >= 80 ? "Alta" : score >= 50 ? "Média" : "Básica";
                const scoreClass =
                  score >= 80
                    ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                    : score >= 50
                      ? "border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                      : "border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400";
                return (
                  <div
                    key={item.placeId}
                    className={`flex flex-col gap-3 p-4 transition sm:flex-row sm:items-center sm:justify-between ${
                      item.alreadyInCrm
                        ? "bg-slate-50/70 dark:bg-slate-900/30 opacity-75"
                        : isSelected
                          ? "bg-blue-50/60 dark:bg-blue-950/25"
                          : "hover:bg-slate-50 dark:hover:bg-slate-900/50"
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={
                          Boolean(item.alreadyQueued) ||
                          item.whatsappStatus === "inactive" ||
                          importMutation.isPending
                        }
                        onChange={() => handleToggleItem(item.placeId)}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 text-blue-600 disabled:opacity-40 cursor-pointer"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </h3>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${scoreClass}`}
                            title={`Score de completude comercial: ${score}/100`}
                          >
                            {scoreLabel}
                          </span>
                          {item.matchedTerm && (
                            <span className="rounded-full border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/80 dark:bg-indigo-950/40 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                              Via: {item.matchedTerm}
                            </span>
                          )}
                          {item.category && (
                            <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {item.category}
                            </span>
                          )}
                          {(item.alreadyInCrm || item.alreadyImported) && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Já em Leads
                            </span>
                          )}
                          {item.alreadyQueued && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                              <Send className="h-3 w-3" />
                              {item.queuedStatus === "sent" ? "Já Abordado" : "Na Fila"}
                            </span>
                          )}
                          {item.hasConversationHistory && (
                            <span
                              className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                              title={
                                item.lastConversationAt
                                  ? `Esta empresa já possui histórico de conversa no WhatsApp (última interação em ${formatConversationHistoryDate(item.lastConversationAt)})`
                                  : "Esta empresa já possui histórico de conversa no WhatsApp"
                              }
                            >
                              <History className="h-3 w-3" />
                              Histórico de conversa com a empresa
                            </span>
                          )}
                          {item.whatsappStatus === "active" && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              WhatsApp Ativo
                            </span>
                          )}
                          {item.whatsappStatus === "inactive" && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                              <XCircle className="h-3 w-3" />
                              Sem WhatsApp / Fixo
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          {(() => {
                            const hasValidPhone = normalizeContactPhone(item.phone).status === "valid";
                            const displayPhone =
                              item.formattedPhone?.trim() ||
                              (hasValidPhone ? formatContactPhone(item.phone) : "");
                            return displayPhone ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                                {item.isProbableMobile ? (
                                  <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                                )}
                                {displayPhone}
                                <span
                                  className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                                    item.isProbableMobile
                                      ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
                                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                                  }`}
                                >
                                  {item.isProbableMobile ? "Celular / WhatsApp" : "Fixo"}
                                </span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                Sem telefone no Google
                              </span>
                            );
                          })()}

                          {item.website ? (
                            <a
                              href={item.website.startsWith("http") ? item.website : `https://${item.website}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              <Globe className="h-3.5 w-3.5" />
                              Site
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              Sem site
                            </span>
                          )}

                          {item.rating != null && (
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                              {item.rating.toFixed(1)}
                              {item.userRatingCount != null && (
                                <span className="font-normal text-slate-500 dark:text-slate-400">
                                  ({item.userRatingCount})
                                </span>
                              )}
                            </span>
                          )}
                        </div>

                        {item.address && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              {item.address}
                            </span>
                            {item.googleMapsUri && (
                              <a
                                href={item.googleMapsUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Abrir no Maps
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ações diretas da linha: Importar / Abordar */}
                    <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                      {!(item.alreadyInCrm || item.alreadyImported) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={importMutation.isPending}
                          onClick={() =>
                            importMutation.mutate({
                              niche: item.matchedTerm || niche.trim() || "Prospecção B2B",
                              items: [mapPlaceToPayload(item)],
                            })
                          }
                          className="h-8 gap-1 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-400"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Importar
                        </Button>
                      )}
                      {normalizeContactPhone(item.phone).status === "valid" &&
                        !item.alreadyQueued &&
                        item.whatsappStatus !== "inactive" && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={prepareDirectOutreachMutation.isPending}
                          onClick={() => handleDirectOutreachSingle(item)}
                          className="h-8 gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                        >
                          {prepareDirectOutreachMutation.isPending &&
                          preparingPlaceId === item.placeId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          Abordar
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Barra Flutuante Fixa quando houver itens selecionados */}
      {selectedPlaceIds.length > 0 && (
        <div className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900/95 px-5 py-3 text-white shadow-2xl backdrop-blur-md">
          <span className="text-xs font-semibold text-slate-200">
            {selectedPlaceIds.length} empresa(s) selecionada(s)
          </span>
          {selectedNewForImportCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleImportSelected}
              disabled={importMutation.isPending}
              className="border-slate-600 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold gap-1.5"
            >
              {importMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              Salvar em Leads ({selectedNewForImportCount})
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={handleDirectOutreachBatch}
            disabled={prepareDirectOutreachMutation.isPending}
            className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold gap-1.5"
          >
            {prepareDirectOutreachMutation.isPending && preparingPlaceId === "__batch__" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Abordar Selecionadas ({selectedPlaceIds.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelectedPlaceIds([])}
            className="text-xs text-slate-300 hover:text-white hover:bg-slate-800"
          >
            Limpar
          </Button>
        </div>
      )}
        </>
      )}

      <ProspectingOutreachModal
        open={outreachModalOpen}
        onOpenChange={(nextOpen) => {
          setOutreachModalOpen(nextOpen);
          if (!nextOpen) setDirectOutreachLeads(null);
        }}
        leads={directOutreachLeads ?? importedLeadsQuery.data?.leads ?? []}
        onEnqueued={() => {
          setSelectedPlaceIds([]);
          setDirectOutreachLeads(null);
          setQueueTab("scheduled");
          setQueuePage(1);
          invalidateQueueQueries();
          setActiveTab("queue");
        }}
      />
    </div>
  );
}

