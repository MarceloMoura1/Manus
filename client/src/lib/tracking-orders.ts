export const LIVE_REFRESH_SECONDS = 4;

export function describeOrderState(order: {
  deliveryStatus?: string | null;
  acceptedAt?: string | null;
}): { label: string; className: string } {
  if (order.deliveryStatus === "in_route") {
    return {
      label: "Em rota",
      className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (order.acceptedAt) {
    return {
      label: "Aceito",
      className: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    };
  }
  return {
    label: "Aguardando aceite",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  };
}

