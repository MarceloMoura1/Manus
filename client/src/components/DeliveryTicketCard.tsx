import React, { useEffect, useState } from "react";
import {
  Bike,
  Check,
  ChefHat,
  Copy,
  ExternalLink,
  Home as HomeIcon,
  Building,
  MapPin,
  Package,
  Play,
  ShieldCheck,
  UserPlus,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  DeliveryMenuItemsPicker,
  computeDeliveryTotals,
  type SelectedDeliveryItem,
} from "@/components/DeliveryMenuItemsPicker";

const RESTAURANT_STAGES = [
  "Novo Pedido",
  "Em Preparo",
  "Pronto p/ Motoboy",
  "Em Rota com Motoboy",
  "Entregue",
] as const;

type RestaurantStage = (typeof RESTAURANT_STAGES)[number];

const ADDRESS_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  casa: {
    label: "Casa",
    color: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70",
  },
  apartamento: {
    label: "Apartamento",
    color: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/70",
  },
  comercial: {
    label: "Comercial",
    color: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70",
  },
  outro: {
    label: "Outro",
    color: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  },
};

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0));

export function DeliveryTicketCard({
  ticketId,
  customerName,
  customerPhone,
  observations,
  isAdmin,
  onStatusChanged,
}: {
  ticketId: string;
  customerName: string;
  customerPhone: string;
  observations?: string | null;
  isAdmin: boolean;
  onStatusChanged?: () => void;
}) {
  const utils = trpc.useUtils();
  const orderQuery = trpc.delivery.getByTicket.useQuery(
    { ticketId },
    { enabled: Boolean(ticketId), refetchOnWindowFocus: false }
  );
  const motoboysQuery = trpc.delivery.listMotoboys.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });

  const order = orderQuery.data?.order ?? null;
  const motoboys = motoboysQuery.data?.motoboys ?? [];
  const allUsers = motoboysQuery.data?.allUsers ?? [];

  const [selectedMotoboy, setSelectedMotoboy] = useState<string>("");
  const [routeSequence, setRouteSequence] = useState<string>("1");
  const [deliveryFeeInput, setDeliveryFeeInput] = useState<string>("0");
  const [copiedLink, setCopiedLink] = useState(false);
  const [pendingStageConfirm, setPendingStageConfirm] = useState<RestaurantStage | null>(null);

  // Formulário para vincular delivery em ticket manual ainda sem pedido de entrega
  const [selectedItems, setSelectedItems] = useState<SelectedDeliveryItem[]>([]);
  const [draft, setDraft] = useState({
    deliveryFee: "0",
    paymentMethod: "Pix",
    deliveryAddress: "",
    addressType: "casa" as "casa" | "apartamento" | "comercial" | "outro",
    addressComplement: "",
  });

  useEffect(() => {
    if (order) {
      setSelectedMotoboy(order.motoboyUserId ?? "");
      setRouteSequence(String(order.routeSequence ?? 1));
      setDeliveryFeeInput(String(order.deliveryFee ?? 0));
    }
  }, [order]);

  const syncAllTicketQueries = async () => {
    await Promise.all([
      utils.delivery.getByTicket.invalidate({ ticketId }),
      utils.delivery.liveOverview.invalidate(),
      utils.delivery.myQueue.invalidate(),
      utils.chamados.list.invalidate(),
      utils.chamados.getDetail.invalidate({ chamadoId: ticketId }),
      utils.chamados.getStatusCounts.invalidate(),
    ]);
    onStatusChanged?.();
  };

  const upsertMutation = trpc.delivery.upsertForTicket.useMutation({
    onSuccess: async () => {
      toast.success("Dados da entrega vinculados ao ticket!");
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Não foi possível salvar os dados de entrega."),
  });

  const assignMutation = trpc.delivery.assignMotoboy.useMutation({
    onSuccess: async () => {
      toast.success("Motoboy e ordem da fila atualizados!");
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Falha ao atribuir motoboy."),
  });

  const stageMutation = trpc.delivery.updateStage.useMutation({
    onSuccess: async () => {
      toast.success("Status do pedido atualizado!");
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Falha ao atualizar etapa."),
  });

  const confirmKitchenMutation = trpc.delivery.confirmOrderToKitchen.useMutation({
    onSuccess: async (res) => {
      toast.success(
        res.erpSaleCreated
          ? "Pedido aceito, enviado para a cozinha (Em Preparo) e venda gerada em ERP > Vendas!"
          : "Pedido confirmado e enviado para a cozinha (Em Preparo)!"
      );
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Não foi possível aceitar o pedido."),
  });

  const cancelOrderMutation = trpc.delivery.cancelOrder.useMutation({
    onSuccess: async () => {
      toast.success("Pedido cancelado e sincronizado com o ERP.");
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Não foi possível cancelar o pedido."),
  });

  const startRouteMutation = trpc.delivery.startRoute.useMutation({
    onSuccess: async (res) => {
      if (res.whatsappSent) {
        toast.success("Rota iniciada! Mensagem com link e código enviada no WhatsApp do cliente.");
      } else {
        toast.warning(
          `Rota iniciada (Em Rota com Motoboy), mas o disparo WhatsApp não concluiu: ${res.whatsappError || "verifique a conexão WhatsApp"}`
        );
      }
      await syncAllTicketQueries();
    },
    onError: (err) => toast.error(err.message || "Não foi possível iniciar a rota."),
  });

  const toggleTagMutation = trpc.delivery.toggleMotoboyTag.useMutation({
    onSuccess: async () => {
      toast.success("Perfil de motoboy atualizado na equipe!");
      await utils.delivery.listMotoboys.invalidate();
    },
    onError: (err) => toast.error(err.message || "Não foi possível atualizar a tag de motoboy."),
  });

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      toast.success("Link de acompanhamento copiado!");
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error("Não foi possível copiar o link.");
    }
  };

  if (orderQuery.isLoading) {
    return (
      <section className="mx-4 mt-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm sm:mx-6 lg:mx-8">
        <p className="text-sm text-slate-500 dark:text-slate-400">Carregando dados da entrega e motoboy...</p>
      </section>
    );
  }

  if (!order) {
    const pickerTotals = computeDeliveryTotals(selectedItems, Number(draft.deliveryFee || 0));
    return (
      <section
        data-testid="delivery-ticket-card-empty"
        className="mx-4 mt-4 rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-white dark:bg-slate-900 p-5 shadow-sm sm:mx-6 lg:mx-8 space-y-4 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200/70 dark:border-amber-800/60">
              <Bike className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dados da Entrega &amp; Motoboy</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Selecione os produtos do cardápio (ERP &gt; Produtos) e informe o endereço para gerar o código de 4 dígitos, o link de rastreio e a venda no ERP.
              </p>
            </div>
          </div>
        </div>

        <DeliveryMenuItemsPicker
          items={selectedItems}
          onChange={setSelectedItems}
          deliveryFee={draft.deliveryFee}
          onDeliveryFeeChange={(nextFee) => setDraft((d) => ({ ...d, deliveryFee: nextFee }))}
        />

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Forma de pagamento</label>
            <input
              type="text"
              value={draft.paymentMethod}
              onChange={(e) => setDraft((d) => ({ ...d, paymentMethod: e.target.value }))}
              placeholder="Pix, Cartão na entrega, Pago online, Dinheiro/Troco"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Tipo de endereço</label>
            <select
              value={draft.addressType}
              onChange={(e) => setDraft((d) => ({ ...d, addressType: e.target.value as any }))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value="casa">Casa</option>
              <option value="apartamento">Apartamento</option>
              <option value="comercial">Comercial</option>
              <option value="outro">Outro</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Endereço completo</label>
            <input
              type="text"
              value={draft.deliveryAddress}
              onChange={(e) => setDraft((d) => ({ ...d, deliveryAddress: e.target.value }))}
              placeholder="Rua, número, bairro, cidade"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Complemento / Referência (bloco, apto, portão)</label>
            <input
              type="text"
              value={draft.addressComplement}
              onChange={(e) => setDraft((d) => ({ ...d, addressComplement: e.target.value }))}
              placeholder="Ex: Bloco B, Apto 302, interfone 32"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        <Button
          type="button"
          disabled={
            upsertMutation.isPending ||
            draft.deliveryAddress.trim().length < 3 ||
            selectedItems.length === 0
          }
          onClick={() =>
            upsertMutation.mutate({
              ticketId,
              orderSource: "manual",
              items: selectedItems,
              itemsSummary: pickerTotals.summary,
              orderTotal: pickerTotals.orderTotal,
              deliveryFee: pickerTotals.deliveryFee,
              paymentMethod: draft.paymentMethod || "A combinar",
              customerName: customerName || "Cliente",
              customerPhone: customerPhone || "0000000000",
              deliveryAddress: draft.deliveryAddress.trim(),
              addressType: draft.addressType,
              addressComplement: draft.addressComplement.trim() || null,
            })
          }
          className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
        >
          {upsertMutation.isPending
            ? "Salvando..."
            : `Gerar Pedido de Delivery (${formatCurrency(pickerTotals.orderTotal)}) + Venda ERP`}
        </Button>
      </section>
    );
  }

  const addrBadge = ADDRESS_TYPE_LABELS[order.addressType] ?? ADDRESS_TYPE_LABELS.outro;
  const activeStageIndex = RESTAURANT_STAGES.indexOf(order.stageLabel as RestaurantStage);
  const itemsSubtotal = Math.max(0, Number((Number(order.orderTotal || 0) - Number(order.deliveryFee || 0)).toFixed(2)));

  return (
    <section
      data-testid="delivery-ticket-card"
      className="mx-4 mt-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm sm:mx-6 lg:mx-8 space-y-5 text-slate-900 dark:text-slate-100"
    >
      {/* Topo: Ícone + Título + Badges + Ação Principal */}
      <div className="flex flex-col gap-3 border-b border-slate-200/80 dark:border-slate-800 pb-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
            <Bike className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Dados da Entrega &amp; Motoboy
              </h3>
              <span className="rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-slate-600 dark:text-slate-300">
                Origem: {order.orderSource}
              </span>
              <span className="rounded-full bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/70 px-2.5 py-0.5 text-xs font-bold text-sky-700 dark:text-sky-300">
                {order.stageLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Acompanhe o progresso do pedido, atribua o motoboy e dispare o link ao vivo no WhatsApp.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {order.stageLabel === "Novo Pedido" && order.deliveryStatus !== "canceled" && (
            <Button
              type="button"
              data-testid="confirm-order-to-kitchen-btn"
              disabled={confirmKitchenMutation.isPending}
              onClick={() => confirmKitchenMutation.mutate({ ticketId })}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-9 px-4 rounded-xl gap-1.5 shadow-sm cursor-pointer"
            >
              <ChefHat className="h-4 w-4" />
              {confirmKitchenMutation.isPending ? "Enviando..." : "Aceitar e Enviar p/ Cozinha"}
            </Button>
          )}

          {order.stageLabel !== "Novo Pedido" && (
            <Button
              type="button"
              data-testid="start-delivery-route-btn"
              disabled={
                startRouteMutation.isPending ||
                order.deliveryStatus === "delivered" ||
                order.deliveryStatus === "canceled"
              }
              onClick={() => startRouteMutation.mutate({ ticketId })}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs h-9 px-4 rounded-xl gap-1.5 shadow-xs cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {startRouteMutation.isPending
                ? "Iniciando rota..."
                : order.deliveryStatus === "in_route"
                  ? "Reenviar Link / Em Rota"
                  : "Iniciar Rota (WhatsApp)"}
            </Button>
          )}

          {order.deliveryStatus !== "delivered" && order.deliveryStatus !== "canceled" && (
            <Button
              type="button"
              variant="outline"
              data-testid="cancel-delivery-order-btn"
              disabled={cancelOrderMutation.isPending}
              onClick={() =>
                cancelOrderMutation.mutate({
                  ticketId,
                  reason:
                    order.stageLabel === "Novo Pedido"
                      ? "Pedido recusado na conferência"
                      : "Pedido cancelado pelo operador",
                })
              }
              className="h-9 px-3 rounded-xl text-xs font-semibold border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-950 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 gap-1.5 cursor-pointer"
            >
              <XCircle className="h-3.5 w-3.5" />
              {cancelOrderMutation.isPending
                ? "Cancelando..."
                : order.stageLabel === "Novo Pedido"
                  ? "Recusar"
                  : "Cancelar"}
            </Button>
          )}
        </div>
      </div>

      {/* Aviso de conferência em 1 clique enquanto estiver em Novo Pedido */}
      {order.stageLabel === "Novo Pedido" && order.deliveryStatus !== "canceled" && (
        <div
          data-testid="delivery-pending-conference-banner"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <p className="leading-relaxed">
            <strong>Aguardando conferência:</strong> clique em <strong>Aceitar e Enviar p/ Cozinha</strong> para confirmar o pedido em <strong>Em Preparo</strong> e gerar automaticamente a venda em <strong>ERP &gt; Vendas</strong>.
          </p>
        </div>
      )}

      {/* Observações do Pedido em evidência para a cozinha */}
      {String(observations ?? "").trim().length > 0 && (
        <div
          data-testid="kitchen-observations-banner"
          className="flex items-start gap-3 rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 text-amber-950 dark:text-amber-100 shadow-xs"
        >
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-400/40 dark:border-amber-700/60">
            <ChefHat className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              Observações para a Cozinha
            </p>
            <p className="mt-0.5 text-sm font-semibold whitespace-pre-wrap break-words leading-snug">
              {String(observations).trim()}
            </p>
          </div>
        </div>
      )}

      {/* Stepper Horizontal de Etapas */}
      <div
        data-testid="delivery-stage-stepper"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2"
      >
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {RESTAURANT_STAGES.map((stage, idx) => {
            const isActive = order.stageLabel === stage;
            const isCompleted = activeStageIndex > idx;
            return (
              <button
                key={stage}
                type="button"
                disabled={stageMutation.isPending}
                onClick={() => {
                  if (stage === order.stageLabel) return;
                  setPendingStageConfirm(stage as RestaurantStage);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                    : isCompleted
                      ? "border-emerald-300/80 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/80"
                      : "border-transparent bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : isCompleted
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {isCompleted ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                </span>
                <span className="truncate">{stage}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Grid Principal (3 colunas bem proporcionadas) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* 1. Pedido e Pagamento */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Package className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                Pedido &amp; Pagamento
              </p>
              {order.erpSalePublicId && (
                <span className="rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  ERP &gt; Vendas ✓
                </span>
              )}
            </div>
            {order.items && order.items.length > 0 ? (
              <ul className="space-y-1.5 text-xs text-slate-800 dark:text-slate-200">
                {order.items.map((it, idx) => (
                  <li key={`${it.productPublicId || it.name}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      <strong className="text-slate-900 dark:text-slate-100">{it.quantity}x</strong> {it.name}
                    </span>
                    <span className="shrink-0 font-semibold text-slate-600 dark:text-slate-300">
                      {formatCurrency(it.subtotal)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                {order.itemsSummary || "Sem itens detalhados."}
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-3 gap-2 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Subtotal</span>
              <strong className="text-slate-800 dark:text-slate-200 font-bold">{formatCurrency(itemsSubtotal)}</strong>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Taxa Rota</span>
              <strong className="text-emerald-700 dark:text-emerald-400 font-bold">{formatCurrency(order.deliveryFee)}</strong>
            </div>
            <div className="text-right">
              <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Total</span>
              <strong className="text-slate-900 dark:text-slate-100 text-sm font-extrabold">{formatCurrency(order.orderTotal)}</strong>
            </div>
            <div className="col-span-3 pt-1 flex items-center justify-between text-[11px] border-t border-slate-200/60 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Pagamento</span>
              <strong className="text-slate-800 dark:text-slate-200">{order.paymentMethod}</strong>
            </div>
          </div>
        </div>

        {/* 2. Endereço de Entrega */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-rose-500" />
              Endereço de Entrega
            </p>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${addrBadge.color}`}
            >
              {order.addressType === "apartamento" ? (
                <Building className="h-3 w-3" />
              ) : (
                <HomeIcon className="h-3 w-3" />
              )}
              {addrBadge.label}
            </span>
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
            {order.deliveryAddress}
          </p>
          {order.addressComplement && (
            <div className="rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-900 dark:text-indigo-200">
              <span className="font-bold block text-[11px] uppercase text-indigo-700 dark:text-indigo-300">
                Complemento / Referência
              </span>
              {order.addressComplement}
            </div>
          )}
        </div>

        {/* 3. Código 4D & Rastreio Temporário */}
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/25 p-4 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            Código &amp; Rastreio Temporário
          </p>
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-slate-950 px-3.5 py-2.5">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Código 4D</span>
            <span
              data-testid="delivery-code-value"
              className="font-mono text-2xl font-extrabold tracking-widest text-emerald-700 dark:text-emerald-300"
            >
              {order.deliveryCode}
            </span>
          </div>
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 block">
              Link temporário do cliente
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={order.trackingUrl}
                title={order.trackingUrl}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 truncate"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleCopyLink(order.trackingUrl)}
                className="h-8 px-2.5 shrink-0 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="Copiar link"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
              <a
                href={order.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                title="Abrir link de rastreio"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Faixa de Despacho do Motoboy */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
            Atribuição de Motoboy &amp; Ordem na Fila
          </p>
          {motoboys.length === 0 && isAdmin && allUsers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
              <span>Nenhum usuário marcado como motoboy ainda:</span>
              {allUsers.slice(0, 4).map((u) => (
                <button
                  key={u.userId}
                  type="button"
                  disabled={toggleTagMutation.isPending}
                  onClick={() => toggleTagMutation.mutate({ userId: u.userId, enabled: true })}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950 cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" />
                  Marcar {u.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Motoboy responsável
            </label>
            <select
              value={selectedMotoboy}
              onChange={(e) => setSelectedMotoboy(e.target.value)}
              className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value="">Sem motoboy atribuído</option>
              {motoboys.map((m) => (
                <option key={m.userId} value={m.userId}>
                  🛵 {m.name} ({m.email})
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Ordem na fila
            </label>
            <input
              type="number"
              min="1"
              value={routeSequence}
              onChange={(e) => setRouteSequence(e.target.value)}
              className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Taxa da rota (R$)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={deliveryFeeInput}
              onChange={(e) => setDeliveryFeeInput(e.target.value)}
              className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <Button
              type="button"
              size="sm"
              disabled={assignMutation.isPending}
              onClick={() =>
                assignMutation.mutate({
                  ticketId,
                  motoboyUserId: selectedMotoboy || null,
                  routeSequence: Math.max(1, Number(routeSequence || 1)),
                  deliveryFee: Math.max(0, Number(deliveryFeeInput || 0)),
                })
              }
              className="w-full h-9 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              {assignMutation.isPending ? "Salvando..." : "Salvar Atribuição de Motoboy"}
            </Button>
          </div>
        </div>
      </div>
      {/* Modal de confirmação antes de mudar etapa/status */}
      {pendingStageConfirm && (
        <div
          data-testid="delivery-stage-confirm-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1.5">
              <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Confirmar alteração de status
              </h4>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Tem certeza que deseja mudar o status de{" "}
                <strong className="text-slate-900 dark:text-white">&ldquo;{order.stageLabel}&rdquo;</strong>{" "}
                para{" "}
                <strong className="text-emerald-700 dark:text-emerald-400">&ldquo;{pendingStageConfirm}&rdquo;</strong>?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Button
                type="button"
                variant="outline"
                data-testid="delivery-stage-confirm-cancel"
                onClick={() => setPendingStageConfirm(null)}
                className="border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                data-testid="delivery-stage-confirm-ok"
                disabled={stageMutation.isPending}
                onClick={() => {
                  const target = pendingStageConfirm;
                  setPendingStageConfirm(null);
                  stageMutation.mutate({ ticketId, stageLabel: target });
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
              >
                Confirmar alteração
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
