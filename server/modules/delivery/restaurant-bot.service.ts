/**
 * Restaurant Inbound Bot Service (Nicho Restaurante — Multi-tenant Safe)
 *
 * Camada determinística e isolada por `client_id` que dá suporte ao Bot Receptivo
 * do WhatsApp no nicho Restaurante:
 * 1. Localiza e cadastra/atualiza cliente pelo telefone normalizado (`shared/contact-phone.ts`).
 * 2. Faz batimento determinístico de itens solicitados contra o catálogo oficial (`erp_products`),
 *    detectando correspondência exata, aproximada, ambiguidade (múltiplos candidatos) ou item inexistente.
 * 3. Normaliza modalidade (`Entrega` vs. `Pessoalmente` sem taxa/endereço) e forma de pagamento.
 * 4. Gerencia rascunho de pedido e alterações (adicionar/remover/trocar itens, quantidade, obs,
 *    pagamento e endereço) tanto no rascunho quanto em pedidos recém-criados ainda em `Novo Pedido`,
 *    registrando toda alteração no histórico do chamado.
 */
import { TRPCError } from "@trpc/server";
import { getPool } from "../../db";
import {
  contactPhoneStorageDigitsVariants,
  normalizeContactPhone,
} from "../../../shared/contact-phone";
import { assertTenantNiche, type NicheQueryExecutor } from "../niche-guard";
import {
  ensureDeliveryOrdersTable,
  formatDeliveryItemsSummary,
  getDeliveryOrderByTicket,
  getRestaurantMenuCatalog,
  recordDeliveryTicketActivity,
  resolveOrCreateDeliveryCustomer,
  type DeliveryAddressType,
  type DeliveryOrderItem,
  type DeliveryOrderRecord,
} from "./delivery.service";

export interface RestaurantMenuCatalogItem {
  id: string;
  name: string;
  sku: string;
  category: string | null;
  price: number;
}

export type RestaurantBotState =
  | "COLLECTING_ITEMS"
  | "AWAITING_CUSTOMER_NAME"
  | "AWAITING_DELIVERY_MODE"
  | "AWAITING_ADDRESS"
  | "AWAITING_PAYMENT_AND_OBS"
  | "AWAITING_CONFIRMATION"
  | "ORDER_CREATED_EDITABLE";

export interface RestaurantCustomerLookupResult {
  found: boolean;
  crmClientId: string | null;
  customerName: string | null;
  customerPhone: string;
  savedAddress: string;
  city: string;
  state: string;
  cep: string;
}

export interface RequestedCatalogItem {
  productPublicId?: string | null;
  sku?: string | null;
  name: string;
  quantity: number;
  observation?: string | null;
}

export interface CatalogMatchEntry {
  requestedName: string;
  quantity: number;
  status: "matched" | "ambiguous" | "not_found";
  item?: DeliveryOrderItem;
  observation?: string | null;
  candidates?: Array<{ id: string; name: string; price: number; category: string | null }>;
}

export interface CatalogMatchResult {
  allMatched: boolean;
  matchedItems: DeliveryOrderItem[];
  ambiguous: CatalogMatchEntry[];
  notFound: CatalogMatchEntry[];
  entries: CatalogMatchEntry[];
}

export interface RestaurantOrderDraft {
  clientId: string;
  conversationId: string;
  customerPhone: string;
  crmClientId: string | null;
  customerName: string | null;
  savedAddress: string;
  items: DeliveryOrderItem[];
  deliveryMode: "delivery" | "pickup" | null;
  deliveryAddress: string;
  addressType: DeliveryAddressType;
  addressComplement: string | null;
  deliveryFee: number;
  paymentMethod: string | null;
  observations: string;
  createdTicketId: string | null;
  createdTicketNumber: number | null;
}

export interface EditableRecentRestaurantOrder {
  ticketId: string;
  ticketNumber: number;
  orderId: string;
  stageLabel: string;
  deliveryStatus: string;
  items: DeliveryOrderItem[];
  itemsSummary: string;
  deliveryFee: number;
  orderTotal: number;
  paymentMethod: string;
  deliveryAddress: string;
  addressType: DeliveryAddressType;
  addressComplement: string | null;
  observations: string;
  isPickup: boolean;
}

