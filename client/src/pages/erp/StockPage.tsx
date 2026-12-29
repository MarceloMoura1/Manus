import React from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  History,
  Minus,
  Package,
  PackageCheck,
  PackageX,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  WalletCards,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { productMediaUrl } from "@/lib/trpc-url";
import { formatDateTime } from "@/lib/conversationDateTime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErpPageHeader } from "@/components/erp/ErpPageHeader";

export type StockMovementType =
  | "initial"
  | "manual_in"
  | "manual_out"
  | "adjustment_in"
  | "adjustment_out"
  | "purchase_in"
  | "sale_out"
  | "reversal";

export type ManualStockMovementType =
  | "manual_in"
  | "manual_out"
  | "adjustment_in"
  | "adjustment_out";

type StockFilterType = "all" | StockMovementType;
type StockUnit = "unit" | "kg" | "liter" | "meter";
export type StockTab = "products" | "movements";
export type StockProductStatusFilter = "all" | "available" | "low" | "empty";
type StockProductSort = "name_asc" | "stock_asc" | "stock_desc";

export type StockProductView = {
  publicId: string;
  name: string;
  sku: string;
  unit: string;
  quantity: string;
  minimumStock: string;
  hasImage?: boolean | null;
  updatedAt?: string | Date;
  costPriceCents?: number;
  category?: string | null;
  categoryRelational?: { publicId: string; name: string } | null;
  brand?: { publicId: string; name: string } | null;
};

export type StockMovementView = {
  publicId: string;
  productPublicId: string;
  productName: string;
  sku: string;
  unit?: string;
  type: string;
  direction: "in" | "out";
  quantity: string;
  previousBalance: string;
  resultingBalance: string;
  reason: string;
  referenceType: string | null;
  referenceId: string | null;
  createdBy: string;
  responsibleDisplayName: string;
  createdAt: string | Date;
  reversed: boolean;
  reversalPublicId: string | null;
};

type StockForm = {
  productPublicId: string;
  type: ManualStockMovementType;
  quantity: string;
  reason: string;
  idempotencyKey: string;
};

type ReverseForm = {
  movement: StockMovementView;
  reason: string;
  idempotencyKey: string;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function stockSummaryValues(input: {
  availableProducts: number;
  lowProducts: number;
  emptyProducts: number;
  costValueCents: number;
}) {
  return {
    available: input.availableProducts,
    low: input.lowProducts,
    empty: input.emptyProducts,
    value: money.format(input.costValueCents / 100),
  };
}

const movementLabels: Record<StockMovementType, string> = {
  initial: "Saldo inicial",
  manual_in: "Entrada manual",
  manual_out: "Saída manual",
  adjustment_in: "Ajuste de entrada",
  adjustment_out: "Ajuste de saída",
  purchase_in: "Recebimento de compra",
  sale_out: "Baixa de venda",
  reversal: "Movimentação de reversão",
};

const referenceLabels: Record<string, string> = {
  manual: "Lançamento manual",
  purchase: "Compra",
  sale: "Venda",
  purchase_reversal: "Cancelamento de compra",
  sale_reversal: "Cancelamento de venda",
  movement: "Reversão de movimentação",
};

const unitLabels: Record<StockUnit, string> = {
  unit: "Unidade",
  kg: "Quilograma",
  liter: "Litro",
  meter: "Metro",
};

const unitShortLabels: Record<StockUnit, string> = {
  unit: "un",
  kg: "kg",
  liter: "L",
  meter: "m",
};

const MANUAL_MOVEMENT_OPTIONS: Array<{
  value: ManualStockMovementType;
  shortLabel: string;
  label: string;
  hint: string;
  direction: "in" | "out";
}> = [
  {
    value: "manual_in",
    shortLabel: "Entrada",
    label: "Entrada manual",
    hint: "Soma unidades ao saldo atual",
    direction: "in",
  },
  {
    value: "manual_out",
    shortLabel: "Saída",
    label: "Saída manual",
    hint: "Baixa unidades do saldo atual",
    direction: "out",
  },
  {
    value: "adjustment_in",
    shortLabel: "Ajuste (+)",
    label: "Ajuste de entrada",
    hint: "Correção positiva de inventário",
    direction: "in",
  },
  {
    value: "adjustment_out",
    shortLabel: "Ajuste (−)",
    label: "Ajuste de saída",
    hint: "Correção negativa ou avaria",
    direction: "out",
  },
];

const QUICK_REASONS: Record<"in" | "out", string[]> = {
  in: ["Reposição de estoque", "Conferência de inventário", "Devolução de cliente"],
  out: ["Uso interno / consumo", "Avaria ou perda", "Ajuste de inventário"],
};

export function movementTypeLabel(type: string): string {
  return movementLabels[type as StockMovementType] ?? "Movimentação de estoque";
}

export function movementReferenceLabel(type: string | null): string {
  if (!type) return "Sem referência externa";
  return referenceLabels[type] ?? "Origem registrada";
}

export function stockUnitLabel(unit: string): string {
  return unitLabels[unit as StockUnit] ?? unit;
}

export function stockUnitShortLabel(unit: string | undefined): string {
  if (!unit) return "";
  return unitShortLabels[unit as StockUnit] ?? unit;
}

export function formatStockQuantity(value: string | number): string {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString("pt-BR", { maximumFractionDigits: 3 })
    : "—";
}

function parseQuantityMillis(value: string): bigint | null {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,15}(?:\.\d{1,3})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole) * 1_000n + BigInt(fraction.padEnd(3, "0"));
}

function millisToQuantity(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 1_000n}.${String(absolute % 1_000n).padStart(3, "0")}`;
}

export function normalizeStockQuantityInput(value: string): string {
  return value.trim().replace(",", ".");
}

export function stockAttentionLevel(
  quantity: string,
  minimumStock: string
): "empty" | "low" | "normal" {
  const current = parseQuantityMillis(quantity) ?? 0n;
  const minimum = parseQuantityMillis(minimumStock) ?? 0n;
  if (current === 0n) return "empty";
  if (current > 0n && current <= minimum) return "low";
  return "normal";
}

export function stockStatusPresentation(quantity: string, minimumStock: string): {
  level: "empty" | "low" | "normal";
  label: "Zerado" | "Baixo" | "OK";
  badgeClass: string;
  barClass: string;
  dotClass: string;
} {
  const level = stockAttentionLevel(quantity, minimumStock);
  if (level === "empty") {
    return {
      level,
      label: "Zerado",
      badgeClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
      barClass: "bg-rose-500",
      dotClass: "bg-rose-500",
    };
  }
  if (level === "low") {
    return {
      level,
      label: "Baixo",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
      barClass: "bg-amber-500",
      dotClass: "bg-amber-500",
    };
  }
  return {
    level,
    label: "OK",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    barClass: "bg-emerald-500",
    dotClass: "bg-emerald-500",
  };
}

export function stockHealthProgressPercent(quantity: string, minimumStock: string): number {
  const current = Number(quantity);
  const minimum = Number(minimumStock);
  if (!Number.isFinite(current) || current <= 0) return 0;
  if (!Number.isFinite(minimum) || minimum <= 0) return 100;
  const target = minimum * 2;
  return Math.max(8, Math.min(100, Math.round((current / target) * 100)));
}

export function stockShortageToMinimum(quantity: string, minimumStock: string): string {
  const current = parseQuantityMillis(quantity) ?? 0n;
  const minimum = parseQuantityMillis(minimumStock) ?? 0n;
  return millisToQuantity(minimum > current ? minimum - current : 0n);
}

export function prioritizeStockAttention(
  emptyProducts: StockProductView[],
  lowProducts: StockProductView[]
): StockProductView[] {
  return [
    ...emptyProducts.filter(
      (product) => stockAttentionLevel(product.quantity, product.minimumStock) === "empty"
    ),
    ...lowProducts.filter(
      (product) => stockAttentionLevel(product.quantity, product.minimumStock) === "low"
    ),
  ];
}

export function filterStockProductsLocally<T extends Pick<StockProductView, "name" | "sku">>(
  items: T[],
  query: string
): T[] {
  const clean = query
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (!clean) return items;
  return items.filter((item) => {
    const haystack = `${item.name} ${item.sku}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return haystack.includes(clean);
  });
}

