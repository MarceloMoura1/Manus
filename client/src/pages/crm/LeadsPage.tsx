import React, { useState, useMemo, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import { useCrmLiveSync } from "@/hooks/useCrmLiveSync";
import { toast } from "sonner";
import type { CrmWhatsAppIntent, CustomerType } from "../../../../shared/crm";
import {
  Users,
  Target,
  Search,
  Plus,
  Phone,
  Mail,
  Calendar,
  CheckCircle2,
  Clock,
  UserCheck,
  Sparkles,
  RefreshCw,
  Edit3,
  ChevronLeft,
  ChevronRight,
  Globe,
  Instagram,
  Facebook,
  Smartphone,
  Share2,
  Tag,
  FileText,
  Trash2,
  Ban,
  Send,
  Layers,
  MessageCircle,
  MoreHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProspectingOutreachModal } from "@/components/crm/ProspectingOutreachModal";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import type {
  LeadView,
  LeadOrigin,
  LeadStage,
  LeadCohort,
  LeadContactItem,
} from "../../../../server/modules/crm/leads/contracts";

type LeadStageFilterValue = "all" | LeadStage;

function getCompanyInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "LD";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function formatBrPhone(raw: string | null | undefined): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return String(raw || "").trim();
}

function getLeadDateInfo(createdAtIso: string): {
  dateLabel: string;
  freshnessBadge: string | null;
  isFresh: boolean;
} {
  const created = new Date(createdAtIso);
  if (Number.isNaN(created.getTime())) {
    return { dateLabel: "—", freshnessBadge: null, isFresh: false };
  }
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate()).getTime();
  const diffDays = Math.floor((startToday - startCreated) / 86_400_000);
  const timeStr = created.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  if (diffDays <= 0) {
    return { dateLabel: `Hoje, ${timeStr}`, freshnessBadge: "Hoje", isFresh: true };
  }
  if (diffDays === 1) {
    return { dateLabel: `Ontem, ${timeStr}`, freshnessBadge: "Novo", isFresh: true };
  }
  if (diffDays <= 7) {
    return {
      dateLabel: created.toLocaleDateString("pt-BR"),
      freshnessBadge: `Há ${diffDays} dias`,
      isFresh: true,
    };
  }
  return {
    dateLabel: created.toLocaleDateString("pt-BR"),
    freshnessBadge: null,
    isFresh: false,
  };
}

function buildPaginationItems(currentPage: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const items: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);

  if (start > 2) items.push("ellipsis");
  for (let p = start; p <= end; p++) {
    items.push(p);
  }
  if (end < totalPages - 1) items.push("ellipsis");
  items.push(totalPages);
  return items;
}