const CANONICAL_PAYMENT_MAP: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bpix\b/i, label: "Pix" },
  { pattern: /\bdinheiro\b|\besp[eé]cie\b|\btroco\b/i, label: "Dinheiro" },
  { pattern: /\bcr[eé]dito\b/i, label: "Crédito" },
  { pattern: /\bd[eé]bito\b/i, label: "Débito" },
  { pattern: /\bvale\b|\bvr\b|\bva\b|\balimenta[cç][aã]o\b|\brefei[cç][aã]o\b|\bsodexo\b|\balelo\b|\bticket\b/i, label: "Vale Refeição / Alimentação" },
];

export function normalizeRestaurantPaymentMethod(raw: string | null | undefined): string {
  const clean = String(raw ?? "").trim();
  if (!clean) return "Pix";
  for (const entry of CANONICAL_PAYMENT_MAP) {
    if (entry.pattern.test(clean)) return entry.label;
  }
  return clean.slice(0, 80);
}

function normalizeLookupText(value: string | null | undefined): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeLookupText(value: string): string[] {
  const stopWords = new Set(["de", "da", "do", "das", "dos", "com", "sem", "e", "a", "o", "um", "uma", "por", "para"]);
  return normalizeLookupText(value)
    .split(" ")
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok));
}

/**
 * Localiza cliente ativo do tenant pelo telefone normalizado (`shared/contact-phone.ts`).
 * Estritamente isolado por `client_id`.
 */
export async function lookupRestaurantCustomerByPhone(
  clientId: string,
  phone: string,
  pool: NicheQueryExecutor = getPool()
): Promise<RestaurantCustomerLookupResult> {
  const normalized = normalizeContactPhone(phone);
  const canonicalPhone =
    normalized.status === "valid"
      ? normalized.value
      : String(phone || "").replace(/\D/g, "");
  const variants = contactPhoneStorageDigitsVariants(phone);

  if (!clientId?.trim() || canonicalPhone.length < 8) {
    return {
      found: false,
      crmClientId: null,
      customerName: null,
      customerPhone: canonicalPhone,
      savedAddress: "",
      city: "",
      state: "",
      cep: "",
    };
  }

  const tail = canonicalPhone.slice(-8);
  const clauses: string[] = [
    "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(phone, ''), '-', ''), ' ', ''), '(', ''), ')', '') LIKE ?",
    "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp, ''), '-', ''), ' ', ''), '(', ''), ')', '') LIKE ?",
  ];
  const params: unknown[] = [clientId, `%${tail}`, `%${tail}`];

  for (const variant of variants) {
    if (variant && variant !== tail) {
      clauses.push(
        "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), '-', ''), ' ', ''), '(', ''), ')', '') = ?",
        "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp, ''), '+', ''), '-', ''), ' ', ''), '(', ''), ')', '') = ?"
      );
      params.push(variant, variant);
    }
  }

  const [rows] = (await pool.execute(
    `SELECT crm_client_id, company_name, responsible_name, phone, whatsapp, address, city, state, cep
     FROM megadesk_crm_clients
     WHERE client_id = ? AND lifecycle_state = 'active' AND (${clauses.join(" OR ")})
     LIMIT 1`,
    params
  )) as any[];

  const row = rows?.[0];
  if (!row) {
    return {
      found: false,
      crmClientId: null,
      customerName: null,
      customerPhone: canonicalPhone,
      savedAddress: "",
      city: "",
      state: "",
      cep: "",
    };
  }

  const customerName =
    String(row.company_name || "").trim() ||
    String(row.responsible_name || "").trim() ||
    null;
  const addr = String(row.address || "").trim();
  const city = String(row.city || "").trim();
  const state = String(row.state || "").trim();
  const cep = String(row.cep || "").trim();
  const cityState = city && state ? `${city}/${state}` : city || state;
  const savedAddress = [addr, cityState].filter(Boolean).join(" - ");

  return {
    found: true,
    crmClientId: String(row.crm_client_id),
    customerName,
    customerPhone: canonicalPhone,
    savedAddress,
    city,
    state,
    cep,
  };
}

/**
 * Bate determinísticamente os itens pedidos contra o cardápio ativo do tenant (`erp_products`),
 * usando sempre o preço real cadastrado e sinalizando ambiguidades ou itens inexistentes.
 */