export function stockPaginationRange(input: {
  page: number;
  pageSize: number;
  total: number;
}): { start: number; end: number; total: number } {
  const safeTotal = Math.max(0, Math.floor(input.total));
  if (safeTotal === 0) return { start: 0, end: 0, total: 0 };
  const safePage = Math.max(1, Math.floor(input.page));
  const safeSize = Math.max(1, Math.floor(input.pageSize));
  const start = Math.min(safeTotal, (safePage - 1) * safeSize + 1);
  const end = Math.min(safeTotal, safePage * safeSize);
  return { start, end, total: safeTotal };
}

export function buildPaginationPages(page: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 1) return [1];
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  if (page > 3) pages.push("ellipsis");
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (page < totalPages - 2) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

export function canReverseStockMovement(
  movement: Pick<StockMovementView, "type" | "reversed">
): boolean {
  return !movement.reversed && !["reversal", "purchase_in", "sale_out"].includes(movement.type);
}

export function movementStatus(movement: Pick<StockMovementView, "type" | "reversed">) {
  if (movement.reversed) return { label: "Revertida", tone: "amber" as const };
  if (movement.type === "reversal") return { label: "Reversão confirmada", tone: "blue" as const };
  return { label: "Confirmada", tone: "emerald" as const };
}

export function signedMovementQuantity(
  movement: Pick<StockMovementView, "direction" | "quantity" | "unit">
): string {
  const unit = stockUnitShortLabel(movement.unit);
  return `${movement.direction === "in" ? "+" : "−"}${formatStockQuantity(movement.quantity)}${unit ? ` ${unit}` : ""}`;
}

export function projectStockBalancePreview(
  currentValue: string,
  quantityValue: string,
  type: ManualStockMovementType
): { current: string; change: string; resulting: string | null; insufficient: boolean } | null {
  const current = parseQuantityMillis(currentValue);
  const quantity = parseQuantityMillis(quantityValue);
  if (current === null || quantity === null || quantity <= 0n) return null;
  const output = type === "manual_out" || type === "adjustment_out";
  const resulting = output ? current - quantity : current + quantity;
  return {
    current: millisToQuantity(current),
    change: `${output ? "−" : "+"}${millisToQuantity(quantity)}`,
    resulting: resulting < 0n ? null : millisToQuantity(resulting),
    insufficient: resulting < 0n,
  };
}

function movementTone(type: string, direction: "in" | "out") {
  if (type === "reversal") {
    return "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-200";
  }
  return direction === "in"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200"
    : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200";
}

