import React from "react";
import { io } from "socket.io-client";
import { trpc } from "@/lib/trpc";
import { formatDateTime } from "@/lib/conversationDateTime";
import type { ModuleTopbarItem } from "@/components/ModuleTopbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LayoutList,
  MoreHorizontal,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Power,
  Receipt,
  Search,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  TrendingDown,
  TrendingUp,
  Truck,
  Upload,
  Users,
  WalletCards,
  Wrench,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SuppliersPage } from "./SuppliersPage";
import { ClientesPage } from "../ClientesPage";
import type { CrmWhatsAppIntent } from "../../../../shared/crm";
import {
  PRODUCT_PUBLICATION_CHANNELS_BY_ID,
  normalizeProductPublicationChannels,
} from "@shared/integrations-catalog";
import { PurchasesPage } from "./PurchasesPage";
import { SalesPage } from "./SalesPage";
import { FinancePage } from "./FinancePage";
import { FiscalPage } from "./FiscalPage";
import { ReportsPage } from "./ReportsPage";
import { StockPage } from "./StockPage";
import { ServicesPage } from "./ServicesPage";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErpPageHeader } from "@/components/erp/ErpPageHeader";
import { Pagination } from "@/components/erp/Pagination";
import { ErpEmptyState } from "@/components/erp/ErpEmptyState";
import { ProductDetailPanel } from "./ProductDetailPanel";
import { productMediaUrl } from "@/lib/trpc-url";
import {
  ProductFormDialog,
  type ProductForm,
  emptyProduct,
  prepareProductCommand,
  formatCategoryOptionLabel,
} from "./ProductFormDialog";
import { isModuleEnabled, type TenantModuleKey } from "@shared/tenant-modules";

export type ErpSection = "summary" | "clients" | "products" | "services" | "stock" | "suppliers" | "purchases" | "sales" | "finance" | "fiscal" | "reports";

export function getErpTopbarItems({
  canAccessClients,
  canAccessSales,
  canAccessFinance,
  canAccessFiscal,
  canAccessReports,
  enabledModules,
  onNavigate,
}: {
  canAccessClients: boolean;
  canAccessSales: boolean;
  canAccessFinance: boolean;
  canAccessFiscal: boolean;
  canAccessReports: boolean;
  enabledModules?: string[];
  onNavigate: (section: ErpSection) => void;
}): ModuleTopbarItem[] {
  const isEnabled = (key: TenantModuleKey) => isModuleEnabled(enabledModules, key);
  const available = [
    { id:"summary" as const, label: "Resumo", icon: LayoutDashboard, hidden: !isEnabled("erp.resumo") },
    { id:"products" as const, label: "Produtos", icon: Package, hidden: !isEnabled("erp.produtos") },
    { id:"services" as const, label: "Serviços", icon: Wrench, hidden: !isEnabled("erp.servicos") },
    { id:"stock" as const, label: "Estoque", icon: Boxes, hidden: !isEnabled("erp.estoque") },
    { id:"sales" as const, label: "Vendas", icon: ShoppingCart, hidden: !canAccessSales || !isEnabled("erp.vendas") },
    { id:"purchases" as const, label: "Compras", icon: ShoppingBag, hidden: !isEnabled("erp.compras") },
    { id:"finance" as const, label: "Financeiro", icon: DollarSign, hidden: !canAccessFinance || !isEnabled("erp.financeiro") },
    { id:"fiscal" as const, label: "Fiscal", icon: Receipt, hidden: !canAccessFiscal || !isEnabled("erp.fiscal") },
    { id:"reports" as const, label:"Relatórios", icon: BarChart3, hidden: !canAccessReports || !isEnabled("erp.relatorios") },
    { id:"suppliers" as const, label: "Fornecedores", icon: Truck, hidden: !isEnabled("erp.fornecedores") },
    ...(canAccessClients && isEnabled("crm.clientes") ? [{ id:"clients" as const, label: "Clientes", icon: Users }] : []),
  ];

  return available.map(item => ({ ...item, onSelect: () => onNavigate(item.id) }));
}
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const cents = (value: string) => { const normalized = value.replace(/\./g, "").replace(",", "."); const parsed = Number(normalized); return Number.isFinite(parsed) ? Math.round(parsed * 100) : -1; };
const formatQuantity = (value: string) => Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

function useErpRealtime() {
  const utils = trpc.useUtils();
  React.useEffect(() => {
    const socket = io(window.location.origin, { path: "/api/ws/whatsapp", withCredentials: true });
    let refreshTimer: number | undefined;
    const refresh = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void utils.erp.invalidate(), 250);
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const refreshSuppliers = () => { refresh(); };
    socket.on("connect", refresh);
    socket.on("erp:product.changed", refresh);
    socket.on("erp:service.changed", refresh);
    socket.on("erp:stock.changed", refresh);
    socket.on("erp:supplier.changed", refreshSuppliers);
    socket.on("erp:purchase.changed", refresh);
    socket.on("erp:sale.changed", refresh);
    socket.on("erp:finance.entry.changed", refresh);
    socket.on("erp:finance.account.changed", refresh);
    socket.on("erp:fiscal.document.changed", refresh);
    socket.on("erp:fiscal.settings.changed", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearTimeout(refreshTimer);
      socket.off("connect", refresh);
      socket.off("erp:product.changed", refresh);
      socket.off("erp:service.changed", refresh);
      socket.off("erp:stock.changed", refresh);
      socket.off("erp:supplier.changed", refreshSuppliers);
      socket.off("erp:purchase.changed", refresh);
      socket.off("erp:sale.changed", refresh);
      socket.off("erp:finance.entry.changed", refresh);
      socket.off("erp:finance.account.changed", refresh);
      socket.off("erp:fiscal.document.changed", refresh);
      socket.off("erp:fiscal.settings.changed", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      socket.disconnect();
    };
  }, [utils]);
}

function StateMessage({ title, retry }: { title: string; retry?: () => void }) {
  return <ErpEmptyState title={title} action={retry ? { label: "Tentar novamente", onClick: retry } : undefined} />;
}