export function matchRestaurantCatalogItems(
  requestedItems: readonly RequestedCatalogItem[],
  catalog: readonly RestaurantMenuCatalogItem[]
): CatalogMatchResult {
  const entries: CatalogMatchEntry[] = [];
  const matchedItems: DeliveryOrderItem[] = [];
  const ambiguous: CatalogMatchEntry[] = [];
  const notFound: CatalogMatchEntry[] = [];

  for (const req of requestedItems) {
    const qty = Math.max(1, Math.round(Number(req.quantity || 1)));
    const reqName = String(req.name ?? "").trim();
    const reqNorm = normalizeLookupText(reqName);

    // 1. Correspondência exata por ID, SKU ou nome normalizado
    const exactMatch = catalog.find(
      (p) =>
        (req.productPublicId && p.id === req.productPublicId) ||
        (req.sku && p.sku && p.sku.toLowerCase() === req.sku.trim().toLowerCase()) ||
        (reqNorm && normalizeLookupText(p.name) === reqNorm)
    );

    if (exactMatch) {
      const unitPrice = Number(exactMatch.price);
      const item: DeliveryOrderItem = {
        productPublicId: exactMatch.id,
        name: exactMatch.name,
        quantity: qty,
        unitPrice,
        subtotal: Number((qty * unitPrice).toFixed(2)),
      };
      matchedItems.push(item);
      entries.push({
        requestedName: reqName,
        quantity: qty,
        status: "matched",
        item,
        observation: req.observation ?? null,
      });
      continue;
    }

    // 2. Correspondência por substring ou tokens
    const reqTokens = tokenizeLookupText(reqName);
    const scored: Array<{ prod: RestaurantMenuCatalogItem; score: number }> = [];

    for (const prod of catalog) {
      const prodNorm = normalizeLookupText(prod.name);
      if (!prodNorm || !reqNorm) continue;

      if (prodNorm.includes(reqNorm)) {
        scored.push({ prod, score: 0.9 });
        continue;
      }
      if (reqNorm.includes(prodNorm)) {
        scored.push({ prod, score: 0.85 });
        continue;
      }

      const prodTokens = tokenizeLookupText(prod.name);
      if (reqTokens.length > 0 && prodTokens.length > 0) {
        const overlap = reqTokens.filter((t) =>
          prodTokens.some((pt) => pt === t || pt.startsWith(t) || t.startsWith(pt))
        ).length;
        const coverage = overlap / reqTokens.length;
        if (overlap > 0 && coverage >= 0.6) {
          scored.push({ prod, score: 0.5 + coverage * 0.35 });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      const entry: CatalogMatchEntry = {
        requestedName: reqName,
        quantity: qty,
        status: "not_found",
        observation: req.observation ?? null,
      };
      notFound.push(entry);
      entries.push(entry);
      continue;
    }

    const bestScore = scored[0].score;
    const closeCandidates = scored.filter((s) => bestScore - s.score <= 0.1).slice(0, 5);

    if (closeCandidates.length === 1) {
      const chosen = closeCandidates[0].prod;
      const unitPrice = Number(chosen.price);
      const item: DeliveryOrderItem = {
        productPublicId: chosen.id,
        name: chosen.name,
        quantity: qty,
        unitPrice,
        subtotal: Number((qty * unitPrice).toFixed(2)),
      };
      matchedItems.push(item);
      entries.push({
        requestedName: reqName,
        quantity: qty,
        status: "matched",
        item,
        observation: req.observation ?? null,
      });
    } else {
      const entry: CatalogMatchEntry = {
        requestedName: reqName,
        quantity: qty,
        status: "ambiguous",
        observation: req.observation ?? null,
        candidates: closeCandidates.map((c) => ({
          id: c.prod.id,
          name: c.prod.name,
          price: Number(c.prod.price),
          category: c.prod.category ?? null,
        })),
      };
      ambiguous.push(entry);
      entries.push(entry);
    }
  }

  return {
    allMatched: ambiguous.length === 0 && notFound.length === 0 && matchedItems.length > 0,
    matchedItems,
    ambiguous,
    notFound,
    entries,
  };
}

/**
 * Calcula o estado atual da máquina de estados do bot receptivo de Restaurante.
 */
export function resolveRestaurantBotState(draft: RestaurantOrderDraft): RestaurantBotState {
  if (draft.createdTicketId) return "ORDER_CREATED_EDITABLE";
  if (draft.items.length === 0) return "COLLECTING_ITEMS";
  if (!draft.customerName || draft.customerName.trim().length < 2) return "AWAITING_CUSTOMER_NAME";
  if (!draft.deliveryMode) return "AWAITING_DELIVERY_MODE";
  if (draft.deliveryMode === "delivery" && draft.deliveryAddress.trim().length < 3) {
    return "AWAITING_ADDRESS";
  }
  if (!draft.paymentMethod || !draft.paymentMethod.trim()) return "AWAITING_PAYMENT_AND_OBS";
  return "AWAITING_CONFIRMATION";
}

/**
 * Aplica alterações incrementais em um rascunho de pedido (adicionar, remover, trocar itens,
 * modalidade Entrega/Pessoalmente, endereço, pagamento e observações).
 */
export function applyRestaurantDraftModification(
  draft: RestaurantOrderDraft,
  patch: {
    customerName?: string;
    addItems?: RequestedCatalogItem[];
    removeItemNames?: string[];
    replaceItems?: RequestedCatalogItem[];
    deliveryMode?: "delivery" | "pickup";
    deliveryAddress?: string;
    addressType?: DeliveryAddressType;
    addressComplement?: string | null;
    deliveryFee?: number;
    paymentMethod?: string;
    observations?: string;
  },
  catalog: readonly RestaurantMenuCatalogItem[]
): { draft: RestaurantOrderDraft; matchIssues: CatalogMatchEntry[] } {
  const next: RestaurantOrderDraft = {
    ...draft,
    items: draft.items.map((it) => ({ ...it })),
  };
  const matchIssues: CatalogMatchEntry[] = [];

  if (patch.customerName !== undefined && patch.customerName.trim()) {
    next.customerName = patch.customerName.trim();
  }

  if (patch.replaceItems && patch.replaceItems.length > 0) {
    const matched = matchRestaurantCatalogItems(patch.replaceItems, catalog);
    matchIssues.push(...matched.ambiguous, ...matched.notFound);
    if (matched.matchedItems.length > 0) {
      next.items = matched.matchedItems;
    }
  } else {
    if (patch.removeItemNames && patch.removeItemNames.length > 0) {
      const removeNorms = patch.removeItemNames.map((n) => normalizeLookupText(n)).filter(Boolean);
      next.items = next.items.filter((it) => {
        const itNorm = normalizeLookupText(it.name);
        return !removeNorms.some((r) => itNorm === r || itNorm.includes(r) || r.includes(itNorm));
      });
    }

    if (patch.addItems && patch.addItems.length > 0) {
      const matched = matchRestaurantCatalogItems(patch.addItems, catalog);
      matchIssues.push(...matched.ambiguous, ...matched.notFound);
      for (const added of matched.matchedItems) {
        const existingIdx = next.items.findIndex(
          (it) =>
            (added.productPublicId && it.productPublicId === added.productPublicId) ||
            normalizeLookupText(it.name) === normalizeLookupText(added.name)
        );
        if (existingIdx >= 0) {
          const newQty = next.items[existingIdx].quantity + added.quantity;
          next.items[existingIdx] = {
            ...next.items[existingIdx],
            quantity: newQty,
            subtotal: Number((newQty * next.items[existingIdx].unitPrice).toFixed(2)),
          };
        } else {
          next.items.push(added);
        }
      }
    }
  }

  if (patch.deliveryMode !== undefined) {
    next.deliveryMode = patch.deliveryMode;
    if (patch.deliveryMode === "pickup") {
      next.deliveryFee = 0;
      next.deliveryAddress = "Retirada no local (Pessoalmente)";
      next.addressType = "outro";
      next.addressComplement = "Retirada pessoalmente no balcão";
    } else if (next.deliveryAddress === "Retirada no local (Pessoalmente)") {
      next.deliveryAddress = next.savedAddress || "";
      next.addressType = patch.addressType ?? "casa";
      next.addressComplement = patch.addressComplement ?? null;
    }
  }

  if (next.deliveryMode !== "pickup") {
    if (patch.deliveryAddress !== undefined) {
      next.deliveryAddress = patch.deliveryAddress.trim();
    }
    if (patch.addressType !== undefined) {
      next.addressType = patch.addressType;
    }
    if (patch.addressComplement !== undefined) {
      next.addressComplement = patch.addressComplement?.trim() || null;
    }
    if (patch.deliveryFee !== undefined) {
      next.deliveryFee = Math.max(0, Number(patch.deliveryFee || 0));
    }
  } else {
    next.deliveryFee = 0;
  }

  if (patch.paymentMethod !== undefined && patch.paymentMethod.trim()) {
    next.paymentMethod = normalizeRestaurantPaymentMethod(patch.paymentMethod);
  }

  if (patch.observations !== undefined) {
    next.observations = patch.observations.trim();
  }

  return { draft: next, matchIssues };
}

/**
 * Formata resumo claro do pedido para conferência antes da confirmação final.
 */
export function buildRestaurantOrderDraftSummary(draft: RestaurantOrderDraft): string {
  const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
  const subtotal = draft.items.reduce((acc, it) => acc + Number(it.subtotal || 0), 0);
  const fee = draft.deliveryMode === "pickup" ? 0 : Math.max(0, Number(draft.deliveryFee || 0));
  const total = Number((subtotal + fee).toFixed(2));

  const lines: string[] = [
    `*Resumo do Pedido:*`,
    `• Cliente: ${draft.customerName || "Não informado"}`,
    `• Itens: ${draft.items.map((it) => `${it.quantity}x ${it.name} (${money(it.subtotal)})`).join(", ")}`,
    draft.deliveryMode === "pickup"
      ? `• Entrega: Pessoalmente (Retirada no balcão — R$ 0,00)`
      : `• Entrega: ${draft.deliveryAddress}${draft.addressComplement ? ` (${draft.addressComplement})` : ""} • Taxa: ${money(fee)}`,
    `• Pagamento: ${draft.paymentMethod || "A definir"}`,
  ];

  if (draft.observations.trim()) {
    lines.push(`• Obs: ${draft.observations.trim()}`);
  }
  lines.push(`• *Total: ${money(total)}*`);
  return lines.join("\n");
}

/**
 * Busca o pedido mais recente do cliente (pelo telefone normalizado no mesmo `client_id`)
 * que ainda esteja no estágio `Novo Pedido` (antes de entrar em preparo/rota) e portanto
 * pode ser alterado diretamente pelo bot a pedido do cliente.
 */
export async function findLatestEditableRestaurantOrderForPhone(
  clientId: string,
  phone: string,
  pool: NicheQueryExecutor = getPool()
): Promise<EditableRecentRestaurantOrder | null> {
  const normalized = normalizeContactPhone(phone);
  const canonicalPhone =
    normalized.status === "valid"
      ? normalized.value
      : String(phone || "").replace(/\D/g, "");
  if (!clientId?.trim() || canonicalPhone.length < 8) return null;

  await ensureDeliveryOrdersTable(pool).catch(() => {});

  const tail = canonicalPhone.slice(-8);
  const [rows] = (await pool.execute(
    `SELECT d.id, d.ticket_id, d.stage_label, d.delivery_status, d.items_json, d.items_summary,
            d.delivery_fee, d.order_total, d.payment_method, d.delivery_address,
            d.address_type, d.address_complement,
            c.chamadoNumber AS ticket_number, c.observations AS ticket_observations
     FROM megadesk_delivery_orders d
     INNER JOIN megadesk_domain_chamados c
       ON c.chamadoId = d.ticket_id AND c.clientId = d.client_id
     WHERE d.client_id = ?
       AND d.stage_label = 'Novo Pedido'
       AND d.delivery_status = 'pending'
       AND c.status = 'open'
       AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(d.customer_phone, ''), '-', ''), ' ', ''), '(', ''), ')', '') LIKE ?
     ORDER BY d.created_at DESC
     LIMIT 1`,
    [clientId, `%${tail}`]
  )) as any[];

  const row = rows?.[0];
  if (!row) return null;

  let parsedItems: DeliveryOrderItem[] = [];
  if (row.items_json) {
    try {
      const raw = JSON.parse(String(row.items_json));
      if (Array.isArray(raw)) {
        parsedItems = raw.map((it: any) => ({
          productPublicId: it.productPublicId ? String(it.productPublicId) : null,
          name: String(it.name || ""),
          quantity: Math.max(1, Number(it.quantity || 1)),
          unitPrice: Math.max(0, Number(it.unitPrice || 0)),
          subtotal: Math.max(0, Number(it.subtotal || Number(it.quantity || 1) * Number(it.unitPrice || 0))),
        }));
      }
    } catch {}
  }

  const deliveryAddress = String(row.delivery_address || "");
  const isPickup = /retirada no local|pessoalmente/i.test(deliveryAddress);

  return {
    ticketId: String(row.ticket_id),
    ticketNumber: Number(row.ticket_number || 0),
    orderId: String(row.id),
    stageLabel: String(row.stage_label || "Novo Pedido"),
    deliveryStatus: String(row.delivery_status || "pending"),
    items: parsedItems,
    itemsSummary: String(row.items_summary || ""),
    deliveryFee: Number(row.delivery_fee || 0),
    orderTotal: Number(row.order_total || 0),
    paymentMethod: String(row.payment_method || "A combinar"),
    deliveryAddress,
    addressType: (row.address_type || "casa") as DeliveryAddressType,
    addressComplement: row.address_complement ? String(row.address_complement) : null,
    observations: String(row.ticket_observations || ""),
    isPickup,
  };
}

/**
 * Altera um pedido recém-criado que ainda esteja em `Novo Pedido` a pedido do cliente via WhatsApp,
 * batendo os novos itens no catálogo oficial do tenant, atualizando `megadesk_delivery_orders` e
 * `megadesk_domain_chamados` (título só com itens + observações) e registrando a alteração no histórico.
 * Estritamente isolado por `client_id`.
 */
export async function modifyPendingRestaurantOrderFromBot(
  input: {
    clientId: string;
    ticketId: string;
    customerPhone?: string;
    items?: RequestedCatalogItem[];
    deliveryMode?: "delivery" | "pickup";
    deliveryAddress?: string;
    addressType?: DeliveryAddressType;
    addressComplement?: string | null;
    deliveryFee?: number;
    paymentMethod?: string;
    observations?: string;
  },
  pool: NicheQueryExecutor = getPool()
): Promise<{
  ok: true;
  order: DeliveryOrderRecord;
  changesSummary: string;
}> {
  await assertTenantNiche(input.clientId, ["restaurante"], pool);
  await ensureDeliveryOrdersTable(pool);

  const existing = await getDeliveryOrderByTicket(input.clientId, input.ticketId, pool);
  if (!existing) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Pedido não encontrado para este restaurante.",
    });
  }

  // Segurança: só permite alteração automática pelo bot enquanto o pedido estiver em "Novo Pedido"
  if (existing.stageLabel !== "Novo Pedido" || existing.deliveryStatus !== "pending") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Este pedido já está em "${existing.stageLabel}" e não pode mais ser alterado automaticamente. Vou transferir para um atendente humano verificar a alteração.`,
    });
  }

  let nextItems = existing.items;
  let nextSummary = existing.itemsSummary;

  if (input.items && input.items.length > 0) {
    const catalog = await getRestaurantMenuCatalog(input.clientId, undefined, pool);
    const match = matchRestaurantCatalogItems(input.items, catalog);
    if (!match.allMatched) {
      const issues: string[] = [];
      if (match.notFound.length > 0) {
        issues.push(
          `não encontrados no cardápio: ${match.notFound.map((n) => n.requestedName).join(", ")}`
        );
      }
      if (match.ambiguous.length > 0) {
        issues.push(
          `ambíguos (peça ao cliente escolher): ${match.ambiguous
            .map((a) => `${a.requestedName} (${(a.candidates ?? []).map((c) => c.name).join(" / ")})`)
            .join("; ")}`
        );
      }
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Não foi possível alterar os itens — ${issues.join(" | ")}.`,
      });
    }
    nextItems = match.matchedItems;
    nextSummary = formatDeliveryItemsSummary(nextItems);
  }

  const isPickup =
    input.deliveryMode === "pickup" ||
    (input.deliveryMode === undefined && /retirada no local|pessoalmente/i.test(existing.deliveryAddress));

  const nextFee = isPickup
    ? 0
    : input.deliveryFee !== undefined
      ? Math.max(0, Number(input.deliveryFee || 0))
      : existing.deliveryFee;

  const nextAddress = isPickup
    ? "Retirada no local (Pessoalmente)"
    : input.deliveryAddress?.trim() || existing.deliveryAddress;

  const nextAddressType: DeliveryAddressType = isPickup
    ? "outro"
    : (input.addressType ?? existing.addressType);

  const nextComplement = isPickup
    ? "Retirada pessoalmente no balcão"
    : input.addressComplement !== undefined
      ? (input.addressComplement?.trim() || null)
      : existing.addressComplement;

  const nextPayment = input.paymentMethod?.trim()
    ? normalizeRestaurantPaymentMethod(input.paymentMethod)
    : existing.paymentMethod;

  const itemsSubtotal =
    nextItems.length > 0
      ? nextItems.reduce((acc, it) => acc + Number(it.subtotal || 0), 0)
      : Math.max(0, existing.orderTotal - existing.deliveryFee);
  const nextTotal = Number((itemsSubtotal + nextFee).toFixed(2));

  await pool.execute(
    `UPDATE megadesk_delivery_orders
     SET items_json = ?,
         items_summary = ?,
         delivery_fee = ?,
         order_total = ?,
         payment_method = ?,
         delivery_address = ?,
         address_type = ?,
         address_complement = ?
     WHERE client_id = ? AND ticket_id = ? AND stage_label = 'Novo Pedido'`,
    [
      nextItems.length > 0 ? JSON.stringify(nextItems) : null,
      nextSummary,
      nextFee,
      nextTotal,
      nextPayment,
      nextAddress,
      nextAddressType,
      nextComplement,
      input.clientId,
      input.ticketId,
    ]
  );

  // Sincroniza título (só itens) e observações no chamado
  const itemsOnlyTitle = nextItems.length
    ? nextItems.map((it) => `${it.quantity}x ${it.name}`).join(" + ").slice(0, 120)
    : undefined;

  if (itemsOnlyTitle || input.observations !== undefined) {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (itemsOnlyTitle) {
      sets.push("title = ?");
      params.push(itemsOnlyTitle);
    }
    if (input.observations !== undefined) {
      sets.push("observations = ?");
      params.push(input.observations.trim().slice(0, 2000));
    }
    sets.push("updatedAt = NOW()");
    params.push(input.clientId, input.ticketId);
    await pool
      .execute(
        `UPDATE megadesk_domain_chamados SET ${sets.join(", ")} WHERE clientId = ? AND chamadoId = ?`,
        params
      )
      .catch(() => {});
  }

  // Se o cliente mudou o endereço de entrega real, também atualiza o cadastro no CRM sem duplicar
  if (!isPickup && input.deliveryAddress?.trim() && (input.customerPhone || existing.customerPhone)) {
    await resolveOrCreateDeliveryCustomer(
      {
        clientId: input.clientId,
        customerName: existing.customerName,
        customerPhone: input.customerPhone || existing.customerPhone,
        deliveryAddress: nextAddress,
        isPickup: false,
        updateSavedAddress: true,
        origin: "whatsapp",
      },
      pool
    ).catch(() => {});
  }

  const totalFormatted = `R$ ${nextTotal.toFixed(2).replace(".", ",")}`;
  const obsPart = input.observations?.trim() ? ` • Obs: ${input.observations.trim()}` : "";
  const changesSummary = `Pedido alterado pelo cliente via WhatsApp • Itens: ${nextSummary} • ${
    isPickup ? "Retirada: Pessoalmente (R$ 0,00)" : `Entrega: ${nextAddress}`
  } • Pagamento: ${nextPayment}${obsPart} • Total: ${totalFormatted}.`;

  await recordDeliveryTicketActivity(pool, {
    clientId: input.clientId,
    ticketId: input.ticketId,
    actorUserId: "whatsapp-bot-ai",
    actorUserName: "Bot IA WhatsApp",
    actionType: "ticket_edited",
    description: changesSummary,
    metadata: {
      eventType: "restaurant_order_modified_by_bot",
      orderTotal: nextTotal,
      deliveryFee: nextFee,
      paymentMethod: nextPayment,
      isPickup,
    },
  });

  const updated = (await getDeliveryOrderByTicket(input.clientId, input.ticketId, pool))!;
  return { ok: true, order: updated, changesSummary };
}