const LEAD_STAGE_BADGE: Record<LeadStage | "convertido", { label: string; className: string }> = {
  novo: {
    label: "Novo Lead",
    className: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
  },
  em_qualificacao: {
    label: "Em Qualificação",
    className: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  qualificado: {
    label: "Qualificado",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800",
  },
  descartado: {
    label: "Descartado / Sem Interesse",
    className: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800",
  },
  convertido: {
    label: "Cliente Ativo",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  },
};

interface LeadsPageProps {
  onNavigate?: (section: any) => void;
  onClientNavigate?: (intent: CrmWhatsAppIntent) => void;
  whatsappConnected?: boolean;
  canStartConversation?: boolean;
}

const ORIGIN_CONFIG: Record<LeadOrigin, { label: string; icon: React.ReactNode; color: string }> = {
  whatsapp: {
    label: "WhatsApp",
    icon: <Smartphone className="w-3.5 h-3.5" />,
    color: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800",
  },
  instagram: {
    label: "Instagram",
    icon: <Instagram className="w-3.5 h-3.5" />,
    color: "bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/40 dark:text-pink-400 dark:border-pink-800",
  },
  facebook: {
    label: "Facebook",
    icon: <Facebook className="w-3.5 h-3.5" />,
    color: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-800",
  },
  site: {
    label: "Site",
    icon: <Globe className="w-3.5 h-3.5" />,
    color: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-400 dark:border-indigo-800",
  },
  indicacao: {
    label: "Indicação",
    icon: <Share2 className="w-3.5 h-3.5" />,
    color: "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-400 dark:border-purple-800",
  },
  prospeccao_google: {
    label: "Prospecção B2B (Google)",
    icon: <Search className="w-3.5 h-3.5" />,
    color: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  outro: {
    label: "Outro",
    icon: <Tag className="w-3.5 h-3.5" />,
    color: "bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  },
};

export function LeadsPage({
  onNavigate,
  onClientNavigate,
  whatsappConnected,
  canStartConversation,
}: LeadsPageProps) {
  // Filtros e Paginação
  const [cohortFilter, setCohortFilter] = useState<LeadCohort>("new");
  const [stageFilter, setStageFilter] = useState<LeadStageFilterValue>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [originFilter, setOriginFilter] = useState<LeadOrigin | "all">("all");
  const [responsibleFilter, setResponsibleFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<15 | 25 | 50>(25);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [isOutreachOpen, setIsOutreachOpen] = useState(false);

  // Estados dos modais
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isConvertOpen, setIsConvertOpen] = useState(false);

  const [selectedLead, setSelectedLead] = useState<LeadView | null>(null);
  const [timelineNote, setTimelineNote] = useState("");

  // Formulário de Criação / Edição
  const [formCompany, setFormCompany] = useState("");
  const [formCustomerType, setFormCustomerType] = useState<CustomerType>("company");
  const [formResponsible, setFormResponsible] = useState("");
  const [formCpfCnpj, setFormCpfCnpj] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formWhatsapp, setFormWhatsapp] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formOrigin, setFormOrigin] = useState<LeadOrigin>("outro");
  const [formInternalResponsible, setFormInternalResponsible] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formObservations, setFormObservations] = useState("");
  const [formContacts, setFormContacts] = useState<LeadContactItem[]>([]);

  // Mini cadastro: Cadastrar Cliente a partir do Lead
  const [convertCompany, setConvertCompany] = useState("");
  const [convertCustomerType, setConvertCustomerType] = useState<CustomerType>("company");
  const [convertResponsible, setConvertResponsible] = useState("");
  const [convertPhone, setConvertPhone] = useState("");
  const [convertWhatsapp, setConvertWhatsapp] = useState("");
  const [convertEmail, setConvertEmail] = useState("");
  const [convertCity, setConvertCity] = useState("");
  const [convertState, setConvertState] = useState("");
  const [convertDoc, setConvertDoc] = useState("");
  const [convertNotes, setConvertNotes] = useState("");

  const { isConnected: isLiveConnected } = useCrmLiveSync({
    invalidateOpportunities: false,
    invalidateLeads: true,
  });

  // Query tRPC
  const utils = trpc.useUtils();
  const leadsQuery = trpc.crm.leads.list.useQuery(
    {
      cohort: cohortFilter,
      search: searchTerm || undefined,
      origin: originFilter !== "all" ? originFilter : undefined,
      status: "all",
      leadStage: stageFilter !== "all" ? stageFilter : undefined,
      internalResponsible: responsibleFilter || undefined,
      page,
      pageSize,
    },
    {
      refetchInterval: 10_000,
      refetchIntervalInBackground: false,
    }
  );

  const leadsSummaryQuery = trpc.crm.leads.summary.useQuery(undefined, {
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const timelineQuery = trpc.crm.leads.timeline.useQuery(
    { crmClientId: selectedLead?.crmClientId || "" },
    { enabled: Boolean(selectedLead && isDetailOpen) }
  );

  // Mutações tRPC
  const createMutation = trpc.crm.leads.create.useMutation({
    onSuccess: (data) => {
      setIsCreateOpen(false);
      resetForm();
      setSearchTerm("");
      setOriginFilter("all");
      setResponsibleFilter("");
      setCohortFilter(data?.status === "ativo" ? "all" : "new");
      setStageFilter("all");
      setPage(1);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      utils.crm.list.invalidate();
      if (data?.deduplicated) {
        toast.info("Contato já existente localizado: dados complementares vinculados ao cadastro com sucesso!");
      } else {
        toast.success("Lead cadastrado com sucesso!");
      }
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao cadastrar lead.");
    },
  });

  const updateMutation = trpc.crm.leads.update.useMutation({
    onSuccess: () => {
      toast.success("Lead atualizado com sucesso!");
      setIsEditOpen(false);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      if (selectedLead) {
        utils.crm.leads.getById.invalidate({ crmClientId: selectedLead.crmClientId });
      }
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao atualizar lead.");
    },
  });

  const convertMutation = trpc.crm.leads.convert.useMutation({
    onSuccess: (data) => {
      toast.success(`Cliente cadastrado com sucesso em CRM > Clientes: ${data.companyName}`);
      setIsConvertOpen(false);
      setIsDetailOpen(false);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      utils.crm.list.invalidate();
      utils.crm.lifecycleCounts.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao cadastrar cliente a partir do lead.");
    },
  });

  const addNoteMutation = trpc.crm.leads.addNote.useMutation({
    onSuccess: () => {
      toast.success("Nota adicionada ao histórico!");
      setTimelineNote("");
      if (selectedLead) {
        utils.crm.leads.timeline.invalidate({ crmClientId: selectedLead.crmClientId });
      }
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao adicionar nota.");
    },
  });

  const discardMutation = trpc.crm.leads.discard.useMutation({
    onSuccess: () => {
      toast.success("Lead movido para Descartado / Sem Interesse.");
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao descartar lead.");
    },
  });

  const deleteMutation = trpc.crm.leads.delete.useMutation({
    onSuccess: (_res, vars) => {
      toast.success("Lead excluído com sucesso.");
      setSelectedLeadIds((prev) => prev.filter((id) => id !== vars.crmClientId));
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      utils.crm.list.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao excluir lead.");
    },
  });

  const deleteManyMutation = trpc.crm.leads.deleteMany.useMutation({
    onSuccess: (res) => {
      const totalRemoved = res.deletedCount + res.archivedCount;
      toast.success(`${totalRemoved} lead(s) removido(s) com sucesso.`);
      setSelectedLeadIds([]);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();
      utils.crm.list.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao excluir leads selecionados.");
    },
  });

  const resetForm = () => {
    setFormCompany("");
    setFormCustomerType("company");
    setFormResponsible("");
    setFormCpfCnpj("");
    setFormPhone("");
    setFormWhatsapp("");
    setFormEmail("");
    setFormOrigin("outro");
    setFormInternalResponsible("");
    setFormTags("");
    setFormObservations("");
    setFormContacts([]);
  };

  const openCreateModal = () => {
    resetForm();
    setIsCreateOpen(true);
  };

  const openEditModal = (lead: LeadView) => {
    setSelectedLead(lead);
    setFormCompany(lead.companyName);
    setFormCustomerType((lead.customerType as CustomerType) || "company");
    setFormResponsible(lead.responsibleName);
    setFormCpfCnpj(lead.cpfCnpj || "");
    setFormPhone(lead.phone || "");
    setFormWhatsapp(lead.whatsapp || "");
    setFormEmail(lead.email || "");
    setFormOrigin(lead.origin);
    setFormInternalResponsible(lead.internalResponsible);
    setFormTags(lead.tags);
    setFormObservations(lead.observations);
    setFormContacts(lead.contacts || []);
    setIsEditOpen(true);
  };

  const openDetailModal = (lead: LeadView) => {
    setSelectedLead(lead);
    setIsDetailOpen(true);
  };

  const openConvertModal = (lead: LeadView) => {
    setSelectedLead(lead);
    setConvertCompany(lead.companyName || "");
    setConvertCustomerType((lead.customerType as CustomerType) || "company");
    setConvertResponsible(lead.responsibleName || "");
    setConvertPhone(lead.phone || lead.whatsapp || "");
    setConvertWhatsapp(lead.whatsapp || lead.phone || "");
    setConvertEmail(lead.email || "");
    setConvertCity(lead.city || "");
    setConvertState(lead.state || "");
    setConvertDoc(lead.cpfCnpj || "");
    setConvertNotes("");
    setIsConvertOpen(true);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCompany.trim()) {
      toast.error("Nome ou Razão Social é obrigatório.");
      return;
    }
    const phoneValue = formPhone.trim() || formWhatsapp.trim();
    const whatsappValue = formWhatsapp.trim() || formPhone.trim();
    createMutation.mutate({
      companyName: formCompany.trim(),
      customerType: formCustomerType,
      responsibleName: formResponsible.trim(),
      cpfCnpj: formCpfCnpj.trim(),
      phone: phoneValue,
      whatsapp: whatsappValue,
      email: formEmail.trim(),
      origin: formOrigin,
      internalResponsible: formInternalResponsible.trim(),
      tags: formTags.trim(),
      observations: formObservations.trim(),
      contacts: formContacts,
    });
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !formCompany.trim()) {
      toast.error("Nome ou Razão Social é obrigatório.");
      return;
    }
    const phoneValue = formPhone.trim() || formWhatsapp.trim();
    const whatsappValue = formWhatsapp.trim() || formPhone.trim();
    updateMutation.mutate({
      crmClientId: selectedLead.crmClientId,
      companyName: formCompany.trim(),
      customerType: formCustomerType,
      responsibleName: formResponsible.trim(),
      cpfCnpj: formCpfCnpj.trim(),
      phone: phoneValue,
      whatsapp: whatsappValue,
      email: formEmail.trim(),
      origin: formOrigin,
      internalResponsible: formInternalResponsible.trim(),
      tags: formTags.trim(),
      observations: formObservations.trim(),
      contacts: formContacts,
    });
  };

  const handleConvertSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead) return;
    if (!convertCompany.trim()) {
      toast.error("Nome ou Razão Social é obrigatório.");
      return;
    }
    convertMutation.mutate({
      crmClientId: selectedLead.crmClientId,
      companyName: convertCompany.trim(),
      customerType: convertCustomerType,
      responsibleName: convertResponsible.trim(),
      phone: convertPhone.trim() || convertWhatsapp.trim() || undefined,
      whatsapp: convertWhatsapp.trim() || convertPhone.trim() || undefined,
      email: convertEmail.trim(),
      city: convertCity.trim() || undefined,
      state: convertState.trim().toUpperCase() || undefined,
      cpfCnpj: convertDoc.trim() || undefined,
      notes: convertNotes.trim() || undefined,
    });
  };

  const handleAddContact = () => {
    setFormContacts([
      ...formContacts,
      { name: "", role: "", phone: "", whatsapp: "", email: "", description: "" },
    ]);
  };

  const handleRemoveContact = (index: number) => {
    setFormContacts(formContacts.filter((_, idx) => idx !== index));
  };

  const handleContactChange = (index: number, field: keyof LeadContactItem, value: string) => {
    const updated = [...formContacts];
    updated[index] = { ...updated[index], [field]: value };
    setFormContacts(updated);
  };

  const handleStartWhatsApp = (lead: LeadView) => {
    const phoneToUse = lead.whatsapp || lead.phone;
    if (!phoneToUse) {
      toast.error("Lead não possui telefone ou WhatsApp cadastrado.");
      return;
    }
    if (onClientNavigate) {
      onClientNavigate({
        channel: "whatsapp",
        phone: phoneToUse,
        crmClientId: lead.crmClientId,
      });
    } else {
      toast.info("WhatsApp disponível no menu lateral de Atendimento.");
    }
  };

  const leads = leadsQuery.data?.leads || [];
  const totalLeads = leadsQuery.data?.total ?? 0;
  const totalPages = leadsQuery.data?.totalPages ?? 1;
  const summary = leadsSummaryQuery.data;

  const newCohortCount = summary?.newLeadsCohortCount ?? 0;
  const oldCohortCount = summary?.oldLeadsCohortCount ?? 0;
  const totalSummaryCount = summary?.total ?? totalLeads;

  const fromIndex = totalLeads === 0 ? 0 : (page - 1) * pageSize + 1;
  const toIndex = Math.min(page * pageSize, totalLeads);
  const paginationItems = useMemo(() => buildPaginationItems(page, totalPages), [page, totalPages]);

  const handleCohortChange = (nextCohort: LeadCohort) => {
    setCohortFilter(nextCohort);
    setSelectedLeadIds([]);
    setPage(1);
  };

  const handleStageChange = (nextStage: LeadStageFilterValue) => {
    setStageFilter(nextStage);
    setSelectedLeadIds([]);
    setPage(1);
  };

  return (
    <div className="space-y-5" data-testid="crm-leads-page">
      {/* Cabeçalho Executivo */}
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Leads &amp; Prospecção B2B
            </h1>
            <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
              {summary?.activeLeads ?? totalLeads}{" "}
              {(summary?.activeLeads ?? totalLeads) === 1 ? "lead ativo" : "leads ativos"}
            </span>
            <span
              title={
                isLiveConnected
                  ? "Conectado em tempo real (Socket.IO + atualização automática a cada 10s)"
                  : "Sincronização automática ativa a cada 10s"
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
            >
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Tempo real
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Separação automática entre leads novos e base antiga, qualificação comercial e acompanhamento ao vivo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              leadsQuery.refetch();
              leadsSummaryQuery.refetch();
            }}
            className="border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${leadsQuery.isFetching || leadsSummaryQuery.isFetching ? "animate-spin" : ""}`}
            />
            Atualizar
          </Button>

          {onNavigate && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigate("prospecting")}
              className="border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70"
            >
              <Search className="mr-1.5 h-4 w-4" />
              Buscar Empresas (Google)
            </Button>
          )}

          <Button
            onClick={openCreateModal}
            className="bg-blue-600 text-white hover:bg-blue-700"
            size="sm"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Novo Lead
          </Button>
        </div>
      </header>

      {/* 4 KPI Cards Executivos */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total de Leads
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {summary?.total ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Base total cadastrada no CRM
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Leads Novos (Últimos 7 dias)
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
              <Sparkles className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {summary?.recent7DaysCount ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-sky-600 dark:text-sky-400">
            {newCohortCount} na fila de entrada recente
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Em Qualificação (IA / Ativos)
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {summary?.inQualificationCount ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
            Em atendimento / triagem comercial
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Qualificados no Funil
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {summary?.qualifiedCount ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
            Prontos com oportunidade aberta
          </p>
        </div>
      </section>

      {/* Abas de Separação (Novos vs Antigos/Base vs Todos) + Barra de Filtros */}
      <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="flex flex-col gap-3 border-b border-slate-200/80 pb-3.5 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          {/* Cohort Tabs */}
          <div
            role="tablist"
            aria-label="Separar leads por período"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/90 p-1 dark:border-slate-800 dark:bg-slate-900"
          >
            {(
              [
                { id: "new" as const, label: "Leads Novos", count: newCohortCount },
                { id: "old" as const, label: "Leads Antigos / Base", count: oldCohortCount },
                { id: "all" as const, label: "Todos", count: totalSummaryCount },
              ] as const
            ).map((tab) => {
              const active = cohortFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleCohortChange(tab.id)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                    active
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active
                        ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                        : "bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Quick Stage Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all" as const, label: "Todos" },
                { id: "novo" as const, label: "Novo Lead" },
                { id: "em_qualificacao" as const, label: "Em Qualificação" },
                { id: "qualificado" as const, label: "Qualificado" },
                { id: "descartado" as const, label: "Descartado / Sem Interesse" },
              ] as const
            ).map((pill) => {
              const active = stageFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => handleStageChange(pill.id)}
                  className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    active
                      ? "border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Busca, Origem e Responsável */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Pesquisar por empresa, decisor, e-mail ou telefone..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setSelectedLeadIds([]);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={originFilter}
              onChange={(e) => {
                setOriginFilter(e.target.value as LeadOrigin | "all");
                setSelectedLeadIds([]);
                setPage(1);
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
            >
              <option value="all">Todas as Origens</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="site">Site</option>
              <option value="indicacao">Indicação</option>
              <option value="prospeccao_google">Prospecção B2B (Google)</option>
              <option value="instagram">Instagram</option>
              <option value="facebook">Facebook</option>
              <option value="outro">Outro</option>
            </select>

            <input
              type="text"
              placeholder="Filtrar por responsável..."
              value={responsibleFilter}
              onChange={(e) => {
                setResponsibleFilter(e.target.value);
                setSelectedLeadIds([]);
                setPage(1);
              }}
              className="w-44 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
            />
          </div>
        </div>
      </div>

      {/* Conteúdo: Tabela Executiva de Leads */}
      {leadsQuery.isLoading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="h-16 animate-pulse rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/40"
            />
          ))}
        </div>
      ) : leads.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-800 dark:bg-[#0B1120]">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <Users className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            Nenhum lead encontrado nesta visualização
          </h3>
          <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            {searchTerm || originFilter !== "all" || responsibleFilter || stageFilter !== "all"
              ? "Tente ajustar os filtros ou alternar entre Leads Novos, Leads Antigos / Base e Todos."
              : cohortFilter === "old"
                ? "Ainda não há leads antigos concluídos/arquivados fora dos últimos 7 dias."
                : "Cadastre seu primeiro lead ou importe empresas pela Prospecção B2B."}
          </p>
          <Button
            onClick={openCreateModal}
            size="sm"
            className="mt-5 bg-blue-600 text-white hover:bg-blue-700"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Cadastrar Novo Lead
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Barra Contextual de Seleção em Lote */}
          {selectedLeadIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 dark:border-blue-500/30 dark:bg-blue-500/10">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-900 dark:text-blue-200">
                <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>{selectedLeadIds.length} lead(s) selecionado(s)</span>
                <button
                  type="button"
                  onClick={() => setSelectedLeadIds([])}
                  className="ml-2 text-[11px] font-medium text-blue-700 underline hover:text-blue-900 dark:text-blue-300"
                >
                  Limpar seleção
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => setIsOutreachOpen(true)}
                  className="h-8 gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Send className="h-3.5 w-3.5" />
                  Abordagem Segura WhatsApp
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleteManyMutation.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Excluir permanentemente ${selectedLeadIds.length} lead(s) selecionado(s)?`
                      )
                    ) {
                      deleteManyMutation.mutate({ crmClientIds: selectedLeadIds });
                    }
                  }}
                  className="h-8 gap-1.5 text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir Selecionados
                </Button>
              </div>
            </div>
          )}

          {/* Tabela Moderna */}
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/90 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todos da página"
                        checked={
                          leads.length > 0 &&
                          leads.every((l) => selectedLeadIds.includes(l.crmClientId))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedLeadIds(leads.map((l) => l.crmClientId));
                          } else {
                            setSelectedLeadIds([]);
                          }
                        }}
                        className="h-4 w-4 cursor-pointer rounded border-slate-300 dark:border-slate-600"
                      />
                    </th>
                    <th className="px-3 py-3">Empresa / Contato</th>
                    <th className="px-3 py-3">Telefone / WhatsApp</th>
                    <th className="px-3 py-3">Origem</th>
                    <th className="px-3 py-3">Etapa Atual</th>
                    <th className="px-3 py-3">Entrada</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                  {leads.map((lead) => {
                    const originCfg = ORIGIN_CONFIG[lead.origin] || ORIGIN_CONFIG.outro;
                    const hasContacts = lead.contacts && lead.contacts.length > 0;
                    const stageKey =
                      lead.leadStage ??
                      (lead.status === "ativo"
                        ? "convertido"
                        : lead.status === "inativo" || lead.status === "cancelado"
                          ? "descartado"
                          : "novo");
                    const stageBadge = LEAD_STAGE_BADGE[stageKey];
                    const isChecked = selectedLeadIds.includes(lead.crmClientId);
                    const dateInfo = getLeadDateInfo(lead.createdAt);
                    const formattedPhone = formatBrPhone(lead.whatsapp || lead.phone);
                    const hasWhatsapp = Boolean(lead.whatsapp || lead.phone);

                    return (
                      <tr
                        key={lead.crmClientId}
                        className={`transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-900/50 ${
                          isChecked ? "bg-blue-50/50 dark:bg-blue-950/20" : ""
                        }`}
                      >
                        <td className="px-4 py-3.5 align-middle">
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${lead.companyName}`}
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedLeadIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, lead.crmClientId]))
                                  : prev.filter((id) => id !== lead.crmClientId)
                              );
                            }}
                            className="h-4 w-4 cursor-pointer rounded border-slate-300 dark:border-slate-600"
                          />
                        </td>

                        {/* Empresa / Contato */}
                        <td className="px-3 py-3.5 align-middle">
                          <div className="flex items-start gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-50 to-indigo-100 text-xs font-bold text-blue-700 ring-1 ring-blue-200/70 dark:from-blue-950 dark:to-indigo-950 dark:text-blue-300 dark:ring-blue-800/60">
                              {getCompanyInitials(lead.companyName)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openDetailModal(lead)}
                                  className="max-w-[240px] truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                                  title={lead.companyName}
                                >
                                  {lead.companyName}
                                </button>
                                {dateInfo.freshnessBadge && (
                                  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
                                    {dateInfo.freshnessBadge}
                                  </span>
                                )}
                                {hasContacts && (
                                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    +{lead.contacts.length} contato(s)
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {lead.responsibleName && (
                                  <span className="truncate">
                                    Decisor: <strong className="font-medium text-slate-700 dark:text-slate-300">{lead.responsibleName}</strong>
                                  </span>
                                )}
                                {lead.email && (
                                  <span className="flex items-center gap-1 truncate">
                                    <Mail className="h-3 w-3 shrink-0 text-slate-400" />
                                    {lead.email}
                                  </span>
                                )}
                              </div>
                              {lead.observations && (
                                <p
                                  title={lead.observations}
                                  className="mt-1 max-w-[320px] truncate text-[11px] italic text-slate-500 dark:text-slate-400"
                                >
                                  {lead.observations}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Telefone / WhatsApp */}
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          {formattedPhone ? (
                            <div className="flex flex-col gap-1">
                              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                                <Phone className="h-3.5 w-3.5 text-slate-400" />
                                {formattedPhone}
                              </span>
                              {hasWhatsapp && (
                                <span className="inline-flex w-fit items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  <MessageCircle className="h-2.5 w-2.5" />
                                  WhatsApp
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* Origem */}
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${originCfg.color}`}
                          >
                            {originCfg.icon}
                            {originCfg.label}
                          </span>
                        </td>

                        {/* Etapa Atual */}
                        <td className="px-3 py-3.5 align-middle">
                          <div className="flex flex-col gap-1">
                            <span
                              className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${stageBadge.className}`}
                            >
                              {stageBadge.label}
                            </span>
                            {lead.internalResponsible && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Resp: <strong className="font-medium text-slate-700 dark:text-slate-300">{lead.internalResponsible}</strong>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Data / Entrada */}
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                            <Calendar className="h-3.5 w-3.5 text-slate-400" />
                            <span>{dateInfo.dateLabel}</span>
                          </div>
                        </td>

                        {/* Ações Compactas */}
                        <td className="px-4 py-3.5 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedLeadIds([lead.crmClientId]);
                                setIsOutreachOpen(true);
                              }}
                              className="h-7 border-emerald-200 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                              title="Abordar WhatsApp (Campanha / Disparo)"
                            >
                              <Send className="mr-1 h-3 w-3" />
                              Abordar
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleStartWhatsApp(lead)}
                              className="h-7 border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Abrir Atendimento no WhatsApp"
                            >
                              <Smartphone className="h-3.5 w-3.5" />
                            </Button>

                            {onNavigate && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onNavigate("pipeline")}
                                className="h-7 border-indigo-200 px-2 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
                                title="Mover para Funil / Ver Oportunidades"
                              >
                                <Target className="h-3.5 w-3.5" />
                              </Button>
                            )}

                            {lead.status !== "ativo" && (
                              <Button
                                size="sm"
                                data-testid={`lead-register-client-${lead.crmClientId}`}
                                onClick={() => openConvertModal(lead)}
                                className="h-7 gap-1 bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                title="Cadastrar cliente em CRM > Clientes"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                <span className="hidden xl:inline">Cadastrar cliente</span>
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openDetailModal(lead)}
                              className="h-7 border-slate-200 px-2 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Detalhes e Histórico"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditModal(lead)}
                              className="h-7 border-slate-200 px-2 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Editar Lead"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>

                            {lead.status === "lead" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={discardMutation.isPending}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Marcar "${lead.companyName}" como Descartado / Sem Interesse?`
                                    )
                                  ) {
                                    discardMutation.mutate({ crmClientId: lead.crmClientId });
                                  }
                                }}
                                className="h-7 border-amber-200 px-2 text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-400 dark:hover:bg-amber-950/50"
                                title="Descartar / Sem Interesse"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              disabled={deleteMutation.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Excluir permanentemente o lead "${lead.companyName}"?`
                                  )
                                ) {
                                  deleteMutation.mutate({ crmClientId: lead.crmClientId });
                                }
                              }}
                              className="h-7 border-rose-200 px-2 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/50"
                              title="Excluir Lead"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Barra Organizada de Paginação Real */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Mostrando <strong className="font-semibold text-slate-900 dark:text-slate-100">{fromIndex}–{toIndex}</strong> de{" "}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">{totalLeads}</strong> leads
              </span>

              <div className="flex items-center gap-1.5">
                <label htmlFor="leads-page-size" className="text-[11px] text-slate-500 dark:text-slate-400">
                  Por página:
                </label>
                <select
                  id="leads-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    const nextSize = Number(e.target.value) as 15 | 25 | 50;
                    setPageSize(nextSize);
                    setSelectedLeadIds([]);
                    setPage(1);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 gap-1 px-2.5 text-xs dark:border-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </Button>

              {paginationItems.map((item, idx) =>
                item === "ellipsis" ? (
                  <span key={`el-${idx}`} className="px-1.5 text-xs text-slate-400">
                    ...
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setPage(item)}
                    className={`h-8 min-w-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                      page === item
                        ? "bg-blue-600 text-white shadow-xs"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {item}
                  </button>
                )
              )}

              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 gap-1 px-2.5 text-xs dark:border-slate-800"
              >
                Próxima
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cadastro / Edição de Lead */}
      <Dialog
        open={isCreateOpen || isEditOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsCreateOpen(false);
            setIsEditOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{isEditOpen ? "Editar Lead" : "Cadastrar Novo Lead"}</DialogTitle>
            <DialogDescription>
              Preencha os dados do contato comercial e equipe decisora para qualificação B2B.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={isEditOpen ? handleEditSubmit : handleCreateSubmit} className="space-y-4 pt-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Nome ou Razão Social *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: MegaCorp Indústria ou João da Silva"
                  value={formCompany}
                  onChange={(e) => setFormCompany(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tipo de Entidade
                </label>
                <select
                  value={formCustomerType}
                  onChange={(e) => setFormCustomerType(e.target.value as CustomerType)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                >
                  <option value="company">Pessoa Jurídica (Empresa B2B)</option>
                  <option value="person">Pessoa Física (Profissional / B2C)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Contato / Decisor
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Carlos Mendes (Diretor)"
                  value={formResponsible}
                  onChange={(e) => setFormResponsible(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  WhatsApp Principal
                </label>
                <input
                  type="text"
                  placeholder="(11) 98765-4321"
                  value={formWhatsapp}
                  onChange={(e) => setFormWhatsapp(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  E-mail
                </label>
                <input
                  type="email"
                  placeholder="contato@empresa.com"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Origem do Lead
                </label>
                <select
                  value={formOrigin}
                  onChange={(e) => setFormOrigin(e.target.value as LeadOrigin)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="site">Site</option>
                  <option value="indicacao">Indicação</option>
                  <option value="instagram">Instagram</option>
                  <option value="facebook">Facebook</option>
                  <option value="outro">Outro</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Responsável Interno
                </label>
                <input
                  type="text"
                  placeholder="Vendedor / Operador"
                  value={formInternalResponsible}
                  onChange={(e) => setFormInternalResponsible(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  CPF ou CNPJ (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="00.000.000/0001-00"
                  value={formCpfCnpj}
                  onChange={(e) => setFormCpfCnpj(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Observações de Qualificação
              </label>
              <textarea
                rows={2}
                placeholder="Principais dores, orçamento estimado, urgência ou contexto de prospecção..."
                value={formObservations}
                onChange={(e) => setFormObservations(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
              />
            </div>

            {/* Seção B2B: Múltiplos Contatos */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
              <div className="flex items-center justify-between">
                <div>
                  <h5 className="text-xs font-bold text-slate-900 dark:text-white">
                    Equipe e Contatos Adicionais (B2B)
                  </h5>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Cadastre compradores, gerentes ou técnicos da mesma empresa.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleAddContact}
                  className="h-7 text-xs"
                >
                  <Plus className="mr-1 h-3 w-3" />
                  Adicionar Contato
                </Button>
              </div>

              {formContacts.length > 0 && (
                <div className="mt-3 space-y-2">
                  {formContacts.map((contact, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <input
                        type="text"
                        placeholder="Nome"
                        value={contact.name || ""}
                        onChange={(e) => handleContactChange(idx, "name", e.target.value)}
                        className="w-1/4 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-800 dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        placeholder="Cargo"
                        value={contact.role || ""}
                        onChange={(e) => handleContactChange(idx, "role", e.target.value)}
                        className="w-1/4 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-800 dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        placeholder="WhatsApp / Fone"
                        value={contact.whatsapp || contact.phone || ""}
                        onChange={(e) => handleContactChange(idx, "whatsapp", e.target.value)}
                        className="w-1/4 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-800 dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        placeholder="E-mail"
                        value={contact.email || ""}
                        onChange={(e) => handleContactChange(idx, "email", e.target.value)}
                        className="w-1/4 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-800 dark:bg-slate-950"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRemoveContact(idx)}
                        className="h-7 w-7 p-0 text-slate-400 hover:text-red-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setIsCreateOpen(false);
                  setIsEditOpen(false);
                }}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending}
                className="bg-blue-600 text-white hover:bg-blue-700"
              >
                {createMutation.isPending || updateMutation.isPending ? (
                  <span className="flex items-center gap-1.5">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Salvando...
                  </span>
                ) : isEditOpen ? (
                  "Salvar Alterações"
                ) : (
                  "Criar Lead"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Detalhes e Linha do Tempo */}
      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
          {selectedLead && (
            <div>
              <DialogHeader>
                <div className="flex items-center justify-between">
                  <DialogTitle>{selectedLead.companyName}</DialogTitle>
                  <div className="flex items-center gap-2">
                    {onNavigate && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setIsDetailOpen(false);
                          onNavigate("pipeline");
                        }}
                        className="border-indigo-200 text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-400"
                      >
                        <Target className="mr-1.5 h-3.5 w-3.5" />
                        Criar Oportunidade
                      </Button>
                    )}
                    {selectedLead.status !== "ativo" && (
                      <Button
                        size="sm"
                        data-testid="lead-detail-register-client-btn"
                        onClick={() => {
                          setIsDetailOpen(false);
                          openConvertModal(selectedLead);
                        }}
                        className="bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                        Cadastrar cliente
                      </Button>
                    )}
                  </div>
                </div>
                <DialogDescription>
                  Histórico de interações, anotações comerciais e contatos vinculados.
                </DialogDescription>
              </DialogHeader>

              {/* Informações Resumidas */}
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <span className="text-slate-500">Decisor:</span>{" "}
                  <strong>{selectedLead.responsibleName || "Não informado"}</strong>
                </div>
                <div>
                  <span className="text-slate-500">WhatsApp:</span>{" "}
                  <strong>{selectedLead.whatsapp || selectedLead.phone || "Não informado"}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Origem:</span>{" "}
                  <strong className="capitalize">{selectedLead.origin}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Responsável:</span>{" "}
                  <strong>{selectedLead.internalResponsible || "Sem atribuição"}</strong>
                </div>
              </div>

              {/* Contatos Adicionais B2B */}
              {selectedLead.contacts && selectedLead.contacts.length > 0 && (
                <div className="mt-4">
                  <h5 className="text-xs font-bold text-slate-900 dark:text-white">
                    Contatos da Empresa ({selectedLead.contacts.length})
                  </h5>
                  <div className="mt-2 space-y-1.5">
                    {selectedLead.contacts.map((c, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white p-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div>
                          <strong>{c.name || "Sem nome"}</strong>
                          {c.role && <span className="text-slate-500"> ({c.role})</span>}
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">
                          {c.whatsapp || c.phone || c.email}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Inserir Nota na Linha do Tempo */}
              <div className="mt-4">
                <h5 className="text-xs font-bold text-slate-900 dark:text-white">Adicionar Nota Comercial</h5>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    placeholder="Registrar ligação, retorno agendado ou feedback..."
                    value={timelineNote}
                    onChange={(e) => setTimelineNote(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-900 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                  <Button
                    size="sm"
                    disabled={!timelineNote.trim() || addNoteMutation.isPending}
                    onClick={() => {
                      if (!timelineNote.trim()) return;
                      addNoteMutation.mutate({
                        crmClientId: selectedLead.crmClientId,
                        note: timelineNote.trim(),
                      });
                    }}
                    className="bg-blue-600 text-white"
                  >
                    Salvar
                  </Button>
                </div>
              </div>

              {/* Timeline */}
              <div className="mt-4">
                <h5 className="text-xs font-bold text-slate-900 dark:text-white mb-2">Linha do Tempo</h5>
                {timelineQuery.isLoading ? (
                  <p className="text-xs text-slate-400">Carregando histórico...</p>
                ) : (timelineQuery.data?.entries || []).length === 0 ? (
                  <p className="text-xs text-slate-400 italic">Nenhum evento registrado ainda.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {(timelineQuery.data?.entries || []).map((entry: any, idx: number) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-100 bg-slate-50/50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40"
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>{entry.author || "Sistema"}</span>
                          <span>{new Date(entry.createdAt).toLocaleString("pt-BR")}</span>
                        </div>
                        <p className="mt-1 text-slate-800 dark:text-slate-200">{entry.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: Mini Cadastro — Cadastrar Cliente a partir do Lead */}
      <Dialog open={isConvertOpen} onOpenChange={setIsConvertOpen}>
        <DialogContent className="max-w-lg rounded-2xl border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <DialogHeader>
            <DialogTitle>Cadastrar cliente</DialogTitle>
            <DialogDescription>
              Revise ou complete os dados do lead para cadastrá-lo formalmente em <strong>CRM &gt; Clientes</strong> sem duplicidade e preservando todo o histórico.
            </DialogDescription>
          </DialogHeader>

          {selectedLead && (
            <form onSubmit={handleConvertSubmit} className="space-y-3 pt-2" data-testid="lead-mini-register-client-form">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Empresa / Nome *
                  </label>
                  <input
                    type="text"
                    required
                    value={convertCompany}
                    onChange={(e) => setConvertCompany(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Tipo
                  </label>
                  <select
                    value={convertCustomerType}
                    onChange={(e) => setConvertCustomerType(e.target.value as CustomerType)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="company">Empresa</option>
                    <option value="person">Pessoa Física</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Responsável / Contato
                  </label>
                  <input
                    type="text"
                    placeholder="Nome do decisor"
                    value={convertResponsible}
                    onChange={(e) => setConvertResponsible(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    CPF ou CNPJ (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="00.000.000/0001-00"
                    value={convertDoc}
                    onChange={(e) => setConvertDoc(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="text"
                    placeholder="(41) 99999-9999"
                    value={convertPhone}
                    onChange={(e) => {
                      setConvertPhone(e.target.value);
                      setConvertWhatsapp(e.target.value);
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    E-mail
                  </label>
                  <input
                    type="email"
                    placeholder="contato@empresa.com.br"
                    value={convertEmail}
                    onChange={(e) => setConvertEmail(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Cidade
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Curitiba"
                    value={convertCity}
                    onChange={(e) => setConvertCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    UF
                  </label>
                  <input
                    type="text"
                    maxLength={2}
                    placeholder="PR"
                    value={convertState}
                    onChange={(e) => setConvertState(e.target.value.toUpperCase())}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs uppercase text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Nota de Cadastro / Conversão
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Proposta aprovada em reunião comercial..."
                  value={convertNotes}
                  onChange={(e) => setConvertNotes(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsConvertOpen(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={convertMutation.isPending}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  {convertMutation.isPending ? "Convertendo..." : "Confirmar Conversão"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ProspectingOutreachModal
        open={isOutreachOpen}
        onOpenChange={setIsOutreachOpen}
        leads={leads.filter((l) => selectedLeadIds.includes(l.crmClientId))}
        onEnqueued={() => setSelectedLeadIds([])}
      />
    </div>
  );
}
