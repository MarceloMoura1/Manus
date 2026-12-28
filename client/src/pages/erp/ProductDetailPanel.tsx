import React from "react";
import { trpc } from "@/lib/trpc";
import { productMediaUrl } from "@/lib/trpc-url";
import { formatDateTime } from "@/lib/conversationDateTime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErpStatusBadge } from "@/components/erp/ErpStatusBadge";
import { ErpEmptyState } from "@/components/erp/ErpEmptyState";
import {
  Boxes,
  Barcode,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  Clock,
  DollarSign,
  Edit,
  Globe,
  History,
  Image as ImageIcon,
  Info,
  Layers,
  Maximize2,
  Package,
  Plus,
  ShieldAlert,
  Tag,
  Trash2,
  Truck,
  Upload,
  User,
} from "lucide-react";
import { ProductVariantDialog, type ProductVariantItem } from "./ProductVariantDialog";
import {
  PRODUCT_PUBLICATION_CHANNELS_BY_ID,
  normalizeProductPublicationChannels,
} from "@shared/integrations-catalog";

import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";

export type RouterOutputs = inferRouterOutputs<AppRouter>;
export type ProductDetail = RouterOutputs["erp"]["products"]["detail"];
export type ProductSupplierItem = RouterOutputs["erp"]["productSuppliers"]["list"]["items"][number];
export type ProductAuditItem = RouterOutputs["erp"]["products"]["history"]["list"]["items"][number];

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatMoneyCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "—";
  return money.format(cents / 100);
}

export function formatQuantityString(value: string | null | undefined): string {
  if (!value) return "0,000";
  const num = Number(value);
  if (!Number.isFinite(num)) return "0,000";
  return num.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export function variantStockAdjustment(currentValue: string, targetValue: string) {
  const parse = (value: string) => {
    const normalized = value.trim().replace(",", ".");
    if (!/^\d{1,15}(?:\.\d{1,3})?$/.test(normalized)) return null;
    const [whole, fraction = ""] = normalized.split(".");
    return BigInt(whole) * 1_000n + BigInt(fraction.padEnd(3, "0"));
  };
  const current = parse(currentValue);
  const target = parse(targetValue);
  if (current === null || target === null) return null;
  const delta = target - current;
  const absolute = delta < 0n ? -delta : delta;
  return {
    type: delta < 0n ? ("adjustment_out" as const) : ("adjustment_in" as const),
    quantity: `${absolute / 1_000n}.${String(absolute % 1_000n).padStart(3, "0")}`,
    unchanged: delta === 0n,
  };
}

export const unitLabels: Record<string, string> = {
  unit: "Unidade",
  kg: "Quilograma (kg)",
  liter: "Litro (L)",
  meter: "Metro (m)",
};

export const actionLabels: Record<string, string> = {
  product_created: "Produto criado",
  product_updated: "Produto atualizado",
  product_activated: "Produto ativado",
  product_deactivated: "Produto desativado",
  product_purged: "Produto excluído",
  category_changed: "Categoria alterada",
  brand_changed: "Marca alterada",
  variant_created: "Variante criada",
  variant_updated: "Variante atualizada",
  variant_activated: "Variante ativada",
  variant_deactivated: "Variante desativada",
  variant_deleted: "Variante excluída",
  attribute_combination_changed: "Combinação de atributos alterada",
  supplier_associated: "Fornecedor vinculado",
  supplier_disassociated: "Fornecedor desvinculado",
  preferred_supplier_changed: "Fornecedor preferencial alterado",
  supplier_commercial_updated: "Condições comerciais atualizadas",
  supplier_association_status: "Status do fornecedor alterado",
};

export const fieldLabels: Record<string, string> = {
  name: "Nome",
  sku: "SKU",
  barcode: "Código de barras",
  description: "Descrição",
  costPriceCents: "Preço de custo",
  salePriceCents: "Preço de venda",
  minimumStock: "Estoque mínimo",
  unit: "Unidade",
  publicationChannels: "Canais de publicação",
  active: "Status",
  categoryId: "Categoria",
  brandId: "Marca",
  isPreferred: "Preferencial",
  supplierProductCode: "Código no fornecedor",
};

export function formatAuditValue(field: string, val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (field.endsWith("Cents") && typeof val === "number") {
    return formatMoneyCents(val);
  }
  if (typeof val === "boolean") {
    return val ? "Ativo" : "Inativo";
  }
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return "—";
    }
  }
  return String(val);
}

export function sanitizeErrorMessage(message?: string | null): string {
  if (!message) return "Ocorreu um erro ao processar a requisição.";
  const technicalPatterns = [
    /select\s+/i,
    /insert\s+/i,
    /update\s+/i,
    /delete\s+/i,
    /sqlstate/i,
    /duplicate\s+entry/i,
    /erp_/i,
    /client_id/i,
    /at\s+[\w/\\.-]+:\d+/i,
    /table\s+['"`]/i,
    /syntax\s+error/i,
    /foreign\s+key/i,
    /repository\./i,
  ];
  for (const pattern of technicalPatterns) {
    if (pattern.test(message)) {
      return "Não foi possível carregar os dados devido a uma falha interna. Tente novamente mais tarde.";
    }
  }
  return message;
}

export function isNotFoundError(error?: { data?: { code?: string } | null; message?: string } | null): boolean {
  if (!error) return false;
  if (error.data?.code === "NOT_FOUND") return true;
  if (typeof error.message === "string") {
    const lower = error.message.toLowerCase();
    if (lower.includes("não encontrado") || lower.includes("not found") || lower.includes("not_found")) {
      return true;
    }
  }
  return false;
}

export function formatBarcodeDisplay(barcode: string | null | undefined): React.ReactNode {
  if (typeof barcode === "string" && barcode.trim().length > 0) {
    return barcode;
  }
  return <span className="text-slate-400 font-normal">—</span>;
}

export type ProductDetailViewProps = {
  product: ProductDetail | null | undefined;
  isLoading: boolean;
  error?: { data?: { code?: string } | null; message?: string } | null;
  onBack: () => void;
  onEdit?: (product: ProductDetail) => void;
  onDelete?: (product: ProductDetail) => void;
  canWrite?: boolean;
  currentTab: "general" | "variants" | "suppliers" | "history";
  onTabChange: (tab: "general" | "variants" | "suppliers" | "history") => void;
  suppliersState?: {
    isLoading: boolean;
    error?: { data?: { code?: string } | null; message?: string } | null;
    items?: ProductSupplierItem[];
    refetch?: () => void;
  };
  historyState?: {
    isLoading: boolean;
    error?: { data?: { code?: string } | null; message?: string } | null;
    items?: ProductAuditItem[];
    refetch?: () => void;
  };
  onRetry?: () => void;
  onAddVariant?: () => void;
  onEditVariant?: (variant: NonNullable<ProductDetail>["variants"][number]) => void;
  onAdjustVariantStock?: (variant: NonNullable<ProductDetail>["variants"][number]) => void;
  onToggleVariantActive?: (variant: NonNullable<ProductDetail>["variants"][number]) => void;
  onDeleteVariant?: (variant: NonNullable<ProductDetail>["variants"][number]) => void;
  variantActionPending?: boolean;
  variantActionMessage?: string | null;
  variantActionError?: string | null;
  onImagesChanged?: () => void;
};

function ProductDetailShell({
  title,
  eyebrow,
  onBack,
  backLabel = "Voltar ao catálogo",
  headerActions,
  tabs,
  children,
}: {
  title: string;
  eyebrow?: string;
  onBack?: () => void;
  backLabel?: string;
  headerActions?: React.ReactNode;
  tabs?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-5 text-slate-900 dark:text-slate-100">
      {onBack && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="-ml-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
            {backLabel}
          </Button>
        </div>
      )}

      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
            <Package className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            {eyebrow && (
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
                {eyebrow}
              </p>
            )}
            <h1 className="mt-0.5 truncate text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {title}
            </h1>
          </div>
        </div>
        {headerActions && (
          <div className="flex flex-wrap items-center gap-2">{headerActions}</div>
        )}
      </header>

      {tabs && <div>{tabs}</div>}

      <div>{children}</div>
    </div>
  );
}

