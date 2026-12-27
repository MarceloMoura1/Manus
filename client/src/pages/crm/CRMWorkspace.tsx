import React from "react";
import type { ModuleTopbarItem } from "@/components/ModuleTopbar";
import { ClientesPage } from "../ClientesPage";
import type { CrmWhatsAppIntent } from "../../../../shared/crm";
import { isModuleEnabled, getFirstEnabledCrmSection, isCrmSectionEnabled, type TenantModuleKey } from "@shared/tenant-modules";
import { CrmSummaryPage } from "./CrmSummaryPage";
import { ActivitiesPage } from "./ActivitiesPage";
import { ProposalsPage } from "./ProposalsPage";
import { AutomationsPage } from "./AutomationsPage";
import { ReportsPage } from "./ReportsPage";
import { LeadsPage } from "./LeadsPage";
import { ProspectingPage } from "./ProspectingPage";
import { PipelinePage } from "./PipelinePage";
import { CampaignsPage } from "./CampaignsPage";
import {
  LayoutDashboard,
  Users,
  FileText,
  UserPlus,
  Search,
  Filter,
  SlidersHorizontal,
  Calendar,
  BarChart3,
  Megaphone,
} from "lucide-react";

export type CrmSection =
  | "summary"
  | "pipeline"
  | "leads"
  | "prospecting"
  | "campaigns"
  | "clients"
  | "activities"
  | "proposals"
  | "automations"
  | "reports";

export function getCrmTopbarItems({
  enabledModules,
  onNavigate,
}: {
  enabledModules?: string[];
  onNavigate: (section: CrmSection) => void;
}): ModuleTopbarItem[] {
  const isEnabled = (key: TenantModuleKey) => isModuleEnabled(enabledModules, key);
  const items: ModuleTopbarItem[] = [
    { id: "summary" as const, label: "Resumo", icon: LayoutDashboard, hidden: !isEnabled("crm.resumo"), onSelect: () => onNavigate("summary") },
    { id: "clients" as const, label: "Clientes", icon: Users, hidden: !isEnabled("crm.clientes"), onSelect: () => onNavigate("clients") },
    { id: "campaigns" as const, label: "Campanhas", icon: Megaphone, hidden: !isEnabled("crm.campanhas"), onSelect: () => onNavigate("campaigns") },
    { id: "proposals" as const, label: "Propostas", icon: FileText, hidden: !isEnabled("crm.propostas"), onSelect: () => onNavigate("proposals") },
    { id: "leads" as const, label: "Leads", icon: UserPlus, hidden: !isEnabled("crm.leads"), onSelect: () => onNavigate("leads") },
    { id: "prospecting" as const, label: "Prospecção B2B", icon: Search, hidden: !isEnabled("crm.leads"), onSelect: () => onNavigate("prospecting") },
    { id: "pipeline" as const, label: "Funil de Vendas", icon: Filter, hidden: !isEnabled("crm.pipeline"), onSelect: () => onNavigate("pipeline") },
    {
      id: "automations" as const,
      label: "Automações e IA",
      icon: SlidersHorizontal,
      hidden: !isEnabled("crm.automacoes"),
      badge: (
        <span className="ml-1 inline-flex items-center rounded border border-blue-500/30 bg-blue-500/20 px-1 text-[10px] font-bold text-blue-400">
          IA
        </span>
      ),
      onSelect: () => onNavigate("automations"),
    },
    { id: "activities" as const, label: "Atividades", icon: Calendar, hidden: !isEnabled("crm.atividades"), onSelect: () => onNavigate("activities") },
    { id: "reports" as const, label: "Relatórios", icon: BarChart3, hidden: !isEnabled("crm.relatorios"), onSelect: () => onNavigate("reports") },
  ];

  return items;
}