function StockProductThumb({
  product,
  sizeClass = "h-11 w-11",
}: {
  product: Pick<StockProductView, "publicId" | "name" | "hasImage" | "updatedAt">;
  sizeClass?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  const version = product.updatedAt ? new Date(product.updatedAt).getTime() : 0;
  React.useEffect(() => setFailed(false), [product.publicId, product.hasImage, version]);

  const frameClass = `${sizeClass} shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900`;
  if (!product.hasImage || failed) {
    return (
      <div
        className={`${frameClass} flex items-center justify-center`}
        aria-label={`Sem foto para ${product.name}`}
      >
        <Package aria-hidden="true" className="h-4 w-4 text-slate-400 dark:text-slate-500" />
      </div>
    );
  }
  return (
    <div className={frameClass}>
      <img
        src={productMediaUrl(`/api/products/${product.publicId}/image?variant=thumbnail&v=${version}`)}
        crossOrigin="use-credentials"
        alt={`Foto de ${product.name}`}
        loading="lazy"
        decoding="async"
        className="block h-full w-full object-cover"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function StockState({
  title,
  description,
  icon = "default",
  retry,
  action,
}: {
  title: string;
  description?: string;
  icon?: "default" | "healthy";
  retry?: () => void;
  action?: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className={`rounded-2xl border px-6 py-10 text-center ${
        icon === "healthy"
          ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/70 dark:bg-emerald-950/20"
          : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
      }`}
    >
      {icon === "healthy" ? (
        <CheckCircle2 aria-hidden="true" className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <ClipboardList aria-hidden="true" className="mx-auto h-7 w-7 text-slate-400 dark:text-slate-500" />
      )}
      <p className="mt-3 font-semibold text-slate-900 dark:text-slate-100">{title}</p>
      {description && (
        <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500 dark:text-slate-400">
          {description}
        </p>
      )}
      {retry && (
        <Button className="mt-4" variant="outline" onClick={retry}>
          Tentar novamente
        </Button>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

function StockStatusBadge({ movement }: { movement: Pick<StockMovementView, "type" | "reversed"> }) {
  const status = movementStatus(movement);
  const tones = {
    amber:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200",
    blue:
      "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-200",
    emerald:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200",
  } as const;
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${tones[status.tone]}`}
    >
      {status.label}
    </span>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
      {children}
    </span>
  );
}

function StockSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus-visible:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${props.className ?? ""}`}
    />
  );
}

function StockPaginationBar({
  page,
  totalPages,
  pageSize,
  total,
  itemLabel,
  onPage,
  onPageSize,
}: {
  page: number;
  totalPages: number;
  pageSize: number;
  total: number;
  itemLabel: string;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  if (total <= 0) return null;
  const safeTotalPages = Math.max(1, totalPages);
  const range = stockPaginationRange({ page, pageSize, total });
  const pages = buildPaginationPages(page, safeTotalPages);

  return (
    <nav
      aria-label={`Paginação de ${itemLabel}`}
      data-testid="stock-pagination-bar"
      className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-slate-200 shadow-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
        <span className="font-medium text-slate-300">
          Mostrando{" "}
          <strong className="font-semibold text-white">
            {range.start}–{range.end}
          </strong>{" "}
          de <strong className="font-semibold text-white">{range.total}</strong> {itemLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
        <label className="flex items-center gap-2 text-xs font-medium text-slate-300">
          <span>Por página</span>
          <select
            aria-label={`${itemLabel} por página`}
            value={String(pageSize)}
            onChange={(event) => onPageSize(Number(event.target.value))}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <option value="10">10</option>
            <option value="20">20</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </select>
        </label>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Anterior
          </button>

          {pages.map((entry, idx) =>
            entry === "ellipsis" ? (
              <span key={`e-${idx}`} className="px-1.5 text-xs text-slate-400">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                aria-current={entry === page ? "page" : undefined}
                onClick={() => onPage(entry)}
                className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-semibold transition ${
                  entry === page
                    ? "bg-blue-600 text-white shadow-sm"
                    : "border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                {entry}
              </button>
            )
          )}

          <button
            type="button"
            disabled={page >= safeTotalPages}
            onClick={() => onPage(page + 1)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Próxima
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </nav>
  );
}

function MovementActions({
  movement,
  canWrite,
  onDetail,
  onReverse,
}: {
  movement: StockMovementView;
  canWrite: boolean;
  onDetail: () => void;
  onReverse: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        size="sm"
        variant="outline"
        className="h-8 rounded-lg border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        onClick={onDetail}
      >
        Detalhes
      </Button>
      {canWrite && canReverseStockMovement(movement) && (
        <Button
          size="sm"
          variant="outline"
          className="h-8 rounded-lg border-amber-300 bg-amber-50/70 text-xs text-amber-800 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
          onClick={onReverse}
        >
          <RotateCcw aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />
          Reverter
        </Button>
      )}
    </div>
  );
}

export function StockPage() {
  const utils = trpc.useUtils();
  const [activeTab, setActiveTab] = React.useState<StockTab>("products");

  // Estado da aba Produtos e Saldos
  const [productSearch, setProductSearch] = React.useState("");
  const [productStockFilter, setProductStockFilter] =
    React.useState<StockProductStatusFilter>("all");
  const [productSort, setProductSort] = React.useState<StockProductSort>("name_asc");
  const [productPage, setProductPage] = React.useState(1);
  const [productPageSize, setProductPageSize] = React.useState(20);

  // Estado da aba Movimentações
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [search, setSearch] = React.useState("");
  const [productFilter, setProductFilter] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<StockFilterType>("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [showPeriodFilters, setShowPeriodFilters] = React.useState(false);
  const [showMoreFilters, setShowMoreFilters] = React.useState(false);

  // Modais e feedback
  const [form, setForm] = React.useState<StockForm | null>(null);
  const [modalProductSearch, setModalProductSearch] = React.useState("");
  const [reverse, setReverse] = React.useState<ReverseForm | null>(null);
  const [detail, setDetail] = React.useState<StockMovementView | null>(null);
  const [message, setMessage] = React.useState("");

  const sortParams = React.useMemo(() => {
    if (productSort === "stock_asc") return { sort: "stock" as const, direction: "asc" as const };
    if (productSort === "stock_desc") return { sort: "stock" as const, direction: "desc" as const };
    return { sort: "name" as const, direction: "asc" as const };
  }, [productSort]);

  // Catálogo para seletor de produto no modal e filtros
  const catalogProducts = trpc.erp.products.list.useQuery({
    search: "",
    active: true,
    stock: "all",
    sort: "name",
    direction: "asc",
    page: 1,
    pageSize: 100,
  });

  // Lista paginada e filtrada da aba "Produtos e saldos"
  const listedProducts = trpc.erp.products.list.useQuery({
    search: productSearch.trim(),
    active: true,
    stock: productStockFilter,
    sort: sortParams.sort,
    direction: sortParams.direction,
    page: productPage,
    pageSize: productPageSize,
  });

  // Contadores autoritativos de resumo
  const availableProducts = trpc.erp.products.list.useQuery({
    search: "",
    active: true,
    stock: "available",
    sort: "name",
    direction: "asc",
    page: 1,
    pageSize: 1,
  });
  const lowProducts = trpc.erp.products.list.useQuery({
    search: "",
    active: true,
    stock: "low",
    sort: "stock",
    direction: "asc",
    page: 1,
    pageSize: 1,
  });
  const emptyProducts = trpc.erp.products.list.useQuery({
    search: "",
    active: true,
    stock: "empty",
    sort: "name",
    direction: "asc",
    page: 1,
    pageSize: 1,
  });
  const summary = trpc.erp.summary.useQuery();

  const movements = trpc.erp.stock.list.useQuery({
    search,
    productPublicId: productFilter || undefined,
    type: typeFilter === "all" ? undefined : typeFilter,
    from: from ? new Date(`${from}T00:00:00.000Z`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999Z`).toISOString() : undefined,
    page,
    pageSize,
  });

  const move = trpc.erp.stock.move.useMutation({
    onSuccess: async () => {
      setForm(null);
      setModalProductSearch("");
      setMessage("Movimentação registrada com sucesso.");
      await utils.erp.invalidate();
    },
  });

  const reverseMutation = trpc.erp.stock.reverse.useMutation({
    onSuccess: async () => {
      setReverse(null);
      setMessage("Reversão registrada com sucesso.");
      await utils.erp.invalidate();
    },
  });

  const canWrite = catalogProducts.data?.canWrite === true;
  const allCatalogItems = (catalogProducts.data?.items ?? []) as StockProductView[];
  const productByPublicId = React.useMemo(() => {
    const map = new Map<string, StockProductView>();
    for (const item of allCatalogItems) {
      map.set(item.publicId, item);
    }
    for (const item of (listedProducts.data?.items ?? []) as StockProductView[]) {
      map.set(item.publicId, item);
    }
    return map;
  }, [allCatalogItems, listedProducts.data?.items]);

  const selectedProduct = form?.productPublicId
    ? productByPublicId.get(form.productPublicId)
    : undefined;
  const preview =
    form && selectedProduct
      ? projectStockBalancePreview(selectedProduct.quantity, form.quantity, form.type)
      : null;

  const trimmedModalSearch = modalProductSearch.trim();
  const filteredModalProducts = React.useMemo(
    () => (trimmedModalSearch ? filterStockProductsLocally(allCatalogItems, trimmedModalSearch) : []),
    [allCatalogItems, trimmedModalSearch]
  );

  const filtersActive = Boolean(search || productFilter || typeFilter !== "all" || from || to);
  const selectedFilterProduct = productFilter ? productByPublicId.get(productFilter) : undefined;

  const openMovementForm = (preselectedProduct?: StockProductView) => {
    setMessage("");
    move.reset();
    setModalProductSearch("");
    setForm({
      productPublicId: preselectedProduct?.publicId ?? "",
      type: "manual_in",
      quantity: "",
      reason: "",
      idempotencyKey: crypto.randomUUID(),
    });
  };

  const openProductHistory = (product: StockProductView) => {
    setProductFilter(product.publicId);
    setSearch("");
    setTypeFilter("all");
    setPage(1);
    setActiveTab("movements");
  };

  const selectSummaryFilter = (filter: StockProductStatusFilter) => {
    setProductStockFilter(filter);
    setProductPage(1);
    setActiveTab("products");
  };

  const resetMovementFilters = () => {
    setSearch("");
    setProductFilter("");
    setTypeFilter("all");
    setFrom("");
    setTo("");
    setPage(1);
  };

  const submitMovement = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form || move.isPending || !preview || preview.insufficient || form.reason.trim().length < 3) {
      return;
    }
    move.mutate({
      ...form,
      quantity: normalizeStockQuantityInput(form.quantity),
      reason: form.reason.trim(),
    });
  };

  const submitReversal = (event: React.FormEvent) => {
    event.preventDefault();
    if (!reverse || reverseMutation.isPending || reverse.reason.trim().length < 3) return;
    reverseMutation.mutate({
      movementPublicId: reverse.movement.publicId,
      reason: reverse.reason.trim(),
      idempotencyKey: reverse.idempotencyKey,
    });
  };

  const startReversal = (movement: StockMovementView) => {
    if (!canReverseStockMovement(movement)) return;
    reverseMutation.reset();
    setReverse({ movement, reason: "", idempotencyKey: crypto.randomUUID() });
  };

  const listedProductItems = (listedProducts.data?.items ?? []) as StockProductView[];
  const movementItems = (movements.data?.items ?? []) as StockMovementView[];

  const metricLoading =
    summary.isLoading ||
    availableProducts.isLoading ||
    lowProducts.isLoading ||
    emptyProducts.isLoading;

  const metricValues = stockSummaryValues({
    availableProducts: availableProducts.data?.total ?? 0,
    lowProducts: lowProducts.data?.total ?? 0,
    emptyProducts: emptyProducts.data?.total ?? 0,
    costValueCents: summary.data?.metrics.costValueCents ?? 0,
  });

  const totalProductsCount = catalogProducts.data?.total ?? listedProducts.data?.total ?? 0;
  const totalMovementsCount = movements.data?.total ?? 0;
  const currentDirection: "in" | "out" =
    form && (form.type === "manual_out" || form.type === "adjustment_out") ? "out" : "in";
  const selectedShortage =
    selectedProduct && currentDirection === "in"
      ? stockShortageToMinimum(selectedProduct.quantity, selectedProduct.minimumStock)
      : "0.000";

  return (
    <div className="space-y-5 pb-4" data-testid="erp-stock-page">
      <ErpPageHeader
        title="Estoque"
        eyebrow="Operação"
        description="Acompanhe produtos, saldos atuais, alertas de reposição e o histórico completo de movimentações."
        actions={
          canWrite && (
            <Button
              type="button"
              data-testid="stock-new-movement-btn"
              onClick={() => openMovementForm()}
              className="gap-2 rounded-xl bg-blue-600 px-4 font-semibold text-white shadow-md shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99] dark:bg-blue-600 dark:text-white dark:hover:bg-blue-500"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Nova movimentação
            </Button>
          )
        }
      />

      {/* Cards de resumo do estoque com acentos semânticos vivos */}
      <section
        data-testid="stock-overview-panel"
        aria-label="Resumo do estoque"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <button
          type="button"
          onClick={() => selectSummaryFilter("available")}
          data-testid="stock-overview-available"
          className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-white to-emerald-50/50 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-emerald-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:from-slate-950 dark:to-emerald-950/25 ${
            activeTab === "products" && productStockFilter === "available"
              ? "border-emerald-500 ring-2 ring-emerald-500/25 dark:border-emerald-400"
              : "border-emerald-200/80 dark:border-emerald-500/25"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
              Em estoque
            </span>
            <span className="rounded-xl bg-emerald-500/15 p-2 text-emerald-600 ring-1 ring-emerald-500/20 dark:bg-emerald-500/20 dark:text-emerald-300">
              <PackageCheck aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-3xl font-extrabold tracking-tight text-slate-950 dark:text-white">
              {metricLoading ? "—" : metricValues.available}
            </p>
            <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Produtos ativos com saldo
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => selectSummaryFilter("low")}
          data-testid="stock-overview-low"
          className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-white to-amber-50/60 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:from-slate-950 dark:to-amber-950/25 ${
            activeTab === "products" && productStockFilter === "low"
              ? "border-amber-500 ring-2 ring-amber-500/25 dark:border-amber-400"
              : "border-amber-200/80 dark:border-amber-500/25"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
              Estoque baixo
            </span>
            <span className="rounded-xl bg-amber-500/15 p-2 text-amber-600 ring-1 ring-amber-500/20 dark:bg-amber-500/20 dark:text-amber-300">
              <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-3xl font-extrabold tracking-tight text-slate-950 dark:text-white">
              {metricLoading ? "—" : metricValues.low}
            </p>
            <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              No limite mínimo
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => selectSummaryFilter("empty")}
          data-testid="stock-overview-empty"
          className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-white to-rose-50/60 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-rose-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:from-slate-950 dark:to-rose-950/25 ${
            activeTab === "products" && productStockFilter === "empty"
              ? "border-rose-500 ring-2 ring-rose-500/25 dark:border-rose-400"
              : "border-rose-200/80 dark:border-rose-500/25"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">
              Zerados
            </span>
            <span className="rounded-xl bg-rose-500/15 p-2 text-rose-600 ring-1 ring-rose-500/20 dark:bg-rose-500/20 dark:text-rose-300">
              <PackageX aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-3xl font-extrabold tracking-tight text-slate-950 dark:text-white">
              {metricLoading ? "—" : metricValues.empty}
            </p>
            <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Sem saldo disponível
            </p>
          </div>
        </button>

        <div
          data-testid="stock-overview-value"
          className="relative overflow-hidden rounded-2xl border border-blue-200/80 bg-gradient-to-br from-white to-blue-50/50 p-4 dark:border-blue-500/25 dark:from-slate-950 dark:to-blue-950/25"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
              Valor em estoque
            </span>
            <span className="rounded-xl bg-blue-500/15 p-2 text-blue-600 ring-1 ring-blue-500/20 dark:bg-blue-500/20 dark:text-blue-300">
              <WalletCards aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-extrabold tracking-tight text-slate-950 dark:text-white sm:text-3xl">
              {metricLoading ? "—" : metricValues.value}
            </p>
            <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Baseado no custo atual cadastrado
            </p>
          </div>
        </div>
      </section>

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            {message}
          </span>
          <button
            type="button"
            onClick={() => setMessage("")}
            aria-label="Fechar aviso"
            className="rounded-md p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Navegação segmentada entre Produtos/Saldos e Movimentações */}
      <div
        role="tablist"
        aria-label="Seções do estoque"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800"
      >
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "products"}
            data-testid="stock-tab-products"
            onClick={() => setActiveTab("products")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${
              activeTab === "products"
                ? "bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-slate-50"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            <Package aria-hidden="true" className="h-4 w-4" />
            Produtos e saldos
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-200">
              {totalProductsCount}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "movements"}
            data-testid="stock-tab-movements"
            onClick={() => setActiveTab("movements")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${
              activeTab === "movements"
                ? "bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-slate-50"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            <History aria-hidden="true" className="h-4 w-4" />
            Movimentações
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-200">
              {totalMovementsCount}
            </span>
          </button>
        </div>
      </div>

      {/* ABA 1: PRODUTOS E SALDOS */}
      {activeTab === "products" && (
        <section aria-label="Produtos e saldos em estoque" className="space-y-4">
          {/* Barra de filtros limpa e alinhada em linha única no desktop */}
          <div
            data-testid="stock-products-toolbar"
            className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-950 lg:flex-row lg:items-center lg:gap-3"
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Buscar produto por nome ou SKU</span>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <Input
                aria-label="Buscar produto por nome ou SKU"
                value={productSearch}
                onChange={(event) => {
                  setProductSearch(event.target.value);
                  setProductPage(1);
                }}
                placeholder="Buscar produto por nome ou SKU..."
                className="h-10 rounded-xl border-slate-200 bg-slate-50 pl-9 shadow-none dark:border-slate-800 dark:bg-slate-900"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
              <div
                role="group"
                aria-label="Filtrar por status de estoque"
                className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900"
              >
                {(
                  [
                    { id: "all", label: "Todos" },
                    { id: "available", label: "Em estoque" },
                    { id: "low", label: "Baixo" },
                    { id: "empty", label: "Zerados" },
                  ] as const
                ).map((pill) => {
                  const active = productStockFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => {
                        setProductStockFilter(pill.id);
                        setProductPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white shadow-sm"
                          : "text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <StockSelect
                aria-label="Ordenar produtos"
                value={productSort}
                onChange={(event) => {
                  setProductSort(event.target.value as StockProductSort);
                  setProductPage(1);
                }}
                className="w-40 shrink-0 text-xs font-medium"
              >
                <option value="name_asc">Ordenar: Nome (A–Z)</option>
                <option value="stock_asc">Ordenar: Menor saldo</option>
                <option value="stock_desc">Ordenar: Maior saldo</option>
              </StockSelect>
            </div>
          </div>

          {listedProducts.isLoading ? (
            <div className="space-y-2.5">
              {[0, 1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/60"
                />
              ))}
            </div>
          ) : listedProducts.error ? (
            <StockState
              title="Não foi possível carregar os produtos em estoque."
              description={listedProducts.error.message}
              retry={() => void listedProducts.refetch()}
            />
          ) : listedProductItems.length === 0 ? (
            (productStockFilter === "low" || productStockFilter === "empty") && !productSearch ? (
              <StockState
                icon="healthy"
                title="Tudo certo com o estoque"
                description="Nenhum produto está abaixo do nível mínimo neste momento."
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setProductStockFilter("all");
                      setProductPage(1);
                    }}
                  >
                    Ver todos os produtos
                  </Button>
                }
              />
            ) : (
              <StockState
                title={
                  productSearch || productStockFilter !== "all"
                    ? "Nenhum produto encontrado para este filtro."
                    : "Nenhum produto ativo cadastrado."
                }
                description={
                  productSearch || productStockFilter !== "all"
                    ? "Ajuste a busca ou limpe os filtros para ver todo o catálogo em estoque."
                    : "Cadastre produtos em ERP > Produtos para gerenciar saldos e movimentações."
                }
                action={
                  (productSearch || productStockFilter !== "all") && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setProductSearch("");
                        setProductStockFilter("all");
                        setProductPage(1);
                      }}
                    >
                      Limpar filtros
                    </Button>
                  )
                }
              />
            )
          ) : (
            <div
              data-testid="stock-products-list"
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="hidden grid-cols-[minmax(240px,1.7fr)_minmax(180px,1fr)_120px_auto] items-center gap-4 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400 lg:grid">
                <span>Produto</span>
                <span>Saldo e mínimo</span>
                <span>Status</span>
                <span className="text-right">Ações</span>
              </div>

              {listedProductItems.map((product) => {
                const status = stockStatusPresentation(product.quantity, product.minimumStock);
                const unitShort = stockUnitShortLabel(product.unit);
                const shortage = stockShortageToMinimum(product.quantity, product.minimumStock);
                const healthPercent = stockHealthProgressPercent(
                  product.quantity,
                  product.minimumStock
                );
                const categoryName =
                  product.categoryRelational?.name || product.category || null;

                return (
                  <article
                    key={product.publicId}
                    data-testid={`stock-product-row-${status.level}`}
                    className="grid gap-3 border-b border-slate-200 px-4 py-3.5 transition-colors last:border-b-0 hover:bg-slate-50/70 dark:border-slate-800 dark:hover:bg-slate-900/50 sm:px-5 lg:grid-cols-[minmax(240px,1.7fr)_minmax(180px,1fr)_120px_auto] lg:items-center lg:gap-4"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <StockProductThumb product={product} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-slate-950 dark:text-slate-50">
                          {product.name}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono text-[11px]">SKU {product.sku}</span>
                          <span>·</span>
                          <span>{stockUnitLabel(product.unit)}</span>
                          {categoryName && (
                            <>
                              <span>·</span>
                              <span className="truncate">{categoryName}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-base font-bold text-slate-950 dark:text-slate-50">
                          {formatStockQuantity(product.quantity)}{" "}
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {unitShort}
                          </span>
                        </p>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Mín. {formatStockQuantity(product.minimumStock)} {unitShort}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all ${status.barClass}`}
                          style={{ width: `${healthPercent}%` }}
                        />
                      </div>
                      {status.level !== "normal" && Number(shortage) > 0 && (
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            status.level === "empty"
                              ? "text-rose-600 dark:text-rose-300"
                              : "text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          Repor ao menos {formatStockQuantity(shortage)} {unitShort}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${status.badgeClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`}
                        />
                        {status.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-start gap-2 lg:justify-end">
                      {canWrite && (
                        <Button
                          size="sm"
                          type="button"
                          className="h-8 gap-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 dark:bg-blue-600 dark:text-white dark:hover:bg-blue-500"
                          onClick={() => openMovementForm(product)}
                        >
                          <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
                          Movimentar
                        </Button>
                      )}
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        className="h-8 gap-1.5 rounded-lg border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        onClick={() => openProductHistory(product)}
                      >
                        <History aria-hidden="true" className="h-3.5 w-3.5" />
                        Histórico
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {listedProducts.data && (
            <StockPaginationBar
              page={productPage}
              totalPages={listedProducts.data.totalPages}
              pageSize={productPageSize}
              total={listedProducts.data.total}
              itemLabel="produtos"
              onPage={setProductPage}
              onPageSize={(size) => {
                setProductPageSize(size);
                setProductPage(1);
              }}
            />
          )}
        </section>
      )}

      {/* ABA 2: MOVIMENTAÇÕES */}
      {activeTab === "movements" && (
        <section aria-labelledby="stock-movements-heading" className="space-y-4">
          <h2 id="stock-movements-heading" className="sr-only">
            Histórico de movimentações
          </h2>

          <div
            data-testid="stock-filter-toolbar"
            className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950"
            aria-label="Consulta de movimentações"
          >
            <div className="flex flex-col gap-2.5 p-3 lg:flex-row lg:items-center">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Buscar produto ou SKU</span>
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                />
                <Input
                  aria-label="Buscar produto ou SKU"
                  className="h-10 rounded-xl border-slate-200 bg-slate-50 pl-9 shadow-none dark:border-slate-800 dark:bg-slate-900"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Buscar produto ou SKU nas movimentações..."
                />
              </label>

              <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                <StockSelect
                  aria-label="Tipo de movimentação"
                  className="w-52 shrink-0"
                  value={typeFilter}
                  onChange={(event) => {
                    setTypeFilter(event.target.value as StockFilterType);
                    setPage(1);
                  }}
                >
                  <option value="all">Todos os tipos</option>
                  {(Object.keys(movementLabels) as StockMovementType[]).map((type) => (
                    <option key={type} value={type}>
                      {movementLabels[type]}
                    </option>
                  ))}
                </StockSelect>

                <Button
                  type="button"
                  variant={from || to ? "secondary" : "outline"}
                  className="h-10 rounded-xl"
                  aria-expanded={showPeriodFilters}
                  onClick={() => setShowPeriodFilters((value) => !value)}
                >
                  Período{from || to ? " ativo" : ""}
                </Button>

                <Button
                  type="button"
                  variant={productFilter ? "secondary" : "outline"}
                  className="h-10 rounded-xl"
                  aria-expanded={showMoreFilters}
                  onClick={() => setShowMoreFilters((value) => !value)}
                >
                  <SlidersHorizontal aria-hidden="true" className="mr-2 h-4 w-4" />
                  Mais filtros
                </Button>
              </div>
            </div>

            {(showPeriodFilters || showMoreFilters) && (
              <div
                data-testid="stock-filter-drawer"
                className="grid gap-3 border-t border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50 sm:grid-cols-2 lg:grid-cols-3"
              >
                {showPeriodFilters && (
                  <>
                    <label>
                      <FieldLabel>Data inicial</FieldLabel>
                      <Input
                        aria-label="Data inicial"
                        type="date"
                        className="rounded-xl dark:border-slate-700 dark:bg-slate-950"
                        value={from}
                        onChange={(event) => {
                          setFrom(event.target.value);
                          setPage(1);
                        }}
                      />
                    </label>
                    <label>
                      <FieldLabel>Data final</FieldLabel>
                      <Input
                        aria-label="Data final"
                        type="date"
                        className="rounded-xl dark:border-slate-700 dark:bg-slate-950"
                        value={to}
                        onChange={(event) => {
                          setTo(event.target.value);
                          setPage(1);
                        }}
                      />
                    </label>
                  </>
                )}
                {showMoreFilters && (
                  <label>
                    <FieldLabel>Produto</FieldLabel>
                    <StockSelect
                      aria-label="Produto"
                      className="w-full"
                      value={productFilter}
                      onChange={(event) => {
                        setProductFilter(event.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">Todos os produtos</option>
                      {allCatalogItems.map((product) => (
                        <option key={product.publicId} value={product.publicId}>
                          {product.name}
                        </option>
                      ))}
                    </StockSelect>
                  </label>
                )}
              </div>
            )}

            {filtersActive && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800">
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  Filtros ativos:
                </span>
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setPage(1);
                    }}
                    className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Busca: {search} ×
                  </button>
                )}
                {typeFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => {
                      setTypeFilter("all");
                      setPage(1);
                    }}
                    className="rounded-full bg-blue-50 px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-blue-950 dark:text-blue-200"
                  >
                    {movementTypeLabel(typeFilter)} ×
                  </button>
                )}
                {productFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setProductFilter("");
                      setPage(1);
                    }}
                    className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Produto: {selectedFilterProduct?.name ?? "selecionado"} ×
                  </button>
                )}
                {(from || to) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFrom("");
                      setTo("");
                      setPage(1);
                    }}
                    className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Período selecionado ×
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetMovementFilters}
                  className="ml-auto font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300"
                >
                  Limpar tudo
                </button>
              </div>
            )}
          </div>

          {movements.isLoading ? (
            <StockState title="Carregando movimentações…" />
          ) : movements.error ? (
            <StockState
              title="Não foi possível carregar as movimentações."
              description={movements.error.message}
              retry={() => void movements.refetch()}
            />
          ) : movementItems.length === 0 ? (
            <StockState
              title={
                filtersActive
                  ? "Nenhuma movimentação corresponde aos filtros."
                  : "Nenhuma movimentação registrada."
              }
              description={
                filtersActive
                  ? "Revise os filtros ou limpe a busca para ver todo o histórico."
                  : "As entradas, saídas, ajustes e reversões aparecerão aqui."
              }
            />
          ) : (
            <div
              data-testid="stock-movement-ledger"
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950"
            >
              {movementItems.map((item) => {
                const DirectionIcon = item.direction === "in" ? ArrowUpRight : ArrowDownRight;
                const matchedProduct = productByPublicId.get(item.productPublicId);
                return (
                  <article
                    key={item.publicId}
                    className="grid gap-3.5 border-b border-slate-200 p-4 transition-colors last:border-b-0 hover:bg-slate-50/60 dark:border-slate-800 dark:hover:bg-slate-900/40 sm:px-5 xl:grid-cols-[132px_minmax(210px,1.25fr)_minmax(185px,0.95fr)_minmax(210px,1.2fr)_auto] xl:items-center"
                  >
                    <div className="flex items-center justify-between gap-2 xl:block">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {formatDateTime(item.createdAt)}
                      </p>
                      <div className="xl:mt-1.5">
                        <StockStatusBadge movement={item} />
                      </div>
                    </div>

                    <div className="flex min-w-0 items-center gap-3">
                      <StockProductThumb
                        sizeClass="h-10 w-10"
                        product={{
                          publicId: item.productPublicId,
                          name: item.productName,
                          hasImage: matchedProduct?.hasImage ?? false,
                          updatedAt: matchedProduct?.updatedAt,
                        }}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-950 dark:text-slate-50">
                          {item.productName}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            SKU {item.sku}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${movementTone(item.type, item.direction)}`}
                          >
                            <DirectionIcon aria-hidden="true" className="h-3 w-3" />
                            {movementTypeLabel(item.type)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-100 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                      <p
                        className={`text-lg font-bold ${
                          item.direction === "in"
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {signedMovementQuantity(item)}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                        <span>{formatStockQuantity(item.previousBalance)}</span>
                        <ArrowRight aria-hidden="true" className="h-3 w-3 text-slate-400" />
                        <span>
                          {formatStockQuantity(item.resultingBalance)}{" "}
                          {stockUnitShortLabel(item.unit)}
                        </span>
                      </p>
                    </div>

                    <div className="min-w-0">
                      <p className="line-clamp-2 text-sm text-slate-700 dark:text-slate-200">
                        {item.reason}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {movementReferenceLabel(item.referenceType)} · {item.responsibleDisplayName}
                      </p>
                    </div>

                    <MovementActions
                      movement={item}
                      canWrite={canWrite}
                      onDetail={() => setDetail(item)}
                      onReverse={() => startReversal(item)}
                    />
                  </article>
                );
              })}
            </div>
          )}

          {movements.data && (
            <StockPaginationBar
              page={page}
              totalPages={movements.data.totalPages}
              pageSize={pageSize}
              total={movements.data.total}
              itemLabel="movimentações"
              onPage={setPage}
              onPageSize={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          )}
        </section>
      )}

      {/* MODAL: DETALHES DA MOVIMENTAÇÃO */}
      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl dark:border-slate-800 dark:bg-slate-950">
          <DialogHeader>
            <DialogTitle>Detalhes da movimentação</DialogTitle>
            <DialogDescription>
              Informações registradas no histórico de estoque.
            </DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-4 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-3">
                  <StockProductThumb
                    product={{
                      publicId: detail.productPublicId,
                      name: detail.productName,
                      hasImage: productByPublicId.get(detail.productPublicId)?.hasImage ?? false,
                      updatedAt: productByPublicId.get(detail.productPublicId)?.updatedAt,
                    }}
                  />
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-950 dark:text-slate-50">
                      {detail.productName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      SKU {detail.sku} · {stockUnitLabel(detail.unit ?? "")}
                    </p>
                  </div>
                </div>
                <StockStatusBadge movement={detail} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {movementTypeLabel(detail.type)}
                  </p>
                  <p className="mt-2 text-3xl font-bold text-slate-950 dark:text-slate-50">
                    {signedMovementQuantity(detail)}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Transição de saldo
                  </p>
                  <p className="mt-3 flex items-center gap-2 text-lg font-bold text-slate-950 dark:text-slate-50">
                    <span>{formatStockQuantity(detail.previousBalance)}</span>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
                    <span>
                      {formatStockQuantity(detail.resultingBalance)}{" "}
                      {stockUnitShortLabel(detail.unit)}
                    </span>
                  </p>
                </div>
              </div>

              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Motivo
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                    {detail.reason}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Data e hora
                  </dt>
                  <dd className="mt-1 text-slate-800 dark:text-slate-200">
                    {formatDateTime(detail.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Origem
                  </dt>
                  <dd className="mt-1 text-slate-800 dark:text-slate-200">
                    {movementReferenceLabel(detail.referenceType)}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Responsável
                  </dt>
                  <dd className="mt-1 text-slate-800 dark:text-slate-200">
                    {detail.responsibleDisplayName}
                  </dd>
                </div>
                {detail.referenceId && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Referência
                    </dt>
                    <dd className="mt-1 break-all font-mono text-xs text-slate-700 dark:text-slate-300">
                      {detail.referenceId}
                    </dd>
                  </div>
                )}
                {detail.reversalPublicId && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Movimentação compensatória
                    </dt>
                    <dd className="mt-1 break-all font-mono text-xs text-slate-700 dark:text-slate-300">
                      {detail.reversalPublicId}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="rounded-xl border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              onClick={() => setDetail(null)}
            >
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL REFEITO: NOVA MOVIMENTAÇÃO (amplo, sem lista aberta de cara, botões coloridos) */}
      <Dialog
        open={Boolean(form)}
        onOpenChange={(open) => {
          if (!open) {
            setForm(null);
            setModalProductSearch("");
          }
        }}
      >
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl p-6 sm:max-w-3xl dark:border-slate-800 dark:bg-slate-950">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold text-slate-950 dark:text-white">
              Nova movimentação
            </DialogTitle>
            <DialogDescription>
              Busque o produto, escolha a operação e confira a prévia do saldo antes de confirmar.
            </DialogDescription>
          </DialogHeader>

          {form && (
            <form onSubmit={submitMovement} className="space-y-4">
              {/* Etapa 1: Produto com busca progressiva (recolhido até digitar) */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/40 p-4 dark:border-slate-800 dark:bg-slate-900/30">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  1. Produto e operação
                </p>

                <div>
                  <FieldLabel>Produto</FieldLabel>
                  {selectedProduct ? (
                    <div
                      data-testid="stock-modal-selected-product"
                      className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-500/35 dark:bg-blue-950/30"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <StockProductThumb product={selectedProduct} sizeClass="h-10 w-10" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-950 dark:text-slate-50">
                            {selectedProduct.name}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            SKU {selectedProduct.sku} · Saldo atual:{" "}
                            <strong className="text-slate-950 dark:text-white">
                              {formatStockQuantity(selectedProduct.quantity)}{" "}
                              {stockUnitShortLabel(selectedProduct.unit)}
                            </strong>{" "}
                            ({stockUnitLabel(selectedProduct.unit)})
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0 rounded-lg border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        onClick={() => {
                          setForm({ ...form, productPublicId: "" });
                          setModalProductSearch("");
                        }}
                      >
                        Trocar
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search
                          aria-hidden="true"
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        />
                        <Input
                          aria-label="Buscar produto para movimentar"
                          autoFocus
                          value={modalProductSearch}
                          onChange={(event) => setModalProductSearch(event.target.value)}
                          placeholder="Digite o nome ou SKU do produto..."
                          className="h-11 rounded-xl border-slate-300 bg-white pl-9 pr-9 text-sm dark:border-slate-700 dark:bg-slate-900"
                        />
                        {modalProductSearch && (
                          <button
                            type="button"
                            aria-label="Limpar busca de produto"
                            onClick={() => setModalProductSearch("")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      {!trimmedModalSearch ? (
                        <p
                          data-testid="stock-modal-search-hint"
                          className="text-xs text-slate-500 dark:text-slate-400"
                        >
                          Digite pelo menos 1 caractere do nome ou SKU para localizar o produto.
                        </p>
                      ) : (
                        <div
                          data-testid="stock-modal-product-picker"
                          className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900"
                        >
                          {filteredModalProducts.length === 0 ? (
                            <p className="px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                              Nenhum produto encontrado para "{trimmedModalSearch}".
                            </p>
                          ) : (
                            filteredModalProducts.slice(0, 12).map((product) => {
                              const status = stockStatusPresentation(
                                product.quantity,
                                product.minimumStock
                              );
                              return (
                                <button
                                  key={product.publicId}
                                  type="button"
                                  onClick={() => {
                                    setForm({ ...form, productPublicId: product.publicId });
                                    setModalProductSearch("");
                                  }}
                                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-blue-50/70 focus-visible:bg-blue-50 focus-visible:outline-none dark:hover:bg-slate-800 dark:focus-visible:bg-blue-950/30"
                                >
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <StockProductThumb product={product} sizeClass="h-9 w-9" />
                                    <div className="min-w-0">
                                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                                        {product.name}
                                      </p>
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        SKU {product.sku} · {stockUnitLabel(product.unit)}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                      {formatStockQuantity(product.quantity)}{" "}
                                      {stockUnitShortLabel(product.unit)}
                                    </span>
                                    <span
                                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${status.badgeClass}`}
                                    >
                                      {status.label}
                                    </span>
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Tipo + Quantidade organizados com folga */}
                <div className="grid gap-4 md:grid-cols-[1.5fr_1fr]">
                  <div>
                    <FieldLabel>Tipo de movimentação</FieldLabel>
                    <div className="grid grid-cols-2 gap-2">
                      {MANUAL_MOVEMENT_OPTIONS.map((opt) => {
                        const active = form.type === opt.value;
                        const isIn = opt.direction === "in";
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`stock-move-type-${opt.value}`}
                            onClick={() => setForm({ ...form, type: opt.value })}
                            className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              active
                                ? isIn
                                  ? "border-emerald-500 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500/25 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                  : "border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-500/25 dark:border-rose-400 dark:bg-rose-500/15 dark:text-rose-100"
                                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 text-xs font-bold">
                              {isIn ? (
                                <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                              ) : (
                                <Minus aria-hidden="true" className="h-3.5 w-3.5" />
                              )}
                              {opt.shortLabel}
                            </span>
                            <span className="mt-0.5 text-[11px] leading-tight opacity-75">
                              {opt.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel>
                          Quantidade{" "}
                          {selectedProduct ? `(${stockUnitShortLabel(selectedProduct.unit)})` : ""}
                        </FieldLabel>
                        {selectedProduct &&
                          currentDirection === "in" &&
                          Number(selectedShortage) > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  quantity: formatStockQuantity(selectedShortage),
                                })
                              }
                              className="mb-1.5 text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                            >
                              Repor +{formatStockQuantity(selectedShortage)}
                            </button>
                          )}
                      </div>
                      <div className="relative">
                        <Input
                          required
                          inputMode="decimal"
                          placeholder="Ex.: 10 ou 2,5"
                          className="h-11 rounded-xl border-slate-300 bg-white pr-14 text-base font-semibold dark:border-slate-700 dark:bg-slate-900"
                          value={form.quantity}
                          onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                        />
                        {selectedProduct && (
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {stockUnitShortLabel(selectedProduct.unit)}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                      Aceita inteiros ou decimais com até 3 casas.
                    </p>
                  </div>
                </div>
              </div>

              {/* Etapa 2: Prévia visual do efeito no saldo */}
              {selectedProduct && (
                <div
                  data-testid="stock-balance-preview"
                  className={`rounded-2xl border p-4 ${
                    preview?.insufficient
                      ? "border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/35"
                      : "border-blue-200 bg-blue-50/70 dark:border-blue-800/80 dark:bg-blue-950/25"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-600 dark:text-slate-300">
                      2. Efeito no saldo
                    </p>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Prévia validada pelo servidor
                    </span>
                  </div>
                  {preview ? (
                    <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                      <div className="rounded-xl bg-white/90 p-3 dark:bg-slate-900/90">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Saldo atual
                        </p>
                        <p className="mt-0.5 text-xl font-bold text-slate-950 dark:text-white">
                          {formatStockQuantity(preview.current)}{" "}
                          <span className="text-xs font-semibold text-slate-500">
                            {stockUnitShortLabel(selectedProduct.unit)}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-col items-center gap-1">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            preview.insufficient
                              ? "bg-rose-200 text-rose-900 dark:bg-rose-900 dark:text-rose-100"
                              : currentDirection === "in"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                          }`}
                        >
                          {preview.change} {stockUnitShortLabel(selectedProduct.unit)}
                        </span>
                        <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
                      </div>

                      <div className="rounded-xl bg-white/90 p-3 dark:bg-slate-900/90">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Saldo após movimentação
                        </p>
                        <p
                          className={`mt-0.5 text-xl font-bold ${
                            preview.insufficient
                              ? "text-rose-700 dark:text-rose-300"
                              : "text-slate-950 dark:text-white"
                          }`}
                        >
                          {preview.resulting === null
                            ? "Saldo insuficiente"
                            : `${formatStockQuantity(preview.resulting)} ${stockUnitShortLabel(selectedProduct.unit)}`}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                      Informe uma quantidade positiva para visualizar o saldo previsto.
                    </p>
                  )}
                </div>
              )}

              {/* Etapa 3: Motivo com sugestões rápidas */}
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <FieldLabel>3. Motivo / observação</FieldLabel>
                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  {QUICK_REASONS[currentDirection].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setForm({ ...form, reason: suggestion })}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
                <Textarea
                  required
                  minLength={3}
                  maxLength={500}
                  rows={2}
                  placeholder="Explique o motivo desta movimentação (mínimo 3 caracteres)"
                  className="rounded-xl border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
                  value={form.reason}
                  onChange={(event) => setForm({ ...form, reason: event.target.value })}
                />
              </div>

              {move.error && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"
                >
                  {move.error.message}
                </p>
              )}

              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  data-testid="stock-modal-cancel-btn"
                  variant="outline"
                  className="rounded-xl border-slate-300 bg-slate-100 px-4 font-semibold text-slate-800 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  onClick={() => {
                    setForm(null);
                    setModalProductSearch("");
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  data-testid="stock-modal-submit-btn"
                  disabled={
                    move.isPending ||
                    !form.productPublicId ||
                    !preview ||
                    preview.insufficient ||
                    form.reason.trim().length < 3
                  }
                  className="rounded-xl bg-blue-600 px-5 font-semibold text-white shadow-sm hover:bg-blue-700 disabled:bg-blue-600/45 disabled:text-white/90 dark:bg-blue-600 dark:text-white dark:hover:bg-blue-500"
                >
                  {move.isPending ? "Registrando…" : "Registrar movimentação"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL: CONFIRMAR REVERSÃO */}
      <Dialog open={Boolean(reverse)} onOpenChange={(open) => !open && setReverse(null)}>
        <DialogContent className="rounded-2xl sm:max-w-lg dark:border-slate-800 dark:bg-slate-950">
          <DialogHeader>
            <DialogTitle>Confirmar reversão</DialogTitle>
            <DialogDescription>
              Esta ação cria uma movimentação compensatória e não apaga o histórico original.
            </DialogDescription>
          </DialogHeader>
          {reverse && (
            <form onSubmit={submitReversal} className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                <p className="font-semibold">{reverse.movement.productName}</p>
                <p className="mt-1">
                  {movementTypeLabel(reverse.movement.type)} ·{" "}
                  {signedMovementQuantity(reverse.movement)}
                </p>
                <p className="mt-2 text-xs opacity-80">
                  O saldo será recalculado pelo servidor e a reversão ficará registrada no
                  histórico.
                </p>
              </div>
              <label className="block">
                <FieldLabel>Motivo da reversão</FieldLabel>
                <Textarea
                  required
                  minLength={3}
                  maxLength={500}
                  rows={3}
                  placeholder="Explique por que a movimentação precisa ser revertida"
                  className="rounded-xl border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
                  value={reverse.reason}
                  onChange={(event) => setReverse({ ...reverse, reason: event.target.value })}
                />
              </label>
              {reverseMutation.error && (
                <p
                  role="alert"
                  className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/30 dark:text-rose-200"
                >
                  {reverseMutation.error.message}
                </p>
              )}
              <DialogFooter className="gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl border-slate-300 bg-slate-100 font-semibold text-slate-800 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  onClick={() => setReverse(null)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={reverseMutation.isPending || reverse.reason.trim().length < 3}
                  className="rounded-xl bg-amber-600 font-semibold text-white hover:bg-amber-700 disabled:bg-amber-600/45 disabled:text-white/90"
                >
                  {reverseMutation.isPending ? "Revertendo…" : "Confirmar reversão"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