export function ERPWorkspace({ section, onNavigate, canAccessClients, canAccessSales, canAccessFinance, canAccessFiscal, canAccessReports, canPermanentlyDeleteClients, initialCrmClientId, initialSalePublicId, onClientNavigate, onNavigateToClient, onNavigateToSale, onNavigateToProposals, whatsappConnected, canStartConversation, enabledModules, isRestaurantNiche = false }: { section: ErpSection; onNavigate: (section: ErpSection) => void; canAccessClients: boolean; canAccessSales: boolean; canAccessFinance: boolean; canAccessFiscal: boolean; canAccessReports: boolean; canPermanentlyDeleteClients: boolean; initialCrmClientId?: string; initialSalePublicId?: string; onClientNavigate: (intent: CrmWhatsAppIntent) => void; onNavigateToClient: (crmClientId: string) => void; onNavigateToSale: (salePublicId?: string) => void; onNavigateToProposals?: () => void; whatsappConnected: boolean; canStartConversation: boolean; enabledModules?: string[]; isRestaurantNiche?: boolean }) {
  useErpRealtime();
  const isEnabled = (key: TenantModuleKey) => isModuleEnabled(enabledModules, key);
  const denied = <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-8 text-center"><h1 className="text-xl font-bold text-slate-900">Acesso indisponível</h1><p className="mt-2 text-sm text-slate-600">Este módulo ou tela não está habilitado para o perfil da sua empresa.</p></div>;
  const content =
    section === "summary"
      ? (isEnabled("erp.resumo") ? <Summary onNavigate={onNavigate} enabledModules={enabledModules} /> : denied)
      : section === "clients"
      ? (canAccessClients && isEnabled("crm.clientes") ? <ClientesPage initialSelectedId={initialCrmClientId} onNavigate={onClientNavigate} onSaleNavigate={salePublicId => onNavigateToSale(salePublicId)} canAccessSales={canAccessSales} whatsappConnected={whatsappConnected} canStartConversation={canStartConversation} canPermanentlyDelete={canPermanentlyDeleteClients} isRestaurantNiche={isRestaurantNiche}/> : denied)
      : section === "products"
      ? (isEnabled("erp.produtos") ? <Products/> : denied)
      : section === "services"
      ? (isEnabled("erp.servicos") ? <ServicesPage/> : denied)
      : section === "suppliers"
      ? (isEnabled("erp.fornecedores") ? <SuppliersPage onNavigate={onNavigate} whatsappConnected={whatsappConnected} canStartConversation={canStartConversation} onClientNavigate={onClientNavigate}/> : denied)
      : section === "purchases"
      ? (isEnabled("erp.compras") ? <PurchasesPage onNavigate={onNavigate}/> : denied)
      : section === "sales"
      ? (canAccessSales && isEnabled("erp.vendas") ? <SalesPage initialSelectedId={initialSalePublicId} onSaleNavigate={onNavigateToSale} onClientNavigate={onNavigateToClient} onNavigateToProposals={onNavigateToProposals}/> : denied)
      : section === "finance"
      ? (canAccessFinance && isEnabled("erp.financeiro") ? <FinancePage/> : denied)
      : section === "fiscal"
      ? (canAccessFiscal && isEnabled("erp.fiscal") ? <FiscalPage/> : denied)
      : section === "reports"
      ? (canAccessReports && isEnabled("erp.relatorios") ? <ReportsPage/> : denied)
      : (isEnabled("erp.estoque") ? <StockPage/> : denied);
  return <div className="w-full min-h-full bg-background text-foreground flex flex-col" data-testid="erp-workspace">{content}</div>;
}

