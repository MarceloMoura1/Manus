import React, { useMemo, useState } from "react";
import { Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";

export interface SelectedDeliveryItem {
  productPublicId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

const formatBRL = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0));

export function buildRestaurantOrderTitle(
  _customerName: string | null | undefined,
  items: readonly SelectedDeliveryItem[] = [],
): string {
  const formattedItems = items
    .filter((it) => String(it.name ?? "").trim().length > 0 && Number(it.quantity ?? 0) > 0)
    .map((it) => `${it.quantity}x ${String(it.name).trim()}`)
    .join(" + ");
  if (formattedItems) {
    return formattedItems.slice(0, 120);
  }
  return "Itens a definir";
}

function cleanDeliveryItemsSummary(summary: string | null | undefined): string {
  const raw = String(summary ?? "").trim();
  if (!raw) return "";
  return raw
    .replace(/\s*\(R\$\s*[\d.,]+\)/gi, "")
    .replace(/\s*,\s*/g, " + ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatRestaurantOrderDisplayTitle(
  title: string | null | undefined,
  deliveryItemsSummary?: string | null,
): string {
  const fromSummary = cleanDeliveryItemsSummary(deliveryItemsSummary);
  if (fromSummary) {
    return fromSummary;
  }

  const rawTitle = String(title ?? "").trim();
  if (!rawTitle) return "—";

  // Formato legado: "Pedido — Empresa (2x BoxTruss, 1x Coca)" -> "2x BoxTruss + 1x Coca"
  const legacyWithParens = rawTitle.match(/^Pedido\s*[—–-]\s*.*?\(([^()]+)\)\s*$/i);
  if (legacyWithParens?.[1]?.trim()) {
    return legacyWithParens[1]
      .trim()
      .replace(/\s*,\s*/g, " + ")
      .replace(/\s{2,}/g, " ");
  }

  // Formato legado sem parênteses: "Pedido — Pizza Calabresa + Coca 2L"
  const legacyPrefix = rawTitle.match(/^Pedido\s*[—–:-]\s*(.+)$/i);
  if (legacyPrefix?.[1]?.trim()) {
    return legacyPrefix[1].trim();
  }

  if (/^(novo\s+)?pedido$/i.test(rawTitle)) {
    return "Itens a definir";
  }

  return rawTitle;
}

export function resolveTicketCompanySubtitle(
  customerName: string | null | undefined,
  company: string | null | undefined,
): string | null {
  const cleanCompany = String(company ?? "").trim();
  if (!cleanCompany) return null;
  const cleanCustomer = String(customerName ?? "").trim();
  if (cleanCustomer && cleanCompany.toLocaleLowerCase() === cleanCustomer.toLocaleLowerCase()) {
    return null;
  }
  return cleanCompany;
}

export function formatTicketStatusBadgeLabel(label: string | null | undefined): {
  text: string;
  fullTitle: string;
} {
  const clean = String(label ?? "").trim();
  if (!clean) return { text: "—", fullTitle: "—" };
  if (clean.toLocaleLowerCase() === "em rota com motoboy") {
    return { text: "Em Rota", fullTitle: "Em Rota com Motoboy" };
  }
  return { text: clean, fullTitle: clean };
}

export function computeDeliveryTotals(items: readonly SelectedDeliveryItem[], deliveryFee: number) {
  const itemsSubtotal = Number(
    items.reduce((acc, it) => acc + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0).toFixed(2)
  );
  const fee = Math.max(0, Number(deliveryFee || 0));
  const orderTotal = Number((itemsSubtotal + fee).toFixed(2));
  const summary = items
    .map((it) => `${it.quantity}x ${it.name} (${formatBRL(it.quantity * it.unitPrice)})`)
    .join(", ");
  return { itemsSubtotal, deliveryFee: fee, orderTotal, summary };
}

export const RESTAURANT_PAYMENT_OPTIONS = [
  "Pix",
  "Dinheiro",
  "Crédito",
  "Débito",
  "Vale Refeição / Alimentação",
  "Outro",
] as const;

export function formatCustomerDeliveryAddress(customer: {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  cep?: string | null;
} | null | undefined): string {
  if (!customer) return "";
  const addr = String(customer.address ?? "").trim();
  const city = String(customer.city ?? "").trim();
  const state = String(customer.state ?? "").trim();
  const cityState = city && state ? `${city}/${state}` : city || state;
  const parts = [addr, cityState].filter(Boolean);
  return parts.join(" - ");
}

export function DeliveryMenuItemsPicker({
  items,
  onChange,
  deliveryFee,
  onDeliveryFeeChange,
  compact = false,
  pickupMode = false,
}: {
  items: SelectedDeliveryItem[];
  onChange: (next: SelectedDeliveryItem[]) => void;
  deliveryFee: string;
  onDeliveryFeeChange: (nextFee: string) => void;
  compact?: boolean;
  pickupMode?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const catalogQuery = trpc.delivery.menuCatalog.useQuery(undefined, {
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const catalog = catalogQuery.data?.items ?? [];

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog.slice(0, 30);
    return catalog
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.category || "").toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [catalog, search]);

  const addProduct = (product: { id: string; name: string; price: number }) => {
    const existing = items.find((it) => it.productPublicId === product.id);
    if (existing) {
      onChange(
        items.map((it) =>
          it.productPublicId === product.id ? { ...it, quantity: it.quantity + 1 } : it
        )
      );
    } else {
      onChange([
        ...items,
        {
          productPublicId: product.id,
          name: product.name,
          quantity: 1,
          unitPrice: product.price,
        },
      ]);
    }
    setSearch("");
    setDropdownOpen(false);
  };

  const updateQty = (productPublicId: string, delta: number) => {
    onChange(
      items
        .map((it) =>
          it.productPublicId === productPublicId
            ? { ...it, quantity: it.quantity + delta }
            : it
        )
        .filter((it) => it.quantity > 0)
    );
  };

  const removeItem = (productPublicId: string) => {
    onChange(items.filter((it) => it.productPublicId !== productPublicId));
  };

  const totals = computeDeliveryTotals(items, pickupMode ? 0 : Number(deliveryFee || 0));

  return (
    <div data-testid="delivery-menu-picker" className="space-y-3">
      {/* Busca e Dropdown de Produtos do Cardápio (ERP > Produtos) */}
      <div className="relative">
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
          Itens do Cardápio (ERP &gt; Produtos)
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={search}
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => window.setTimeout(() => setDropdownOpen(false), 180)}
            onChange={(e) => {
              setSearch(e.target.value);
              setDropdownOpen(true);
            }}
            placeholder={
              catalogQuery.isLoading
                ? "Carregando cardápio..."
                : catalog.length === 0
                  ? "Nenhum produto ativo em ERP > Produtos"
                  : "Buscar produto do cardápio por nome, categoria ou código..."
            }
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>

        {dropdownOpen && (
          <div className="absolute z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
            {catalogQuery.isLoading ? (
              <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">Carregando produtos...</div>
            ) : filteredCatalog.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                {catalog.length === 0
                  ? "Cadastre pratos e bebidas em ERP > Produtos para selecioná-los aqui."
                  : "Nenhum item do cardápio encontrado com essa busca."}
              </div>
            ) : (
              filteredCatalog.map((prod) => (
                <button
                  key={prod.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addProduct(prod);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{prod.name}</p>
                    {prod.category && (
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">{prod.category}</span>
                    )}
                  </div>
                  <span className="shrink-0 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {formatBRL(prod.price)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Lista de Itens Selecionados */}
      {items.length > 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 divide-y divide-slate-200/80 dark:divide-slate-800 max-h-52 overflow-y-auto">
          {items.map((item) => (
            <div
              key={item.productPublicId}
              className={`flex items-center justify-between gap-2 ${compact ? "px-2.5 py-2" : "px-3 py-2.5"}`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{item.name}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {formatBRL(item.unitPrice)} un.
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => updateQty(item.productPublicId, -1)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Diminuir quantidade"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-7 text-center text-xs font-extrabold text-slate-900 dark:text-slate-100">
                  {item.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => updateQty(item.productPublicId, 1)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Aumentar quantidade"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>

              <div className="w-20 text-right shrink-0">
                <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                  {formatBRL(item.quantity * item.unitPrice)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => removeItem(item.productPublicId)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                aria-label="Remover item"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
          <ShoppingBag className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0" />
          <span>Selecione um ou mais produtos do cardápio acima para montar a sacola.</span>
        </div>
      )}

      {/* Subtotal + Taxa de Entrega + Total Calculado Automaticamente */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-3">
        <div>
          <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">Subtotal dos itens</span>
          <strong className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
            {formatBRL(totals.itemsSubtotal)}
          </strong>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
            {pickupMode ? "Taxa de entrega (Retirada)" : "Taxa de entrega (R$)"}
          </label>
          {pickupMode ? (
            <div
              data-testid="delivery-pickup-fee-badge"
              className="flex h-8 items-center whitespace-nowrap text-sm font-extrabold text-emerald-700 dark:text-emerald-300"
            >
              R$ 0,00
            </div>
          ) : (
            <input
              type="number"
              step="0.01"
              min="0"
              value={deliveryFee}
              onChange={(e) => onDeliveryFeeChange(e.target.value)}
              className="w-full h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          )}
        </div>

        <div className="sm:text-right">
          <span className="block text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
            Total do Pedido
          </span>
          <strong data-testid="delivery-picker-total" className="text-base font-black text-emerald-700 dark:text-emerald-300">
            {formatBRL(totals.orderTotal)}
          </strong>
        </div>
      </div>
    </div>
  );
}