export function CRMWorkspace({
  section,
  onNavigate,
  canAccessClients,
  initialCrmClientId,
  initialSalePublicId,
  onClientNavigate,
  onNavigateToClient,
  onNavigateToSale,
  whatsappConnected,
  canStartConversation,
  canPermanentlyDeleteClients,
  enabledModules,
  isRestaurantNiche = false,
}: {
  section: CrmSection;
  onNavigate: (section: CrmSection) => void;
  canAccessClients: boolean;
  initialCrmClientId?: string;
  initialSalePublicId?: string;
  onClientNavigate: (intent: CrmWhatsAppIntent) => void;
  onNavigateToClient?: (crmClientId: string) => void;
  onNavigateToSale?: (salePublicId?: string) => void;
  whatsappConnected: boolean;
  canStartConversation: boolean;
  canPermanentlyDeleteClients: boolean;
  enabledModules?: string[];
  isRestaurantNiche?: boolean;
}) {
  const isEnabled = (key: TenantModuleKey) => isModuleEnabled(enabledModules, key);
  const denied = (
    <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
      <h1 className="text-xl font-bold text-slate-900 dark:text-white">Acesso indisponível</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
        Este submódulo não está disponível para o seu perfil de usuário ou configurações da empresa.
      </p>
    </div>
  );

  let content: React.ReactNode;

  // Se a aba pedida foi desabilitada no MegaAdmin, abre a primeira aba habilitada (sem tela branca).
  const fallbackSection = isCrmSectionEnabled(enabledModules, section) ? null : getFirstEnabledCrmSection(enabledModules);
  const activeSection: CrmSection = (fallbackSection as CrmSection | null) ?? section;

  switch (activeSection) {
    case "summary":
      content = isEnabled("crm.resumo") ? <CrmSummaryPage onNavigate={onNavigate} /> : denied;
      break;

    case "pipeline":
      content = isEnabled("crm.pipeline") ? (
        <PipelinePage
          onNavigate={onNavigate}
          onClientNavigate={onClientNavigate}
          whatsappConnected={whatsappConnected}
          canStartConversation={canStartConversation}
        />
      ) : denied;
      break;

    case "leads":
      content = isEnabled("crm.leads") ? (
        <LeadsPage
          onNavigate={onNavigate}
          onClientNavigate={onClientNavigate}
          whatsappConnected={whatsappConnected}
          canStartConversation={canStartConversation}
        />
      ) : denied;
      break;

    case "prospecting":
      content = isEnabled("crm.leads") ? (
        <ProspectingPage onNavigate={onNavigate} onClientNavigate={onClientNavigate} />
      ) : denied;
      break;

    case "campaigns":
      content = isEnabled("crm.campanhas") ? (
        <CampaignsPage whatsappConnected={whatsappConnected} />
      ) : denied;
      break;

    case "clients":
      content = canAccessClients && isEnabled("crm.clientes") ? (
        <ClientesPage
          initialSelectedId={initialCrmClientId}
          onNavigate={onClientNavigate}
          whatsappConnected={whatsappConnected}
          canStartConversation={canStartConversation}
          canPermanentlyDelete={canPermanentlyDeleteClients}
          isRestaurantNiche={isRestaurantNiche}
        />
      ) : (
        denied
      );
      break;

    case "activities":
      content = isEnabled("crm.atividades") ? (
        <ActivitiesPage
          onNavigate={onNavigate}
          onClientNavigate={onClientNavigate}
          whatsappConnected={whatsappConnected}
          canStartConversation={canStartConversation}
        />
      ) : denied;
      break;

    case "proposals":
      content = isEnabled("crm.propostas") ? (
        <ProposalsPage
          onNavigate={onNavigate}
          onClientNavigate={onClientNavigate}
          onNavigateToClient={onNavigateToClient}
          whatsappConnected={whatsappConnected}
          canStartConversation={canStartConversation}
          initialSelectedId={initialSalePublicId}
          onSaleNavigate={onNavigateToSale}
        />
      ) : denied;
      break;

    case "automations":
      content = isEnabled("crm.automacoes") ? <AutomationsPage /> : denied;
      break;

    case "reports":
      content = isEnabled("crm.relatorios") ? <ReportsPage /> : denied;
      break;

    default:
      content = isEnabled("crm.resumo") ? <CrmSummaryPage onNavigate={onNavigate} /> : denied;
  }

  return (
    <div className="min-w-0 max-w-full" data-testid="crm-workspace">
      {content}
    </div>
  );
}