function Summary({ onNavigate, enabledModules }: { onNavigate: (section: ErpSection) => void; enabledModules?: string[] }) {
  const query = trpc.erp.summary.useQuery();
  if (query.isLoading) return <StateMessage title="Carregando resumo do ERP…"/>;
  if (query.error) return <StateMessage title="Não foi possível carregar o resumo." retry={() => void query.refetch()}/>;
  if (!query.data) return null;
  const data = query.data;
  const metrics = data.metrics;

  const costValue = Number(metrics.costValueCents || 0);
  const saleValue = Number(metrics.saleValueCents || 0);
  const estimatedMargin = saleValue > 0 ? Math.round(((saleValue - costValue) / saleValue) * 100) : 0;
  const totalCatalog = Number(metrics.activeProducts || 0) + Number(metrics.inactiveProducts || 0);
  const monthOrders = Number(metrics.monthOrdersCount || 0);
  const monthRevenue = Number(metrics.monthRevenueCents || 0);

  return (
    <div className="space-y-6" data-testid="erp-summary-page">
      {/* ─── Topo: Barra de Ações Rápidas Executivas ─── */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900/60 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex size-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">Cockpit Operacional</span>
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Resumo do ERP</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Gestão integrada de catálogo, estoque, faturamento e movimentações.</p>
        </div>

        {data.canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            {isModuleEnabled(enabledModules, "erp.produtos") && (
              <Button
                size="sm"
                onClick={() => onNavigate("products")}
                className="bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs rounded-xl shadow-xs"
              >
                <PackagePlus className="mr-1.5 size-4" />
                + Novo Produto
              </Button>
            )}
            {isModuleEnabled(enabledModules, "erp.servicos") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate("services")}
                className="border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <Wrench className="mr-1.5 size-4 text-purple-600" />
                + Novo Serviço
              </Button>
            )}
            {isModuleEnabled(enabledModules, "erp.estoque") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate("stock")}
                className="border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <Boxes className="mr-1.5 size-4 text-emerald-600" />
                Movimentar Estoque
              </Button>
            )}
            {isModuleEnabled(enabledModules, "erp.vendas") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate("sales")}
                className="border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <ShoppingCart className="mr-1.5 size-4 text-amber-600" />
                Nova Venda/Orçamento
              </Button>
            )}
            {isModuleEnabled(enabledModules, "erp.financeiro") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate("finance")}
                className="border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <CreditCard className="mr-1.5 size-4 text-cyan-600" />
                Lançamento Financeiro
              </Button>
            )}
          </div>
        )}
      </div>

      {/* ─── Grid de KPIs Principais ─── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: Produtos Ativos / Inativos */}
        <article className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between">
            <span className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Boxes className="size-5" />
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Total: {totalCatalog}
            </span>
          </div>
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">Produtos ativos</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {metrics.activeProducts}
            </span>
            <span className="text-xs text-slate-400">
              ({metrics.inactiveProducts} inativos)
            </span>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Produtos inativos:</span> {metrics.inactiveProducts}
          </div>
        </article>

        {/* Card 2: Alertas de Estoque (Baixo + Zerado) */}
        <article className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between">
            <span className={`flex size-10 items-center justify-center rounded-xl ${
              metrics.emptyProducts > 0 || metrics.lowProducts > 0
                ? "bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400"
                : "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400"
            }`}>
              <AlertCircle className="size-5" />
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              metrics.emptyProducts > 0 || metrics.lowProducts > 0
                ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
            }`}>
              {metrics.emptyProducts > 0 || metrics.lowProducts > 0 ? "Atenção necessária" : "Estoque OK"}
            </span>
          </div>
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">Estoque baixo</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-rose-600 dark:text-rose-400">
              {metrics.lowProducts}
            </span>
            <span className="text-xs text-slate-500">
              abaixo do mín.
            </span>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Sem estoque:</span> {metrics.emptyProducts} produto(s) zerado(s)
          </div>
        </article>

        {/* Card 3: Valor em Estoque & Margem */}
        <article className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between">
            <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <WalletCards className="size-5" />
            </span>
            <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              <TrendingUp className="size-3" />
              {estimatedMargin}% margem
            </span>
          </div>
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">Potencial de venda</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {money.format(saleValue / 100)}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
            <span><strong>Valor pelo custo:</strong> {money.format(costValue / 100)}</span>
          </div>
        </article>

        {/* Card 4: Pedidos & Faturamento do Mês */}
        <article className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between">
            <span className="flex size-10 items-center justify-center rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400">
              <ShoppingCart className="size-5" />
            </span>
            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-purple-800 dark:bg-purple-950 dark:text-purple-300">
              Mês Atual
            </span>
          </div>
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">Faturamento em Vendas</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {money.format(monthRevenue / 100)}
            </span>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Pedidos concluídos:</span> {monthOrders} no período
          </div>
        </article>
      </div>

      {/* ─── Visão Analítica em 2 Colunas ─── */}
      {totalCatalog === 0 ? (
        <StateMessage title="Nenhum produto cadastrado. Cadastre o primeiro produto para iniciar o estoque." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Painel: Estoque Crítico com Ação Rápida */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 text-amber-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Estoque crítico</h2>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("stock")}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                Ver estoque completo →
              </Button>
            </div>

            {data.critical.length ? (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {data.critical.map((product) => {
                  const qty = Number(product.quantity || 0);
                  const min = Number(product.minimumStock || 0);
                  const isZero = qty <= 0;
                  return (
                    <div key={product.publicId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{product.name}</p>
                        <p className="text-xs text-slate-500">
                          Atual: <strong className={isZero ? "text-rose-600" : "text-amber-600"}>{formatQuantity(product.quantity)}</strong> / mín. {formatQuantity(product.minimumStock)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isZero ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                        }`}>
                          {isZero ? "Zerado" : "Abaixo do mín."}
                        </span>
                        {data.canWrite && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onNavigate("stock")}
                            className="h-7 border-slate-200 px-2.5 text-xs font-medium hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700"
                          >
                            + Repor
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <CheckCircle2 className="size-8 text-emerald-500" />
                <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">Nenhum alerta de estoque crítico.</p>
                <p className="text-xs text-slate-400">Todos os produtos estão com níveis acima do estoque mínimo configurado.</p>
              </div>
            )}
          </section>

          {/* Painel: Movimentações Recentes com Badges Visuais */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-blue-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Movimentações recentes</h2>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("stock")}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                Histórico completo →
              </Button>
            </div>

            {data.recent.length ? (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {data.recent.map((item) => {
                  const isIn = item.direction === "in";
                  return (
                    <div key={item.publicId} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${
                          isIn ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400" : "bg-rose-50 text-rose-600 dark:bg-rose-950 dark:text-rose-400"
                        }`}>
                          {isIn ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{item.productName}</p>
                          <p className="text-xs text-slate-400">
                            {isIn ? "Entrada no estoque" : "Saída do estoque"}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={`inline-block font-mono text-sm font-bold ${
                          isIn ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                        }`}>
                          {isIn ? "+" : "-"}{formatQuantity(item.quantity)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <Boxes className="size-8 text-slate-400" />
                <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">Nenhuma movimentação registrada.</p>
                <p className="text-xs text-slate-400">As entradas e saídas de produtos no estoque serão listadas aqui em tempo real.</p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export function ProductThumbnail({
  product,
  className = "h-12 w-12",
  version = 0,
  style,
  imageStyle,
  imageClassName,
}: {
  product: { publicId: string; name: string; hasImage?: boolean | null; updatedAt?: string | Date };
  className?: string;
  version?: number;
  style?: React.CSSProperties;
  imageStyle?: React.CSSProperties;
  imageClassName?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  const resolvedVersion = version || (product.updatedAt ? new Date(product.updatedAt).getTime() : 0);
  React.useEffect(() => setFailed(false), [product.publicId, product.hasImage, resolvedVersion]);
  const frame = `${className} shrink-0 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-100 to-slate-200/70 dark:from-slate-800/90 dark:to-slate-900`;
  if (!product.hasImage || failed) {
    return (
      <div
        className={`${frame} flex items-center justify-center`}
        style={style}
        data-testid="product-image-placeholder"
        aria-label={`Sem foto para ${product.name}`}
      >
        <Package className="h-5 w-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className={frame} style={style}>
      <img
        src={productMediaUrl(`/api/products/${product.publicId}/image?variant=thumbnail&v=${resolvedVersion}`)}
        crossOrigin="use-credentials"
        alt={`Foto de ${product.name}`}
        loading="lazy"
        decoding="async"
        className={imageClassName ?? "w-full h-full object-cover block"}
        style={imageStyle}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function StockBadge({ quantity, minimumStock }: { quantity: string; minimumStock: string }) {
  const qty = Number(quantity);
  const min = Number(minimumStock);
  const isZero = qty <= 0;
  const isLow = !isZero && qty <= min;

  if (isZero) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
        <span className="h-1.5 w-1.5 rounded-full bg-rose-500" aria-hidden="true" />
        Sem estoque
      </span>
    );
  }
  if (isLow) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
        Estoque baixo ({formatQuantity(quantity)} un)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      Em estoque ({formatQuantity(quantity)} un)
    </span>
  );
}

function ProductsGlowPagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  onPageSizeChange: (newSize: number) => void;
}) {
  if (total === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  const getPageNumbers = () => {
    const delta = 1;
    const range: number[] = [];
    const rangeWithDots: Array<number | string> = [];
    let l: number | undefined;

    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || (i >= page - delta && i <= page + delta)) {
        range.push(i);
      }
    }

    for (const i of range) {
      if (l !== undefined) {
        if (i - l === 2) {
          rangeWithDots.push(l + 1);
        } else if (i - l !== 1) {
          rangeWithDots.push("…");
        }
      }
      rangeWithDots.push(i);
      l = i;
    }

    return rangeWithDots;
  };

  return (
    <div
      data-testid="products-glow-pagination"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 px-3 py-3 text-xs text-slate-200 shadow-[0_18px_34px_-24px_rgba(15,23,42,0.9)] sm:px-4"
    >
      <span className="min-w-0 tabular-nums text-slate-300">
        Mostrando <strong className="font-semibold text-white">{start}–{end}</strong> de <strong className="font-semibold text-white">{total}</strong> produtos
      </span>

      {totalPages > 1 && (
        <nav aria-label="Navegação de páginas" className="flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Página anterior"
            className="flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/90 px-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ‹
          </button>

          {getPageNumbers().map((item, idx) =>
            typeof item === "number" ? (
              <button
                key={idx}
                type="button"
                onClick={() => onPageChange(item)}
                aria-current={item === page ? "page" : undefined}
                className={`flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg px-2 text-xs font-bold transition-all ${
                  item === page
                    ? "bg-blue-600 text-white hover:bg-blue-700"
                    : "border border-slate-700/80 bg-slate-900/90 text-slate-200 hover:bg-slate-800"
                }`}
              >
                {item}
              </button>
            ) : (
              <span key={idx} className="px-1 text-slate-400" aria-hidden="true">
                {item}
              </span>
            )
          )}

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Próxima página"
            className="flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/90 px-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ›
          </button>
        </nav>
      )}

      <label className="flex items-center gap-2 text-xs font-semibold text-slate-200">
        Itens por página
        <select
          aria-label="Itens por página"
          className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          value={pageSize}
          onChange={e => {
            onPageSizeChange(Number(e.target.value));
            onPageChange(1);
          }}
        >
          {[10, 20, 50, 100].map(val => (
            <option key={val} value={val} className="bg-white text-slate-700">
              {val}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function Products() {
  const utils = trpc.useUtils();
  const [viewMode, setViewMode] = React.useState<"table" | "cards">("table");
  const [search, setSearch] = React.useState("");
  const [active, setActive] = React.useState<"all" | "active" | "inactive">("all");
  const [category, setCategory] = React.useState("");
  const [stock, setStock] = React.useState<"all" | "empty" | "low" | "normal">("all");
  const [sort, setSort] = React.useState<"name" | "sku" | "createdAt" | "stock">("name");
  const [direction, setDirection] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [form, setForm] = React.useState<ProductForm | null>(null);
  const [message, setMessage] = React.useState("");
  const [photo, setPhoto] = React.useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = React.useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = React.useState(false);
  const [mediaPending, setMediaPending] = React.useState(false);
  const [mediaVersions, setMediaVersions] = React.useState<Record<string, number>>({});
  const [selectedProductPublicId, setSelectedProductPublicId] = React.useState<string | null>(null);

  // Requirement 1: Explicit delete control states
  const [productToDelete, setProductToDelete] = React.useState<{ publicId: string; name: string } | null>(null);
  const [isDeleteAlertOpen, setIsDeleteAlertOpen] = React.useState(false);
  const [deleteDependencies, setDeleteDependencies] = React.useState<{ salesCount: number; stockCount: number } | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = React.useState("");

  React.useEffect(() => () => {
    if (photoPreview?.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  const resetPage = () => setPage(1);

  const query = trpc.erp.products.list.useQuery({
    search,
    active: active === "all" ? undefined : active === "active",
    category: category || undefined,
    stock,
    sort,
    direction,
    page,
    pageSize,
  });
  const totalProducts = query.data?.total ?? 0;

  const categoriesQuery = trpc.erp.categories.list.useQuery(
    { pageSize: 100 },
    { staleTime: 60_000 }
  );

  const done = async (text: string) => {
    setForm(null);
    setMessage(text);
    await utils.erp.invalidate();
  };

  const create = trpc.erp.products.create.useMutation();
  const update = trpc.erp.products.update.useMutation();
  const status = trpc.erp.products.setActive.useMutation({
    onSuccess: async () => {
      toast.success("Status do produto atualizado.");
      await utils.erp.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao atualizar status.");
    },
  });

  const deleteMutation = trpc.erp.products.deleteProduct.useMutation({
    onSuccess: async (res) => {
      if (res.hasDependencies && !res.success) {
        setDeleteDependencies({
          salesCount: res.salesCount,
          stockCount: res.stockCount,
        });
        return;
      }
      toast.success("Produto excluído com sucesso");
      setIsDeleteAlertOpen(false);
      setProductToDelete(null);
      setDeleteDependencies(null);
      setDeleteConfirmText("");
      if (selectedProductPublicId === productToDelete?.publicId) {
        setSelectedProductPublicId(null);
      }
      await utils.erp.products.list.invalidate();
      await utils.erp.summary.invalidate();
      void query.refetch();
    },
    onError: (err) => {
      toast.error(err.message || "Não foi possível excluir o produto.");
    },
  });

  const handleDeleteRequest = (product: { publicId: string; name: string }) => {
    setProductToDelete(product);
    setDeleteConfirmText("");
    setIsDeleteAlertOpen(true);
    setDeleteDependencies(null);
    void utils.erp.products.checkDependencies.fetch({ publicId: product.publicId })
      .then((deps) => {
        if (deps?.hasDependencies) {
          setDeleteDependencies({ salesCount: deps.salesCount, stockCount: deps.stockCount });
        }
      })
      .catch(() => {});
  };

  const handleConfirmDelete = () => {
    if (!productToDelete) return;
    if (deleteConfirmText !== "EXCLUIR") return;
    deleteMutation.mutate({
      publicId: productToDelete.publicId,
      force: true,
      hardDelete: true,
    });
  };

  const submittingRef = React.useRef(false);
  const pending = create.isPending || update.isPending || mediaPending;
  const clearPhoto = () => {
    if (photoPreview?.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
    setPhoto(null);
    setPhotoPreview(null);
    setRemovePhoto(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form || pending || submittingRef.current) return;
    submittingRef.current = true;
    const command = prepareProductCommand(form);
    if (command.costPriceCents < 0 || command.salePriceCents < 0) {
      submittingRef.current = false;
      setMessage("Informe valores monetários válidos.");
      return;
    }
    const isNew = !form.publicId;
    try {
      const product = form.publicId
        ? await update.mutateAsync({ ...command, publicId: form.publicId })
        : await create.mutateAsync(command);

      if (isNew && product?.publicId) {
        setForm(curr => (curr ? { ...curr, publicId: product.publicId } : null));
      }

      let photoUploadWarning: string | null = null;
      if (photo || removePhoto) {
        setMediaPending(true);
        try {
          const response = await fetch(
            productMediaUrl(`/api/products/${product.publicId}/image`),
            photo
              ? {
                  method: "PUT",
                  credentials: "include",
                  headers: {
                    "Content-Type": photo.type || "application/octet-stream",
                    "x-client-attempt-id": crypto.randomUUID(),
                  },
                  body: photo,
                }
              : { method: "DELETE", credentials: "include" }
          );
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            photoUploadWarning = body.error || "Não foi possível salvar a foto.";
          } else {
            setMediaVersions(current => ({
              ...current,
              [product.publicId]: (current[product.publicId] ?? 0) + 1,
            }));
          }
        } catch (mediaErr) {
          photoUploadWarning = mediaErr instanceof Error ? mediaErr.message : "Falha na comunicação de mídia.";
        }
      }
      clearPhoto();
      if (photoUploadWarning) {
        await done(
          isNew
            ? `Produto cadastrado com sucesso! Aviso de foto: ${photoUploadWarning}`
            : `Produto atualizado com sucesso! Aviso de foto: ${photoUploadWarning}`
        );
      } else {
        await done(isNew ? "Produto cadastrado com sucesso." : "Produto atualizado com sucesso.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível salvar o produto.");
    } finally {
      submittingRef.current = false;
      setMediaPending(false);
    }
  };

  const edit = (product: NonNullable<typeof query.data>["items"][number]) => {
    clearPhoto();
    setPhotoPreview(
      product.hasImage
        ? productMediaUrl(`/api/products/${product.publicId}/image?variant=thumbnail&v=${mediaVersions[product.publicId] ?? 0}`)
        : null
    );
    setForm({
      publicId: product.publicId,
      name: product.name,
      sku: product.sku,
      barcode: product.barcode ?? "",
      category: product.categoryRelational?.name ?? product.category ?? "",
      categoryPublicId: product.categoryPublicId ?? product.categoryRelational?.publicId ?? null,
      brandPublicId: product.brandPublicId ?? product.brand?.publicId ?? null,
      unit: product.unit,
      cost: (product.costPriceCents / 100).toFixed(2).replace(".", ","),
      sale: (product.salePriceCents / 100).toFixed(2).replace(".", ","),
      minimumStock: product.minimumStock,
      description: product.description ?? "",
      technicalSpecs: product.technicalSpecs ?? "",
      dimensions: product.dimensions ?? "",
      publicationChannels: normalizeProductPublicationChannels(
        (product as { publicationChannels?: unknown }).publicationChannels ?? []
      ),
    });
  };

  const reset = () => {
    setSearch("");
    setActive("all");
    setCategory("");
    setStock("all");
    setSort("name");
    setDirection("asc");
    setPage(1);
  };

  const canWrite = query.data?.canWrite === true;

  const deleteDialogNode = (
    <Dialog
      open={isDeleteAlertOpen && Boolean(productToDelete)}
      onOpenChange={open => {
        if (!open) {
          setIsDeleteAlertOpen(false);
          setProductToDelete(null);
          setDeleteDependencies(null);
          setDeleteConfirmText("");
        }
      }}
    >
      <DialogContent className="sm:max-w-md rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-rose-600 dark:text-rose-400">
            <AlertCircle className="h-5 w-5" /> Excluir produto definitivamente
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-3 text-sm text-slate-600 dark:text-slate-300">
          <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 dark:border-rose-500/30 dark:bg-rose-500/10">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
              <AlertCircle className="h-4 w-4 shrink-0" /> O produto será ocultado do catálogo; seu histórico será preservado.
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              O produto <strong className="text-slate-900 dark:text-slate-100">&quot;{productToDelete?.name}&quot;</strong> não aparecerá entre produtos ativos ou inativos.
            </p>
          </div>

          {deleteDependencies && (deleteDependencies.salesCount > 0 || deleteDependencies.stockCount > 0) && (
            <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
              <p className="flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5" /> Registros vinculados detectados
              </p>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                Este produto possui{" "}
                <strong className="text-rose-700 dark:text-rose-400">
                  {deleteDependencies.salesCount > 0 && `${deleteDependencies.salesCount} vínculo(s) em vendas/pedidos`}
                  {deleteDependencies.salesCount > 0 && deleteDependencies.stockCount > 0 && " e "}
                  {deleteDependencies.stockCount > 0 && `${deleteDependencies.stockCount} em saldo de estoque`}
                </strong>
                . Os registros vinculados permanecerão preservados.
              </p>
            </div>
          )}

          <div className="space-y-1.5 pt-1">
            <label htmlFor="delete-product-confirm-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Para confirmar, digite <span className="font-mono font-bold text-rose-600 dark:text-rose-400">EXCLUIR</span> abaixo:
            </label>
            <Input
              id="delete-product-confirm-input"
              data-testid="delete-product-confirm-input"
              className="h-9 rounded-xl border border-slate-300 bg-white font-mono text-xs tracking-wider text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              placeholder="Digite EXCLUIR"
              value={deleteConfirmText}
              onChange={e => setDeleteConfirmText(e.target.value)}
              autoFocus
            />
          </div>
        </div>
        <DialogFooter className="flex gap-2 border-t border-slate-200 pt-3 sm:justify-end dark:border-slate-800">
          <Button
            variant="outline"
            onClick={() => {
              setIsDeleteAlertOpen(false);
              setProductToDelete(null);
              setDeleteDependencies(null);
              setDeleteConfirmText("");
            }}
            disabled={deleteMutation.isPending}
            className="rounded-xl border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Cancelar
          </Button>
          <Button
            variant="destructive"
            className="rounded-xl bg-rose-600 font-semibold text-white shadow-sm hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={handleConfirmDelete}
            disabled={deleteMutation.isPending || deleteConfirmText !== "EXCLUIR"}
            data-testid="confirm-delete-product-button"
          >
            {deleteMutation.isPending ? "Excluindo…" : "Confirmar Exclusão"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (selectedProductPublicId) {
    return (
      <>
        <ProductDetailPanel
          productPublicId={selectedProductPublicId}
          onBack={() => {
            setSelectedProductPublicId(null);
            void query.refetch();
          }}
          onDelete={(prod) => {
            handleDeleteRequest(prod);
          }}
          onEdit={(prod) => {
            setSelectedProductPublicId(null);
            clearPhoto();
            setPhotoPreview(null);
            setForm({
              publicId: prod.publicId,
              name: prod.name,
              sku: prod.sku,
              barcode: prod.barcode ?? "",
              category: prod.categoryRelational?.name ?? prod.category ?? "",
              categoryPublicId: prod.categoryPublicId ?? prod.categoryRelational?.publicId ?? null,
              brandPublicId: prod.brandPublicId ?? prod.brand?.publicId ?? null,
              unit: prod.unit,
              cost: (prod.costPriceCents / 100).toFixed(2).replace(".", ","),
              sale: (prod.salePriceCents / 100).toFixed(2).replace(".", ","),
              minimumStock: prod.minimumStock,
              description: prod.description ?? "",
              technicalSpecs: prod.technicalSpecs ?? "",
              dimensions: prod.dimensions ?? "",
              publicationChannels: normalizeProductPublicationChannels(
                (prod as { publicationChannels?: unknown }).publicationChannels ?? []
              ),
            });
          }}
          onProductMediaChanged={(pubId) => {
            setMediaVersions((prev) => ({
              ...prev,
              [pubId]: (prev[pubId] ?? 0) + 1,
            }));
            void utils.erp.products.list.invalidate();
            void query.refetch();
          }}
          canWrite={canWrite}
        />
        {deleteDialogNode}
      </>
    );
  }

  const loadedItems = query.data?.items ?? [];
  const activeCount = loadedItems.filter(p => p.active).length;
  const inStockCount = loadedItems.filter(p => Number(p.quantity) > 0).length;
  const zeroStockCount = loadedItems.filter(p => Number(p.quantity) <= 0).length;
  const lowStockCount = loadedItems.filter(p => {
    const qty = Number(p.quantity);
    const min = Number(p.minimumStock);
    return qty > 0 && qty <= min;
  }).length;
  const criticalStockCount = zeroStockCount + lowStockCount;
  const potentialStockValueCents = loadedItems.reduce((acc, p) => {
    const qty = Math.max(0, Number(p.quantity) || 0);
    return acc + Math.round(qty * p.salePriceCents);
  }, 0);
  const potentialCostValueCents = loadedItems.reduce((acc, p) => {
    const qty = Math.max(0, Number(p.quantity) || 0);
    return acc + Math.round(qty * p.costPriceCents);
  }, 0);
  const hasActiveFilters = Boolean(
    search.trim() || category || active !== "all" || stock !== "all" || sort !== "name" || direction !== "asc"
  );

  const handleCriticalKpiClick = () => {
    if (stock === "low") {
      setStock("empty");
    } else if (stock === "empty") {
      setStock("all");
    } else {
      setStock(lowStockCount > 0 ? "low" : "empty");
    }
    resetPage();
  };

  const formatMarginSummary = (costCents: number, saleCents: number) => {
    if (costCents <= 0 && saleCents <= 0) return null;
    const marginPct = costCents > 0 ? (((saleCents - costCents) / costCents) * 100).toFixed(0) : null;
    return {
      costLabel: money.format(costCents / 100),
      marginLabel: marginPct !== null ? `${Number(marginPct) >= 0 ? "+" : ""}${marginPct}%` : null,
      isNegative: saleCents < costCents,
    };
  };

  return (
    <div className="space-y-5 bg-background text-foreground" data-testid="erp-products-page">
      {/* 1. Cabeçalho Executivo + Seletor de Visualização + CTA Principal */}
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
            <Package className="h-3.5 w-3.5" aria-hidden="true" />
            ERP • Catálogo
          </span>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Catálogo de Produtos
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Gerencie seu portfólio, preços, margens e disponibilidade de estoque em um só lugar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-center">
          <div
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
            role="group"
            aria-label="Modo de visualização"
          >
            <button
              type="button"
              onClick={() => setViewMode("table")}
              aria-pressed={viewMode === "table"}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                viewMode === "table"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
              data-testid="view-mode-table"
            >
              <LayoutList className="h-4 w-4" aria-hidden="true" />
              Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              aria-pressed={viewMode === "cards"}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                viewMode === "cards"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
              data-testid="view-mode-cards"
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              Vitrine
            </button>
          </div>

          {canWrite && (
            <button
              type="button"
              onClick={() => {
                clearPhoto();
                setForm({ ...emptyProduct });
              }}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Novo Produto</span>
            </button>
          )}
        </div>
      </header>

      {/* 2. Faixa de 4 KPIs Dinâmicos */}
      <section aria-label="Indicadores do catálogo" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Cadastrado
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Package className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {totalProducts}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {loadedItems.length > 0 ? `${activeCount} ativo(s) nesta página` : "Nenhum item exibido"}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Em Estoque
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Boxes className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {inStockCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Itens com saldo positivo na listagem
          </p>
        </div>

        <button
          type="button"
          onClick={handleCriticalKpiClick}
          className={`group rounded-2xl border p-4 text-left shadow-xs transition-all cursor-pointer ${
            stock === "low" || stock === "empty"
              ? "border-amber-400 bg-amber-50/70 ring-2 ring-amber-400/30 dark:border-amber-500/60 dark:bg-amber-500/10"
              : criticalStockCount > 0
                ? "border-amber-200/90 bg-white hover:border-amber-400 dark:border-amber-500/30 dark:bg-[#0B1120] dark:hover:border-amber-400/70"
                : "border-slate-200/90 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-[#0B1120] dark:hover:border-slate-700"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Estoque Baixo / Zerado
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                zeroStockCount > 0
                  ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400"
                  : criticalStockCount > 0
                    ? "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
                    : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
              }`}
            >
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p
            className={`mt-2.5 text-2xl font-bold tracking-tight tabular-nums ${
              zeroStockCount > 0
                ? "text-rose-600 dark:text-rose-400"
                : criticalStockCount > 0
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-900 dark:text-slate-100"
            }`}
          >
            {criticalStockCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stock === "low"
              ? "Filtrando: estoque baixo (clique p/ zerados)"
              : stock === "empty"
                ? "Filtrando: sem estoque (clique p/ limpar)"
                : `${lowStockCount} baixo • ${zeroStockCount} zerado — clique p/ filtrar`}
          </p>
        </button>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Valor Potencial em Estoque
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400">
              <DollarSign className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {money.format(potentialStockValueCents / 100)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Custo estimado: {money.format(potentialCostValueCents / 100)}
          </p>
        </div>
      </section>

      {message && (
        <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-medium text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
          {message}
        </p>
      )}

      {/* 3. Barra de Busca & Filtros Unificada */}
      <section
        aria-label="Filtros do catálogo"
        className="rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <label htmlFor="search-products-input" className="sr-only">Buscar produtos</label>
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400 dark:text-slate-500" aria-hidden="true" />
            <Input
              id="search-products-input"
              className="h-10 rounded-xl border-slate-300 bg-white pl-10 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                resetPage();
              }}
              placeholder="Buscar por nome, SKU ou código de barras..."
            />
          </div>

          <select
            aria-label="Filtrar categoria"
            className="h-10 cursor-pointer rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            value={category}
            onChange={e => {
              setCategory(e.target.value);
              resetPage();
            }}
          >
            <option value="" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Todas as categorias</option>
            {categoriesQuery.data?.items.map(cat => (
              <option key={cat.publicId} value={cat.name} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                {formatCategoryOptionLabel(cat)}
              </option>
            ))}
          </select>

          <Filter
            label="Filtrar estoque"
            value={stock}
            onChange={value => {
              setStock(value as typeof stock);
              resetPage();
            }}
            options={[
              ["all", "Todo estoque"],
              ["empty", "Sem estoque"],
              ["low", "Estoque baixo"],
              ["normal", "Estoque normal"],
            ]}
          />

          <Filter
            label="Filtrar status"
            value={active}
            onChange={value => {
              setActive(value as typeof active);
              resetPage();
            }}
            options={[
              ["all", "Todos os status"],
              ["active", "Ativos"],
              ["inactive", "Inativos"],
            ]}
          />

          <div className="flex items-center gap-2">
            <Filter
              label="Ordenar produtos"
              value={sort}
              onChange={value => {
                setSort(value as typeof sort);
                resetPage();
              }}
              options={[
                ["name", "Nome"],
                ["sku", "SKU"],
                ["createdAt", "Cadastro"],
                ["stock", "Saldo"],
              ]}
            />
            <Filter
              label="Direção da ordenação"
              value={direction}
              onChange={value => {
                setDirection(value as typeof direction);
                resetPage();
              }}
              options={[
                ["asc", "A–Z / ↑"],
                ["desc", "Z–A / ↓"],
              ]}
            />
          </div>
        </div>

        {hasActiveFilters && (
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800/80">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Filtros aplicados ao catálogo
            </span>
            <button
              type="button"
              onClick={reset}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              Limpar filtros
            </button>
          </div>
        )}
      </section>

      {query.isLoading ? (
        <StateMessage title="Carregando produtos…" />
      ) : query.error ? (
        <StateMessage title={query.error.message || "Erro ao carregar produtos."} retry={() => void query.refetch()} />
      ) : query.data?.items.length === 0 ? (
        <StateMessage title={search || category || active !== "all" || stock !== "all" ? "Nenhum produto corresponde aos filtros." : "Nenhum produto cadastrado."} />
      ) : viewMode === "cards" ? (
        /* 5. Catálogo Visual (Vitrine em Grade) */
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="catalog-visual-grid">
          {query.data?.items.map(product => {
            const margin = formatMarginSummary(product.costPriceCents, product.salePriceCents);
            return (
              <article
                key={product.publicId}
                data-testid="product-catalog-card"
                onClick={() => setSelectedProductPublicId(product.publicId)}
                className="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xs transition-all duration-200 hover:border-blue-400 hover:shadow-md dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100 dark:hover:border-blue-500/70"
              >
                <div className="relative h-44 w-full overflow-hidden border-b border-slate-200/80 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                  {product.hasImage ? (
                    <ProductThumbnail
                      product={product}
                      className="h-full w-full !rounded-none !border-0 !bg-transparent"
                      imageClassName="block h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
                      version={mediaVersions[product.publicId]}
                    />
                  ) : (
                    <div
                      data-testid="catalog-product-image-placeholder"
                      className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-slate-200/70 dark:from-slate-900 dark:via-slate-900/90 dark:to-slate-950"
                    >
                      <Package className="h-9 w-9 text-slate-400 dark:text-slate-600" aria-hidden="true" />
                      <span className="mt-2 text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                        Sem imagem cadastrada
                      </span>
                    </div>
                  )}

                  <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold shadow-xs backdrop-blur-md ${
                        product.active
                          ? "border-emerald-200 bg-white/95 text-emerald-700 dark:border-emerald-500/40 dark:bg-slate-950/85 dark:text-emerald-300"
                          : "border-slate-300 bg-white/95 text-slate-600 dark:border-slate-700 dark:bg-slate-950/85 dark:text-slate-300"
                      }`}
                    >
                      {product.active ? "Ativo" : "Inativo"}
                    </span>
                  </div>

                  <div className="absolute top-2.5 right-2.5 z-10" onClick={e => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-slate-200/90 bg-white/95 text-slate-700 shadow-xs backdrop-blur-md transition-colors hover:bg-white hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-slate-800"
                          aria-label={`Ações para ${product.name}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="w-48 border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <DropdownMenuItem onClick={() => setSelectedProductPublicId(product.publicId)} className="cursor-pointer text-xs">
                          <Eye className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                          Ver detalhes
                        </DropdownMenuItem>
                        {canWrite && (
                          <>
                            <DropdownMenuItem onClick={() => edit(product)} className="cursor-pointer text-xs">
                              <Pencil className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                              Editar produto
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => status.mutate({ publicId: product.publicId, active: !product.active })} className="cursor-pointer text-xs">
                              <Power className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                              {product.active ? "Inativar" : "Ativar"}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-slate-200 dark:bg-slate-800" />
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteRequest(product);
                              }}
                              className="cursor-pointer text-xs text-rose-600 hover:bg-rose-50 focus:bg-rose-50 focus:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:focus:bg-rose-950/40 dark:focus:text-rose-400"
                            >
                              <Trash2 className="mr-2 h-4 w-4 text-rose-500" />
                              Excluir produto
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between gap-3 bg-white p-4 dark:bg-[#0B1120]">
                  <div className="space-y-1.5">
                    <h3 className="line-clamp-2 text-sm font-semibold leading-snug tracking-tight text-slate-900 transition-colors group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                      {product.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                        {product.sku}
                      </span>
                      {product.category && product.category !== "Sem categoria" && (
                        <span className="max-w-[140px] truncate rounded-full border border-slate-200/80 bg-slate-100/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700/70 dark:bg-slate-800/80 dark:text-slate-300">
                          {product.category}
                        </span>
                      )}
                    </div>
                    {Array.isArray((product as { publicationChannels?: unknown }).publicationChannels) &&
                      normalizeProductPublicationChannels(
                        (product as { publicationChannels?: unknown }).publicationChannels
                      ).length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {normalizeProductPublicationChannels(
                            (product as { publicationChannels?: unknown }).publicationChannels
                          ).map((channelId) => (
                            <span
                              key={channelId}
                              className="inline-flex items-center gap-1 rounded-full border border-blue-200/90 bg-blue-50/90 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300"
                            >
                              <Globe className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              {PRODUCT_PUBLICATION_CHANNELS_BY_ID[channelId]?.shortLabel ?? channelId}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>

                  <div>
                    <StockBadge quantity={product.quantity} minimumStock={product.minimumStock} />
                  </div>

                  <div className="flex items-end justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="min-w-0">
                      <p className="text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {money.format(product.salePriceCents / 100)}
                      </p>
                      {margin && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Custo {margin.costLabel}
                          {margin.marginLabel && (
                            <span className={`ml-1 font-semibold ${margin.isNegative ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                              ({margin.marginLabel})
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => edit(product)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-500/15 dark:hover:text-blue-300"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Editar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* 4. Visualização em Lista (Tabela Premium) */
        <>
          <div className="hidden overflow-x-auto overflow-y-hidden rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xs md:block dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
                <tr>
                  <th className="py-3.5 pl-4 pr-3">Produto</th>
                  <th className="px-3 py-3.5">Preço &amp; Margem</th>
                  <th className="px-3 py-3.5">Estoque</th>
                  <th className="px-3 py-3.5">Status</th>
                  <th className="py-3.5 pl-3 pr-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {query.data?.items.map(product => {
                  const margin = formatMarginSummary(product.costPriceCents, product.salePriceCents);
                  return (
                    <tr
                      key={product.publicId}
                      onClick={() => setSelectedProductPublicId(product.publicId)}
                      className="group/row cursor-pointer transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-900/60"
                    >
                      <td className="min-w-[320px] align-middle px-4 py-3.5">
                        <div className="flex items-center gap-3.5">
                          <ProductThumbnail
                            product={product}
                            className="h-12 w-12 min-h-12 min-w-12"
                            version={mediaVersions[product.publicId]}
                          />
                          <div className="min-w-0 flex flex-col">
                            <span className="truncate text-sm font-semibold tracking-tight text-slate-900 transition-colors group-hover/row:text-blue-600 dark:text-slate-100 dark:group-hover/row:text-blue-400">
                              {product.name}
                            </span>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                                {product.sku || "—"}
                              </span>
                              {product.barcode && (
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  EAN {product.barcode}
                                </span>
                              )}
                              {product.category && product.category !== "Sem categoria" && (
                                <span className="inline-flex max-w-[180px] truncate rounded-full border border-slate-200/80 bg-slate-100/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700/70 dark:bg-slate-800/80 dark:text-slate-300">
                                  {product.category}
                                </span>
                              )}
                              {normalizeProductPublicationChannels(
                                (product as { publicationChannels?: unknown }).publicationChannels ?? []
                              ).map((channelId) => (
                                <span
                                  key={channelId}
                                  className="inline-flex items-center gap-1 rounded-full border border-blue-200/90 bg-blue-50/90 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300"
                                >
                                  <Globe className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                  {PRODUCT_PUBLICATION_CHANNELS_BY_ID[channelId]?.shortLabel ?? channelId}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="align-middle px-3 py-3.5">
                        <div className="flex flex-col">
                          <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {money.format(product.salePriceCents / 100)}
                          </span>
                          {margin && (
                            <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              Custo {margin.costLabel}
                              {margin.marginLabel && (
                                <span className={`ml-1.5 font-semibold ${margin.isNegative ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                                  {margin.marginLabel}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="align-middle px-3 py-3.5">
                        <div className="flex flex-col items-start gap-1">
                          <StockBadge quantity={product.quantity} minimumStock={product.minimumStock} />
                          {Number(product.minimumStock) > 0 && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              Mínimo: {formatQuantity(product.minimumStock)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="align-middle px-3 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            product.active
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                              : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                          }`}
                        >
                          {product.active ? "Ativo" : "Inativo"}
                        </span>
                      </td>
                      <td className="align-middle py-3.5 pl-3 pr-4 text-right" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => edit(product)}
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-500/15 dark:hover:text-blue-300"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Editar
                            </button>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 w-8 rounded-lg p-0 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                                <span className="sr-only">Ações para {product.name}</span>
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="w-48 border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              <DropdownMenuItem
                                onClick={() => setSelectedProductPublicId(product.publicId)}
                                className="cursor-pointer text-xs"
                              >
                                <Eye className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                                Ver detalhes
                              </DropdownMenuItem>
                              {canWrite && (
                                <>
                                  <DropdownMenuItem
                                    onClick={() => edit(product)}
                                    className="cursor-pointer text-xs"
                                  >
                                    <Pencil className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                                    Editar produto
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => status.mutate({ publicId: product.publicId, active: !product.active })}
                                    className="cursor-pointer text-xs"
                                  >
                                    <Power className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" />
                                    {product.active ? "Inativar produto" : "Ativar produto"}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator className="bg-slate-200 dark:bg-slate-800" />
                                  <DropdownMenuItem
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteRequest(product);
                                    }}
                                    className="cursor-pointer text-xs text-rose-600 hover:bg-rose-50 focus:bg-rose-50 focus:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:focus:bg-rose-950/40 dark:focus:text-rose-400"
                                  >
                                    <Trash2 className="mr-2 h-4 w-4 text-rose-500" />
                                    Excluir produto
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Cards Mobile Responsivos */}
          <div className="grid gap-3 md:hidden">
            {query.data?.items.map(product => {
              const margin = formatMarginSummary(product.costPriceCents, product.salePriceCents);
              return (
                <article
                  key={product.publicId}
                  onClick={() => setSelectedProductPublicId(product.publicId)}
                  className="cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs transition-colors hover:border-blue-400 dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100 dark:hover:border-blue-500/70"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <ProductThumbnail
                        product={product}
                        className="h-14 w-14 min-h-14 min-w-14"
                        version={mediaVersions[product.publicId]}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">
                          {product.name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono text-[11px]">{product.sku}</span>
                          {product.category && (
                            <span className="truncate">• {product.category}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          product.active
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {product.active ? "Ativo" : "Inativo"}
                      </span>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="w-48 border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        >
                          <DropdownMenuItem onClick={() => setSelectedProductPublicId(product.publicId)} className="cursor-pointer text-xs">
                            <Eye className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" /> Ver detalhes
                          </DropdownMenuItem>
                          {canWrite && (
                            <>
                              <DropdownMenuItem onClick={() => edit(product)} className="cursor-pointer text-xs">
                                <Pencil className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" /> Editar produto
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => status.mutate({ publicId: product.publicId, active: !product.active })} className="cursor-pointer text-xs">
                                <Power className="mr-2 h-4 w-4 text-slate-500 dark:text-slate-400" /> {product.active ? "Inativar" : "Ativar"}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator className="bg-slate-200 dark:bg-slate-800" />
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteRequest(product);
                                }}
                                className="cursor-pointer text-xs text-rose-600 dark:text-rose-400"
                              >
                                <Trash2 className="mr-2 h-4 w-4 text-rose-500" /> Excluir produto
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Venda</dt>
                      <dd className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {money.format(product.salePriceCents / 100)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Estoque</dt>
                      <dd className="mt-0.5">
                        <StockBadge quantity={product.quantity} minimumStock={product.minimumStock} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Custo</dt>
                      <dd className="mt-0.5 font-medium tabular-nums text-slate-700 dark:text-slate-300">
                        {money.format(product.costPriceCents / 100)}
                        {margin?.marginLabel && (
                          <span className={`ml-1.5 text-[11px] font-semibold ${margin.isNegative ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                            ({margin.marginLabel})
                          </span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Mínimo</dt>
                      <dd className="mt-0.5 font-medium tabular-nums text-slate-700 dark:text-slate-300">
                        {formatQuantity(product.minimumStock)}
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 6. Rodapé de Paginação Moderno */}
      {query.data && (
        <div className="pt-1 pb-4">
          <ProductsGlowPagination
            page={page}
            pageSize={pageSize}
            total={query.data.total}
            totalPages={query.data.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      <ProductFormDialog
        open={Boolean(form)}
        onOpenChange={open => {
          if (!open) {
            clearPhoto();
            setForm(null);
          }
        }}
        form={form}
        setForm={setForm}
        onSubmit={submit}
        pending={pending}
        errorMessage={create.error?.message ?? update.error?.message}
        photoPreview={photoPreview}
        removePhoto={removePhoto}
        onPhotoSelect={file => {
          if (photoPreview?.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
          setPhoto(file);
          setPhotoPreview(URL.createObjectURL(file));
          setRemovePhoto(false);
        }}
        onPhotoRemove={() => {
          if (window.confirm("Remover a foto principal deste produto?")) {
            setPhoto(null);
            setPhotoPreview(null);
            setRemovePhoto(true);
          }
        }}
      />

      {deleteDialogNode}
    </div>
  );
}

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <select
      aria-label={label}
      className="h-10 min-w-0 flex-1 cursor-pointer rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
      value={value}
      onChange={e => onChange(e.target.value)}
    >
      {options.map(([key, text]) => (
        <option
          key={key || "all"}
          value={key}
          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
        >
          {text}
        </option>
      ))}
    </select>
  );
}