export function ProductDetailView({
  product,
  isLoading,
  error,
  onBack,
  onEdit,
  onDelete,
  canWrite,
  currentTab,
  onTabChange,
  suppliersState,
  historyState,
  onRetry,
  onAddVariant,
  onEditVariant,
  onAdjustVariantStock,
  onToggleVariantActive,
  onDeleteVariant,
  variantActionPending,
  variantActionMessage,
  variantActionError,
  onImagesChanged,
}: ProductDetailViewProps) {
  // 1. Estado de Carregamento
  if (isLoading) {
    return (
      <div data-testid="product-detail-loading">
        <ProductDetailShell title="Carregando produto..." onBack={onBack} backLabel="Voltar ao catálogo">
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-xs dark:border-slate-800 dark:bg-[#0B1120]">
            <Clock className="mb-3 h-8 w-8 animate-spin text-blue-600 dark:text-blue-400" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Carregando dados da ficha do produto...</p>
          </div>
        </ProductDetailShell>
      </div>
    );
  }

  // 2. Estado Não Encontrado (por retorno nulo ou por erro tRPC NOT_FOUND)
  if (isNotFoundError(error) || (!product && !error)) {
    return (
      <div data-testid="product-detail-not-found">
        <ProductDetailShell title="Produto não encontrado" onBack={onBack} backLabel="Voltar ao catálogo">
          <ErpEmptyState
            title="O produto solicitado não foi encontrado neste tenant ou foi removido."
            action={{ label: "Voltar para a listagem", onClick: onBack }}
          />
        </ProductDetailShell>
      </div>
    );
  }

  // 3. Estado de Erro Sanitizado (com proteção contra vazamento de SQL, stack trace, tabelas e internals)
  if (error) {
    return (
      <div data-testid="product-detail-error">
        <ProductDetailShell title="Erro ao carregar produto" onBack={onBack} backLabel="Voltar ao catálogo">
          <ErpEmptyState
            title={sanitizeErrorMessage(error.message)}
            action={onRetry ? { label: "Tentar novamente", onClick: onRetry } : undefined}
          />
        </ProductDetailShell>
      </div>
    );
  }

  if (!product) return null;

  // Margem estimada calculada com proteção total contra divisão por zero, NaN e Infinity
  const costCents = Number(product.costPriceCents);
  const saleCents = Number(product.salePriceCents);
  const marginPercent =
    Number.isFinite(costCents) && Number.isFinite(saleCents) && costCents > 0
      ? (((saleCents - costCents) / costCents) * 100).toFixed(1)
      : null;

  const qtyNum = Number(product.quantity);
  const minNum = Number(product.minimumStock);
  const stockStatusLabel =
    qtyNum <= 0 ? "Sem estoque" : qtyNum <= minNum ? "Estoque baixo" : "Em estoque";
  const stockStatusClass =
    qtyNum <= 0
      ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
      : qtyNum <= minNum
        ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
        : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300";
  const stockDotClass =
    qtyNum <= 0 ? "bg-rose-500" : qtyNum <= minNum ? "bg-amber-500" : "bg-emerald-500";

  return (
    <div className="space-y-6" data-testid="product-detail-page">
      <ProductDetailShell
        title={product.name}
        eyebrow={`Catálogo • SKU: ${product.sku}`}
        onBack={onBack}
        backLabel="Voltar ao catálogo"
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            <ErpStatusBadge
              variant={product.active ? "active" : "inactive"}
              label={product.active ? "Ativo" : "Inativo"}
            />
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${stockStatusClass}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${stockDotClass}`} aria-hidden="true" />
              {stockStatusLabel}
            </span>
            {canWrite && onEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onEdit(product)}
                data-testid="edit-product-button"
                className="rounded-xl border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Edit className="mr-1.5 h-3.5 w-3.5" />
                Editar produto
              </Button>
            )}
            {canWrite && onDelete && (
              <Button
                size="sm"
                variant="outline"
                className="rounded-xl border-rose-200 bg-white text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:border-rose-500/30 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                onClick={() => onDelete(product)}
                data-testid="delete-product-button"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                Excluir produto
              </Button>
            )}
          </div>
        }
        tabs={
          <Tabs value={currentTab} onValueChange={(val) => onTabChange(val as typeof currentTab)}>
            <TabsList className="h-auto flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900/90">
              <TabsTrigger
                value="general"
                className="rounded-lg text-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-xs dark:text-slate-400 dark:data-[state=active]:bg-[#0B1120] dark:data-[state=active]:text-slate-100"
              >
                <Info className="mr-1.5 h-4 w-4" />
                Geral
              </TabsTrigger>
              <TabsTrigger
                value="variants"
                className="rounded-lg text-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-xs dark:text-slate-400 dark:data-[state=active]:bg-[#0B1120] dark:data-[state=active]:text-slate-100"
              >
                <Layers className="mr-1.5 h-4 w-4" />
                Variantes ({product.variants?.length ?? 0})
              </TabsTrigger>
              <TabsTrigger
                value="suppliers"
                className="rounded-lg text-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-xs dark:text-slate-400 dark:data-[state=active]:bg-[#0B1120] dark:data-[state=active]:text-slate-100"
              >
                <Truck className="mr-1.5 h-4 w-4" />
                Fornecedores
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="rounded-lg text-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-xs dark:text-slate-400 dark:data-[state=active]:bg-[#0B1120] dark:data-[state=active]:text-slate-100"
              >
                <History className="mr-1.5 h-4 w-4" />
                Histórico
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      >
        {/* ABA 1: GERAL */}
        {currentTab === "general" && (
          <div className="space-y-6" data-testid="tab-general-content">
            {/* Informações Comerciais Principais */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span className="text-xs font-semibold uppercase tracking-wider">Preço de Venda</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <DollarSign className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100" data-testid="field-sale-price">
                  {formatMoneyCents(product.salePriceCents)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {marginPercent ? `Margem estimada: +${marginPercent}%` : "Margem não calculável"}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span className="text-xs font-semibold uppercase tracking-wider">Preço de Custo</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                    <DollarSign className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100" data-testid="field-cost-price">
                  {formatMoneyCents(product.costPriceCents)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Base para apuração de lucro</p>
              </div>

              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span className="text-xs font-semibold uppercase tracking-wider">Saldo em Estoque</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                    <Boxes className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100" data-testid="field-quantity">
                  {formatQuantityString(product.quantity)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Unidade: {unitLabels[product.unit] || product.unit}</p>
              </div>

              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span className="text-xs font-semibold uppercase tracking-wider">Estoque Mínimo</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                    <ShieldAlert className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100" data-testid="field-minimum-stock">
                  {formatQuantityString(product.minimumStock)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Gatilho para alerta de reposição</p>
              </div>
            </div>

            {/* IMAGENS DO PRODUTO */}
            <ProductImageGallerySection
              productPublicId={product.publicId}
              productName={product.name}
              canWrite={canWrite}
              onImagesChanged={onImagesChanged}
            />

            {/* Identificação e Taxonomia */}
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-6 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <h2 className="flex items-center gap-2 border-b border-slate-200 pb-3 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                  <Tag className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                  Identificação do Produto
                </h2>
                <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">SKU Raiz</dt>
                    <dd className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100" data-testid="field-sku">
                      {product.sku}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Código de Barras (EAN/GTIN)</dt>
                    <dd className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100" data-testid="field-barcode">
                      {formatBarcodeDisplay(product.barcode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Unidade de Medida</dt>
                    <dd className="mt-1 text-slate-900 dark:text-slate-100" data-testid="field-unit">
                      {unitLabels[product.unit] || product.unit}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Status no Catálogo</dt>
                    <dd className="mt-1" data-testid="field-status">
                      <ErpStatusBadge
                        variant={product.active ? "active" : "inactive"}
                        label={product.active ? "Ativo para vendas" : "Inativo"}
                      />
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Descrição Comercial</dt>
                    <dd className="mt-1 whitespace-pre-line text-slate-700 dark:text-slate-300" data-testid="field-description">
                      {product.description || <span className="italic text-slate-400 dark:text-slate-500">Nenhuma descrição informada.</span>}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-6 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <h2 className="flex items-center gap-2 border-b border-slate-200 pb-3 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                  <Building2 className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                  Taxonomia e Relacionamentos
                </h2>
                <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Categoria</dt>
                    <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100" data-testid="field-category">
                      {product.categoryRelational ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                          {product.categoryRelational.name}
                          {product.categoryRelational.slug && (
                            <span className="font-mono text-xs font-normal text-blue-700 dark:text-blue-400">
                              ({product.categoryRelational.slug})
                            </span>
                          )}
                        </span>
                      ) : product.category ? (
                        <span className="text-slate-800 dark:text-slate-200">
                          {product.category} <span className="text-xs text-slate-400 dark:text-slate-500">(legada)</span>
                        </span>
                      ) : (
                        <span className="font-normal text-slate-400 dark:text-slate-500">Nenhuma categoria vinculada</span>
                      )}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Marca</dt>
                    <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100" data-testid="field-brand">
                      {product.brand ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                          {product.brand.name}
                          {product.brand.slug && (
                            <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                              ({product.brand.slug})
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="font-normal text-slate-400 dark:text-slate-500">Nenhuma marca vinculada</span>
                      )}
                    </dd>
                  </div>

                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Fornecedor Preferencial</dt>
                    <dd className="mt-1 text-slate-900 dark:text-slate-100" data-testid="field-preferred-supplier">
                      {product.preferredSupplier ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {product.preferredSupplier.supplierLegalName}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Preferencial
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">Nenhum fornecedor preferencial definido</span>
                      )}
                    </dd>
                  </div>

                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Canais de Publicação</dt>
                    <dd className="mt-1.5" data-testid="field-publication-channels">
                      {(() => {
                        const channels = normalizeProductPublicationChannels(
                          (product as { publicationChannels?: unknown }).publicationChannels ?? []
                        );
                        if (channels.length === 0) {
                          return (
                            <span className="text-slate-400 dark:text-slate-500">
                              Nenhum canal de publicação selecionado
                            </span>
                          );
                        }
                        return (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {channels.map((channelId) => (
                              <span
                                key={channelId}
                                className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300"
                              >
                                <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                                {PRODUCT_PUBLICATION_CHANNELS_BY_ID[channelId]?.label ?? channelId}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Data de Cadastro</dt>
                    <dd className="mt-1 text-slate-600 dark:text-slate-300" data-testid="field-created-at">
                      {formatDateTime(product.createdAt) || "—"}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Última Atualização</dt>
                    <dd className="mt-1 text-slate-600 dark:text-slate-300" data-testid="field-updated-at">
                      {formatDateTime(product.updatedAt) || "—"}
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
          </div>
        )}

        {/* ABA 2: VARIANTES */}
        {currentTab === "variants" && (
          <div className="space-y-4" data-testid="tab-variants-content">
            {/* Barra de Ações de Variantes */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Variantes do Produto</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gerencie as variações comerciais (tamanhos, cores, voltagens) com SKUs e preços próprios.
                </p>
              </div>
              {canWrite && onAddVariant && (
                <Button
                  size="sm"
                  onClick={onAddVariant}
                  data-testid="add-variant-btn"
                  className="rounded-xl bg-blue-600 text-white hover:bg-blue-500"
                >
                  <Plus className="mr-1.5 h-4 w-4" />
                  Nova variante
                </Button>
              )}
            </div>

            {variantActionMessage && (
              <p
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                data-testid="variant-action-message"
              >
                {variantActionMessage}
              </p>
            )}

            {variantActionError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
                data-testid="variant-action-error"
              >
                {sanitizeErrorMessage(variantActionError)}
              </p>
            )}

            {product.variants?.length === 0 ? (
              <ErpEmptyState
                title="Nenhuma variante cadastrada para este produto."
                description="Produtos simples não possuem variantes. Cadastre variantes quando o produto tiver opções de tamanho, cor ou outros atributos."
                action={
                  canWrite && onAddVariant
                    ? { label: "Adicionar primeira variante", onClick: onAddVariant }
                    : undefined
                }
              />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <table className="w-full text-left text-sm" data-testid="variants-table">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
                    <tr>
                      <th className="p-3.5">Nome / Variação</th>
                      <th className="p-3.5">SKU da Variante</th>
                      <th className="p-3.5">Código de Barras</th>
                      <th className="p-3.5 text-right">Preço Efetivo</th>
                      <th className="p-3.5 text-right">Custo Próprio</th>
                      <th className="p-3.5 text-right">Estoque</th>
                      <th className="p-3.5 text-center">Status</th>
                      {canWrite && (onEditVariant || onAdjustVariantStock || onToggleVariantActive || onDeleteVariant) && (
                        <th className="p-3.5 text-right">Ações</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {product.variants.map((v) => {
                      const attrSummary =
                        v.attributes?.map((a) => `${a.typeName}: ${a.valueName}`).join(", ") || "";
                      return (
                        <tr key={v.publicId} className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/50" data-testid="variant-row">
                          <td className="p-3.5 font-medium text-slate-900 dark:text-slate-100">
                            <div>
                              <span>{v.name || "Variante"}</span>
                              {attrSummary && (
                                <p className="mt-0.5 text-xs font-normal text-slate-500 dark:text-slate-400">{attrSummary}</p>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5 font-mono font-semibold text-slate-800 dark:text-slate-200">{v.sku}</td>
                          <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                            {formatBarcodeDisplay(v.barcode)}
                          </td>
                          <td className="p-3.5 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMoneyCents(v.effectivePriceCents)}
                          </td>
                          <td className="p-3.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {formatMoneyCents(v.costPriceCents)}
                          </td>
                          <td className="p-3.5 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100" data-testid={`variant-stock-${v.publicId}`}>
                            {formatQuantityString(v.quantity)}
                          </td>
                          <td className="p-3.5 text-center">
                            <ErpStatusBadge
                              variant={v.active ? "active" : "inactive"}
                              label={v.active ? "Ativo" : "Inativo"}
                            />
                          </td>
                          {canWrite && (onEditVariant || onAdjustVariantStock || onToggleVariantActive || onDeleteVariant) && (
                            <td className="whitespace-nowrap p-3.5 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {onEditVariant && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 rounded-lg border-slate-300 bg-white px-2.5 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                    data-testid={`edit-variant-btn-${v.publicId}`}
                                    onClick={() => onEditVariant(v)}
                                    disabled={variantActionPending}
                                  >
                                    Editar
                                  </Button>
                                )}
                                {onAdjustVariantStock && v.inventoryItemPublicId && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 rounded-lg border-slate-300 bg-white px-2.5 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                    data-testid={`adjust-variant-stock-btn-${v.publicId}`}
                                    onClick={() => onAdjustVariantStock(v)}
                                    disabled={variantActionPending}
                                  >
                                    Ajustar estoque
                                  </Button>
                                )}
                                {onToggleVariantActive && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 rounded-lg border-slate-300 bg-white px-2.5 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                    data-testid={`toggle-variant-active-btn-${v.publicId}`}
                                    onClick={() => onToggleVariantActive(v)}
                                    disabled={variantActionPending}
                                  >
                                    {v.active ? "Inativar" : "Ativar"}
                                  </Button>
                                )}
                                {onDeleteVariant && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 rounded-lg border-rose-200 bg-white px-2.5 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:border-rose-500/30 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                    data-testid={`delete-variant-btn-${v.publicId}`}
                                    onClick={() => onDeleteVariant(v)}
                                    disabled={variantActionPending}
                                  >
                                    Excluir
                                  </Button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ABA 3: FORNECEDORES */}
        {currentTab === "suppliers" && (
          <div className="space-y-4" data-testid="tab-suppliers-content">
            {suppliersState?.isLoading ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/90 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0B1120]" data-testid="suppliers-loading">
                <Clock className="mb-2 h-6 w-6 animate-spin text-blue-600 dark:text-blue-400" />
                <p className="text-sm text-slate-500 dark:text-slate-400">Carregando fornecedores associados...</p>
              </div>
            ) : suppliersState?.error ? (
              <ErpEmptyState
                title={sanitizeErrorMessage(suppliersState.error.message)}
                action={suppliersState.refetch ? { label: "Tentar novamente", onClick: suppliersState.refetch } : undefined}
              />
            ) : !suppliersState?.items || suppliersState.items.length === 0 ? (
              <ErpEmptyState
                title="Nenhum fornecedor vinculado a este produto."
                description="Associe fornecedores para registrar referências de compras, custos praticados e fornecedor preferencial."
              />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
                <table className="w-full text-left text-sm" data-testid="suppliers-table">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
                    <tr>
                      <th className="p-3.5">Fornecedor</th>
                      <th className="p-3.5">Código no Fornecedor</th>
                      <th className="p-3.5 text-right">Custo de Referência</th>
                      <th className="p-3.5 text-center">Preferencial</th>
                      <th className="p-3.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {suppliersState.items.map((s) => (
                      <tr key={s.publicId} className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/50" data-testid="supplier-row">
                        <td className="p-3.5">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">{s.supplierLegalName}</p>
                          {s.supplierTradeName && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">{s.supplierTradeName}</p>
                          )}
                        </td>
                        <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">{s.supplierProductCode || "—"}</td>
                        <td className="p-3.5 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100">
                          {s.costPriceCents !== null ? formatMoneyCents(s.costPriceCents) : "—"}
                        </td>
                        <td className="p-3.5 text-center">
                          {s.isPreferred ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Preferencial
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">—</span>
                          )}
                        </td>
                        <td className="p-3.5 text-center">
                          <ErpStatusBadge
                            variant={s.active ? "active" : "inactive"}
                            label={s.active ? "Ativo" : "Inativo"}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ABA 4: HISTÓRICO / AUDITORIA */}
        {currentTab === "history" && (
          <div className="space-y-4" data-testid="tab-history-content">
            {historyState?.isLoading ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/90 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0B1120]" data-testid="history-loading">
                <Clock className="mb-2 h-6 w-6 animate-spin text-blue-600 dark:text-blue-400" />
                <p className="text-sm text-slate-500 dark:text-slate-400">Carregando histórico de alterações...</p>
              </div>
            ) : historyState?.error ? (
              <ErpEmptyState
                title={sanitizeErrorMessage(historyState.error.message)}
                action={historyState.refetch ? { label: "Tentar novamente", onClick: historyState.refetch } : undefined}
              />
            ) : !historyState?.items || historyState.items.length === 0 ? (
              <ErpEmptyState
                title="Nenhum registro de auditoria encontrado para este produto."
                description="Alterações de preço, status, variantes ou fornecedores serão registradas aqui automaticamente de forma imutável."
              />
            ) : (
              <div className="space-y-3" data-testid="audit-history-list">
                {historyState.items.map((log) => {
                  const changeEntries = log.changes && typeof log.changes === "object" ? Object.entries(log.changes) : [];
                  return (
                    <article
                      key={log.publicId}
                      className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100"
                      data-testid="audit-log-item"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                            {actionLabels[log.action] || log.action}
                          </span>
                          <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                            <Calendar className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                            {formatDateTime(log.createdAt)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                          <User className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                          <span className="font-semibold text-slate-800 dark:text-slate-200" data-testid="actor-name">
                            {log.actor?.name || "Operador do Sistema"}
                          </span>
                          {log.actor?.role && (
                            <span className="text-slate-400 dark:text-slate-500">({log.actor.role})</span>
                          )}
                        </div>
                      </div>

                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        {log.summary || actionLabels[log.action] || log.action}
                      </p>

                      {changeEntries.length > 0 && (
                        <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70" data-testid="audit-diff-box">
                          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Modificações Registradas
                          </p>
                          <div className="grid gap-1.5 text-xs">
                            {changeEntries.map(([field, diff]) => {
                              const before =
                                diff && typeof diff === "object" && "before" in diff
                                  ? (diff as { before: unknown }).before
                                  : undefined;
                              const after =
                                diff && typeof diff === "object" && "after" in diff
                                  ? (diff as { after: unknown }).after
                                  : diff;
                              return (
                                <div key={field} className="flex flex-wrap items-baseline gap-2">
                                  <span className="min-w-[120px] font-semibold text-slate-700 dark:text-slate-300">
                                    {fieldLabels[field] || field}:
                                  </span>
                                  <span className="text-slate-500 line-through dark:text-slate-400">
                                    {formatAuditValue(field, before)}
                                  </span>
                                  <span className="text-slate-400 dark:text-slate-500">→</span>
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    {formatAuditValue(field, after)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </ProductDetailShell>
    </div>
  );
}

export type ProductGalleryItem = {
  mediaId: string;
  isPrimary: boolean;
  displayOrder: number;
  width: number;
  height: number;
  byteSize: number;
  mimeType: string;
  createdAt: string;
};

export function ProductImageGallerySection({
  productPublicId,
  productName,
  canWrite,
  onImagesChanged,
}: {
  productPublicId: string;
  productName: string;
  canWrite?: boolean;
  onImagesChanged?: () => void;
}) {
  const [items, setItems] = React.useState<ProductGalleryItem[]>([]);
  const [selectedMediaId, setSelectedMediaId] = React.useState<string | null>(null);
  const [hasImage, setHasImage] = React.useState(true);
  const [timestamp, setTimestamp] = React.useState(1);
  const [zoomOpen, setZoomOpen] = React.useState(false);
  const [actionPending, setActionPending] = React.useState(false);
  const [feedbackError, setFeedbackError] = React.useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = React.useState<string | null>(null);
  const addInputRef = React.useRef<HTMLInputElement | null>(null);
  const replaceInputRef = React.useRef<HTMLInputElement | null>(null);

  const loadGallery = React.useCallback(async () => {
    try {
      const res = await fetch(productMediaUrl(`/api/products/${productPublicId}/images`), { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (typeof data === "object" && data !== null && "items" in data && Array.isArray(data.items)) {
          const validItems: ProductGalleryItem[] = [];
          for (const it of data.items) {
            if (typeof it === "object" && it !== null && "mediaId" in it && typeof it.mediaId === "string") {
              validItems.push({
                mediaId: it.mediaId,
                isPrimary: Boolean(it.isPrimary),
                displayOrder: Number(it.displayOrder ?? 0),
                width: Number(it.width ?? 0),
                height: Number(it.height ?? 0),
                byteSize: Number(it.byteSize ?? 0),
                mimeType: typeof it.mimeType === "string" ? it.mimeType : "image/webp",
                createdAt: typeof it.createdAt === "string" ? it.createdAt : "",
              });
            }
          }
          setItems(validItems);
          setHasImage(validItems.length > 0);
        }
      } else {
        setHasImage(false);
      }
    } catch {
      // ignore
    }
  }, [productPublicId]);

  React.useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  const activeItem =
    items.find(it => it.mediaId === selectedMediaId) ||
    items.find(it => it.isPrimary) ||
    items[0] ||
    null;

  const handleUploadAdditional = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || actionPending) return;

    if (file.size > 5 * 1024 * 1024) {
      setFeedbackError("A imagem deve ter no máximo 5MB.");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setFeedbackError("Formato não suportado. Use JPG, PNG ou WEBP.");
      return;
    }

    setActionPending(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await fetch(productMediaUrl(`/api/products/${productPublicId}/images`), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": file.type,
          "x-client-attempt-id": crypto.randomUUID(),
        },
        body: file,
      });
      if (!res.ok) {
        let errMsg = "Não foi possível adicionar a imagem à galeria.";
        try {
          const errData = await res.json();
          if (
            typeof errData === "object" &&
            errData !== null &&
            "error" in errData &&
            typeof errData.error === "string"
          ) {
            errMsg = errData.error;
          }
        } catch {}
        throw new Error(errMsg);
      }
      const data = await res.json();
      if (typeof data === "object" && data !== null && "mediaId" in data && typeof data.mediaId === "string") {
        setSelectedMediaId(data.mediaId);
      }
      setTimestamp(Date.now());
      await loadGallery();
      onImagesChanged?.();
      setFeedbackSuccess("Imagem adicionada à galeria com sucesso.");
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Erro ao enviar imagem.");
    } finally {
      setActionPending(false);
      if (addInputRef.current) addInputRef.current.value = "";
    }
  };

  const handleReplacePrimary = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || actionPending) return;

    if (file.size > 5 * 1024 * 1024) {
      setFeedbackError("A imagem deve ter no máximo 5MB.");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setFeedbackError("Formato não suportado. Use JPG, PNG ou WEBP.");
      return;
    }

    setActionPending(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await fetch(productMediaUrl(`/api/products/${productPublicId}/image`), {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": file.type,
          "x-client-attempt-id": crypto.randomUUID(),
        },
        body: file,
      });
      if (!res.ok) {
        let errMsg = "Não foi possível salvar a imagem principal.";
        try {
          const errData = await res.json();
          if (
            typeof errData === "object" &&
            errData !== null &&
            "error" in errData &&
            typeof errData.error === "string"
          ) {
            errMsg = errData.error;
          }
        } catch {}
        throw new Error(errMsg);
      }
      const data = await res.json();
      if (typeof data === "object" && data !== null && "mediaId" in data && typeof data.mediaId === "string") {
        setSelectedMediaId(data.mediaId);
      }
      setTimestamp(Date.now());
      await loadGallery();
      onImagesChanged?.();
      setFeedbackSuccess("Foto principal atualizada com sucesso.");
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Erro ao alterar foto principal.");
    } finally {
      setActionPending(false);
      if (replaceInputRef.current) replaceInputRef.current.value = "";
    }
  };

  const handleSetPrimary = async () => {
    if (!activeItem || activeItem.isPrimary || actionPending) return;

    setActionPending(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await fetch(productMediaUrl(`/api/products/${productPublicId}/images/${activeItem.mediaId}/primary`), {
        method: "PUT",
        credentials: "include",
      });
      if (!res.ok) {
        let errMsg = "Não foi possível definir como foto principal.";
        try {
          const errData = await res.json();
          if (
            typeof errData === "object" &&
            errData !== null &&
            "error" in errData &&
            typeof errData.error === "string"
          ) {
            errMsg = errData.error;
          }
        } catch {}
        throw new Error(errMsg);
      }
      setTimestamp(Date.now());
      await loadGallery();
      onImagesChanged?.();
      setFeedbackSuccess("Foto principal atualizada com sucesso.");
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Erro ao definir foto principal.");
    } finally {
      setActionPending(false);
    }
  };

  const handleDeleteActive = async () => {
    if (!activeItem || actionPending) return;

    const isPrimary = activeItem.isPrimary;
    const confirmText = isPrimary
      ? "Deseja realmente remover a foto principal? Se houver outras fotos na galeria, a próxima se tornará a foto principal."
      : "Deseja realmente remover esta imagem da galeria?";

    if (!window.confirm(confirmText)) return;

    setActionPending(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await fetch(productMediaUrl(`/api/products/${productPublicId}/images/${activeItem.mediaId}`), {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        let errMsg = "Não foi possível remover a imagem.";
        try {
          const errData = await res.json();
          if (
            typeof errData === "object" &&
            errData !== null &&
            "error" in errData &&
            typeof errData.error === "string"
          ) {
            errMsg = errData.error;
          }
        } catch {}
        throw new Error(errMsg);
      }
      setSelectedMediaId(null);
      setTimestamp(Date.now());
      await loadGallery();
      onImagesChanged?.();
      setFeedbackSuccess("Imagem removida com sucesso.");
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Erro ao remover imagem.");
    } finally {
      setActionPending(false);
    }
  };

  return (
    <section
      className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-6 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100"
      data-testid="product-images-section"
    >
      <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
          <ImageIcon className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          Imagens do Produto
        </h2>
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {items.length === 0
            ? "Nenhuma imagem cadastrada"
            : items.length === 1
            ? "1 imagem cadastrada"
            : `${items.length} imagens na galeria`}
        </span>
      </div>

      {feedbackSuccess && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300" role="status">
          {feedbackSuccess}
        </p>
      )}

      {feedbackError && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300" role="alert">
          {feedbackError}
        </p>
      )}

      {/* ÁREA PRINCIPAL DA GALERIA */}
      <div className="space-y-4">
        {/* GRANDE VISUALIZADOR DA FOTO SELECIONADA */}
        <div className="group relative mx-auto flex aspect-[16/10] w-full max-w-2xl items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-inner sm:aspect-[16/9] dark:border-slate-800 dark:bg-slate-900/70">
          {activeItem ? (
            <>
              <img
                src={productMediaUrl(`/api/products/${productPublicId}/images/${activeItem.mediaId}?v=${timestamp}`)}
                crossOrigin="use-credentials"
                alt={`${productName} — Imagem`}
                className="h-full w-full cursor-pointer object-contain p-3 transition-transform duration-300 group-hover:scale-[1.02]"
                onClick={() => setZoomOpen(true)}
                data-testid="main-product-image"
              />
              <button
                type="button"
                onClick={() => setZoomOpen(true)}
                className="absolute right-3 bottom-3 rounded-xl bg-slate-900/75 p-2 text-white opacity-0 shadow-md transition-opacity hover:bg-slate-900 group-hover:opacity-100"
                title="Ampliar imagem"
                data-testid="zoom-product-image-btn"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              {activeItem.isPrimary && (
                <div
                  className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white shadow-sm"
                  data-testid="badge-primary-image"
                >
                  <span>★ Foto Principal</span>
                </div>
              )}
            </>
          ) : hasImage ? (
            <>
              <img
                src={productMediaUrl(`/api/products/${productPublicId}/image?v=${timestamp}`)}
                crossOrigin="use-credentials"
                alt={`${productName} — Imagem Principal`}
                className="h-full w-full cursor-pointer object-contain p-3 transition-transform duration-300 group-hover:scale-[1.02]"
                onClick={() => setZoomOpen(true)}
                onError={() => setHasImage(false)}
                data-testid="main-product-image"
              />
              <button
                type="button"
                onClick={() => setZoomOpen(true)}
                className="absolute right-3 bottom-3 rounded-xl bg-slate-900/75 p-2 text-white opacity-0 shadow-md transition-opacity hover:bg-slate-900 group-hover:opacity-100"
                title="Ampliar imagem"
                data-testid="zoom-product-image-btn"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              <div
                className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white shadow-sm"
                data-testid="badge-primary-image"
              >
                <span>★ Foto Principal</span>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center p-6 text-center text-slate-400 dark:text-slate-500">
              <ImageIcon className="mb-2 h-14 w-14 stroke-1 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Nenhuma imagem cadastrada</p>
              <p className="mt-1 max-w-xs text-xs text-slate-400 dark:text-slate-500">
                Adicione fotos do produto para enriquecer o catálogo e facilitar as vendas.
              </p>
            </div>
          )}
        </div>

        {/* BARRA DE AÇÕES PARA A IMAGEM SELECIONADA */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {canWrite && (
              <>
                <input
                  type="file"
                  ref={addInputRef}
                  className="hidden"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleUploadAdditional}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  onClick={() => addInputRef.current?.click()}
                  disabled={actionPending}
                  data-testid="upload-product-image-btn"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Adicionar foto
                </Button>

                {activeItem && activeItem.isPrimary && (
                  <>
                    <input
                      type="file"
                      ref={replaceInputRef}
                      className="hidden"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleReplacePrimary}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-lg border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      onClick={() => replaceInputRef.current?.click()}
                      disabled={actionPending}
                      data-testid="replace-primary-image-btn"
                      title="Substituir foto principal por um novo arquivo"
                    >
                      <Upload className="mr-1 h-3.5 w-3.5" />
                      Substituir foto principal
                    </Button>
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activeItem && canWrite && !activeItem.isPrimary && (
              <Button
                size="sm"
                variant="default"
                className="h-8 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-500"
                onClick={handleSetPrimary}
                disabled={actionPending}
                data-testid="btn-set-primary-media"
              >
                Definir como principal
              </Button>
            )}

            {activeItem && canWrite && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-lg border-rose-200 bg-white text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:border-rose-500/30 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                onClick={handleDeleteActive}
                disabled={actionPending}
                title="Remover imagem selecionada"
                data-testid="btn-delete-media"
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                Remover imagem
              </Button>
            )}
          </div>
        </div>

        {/* FAIXA DE MINIATURAS (THUMBNAILS STRIP) */}
        <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Galeria de Imagens
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Clique em uma miniatura para visualizá-la ou gerenciá-la
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5" data-testid="gallery-thumbnails-strip">
            {items.length > 0 ? (
              items.map((it, idx) => {
                const isSelected = activeItem?.mediaId === it.mediaId;
                return (
                  <button
                    key={it.mediaId}
                    type="button"
                    onClick={() => setSelectedMediaId(it.mediaId)}
                    className={`group relative flex h-20 w-20 cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 bg-slate-50 transition-all dark:bg-slate-900 ${
                      isSelected
                        ? "scale-105 border-blue-600 shadow-md ring-2 ring-blue-600/30"
                        : "border-slate-200 opacity-85 hover:border-slate-400 hover:opacity-100 dark:border-slate-700 dark:hover:border-slate-500"
                    }`}
                    data-testid={it.isPrimary ? "gallery-thumb-primary" : `gallery-thumb-${it.mediaId}`}
                    title={it.isPrimary ? "Foto Principal" : `Foto ${idx + 1}`}
                  >
                    <img
                      src={productMediaUrl(`/api/products/${productPublicId}/images/${it.mediaId}?variant=thumbnail&v=${timestamp}`)}
                      crossOrigin="use-credentials"
                      alt={`Miniatura ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    {it.isPrimary && (
                      <span className="absolute inset-x-0 bottom-0 bg-blue-600 py-0.5 text-center text-[9px] font-bold uppercase tracking-wider text-white">
                        Principal
                      </span>
                    )}
                  </button>
                );
              })
            ) : hasImage ? (
              <button
                type="button"
                className="relative flex h-20 w-20 scale-105 items-center justify-center overflow-hidden rounded-xl border-2 border-blue-600 bg-slate-50 shadow-md ring-2 ring-blue-600/30 dark:bg-slate-900"
                data-testid="gallery-thumb-primary"
                title="Foto Principal"
              >
                <img
                  src={productMediaUrl(`/api/products/${productPublicId}/image?variant=thumbnail&v=${timestamp}`)}
                  crossOrigin="use-credentials"
                  alt="Miniatura Principal"
                  className="h-full w-full object-cover"
                />
                <span className="absolute inset-x-0 bottom-0 bg-blue-600 py-0.5 text-center text-[9px] font-bold uppercase tracking-wider text-white">
                  Principal
                </span>
              </button>
            ) : null}

            {canWrite && (
              <button
                type="button"
                onClick={() => addInputRef.current?.click()}
                disabled={actionPending}
                className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-slate-500 transition-colors hover:border-blue-500 hover:bg-blue-50/50 hover:text-blue-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-400 dark:hover:border-blue-400 dark:hover:bg-blue-500/10 dark:hover:text-blue-400"
                data-testid="gallery-add-placeholder"
                title="Adicionar foto à galeria"
              >
                <Plus className="mb-0.5 h-5 w-5" />
                <span className="text-[10px] font-semibold">+ Adicionar</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Modal de Zoom / Lightbox */}
      {zoomOpen && activeItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 animate-in fade-in"
          onClick={() => setZoomOpen(false)}
          data-testid="image-zoom-modal"
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{productName}</span>
                {activeItem.isPrimary && (
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                    ★ Principal
                  </span>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                onClick={() => setZoomOpen(false)}
              >
                ✕ Fechar
              </Button>
            </div>
            <div className="flex items-center justify-center p-4">
              <img
                src={productMediaUrl(`/api/products/${productPublicId}/images/${activeItem.mediaId}?v=${timestamp}`)}
                crossOrigin="use-credentials"
                alt={productName}
                className="max-h-[75vh] w-auto rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function ProductDetailPanel({
  productPublicId,
  onBack,
  onEdit,
  onDelete,
  canWrite,
  onProductMediaChanged,
}: {
  productPublicId: string;
  onBack: () => void;
  onEdit?: (product: ProductDetail) => void;
  onDelete?: (product: ProductDetail) => void;
  canWrite?: boolean;
  onProductMediaChanged?: (productPublicId: string) => void;
}) {
  const [currentTab, setCurrentTab] = React.useState<"general" | "variants" | "suppliers" | "history">("general");
  const [variantModalOpen, setVariantModalOpen] = React.useState(false);
  const [selectedVariant, setSelectedVariant] = React.useState<ProductVariantItem | null>(null);
  const [stockAdjustment, setStockAdjustment] = React.useState<{
    variant: NonNullable<ProductDetail>["variants"][number];
    target: string;
    reason: string;
  } | null>(null);
  const [variantActionMessage, setVariantActionMessage] = React.useState<string | null>(null);
  const [variantActionError, setVariantActionError] = React.useState<string | null>(null);

  const utils = trpc.useUtils();

  const productQuery = trpc.erp.products.detail.useQuery({ publicId: productPublicId });

  const suppliersQuery = trpc.erp.productSuppliers.list.useQuery(
    { productPublicId },
    { enabled: currentTab === "suppliers" }
  );

  const historyQuery = trpc.erp.products.history.list.useQuery(
    { productPublicId, pageSize: 50 },
    { enabled: currentTab === "history" }
  );

  const setActiveMutation = trpc.erp.variants.setActive.useMutation();
  const deleteMutation = trpc.erp.variants.delete.useMutation();
  const stockMutation = trpc.erp.stock.move.useMutation();

  const actionRunningRef = React.useRef(false);
  const variantActionPending = setActiveMutation.isPending || deleteMutation.isPending || stockMutation.isPending;

  const handleAddVariant = () => {
    setSelectedVariant(null);
    setVariantActionMessage(null);
    setVariantActionError(null);
    setVariantModalOpen(true);
  };

  const handleEditVariant = (v: NonNullable<ProductDetail>["variants"][number]) => {
    setSelectedVariant(v);
    setVariantActionMessage(null);
    setVariantActionError(null);
    setVariantModalOpen(true);
  };

  const handleAdjustVariantStock = (variant: NonNullable<ProductDetail>["variants"][number]) => {
    setVariantActionMessage(null);
    setVariantActionError(null);
    setStockAdjustment({
      variant,
      target: String(variant.quantity ?? "0.000").replace(".", ","),
      reason: "Ajuste manual no cadastro do produto",
    });
  };

  const submitStockAdjustment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!stockAdjustment?.variant.inventoryItemPublicId || stockMutation.isPending) return;
    const adjustment = variantStockAdjustment(
      String(stockAdjustment.variant.quantity ?? "0.000"),
      stockAdjustment.target
    );
    if (!adjustment) {
      setVariantActionError("Informe um saldo válido, com até três casas decimais.");
      return;
    }
    if (adjustment.unchanged) {
      setStockAdjustment(null);
      setVariantActionMessage(`O saldo da variante ${stockAdjustment.variant.sku} já está atualizado.`);
      return;
    }
    if (stockAdjustment.reason.trim().length < 3) {
      setVariantActionError("Informe o motivo do ajuste de estoque.");
      return;
    }
    try {
      setVariantActionError(null);
      await stockMutation.mutateAsync({
        productPublicId,
        inventoryItemPublicId: stockAdjustment.variant.inventoryItemPublicId,
        type: adjustment.type,
        quantity: adjustment.quantity,
        reason: stockAdjustment.reason.trim(),
        idempotencyKey: crypto.randomUUID(),
      });
      await utils.erp.invalidate();
      setVariantActionMessage(
        `Estoque da variante ${stockAdjustment.variant.sku} ajustado para ${formatQuantityString(stockAdjustment.target)}.`
      );
      setStockAdjustment(null);
    } catch (error) {
      setVariantActionError(error instanceof Error ? error.message : "Não foi possível ajustar o estoque da variante.");
    }
  };

  const handleToggleVariantActive = async (v: NonNullable<ProductDetail>["variants"][number]) => {
    if (actionRunningRef.current || variantActionPending) return;
    actionRunningRef.current = true;
    try {
      setVariantActionError(null);
      await setActiveMutation.mutateAsync({
        publicId: v.publicId,
        active: !v.active,
      });
      await utils.erp.products.detail.invalidate({ publicId: productPublicId });
      setVariantActionMessage(v.active ? `Variante ${v.sku} inativada com sucesso.` : `Variante ${v.sku} ativada com sucesso.`);
    } catch (err) {
      setVariantActionError(err instanceof Error ? err.message : "Erro ao alterar status da variante.");
    } finally {
      actionRunningRef.current = false;
    }
  };

  const handleDeleteVariant = async (v: NonNullable<ProductDetail>["variants"][number]) => {
    if (actionRunningRef.current || variantActionPending) return;
    if (!window.confirm(`Deseja realmente excluir a variante ${v.sku}? Esta ação não pode ser desfeita.`)) {
      return;
    }
    actionRunningRef.current = true;
    try {
      setVariantActionError(null);
      await deleteMutation.mutateAsync({ publicId: v.publicId });
      await utils.erp.products.detail.invalidate({ publicId: productPublicId });
      setVariantActionMessage(`Variante ${v.sku} excluída com sucesso.`);
    } catch (err) {
      setVariantActionError(err instanceof Error ? err.message : "Erro ao excluir variante.");
    } finally {
      actionRunningRef.current = false;
    }
  };

  return (
    <>
      <ProductDetailView
        product={productQuery.data}
        isLoading={productQuery.isLoading}
        error={productQuery.error}
        onBack={onBack}
        onEdit={onEdit}
        onDelete={onDelete}
        canWrite={canWrite}
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        suppliersState={{
          isLoading: suppliersQuery.isLoading,
          error: suppliersQuery.error,
          items: suppliersQuery.data?.items,
          refetch: () => void suppliersQuery.refetch(),
        }}
        historyState={{
          isLoading: historyQuery.isLoading,
          error: historyQuery.error,
          items: historyQuery.data?.items,
          refetch: () => void historyQuery.refetch(),
        }}
        onRetry={() => void productQuery.refetch()}
        onAddVariant={handleAddVariant}
        onEditVariant={handleEditVariant}
        onAdjustVariantStock={handleAdjustVariantStock}
        onToggleVariantActive={handleToggleVariantActive}
        onDeleteVariant={handleDeleteVariant}
        variantActionPending={variantActionPending}
        variantActionMessage={variantActionMessage}
        variantActionError={variantActionError}
        onImagesChanged={() => {
          void utils.erp.products.detail.invalidate({ publicId: productPublicId });
          void utils.erp.products.list.invalidate();
          onProductMediaChanged?.(productPublicId);
        }}
      />

      <ProductVariantDialog
        open={variantModalOpen}
        onOpenChange={setVariantModalOpen}
        productPublicId={productPublicId}
        variant={selectedVariant}
        onSuccess={() => {
          setVariantActionMessage(
            selectedVariant
              ? "Variante atualizada com sucesso."
              : "Variante cadastrada com sucesso."
          );
        }}
      />

      <Dialog open={Boolean(stockAdjustment)} onOpenChange={open => !open && setStockAdjustment(null)}>
        <DialogContent className="rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl sm:max-w-md dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100">
          <form onSubmit={submitStockAdjustment}>
            <DialogHeader>
              <DialogTitle className="text-lg font-bold text-slate-900 dark:text-slate-100">Ajustar estoque da variante</DialogTitle>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {stockAdjustment?.variant.name || stockAdjustment?.variant.sku} · saldo atual {formatQuantityString(stockAdjustment?.variant.quantity)}
              </p>
            </DialogHeader>
            <div className="mt-5 space-y-4">
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                Novo saldo
                <Input
                  autoFocus
                  inputMode="decimal"
                  className="mt-1.5 rounded-xl border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stockAdjustment?.target ?? ""}
                  onChange={event => setStockAdjustment(current => current ? { ...current, target: event.target.value } : current)}
                  aria-describedby="variant-stock-help"
                />
              </label>
              <p id="variant-stock-help" className="text-xs leading-5 text-slate-500 dark:text-slate-400">
                O ajuste cria uma movimentação somente para esta variante; os saldos das demais variantes não são alterados.
              </p>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                Motivo
                <Input
                  className="mt-1.5 rounded-xl border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stockAdjustment?.reason ?? ""}
                  onChange={event => setStockAdjustment(current => current ? { ...current, reason: event.target.value } : current)}
                />
              </label>
            </div>
            <DialogFooter className="mt-6 border-t border-slate-200 pt-3 dark:border-slate-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setStockAdjustment(null)}
                className="rounded-xl border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={stockMutation.isPending}
                className="rounded-xl bg-blue-600 font-semibold text-white hover:bg-blue-500"
              >
                {stockMutation.isPending ? "Salvando…" : "Salvar saldo"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
