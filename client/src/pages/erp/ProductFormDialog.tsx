import React from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Boxes,
  Check,
  DollarSign,
  Globe,
  ImageIcon,
  Package,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { sanitizeErrorMessage as baseSanitizeErrorMessage } from "./ProductDetailPanel";
import { isRentalEventsQuoteEnabled } from "@shared/rental-events";
import {
  PRODUCT_PUBLICATION_CHANNELS,
  normalizeProductPublicationChannels,
  type ProductPublicationChannelId,
} from "@shared/integrations-catalog";
import { getActiveTenantClientId } from "@/lib/tenant-session";

export function sanitizeErrorMessage(message?: string | null): string {
  if (!message) return "Ocorreu um erro ao processar a requisição.";
  const extraPatterns = [
    /drizzle/i,
    /stack\s*trace/i,
    /[a-z]:\\/i,
    /\/(?:usr|home|var|tmp|etc|app|node_modules)\//i,
    /select[\s*(]/i,
    /insert[\s*(]/i,
    /update[\s*(]/i,
    /delete[\s*(]/i,
  ];
  for (const pattern of extraPatterns) {
    if (pattern.test(message)) {
      return "Não foi possível carregar os dados devido a uma falha interna. Tente novamente mais tarde.";
    }
  }
  return baseSanitizeErrorMessage(message);
}

export type ProductForm = {
  publicId?: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  categoryPublicId?: string | null;
  brandPublicId?: string | null;
  unit: "unit" | "kg" | "liter" | "meter";
  cost: string;
  sale: string;
  minimumStock: string;
  description: string;
  technicalSpecs?: string;
  dimensions?: string;
  publicationChannels?: ProductPublicationChannelId[];
};

export const emptyProduct: ProductForm = {
  name: "",
  sku: "",
  barcode: "",
  category: "",
  categoryPublicId: null,
  brandPublicId: null,
  unit: "unit",
  cost: "0,00",
  sale: "0,00",
  minimumStock: "0",
  description: "",
  technicalSpecs: "",
  dimensions: "",
  publicationChannels: [],
};

export const cents = (value: string): number => {
  if (!value || typeof value !== "string" || !value.trim()) return -1;
  const normalized = value.trim().replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : -1;
};

export function formatCategoryOptionLabel(cat: {
  depth: number;
  name: string;
  parentName?: string | null;
}): string {
  if (cat.depth === 0) return cat.name;
  return `${cat.parentName ? `${cat.parentName} > ` : ""}${cat.name}`;
}

export function prepareProductCommand(form: ProductForm) {
  return {
    name: form.name,
    sku: form.sku,
    barcode: form.barcode.trim() || undefined,
    description: form.description.trim() || undefined,
    technicalSpecs: (form.technicalSpecs ?? "").trim() || undefined,
    dimensions: (form.dimensions ?? "").trim() || undefined,
    category: form.category.trim() || undefined,
    categoryPublicId: form.categoryPublicId ? form.categoryPublicId : null,
    brandPublicId: form.brandPublicId ? form.brandPublicId : null,
    unit: form.unit,
    costPriceCents: cents(form.cost),
    salePriceCents: cents(form.sale),
    minimumStock: form.minimumStock,
    publicationChannels: normalizeProductPublicationChannels(form.publicationChannels ?? []),
  };
}

export type CategoryOptionItem = {
  publicId: string;
  name: string;
  depth: number;
  parentName?: string | null;
};

export type BrandOptionItem = {
  publicId: string;
  name: string;
};

export type ProductFormDialogViewProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: ProductForm | null;
  setForm: React.Dispatch<React.SetStateAction<ProductForm | null>>;
  onSubmit: (event: React.FormEvent) => void;
  pending: boolean;
  errorMessage?: string | null;
  photoPreview: string | null;
  removePhoto: boolean;
  onPhotoSelect: (file: File) => void;
  onPhotoRemove: () => void;
  categories: CategoryOptionItem[];
  categoriesLoading?: boolean;
  categoriesError?: string | null;
  brands: BrandOptionItem[];
  brandsLoading?: boolean;
  brandsError?: string | null;
  onOpenNewCategory?: () => void;
  onOpenNewBrand?: () => void;
  showRentalFields?: boolean;
  onQuickSelectRentalCategory?: () => void;
  creatingRentalCategory?: boolean;
};

function FormField({
  id,
  label,
  value,
  onChange,
  required,
  className,
  inputClassName,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  required?: boolean;
  className?: string;
  inputClassName?: string;
}) {
  return (
    <label htmlFor={id} className={`block text-xs font-medium text-slate-700 dark:text-slate-300 ${className ?? ""}`}>
      {label}
      {required && <span className="ml-1 text-rose-500">*</span>}
      <Input
        id={id}
        data-testid={id}
        className={`mt-1.5 h-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 ${inputClassName ?? ""}`}
        value={value}
        onChange={e => onChange(e.target.value)}
        required={required}
      />
    </label>
  );
}

export type ProductFormContentProps = {
  form: ProductForm;
  setForm: React.Dispatch<React.SetStateAction<ProductForm | null>>;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
  pending: boolean;
  errorMessage?: string | null;
  photoPreview?: string | null;
  removePhoto?: boolean;
  onPhotoSelect?: (file: File) => void;
  onPhotoRemove?: () => void;
  categories: CategoryOptionItem[];
  categoriesLoading?: boolean;
  categoriesError?: string | null;
  brands: BrandOptionItem[];
  brandsLoading?: boolean;
  brandsError?: string | null;
  onOpenNewCategory?: () => void;
  onOpenNewBrand?: () => void;
  showRentalFields?: boolean;
  onQuickSelectRentalCategory?: () => void;
  creatingRentalCategory?: boolean;
};

const RENTAL_CATEGORY_NAME = "Locação / Equipamentos de Eventos";

function isRentalCategoryName(name: string | null | undefined): boolean {
  if (!name) return false;
  return /loca[cç][aã]o|equipamentos?\s*(de\s*)?eventos?/i.test(name);
}

export function ProductFormContent({
  form,
  setForm,
  onSubmit,
  onCancel,
  pending,
  errorMessage,
  photoPreview,
  removePhoto,
  onPhotoSelect,
  onPhotoRemove,
  categories,
  categoriesLoading,
  categoriesError,
  brands,
  brandsLoading,
  brandsError,
  onOpenNewCategory,
  onOpenNewBrand,
  showRentalFields = false,
  onQuickSelectRentalCategory,
  creatingRentalCategory = false,
}: ProductFormContentProps) {
  const hasLegacyCategory = Boolean(form.category && !form.categoryPublicId);

  const selectedCategoryObj = form.categoryPublicId
    ? categories.find(c => c.publicId === form.categoryPublicId)
    : undefined;
  const hasRentalCategory =
    isRentalCategoryName(selectedCategoryObj?.name) || isRentalCategoryName(form.category);

  const [rentalMode, setRentalMode] = React.useState<boolean>(() =>
    Boolean(
      hasRentalCategory ||
        (form.technicalSpecs ?? "").trim() ||
        (form.dimensions ?? "").trim() ||
        !form.publicId
    )
  );

  React.useEffect(() => {
    if (hasRentalCategory || (form.technicalSpecs ?? "").trim() || (form.dimensions ?? "").trim()) {
      setRentalMode(true);
    }
  }, [hasRentalCategory, form.technicalSpecs, form.dimensions]);

  const showRentalSpecsSection = Boolean(showRentalFields && (rentalMode || hasRentalCategory));

  const isSelectedCategoryInList = form.categoryPublicId
    ? categories.some(c => c.publicId === form.categoryPublicId)
    : true;
  const isSelectedBrandInList = form.brandPublicId
    ? brands.some(b => b.publicId === form.brandPublicId)
    : true;

  // Cálculo da Margem em tempo real
  const parsePrice = (val: string): number => {
    if (!val || typeof val !== "string") return 0;
    const num = Number(val.trim().replace(/\./g, "").replace(",", "."));
    return Number.isFinite(num) && num >= 0 ? num : 0;
  };
  const costNum = parsePrice(form.cost);
  const saleNum = parsePrice(form.sale);
  const profitNum = saleNum - costNum;
  const marginPercentNum = costNum > 0 ? ((profitNum / costNum) * 100).toFixed(1) : (saleNum > 0 ? "100.0" : "0.0");

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col text-sm">
      {/* Indicador de Modo (Editar vs Novo) para acessibilidade e testes */}
      <div className="sr-only" aria-live="polite">
        <h2>{form.publicId ? "Editar produto" : "Novo produto"}</h2>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
        {/* Seção 1: Mídia & Identificação */}
        <section
          className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
          aria-label="Identificação do produto"
        >
          <div className="mb-3.5 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Package className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Mídia &amp; Identificação
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-[11rem_minmax(0,1fr)]">
            {/* Upload da foto */}
            <div className="md:h-44 md:w-44" aria-label="Foto do produto">
              <div
                className={`relative flex h-full min-h-[140px] flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-300 bg-white p-3 text-center transition-all dark:border-slate-700 dark:bg-slate-900 ${
                  pending ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:border-blue-500 dark:hover:border-blue-400"
                }`}
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const file = event.dataTransfer.files?.[0] ?? null;
                  if (!pending && file && onPhotoSelect) onPhotoSelect(file);
                }}
              >
                {photoPreview && !removePhoto ? (
                  <img
                    src={photoPreview}
                    alt="Prévia da foto do produto"
                    className="h-full w-full rounded-xl object-cover"
                  />
                ) : (
                  <>
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                      <ImageIcon className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <span className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">Adicionar foto</span>
                    <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Clique ou arraste</span>
                  </>
                )}
                <label
                  aria-disabled={pending}
                  className="absolute inset-0 cursor-pointer"
                  aria-label={photoPreview && !removePhoto ? "Trocar foto do produto" : "Adicionar foto do produto"}
                >
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={pending}
                    onChange={event => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      event.currentTarget.value = "";
                      if (file && onPhotoSelect) onPhotoSelect(file);
                    }}
                  />
                </label>
                {photoPreview && !removePhoto && onPhotoRemove && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={event => {
                      event.stopPropagation();
                      onPhotoRemove();
                    }}
                    title="Remover foto"
                    className="absolute top-2.5 right-2.5 z-10 rounded-lg border border-slate-200 bg-white/95 p-1.5 text-rose-600 shadow-xs transition-colors hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-900/95 dark:text-rose-400 dark:hover:bg-rose-950/60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Campos de identificação */}
            <div className="grid gap-3.5">
              <FormField
                id="product-name-input"
                label="Nome do produto"
                value={form.name}
                onChange={name => setForm({ ...form, name })}
                required
                inputClassName="h-11 px-3.5"
              />

              <div className="grid gap-3.5 sm:grid-cols-2">
                <FormField
                  id="product-sku-input"
                  label="SKU"
                  value={form.sku}
                  onChange={sku => setForm({ ...form, sku })}
                  required
                />

                <FormField
                  id="product-barcode-input"
                  label="Código de barras (EAN/GTIN)"
                  value={form.barcode}
                  onChange={barcode => setForm({ ...form, barcode })}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Seção 2: Categoria, Marca & Unidade */}
        <section
          className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
          aria-label="Classificação e medida"
        >
          <div className="mb-3.5 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400">
              <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Categoria &amp; Unidade
            </h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {/* Categoria */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="product-category-select" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Categoria
                </label>
                {onOpenNewCategory && (
                  <button
                    type="button"
                    onClick={onOpenNewCategory}
                    disabled={pending}
                    className="cursor-pointer text-xs font-semibold text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                    data-testid="btn-new-category"
                  >
                    + Nova categoria
                  </button>
                )}
              </div>
              <select
                id="product-category-select"
                data-testid="product-category-select"
                aria-label="Categoria"
                aria-describedby={
                  hasLegacyCategory
                    ? "legacy-category-notice"
                    : categoriesError
                    ? "category-error-hint"
                    : undefined
                }
                disabled={pending || categoriesLoading || Boolean(categoriesError)}
                className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                value={form.categoryPublicId || ""}
                onChange={e => {
                  const val = e.target.value;
                  if (val === "__NONE__") {
                    setForm({ ...form, categoryPublicId: null, category: "" });
                  } else if (!val) {
                    if (hasLegacyCategory) {
                      setForm({ ...form, categoryPublicId: null });
                    } else {
                      setForm({ ...form, categoryPublicId: null, category: "" });
                    }
                  } else {
                    const cat = categories.find(c => c.publicId === val);
                    setForm({
                      ...form,
                      categoryPublicId: val,
                      category: cat ? cat.name : form.category,
                    });
                  }
                }}
              >
                {categoriesLoading ? (
                  <option value="" disabled>Carregando categorias...</option>
                ) : hasLegacyCategory ? (
                  <>
                    <option value="">Manter categoria legada: &quot;{form.category}&quot;</option>
                    <option value="__NONE__">Sem categoria</option>
                  </>
                ) : (
                  <option value="">Sem categoria</option>
                )}
                {categories.map(cat => (
                  <option key={cat.publicId} value={cat.publicId}>
                    {formatCategoryOptionLabel(cat)}
                  </option>
                ))}
                {!isSelectedCategoryInList && form.categoryPublicId && (
                  <option value={form.categoryPublicId}>
                    {form.category || "Categoria selecionada"}
                  </option>
                )}
              </select>
              {hasLegacyCategory && (
                <p id="legacy-category-notice" data-testid="legacy-category-notice" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  Categoria legada atual: &quot;{form.category}&quot;.
                </p>
              )}
              {categoriesError && (
                <p id="category-error-hint" data-testid="categories-error-message" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  Não foi possível carregar as categorias. {sanitizeErrorMessage(categoriesError)}
                </p>
              )}
            </div>

            {/* Marca */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="product-brand-select" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Marca
                </label>
                {onOpenNewBrand && (
                  <button
                    type="button"
                    onClick={onOpenNewBrand}
                    disabled={pending}
                    className="cursor-pointer text-xs font-semibold text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                    data-testid="btn-new-brand"
                  >
                    + Nova marca
                  </button>
                )}
              </div>
              <select
                id="product-brand-select"
                data-testid="product-brand-select"
                aria-label="Marca"
                aria-describedby={brandsError ? "brand-error-hint" : undefined}
                disabled={pending || brandsLoading || Boolean(brandsError)}
                className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                value={form.brandPublicId || ""}
                onChange={e => {
                  const val = e.target.value;
                  setForm({ ...form, brandPublicId: val || null });
                }}
              >
                {brandsLoading ? (
                  <option value="" disabled>Carregando marcas...</option>
                ) : (
                  <option value="">Sem marca</option>
                )}
                {brands.map(brand => (
                  <option key={brand.publicId} value={brand.publicId}>
                    {brand.name}
                  </option>
                ))}
                {!isSelectedBrandInList && form.brandPublicId && (
                  <option value={form.brandPublicId}>
                    Marca selecionada
                  </option>
                )}
              </select>
              {brandsError && (
                <p id="brand-error-hint" data-testid="brands-error-message" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  Não foi possível carregar as marcas. {sanitizeErrorMessage(brandsError)}
                </p>
              )}
            </div>

            {/* Unidade */}
            <label htmlFor="product-unit-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Unidade
              <select
                id="product-unit-select"
                data-testid="product-unit-select"
                className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                value={form.unit}
                onChange={e => setForm({ ...form, unit: e.target.value as ProductForm["unit"] })}
              >
                <option value="unit" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Unidade (UN)</option>
                <option value="kg" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Quilograma (KG)</option>
                <option value="liter" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Litro (L)</option>
                <option value="meter" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Metro (M)</option>
              </select>
            </label>
          </div>

          {showRentalFields && (
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/90">
              <button
                type="button"
                disabled={pending}
                data-testid="toggle-rental-equipment"
                onClick={() => setRentalMode(curr => !curr)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  showRentalSpecsSection
                    ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-sm border ${
                    showRentalSpecsSection
                      ? "border-white/40 bg-white/15 dark:border-slate-900/30 dark:bg-slate-900/15"
                      : "border-slate-400 dark:border-slate-600"
                  }`}
                >
                  {showRentalSpecsSection && <Check className="h-3 w-3" aria-hidden="true" />}
                </span>
                <span>Equipamento de Locação (Eventos)</span>
              </button>

              {!hasRentalCategory && onQuickSelectRentalCategory && (
                <button
                  type="button"
                  disabled={pending || creatingRentalCategory}
                  data-testid="btn-quick-rental-category"
                  onClick={() => {
                    setRentalMode(true);
                    onQuickSelectRentalCategory();
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                  <span>
                    {creatingRentalCategory
                      ? "Definindo categoria…"
                      : `Usar categoria "${RENTAL_CATEGORY_NAME}"`}
                  </span>
                </button>
              )}
              {hasRentalCategory && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <Check className="h-3 w-3" aria-hidden="true" />
                  Categoria Locação / Eventos ativa
                </span>
              )}
            </div>
          )}
        </section>

        {/* Seção Específica: Especificações Técnicas para Orçamento de Locação (Exclusivo Locação/Eventos) */}
        {showRentalSpecsSection && (
          <section
            className="rounded-xl border border-slate-300/90 bg-slate-50/90 p-4 dark:border-slate-700 dark:bg-slate-900/70"
            aria-label="Especificações Técnicas para Orçamento de Locação"
            data-testid="rental-technical-specs-section"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Especificações Técnicas para Orçamento de Locação
                </h3>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Preenchido automaticamente no PDF e Prévia de Propostas
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="product-technical-specs-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Informação Técnica
                </label>
                <textarea
                  id="product-technical-specs-input"
                  data-testid="product-technical-specs-input"
                  rows={2}
                  className="mt-1.5 w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                  placeholder="Ex: Estrutura Boxtruss Q15 em alumínio"
                  value={form.technicalSpecs ?? ""}
                  onChange={e => setForm({ ...form, technicalSpecs: e.target.value })}
                />
              </div>
              <div>
                <label
                  htmlFor="product-dimensions-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Medidas
                </label>
                <Input
                  id="product-dimensions-input"
                  data-testid="product-dimensions-input"
                  className="mt-1.5 h-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                  placeholder="Ex: 3,00 m x 2,30 m"
                  value={form.dimensions ?? ""}
                  onChange={e => setForm({ ...form, dimensions: e.target.value })}
                />
              </div>
            </div>
          </section>
        )}

        {/* Seção 3: Precificação & Margem em Tempo Real */}
        <section
          className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
          aria-label="Financeiro e estoque"
        >
          <div className="mb-3.5 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <DollarSign className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Precificação &amp; Margem em Tempo Real
            </h3>
          </div>

          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
            <FormField
              id="product-cost-input"
              label="Preço de custo (R$)"
              value={form.cost}
              onChange={cost => setForm({ ...form, cost })}
            />

            <FormField
              id="product-sale-input"
              label="Preço de venda (R$)"
              value={form.sale}
              onChange={sale => setForm({ ...form, sale })}
            />

            {/* Margem calculada */}
            <div
              className={`flex flex-col justify-center rounded-xl border p-2.5 text-center ${
                profitNum >= 0
                  ? "border-emerald-200 bg-emerald-50/80 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                  : "border-rose-200 bg-rose-50/80 dark:border-rose-500/30 dark:bg-rose-500/10"
              }`}
            >
              <span
                className={`flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-wider ${
                  profitNum >= 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-700 dark:text-rose-400"
                }`}
              >
                <TrendingUp className="h-3 w-3" aria-hidden="true" /> Margem calculada
              </span>
              <div className="mt-0.5 flex flex-col items-center">
                <span
                  className={`text-base font-bold tabular-nums ${
                    profitNum >= 0
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-rose-700 dark:text-rose-300"
                  }`}
                >
                  {costNum > 0 || saleNum > 0 ? `${marginPercentNum}%` : "0,0%"}
                </span>
                {(costNum > 0 || saleNum > 0) && (
                  <span className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-400 tabular-nums">
                    Lucro: {profitNum.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Seção 4: Estoque & Descrição */}
        <section
          className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
          aria-label="Descrição do produto"
        >
          <div className="mb-3.5 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
              <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Estoque &amp; Descrição
            </h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              id="product-minimum-stock-input"
              label="Estoque mínimo"
              value={form.minimumStock}
              onChange={minimumStock => setForm({ ...form, minimumStock })}
            />

            <div className="sm:col-span-2">
              <label htmlFor="product-description-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Descrição do produto
              </label>
              <textarea
                id="product-description-input"
                data-testid="product-description-input"
                rows={2}
                className="mt-1.5 w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                placeholder="Informações técnicas, composição, garantias..."
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
              />
            </div>
          </div>
        </section>

        {/* Seção 5: Canais de Publicação & Integrações */}
        <section
          className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
          aria-label="Canais de publicação e integrações"
          data-testid="product-publication-channels-section"
        >
          {(() => {
            const activeChannels = normalizeProductPublicationChannels(
              form.publicationChannels ?? []
            );
            const toggleChannel = (channelId: ProductPublicationChannelId) => {
              const next = activeChannels.includes(channelId)
                ? activeChannels.filter((id) => id !== channelId)
                : [...activeChannels, channelId];
              setForm({ ...form, publicationChannels: next });
            };
            return (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        Canais de Publicação &amp; Integrações
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Escolha onde este produto será publicado e sincronizado automaticamente.
                      </p>
                    </div>
                  </div>
                  <span
                    data-testid="product-publication-channels-count"
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      activeChannels.length > 0
                        ? "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300"
                        : "border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                    }`}
                  >
                    {activeChannels.length === 0
                      ? "Nenhum canal selecionado"
                      : `${activeChannels.length} ${activeChannels.length === 1 ? "canal selecionado" : "canais selecionados"}`}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PRODUCT_PUBLICATION_CHANNELS.map((channel) => {
                    const selected = activeChannels.includes(channel.id);
                    const Icon = channel.id === "client_website" ? Globe : ShoppingBag;
                    return (
                      <button
                        key={channel.id}
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        data-testid={`product-channel-toggle-${channel.id}`}
                        onClick={() => toggleChannel(channel.id)}
                        className={`group flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 text-left transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/25 ${
                          selected
                            ? "border-blue-500 bg-blue-50/85 shadow-xs dark:border-blue-500/70 dark:bg-blue-500/15"
                            : "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/80 dark:border-slate-700/90 dark:bg-slate-900/90 dark:hover:border-slate-600 dark:hover:bg-slate-800/80"
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span
                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              selected
                                ? "border-blue-300 bg-blue-600 text-white dark:border-blue-400/50 dark:bg-blue-600"
                                : "border-slate-200 bg-slate-50 text-slate-500 group-hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200"
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-xs font-semibold ${
                                  selected
                                    ? "text-blue-950 dark:text-blue-100"
                                    : "text-slate-900 dark:text-slate-100"
                                }`}
                              >
                                {channel.label}
                              </span>
                              <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                                · {channel.categoryLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                              {channel.description}
                            </p>
                          </div>
                        </div>

                        <span
                          aria-hidden="true"
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                            selected
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-950"
                          }`}
                        >
                          {selected && <Check className="h-3.5 w-3.5" strokeWidth={2.75} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </section>

        {/* Erros sanitizados de submissão */}
        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
            data-testid="product-form-error"
          >
            {sanitizeErrorMessage(errorMessage)}
          </div>
        )}
      </div>

      {/* Rodapé fixo com botões Cancelar e Salvar */}
      <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50/90 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/80">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
          className="h-10 rounded-xl border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          Cancelar
        </Button>
        <Button
          type="submit"
          disabled={pending}
          data-testid="submit-product-form"
          className="h-10 rounded-xl bg-blue-600 px-6 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500"
        >
          {pending ? "Salvando…" : "Salvar produto"}
        </Button>
      </div>
    </form>
  );
}

export function ProductFormDialogView({
  open,
  onOpenChange,
  form,
  setForm,
  onSubmit,
  pending,
  errorMessage,
  photoPreview,
  removePhoto,
  onPhotoSelect,
  onPhotoRemove,
  categories,
  categoriesLoading,
  categoriesError,
  brands,
  brandsLoading,
  brandsError,
  onOpenNewCategory,
  onOpenNewBrand,
  showRentalFields,
  onQuickSelectRentalCategory,
  creatingRentalCategory,
}: ProductFormDialogViewProps) {
  if (!form) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        overlayClassName="!bg-slate-950/60 backdrop-blur-xs"
        className="z-50 flex max-h-[90vh] w-full max-w-3xl flex-col gap-0 overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-0 text-slate-900 shadow-2xl sm:!max-w-3xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100"
      >
        <DialogHeader className="flex-row items-center gap-3.5 border-b border-slate-200 bg-slate-50/70 px-6 py-4 pr-12 text-left dark:border-slate-800 dark:bg-slate-900/70">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <Package className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {form.publicId ? "Editar produto" : "Novo produto"}
            </DialogTitle>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Cadastre as informações comerciais, precificação e estoque do produto.
            </p>
          </div>
        </DialogHeader>
        <ProductFormContent
          form={form}
          setForm={setForm}
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
          pending={pending}
          errorMessage={errorMessage}
          photoPreview={photoPreview}
          removePhoto={removePhoto}
          onPhotoSelect={onPhotoSelect}
          onPhotoRemove={onPhotoRemove}
          categories={categories}
          categoriesLoading={categoriesLoading}
          categoriesError={categoriesError}
          brands={brands}
          brandsLoading={brandsLoading}
          brandsError={brandsError}
          onOpenNewCategory={onOpenNewCategory}
          onOpenNewBrand={onOpenNewBrand}
          showRentalFields={showRentalFields}
          onQuickSelectRentalCategory={onQuickSelectRentalCategory}
          creatingRentalCategory={creatingRentalCategory}
        />
      </DialogContent>
    </Dialog>
  );
}

export function CategoryCreateModal({
  open,
  onOpenChange,
  categories,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CategoryOptionItem[];
  onCreated: (cat: { publicId: string; name: string }) => void;
}) {
  const [name, setName] = React.useState("");
  const [parentPublicId, setParentPublicId] = React.useState<string>("");
  const [error, setError] = React.useState<string | null>(null);
  const createCategory = trpc.erp.categories.create.useMutation();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setName("");
      setParentPublicId("");
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("O nome da categoria deve ter no mínimo 2 caracteres.");
      return;
    }
    if (trimmed.length > 120) {
      setError("O nome da categoria deve ter no máximo 120 caracteres.");
      return;
    }
    setError(null);
    try {
      const res = await createCategory.mutateAsync({
        name: trimmed,
        parentPublicId: parentPublicId ? parentPublicId : null,
      });
      onCreated({ publicId: res.publicId, name: res.name });
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível criar a categoria.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xl sm:max-w-md dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100" data-testid="category-create-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-slate-100">Nova Categoria</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <label htmlFor="new-category-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Nome da categoria
            <Input
              id="new-category-name"
              data-testid="new-category-name-input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ex: Calçados Esportivos"
              className="mt-1.5 h-10 rounded-xl border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              required
              minLength={2}
              maxLength={120}
              autoFocus
            />
          </label>
          <label htmlFor="new-category-parent" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Categoria pai (opcional)
            <select
              id="new-category-parent"
              data-testid="new-category-parent-select"
              value={parentPublicId}
              onChange={e => setParentPublicId(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 shadow-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">Nenhuma (categoria raiz)</option>
              {categories.map(cat => (
                <option key={cat.publicId} value={cat.publicId} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                  {formatCategoryOptionLabel(cat)}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400" data-testid="category-create-error">
              {sanitizeErrorMessage(error)}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={createCategory.isPending}
              className="rounded-xl border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={createCategory.isPending || name.trim().length < 2}
              data-testid="submit-new-category"
              className="rounded-xl bg-blue-600 font-semibold text-white hover:bg-blue-500"
            >
              {createCategory.isPending ? "Criando…" : "Salvar categoria"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BrandCreateModal({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (brand: { publicId: string; name: string }) => void;
}) {
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const createBrand = trpc.erp.brands.create.useMutation();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setName("");
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("O nome da marca deve ter no mínimo 2 caracteres.");
      return;
    }
    if (trimmed.length > 120) {
      setError("O nome da marca deve ter no máximo 120 caracteres.");
      return;
    }
    setError(null);
    try {
      const res = await createBrand.mutateAsync({
        name: trimmed,
      });
      onCreated({ publicId: res.publicId, name: res.name });
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível criar a marca.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-xl sm:max-w-md dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100" data-testid="brand-create-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-slate-100">Nova Marca</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <label htmlFor="new-brand-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Nome da marca
            <Input
              id="new-brand-name"
              data-testid="new-brand-name-input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ex: Nike, Logitech"
              className="mt-1.5 h-10 rounded-xl border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              required
              minLength={2}
              maxLength={120}
              autoFocus
            />
          </label>
          {error && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400" data-testid="brand-create-error">
              {sanitizeErrorMessage(error)}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={createBrand.isPending}
              className="rounded-xl border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={createBrand.isPending || name.trim().length < 2}
              data-testid="submit-new-brand"
              className="rounded-xl bg-blue-600 font-semibold text-white hover:bg-blue-500"
            >
              {createBrand.isPending ? "Criando…" : "Salvar marca"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type ProductFormDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: ProductForm | null;
  setForm: React.Dispatch<React.SetStateAction<ProductForm | null>>;
  onSubmit: (event: React.FormEvent) => void;
  pending: boolean;
  errorMessage?: string | null;
  photoPreview: string | null;
  removePhoto: boolean;
  onPhotoSelect: (file: File) => void;
  onPhotoRemove: () => void;
  categoriesOverride?: {
    items?: CategoryOptionItem[];
    isLoading?: boolean;
    error?: { message?: string } | null;
  };
  brandsOverride?: {
    items?: BrandOptionItem[];
    isLoading?: boolean;
    error?: { message?: string } | null;
  };
};

export function ProductFormDialog({
  open,
  onOpenChange,
  form,
  setForm,
  onSubmit,
  pending,
  errorMessage,
  photoPreview,
  removePhoto,
  onPhotoSelect,
  onPhotoRemove,
  categoriesOverride,
  brandsOverride,
}: ProductFormDialogProps) {
  const [categoryModalOpen, setCategoryModalOpen] = React.useState(false);
  const [brandModalOpen, setBrandModalOpen] = React.useState(false);

  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 60_000, enabled: open });
  const showRentalFields = isRentalEventsQuoteEnabled(getActiveTenantClientId(meQuery.data));
  const quickCreateCategory = trpc.erp.categories.create.useMutation();

  const categoriesQuery = trpc.erp.categories.list.useQuery(
    { pageSize: 100 },
    { staleTime: 30_000, enabled: open && !categoriesOverride }
  );
  const brandsQuery = trpc.erp.brands.list.useQuery(
    { pageSize: 100 },
    { staleTime: 30_000, enabled: open && !brandsOverride }
  );

  const categories =
    categoriesOverride?.items ?? categoriesQuery.data?.items ?? [];
  const categoriesLoading =
    categoriesOverride?.isLoading ?? categoriesQuery.isLoading;
  const categoriesError =
    categoriesOverride?.error?.message ?? categoriesQuery.error?.message;

  const brands = brandsOverride?.items ?? brandsQuery.data?.items ?? [];
  const brandsLoading = brandsOverride?.isLoading ?? brandsQuery.isLoading;
  const brandsError =
    brandsOverride?.error?.message ?? brandsQuery.error?.message;

  const handleQuickSelectRentalCategory = React.useCallback(async () => {
    const existing = categories.find(c => isRentalCategoryName(c.name));
    if (existing) {
      setForm(curr =>
        curr ? { ...curr, categoryPublicId: existing.publicId, category: existing.name } : null
      );
      return;
    }
    try {
      const created = await quickCreateCategory.mutateAsync({
        name: RENTAL_CATEGORY_NAME,
        parentPublicId: null,
      });
      setForm(curr =>
        curr ? { ...curr, categoryPublicId: created.publicId, category: created.name } : null
      );
      void categoriesQuery.refetch();
    } catch {
      setForm(curr => (curr ? { ...curr, category: RENTAL_CATEGORY_NAME } : null));
    }
  }, [categories, categoriesQuery, quickCreateCategory, setForm]);

  return (
    <>
      <ProductFormDialogView
        open={open}
        onOpenChange={onOpenChange}
        form={form}
        setForm={setForm}
        onSubmit={onSubmit}
        pending={pending}
        errorMessage={errorMessage}
        photoPreview={photoPreview}
        removePhoto={removePhoto}
        onPhotoSelect={onPhotoSelect}
        onPhotoRemove={onPhotoRemove}
        categories={categories}
        categoriesLoading={categoriesLoading}
        categoriesError={categoriesError}
        brands={brands}
        brandsLoading={brandsLoading}
        brandsError={brandsError}
        onOpenNewCategory={() => setCategoryModalOpen(true)}
        onOpenNewBrand={() => setBrandModalOpen(true)}
        showRentalFields={showRentalFields}
        onQuickSelectRentalCategory={showRentalFields ? handleQuickSelectRentalCategory : undefined}
        creatingRentalCategory={quickCreateCategory.isPending}
      />
      <CategoryCreateModal
        open={categoryModalOpen}
        onOpenChange={setCategoryModalOpen}
        categories={categories}
        onCreated={cat => {
          setForm(curr =>
            curr
              ? { ...curr, categoryPublicId: cat.publicId, category: cat.name }
              : null
          );
          void categoriesQuery.refetch();
        }}
      />
      <BrandCreateModal
        open={brandModalOpen}
        onOpenChange={setBrandModalOpen}
        onCreated={brand => {
          setForm(curr =>
            curr ? { ...curr, brandPublicId: brand.publicId } : null
          );
          void brandsQuery.refetch();
        }}
      />
    </>
  );
}
