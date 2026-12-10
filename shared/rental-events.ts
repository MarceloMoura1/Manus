export const RENTAL_EVENTS_TENANT_ID = "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0";

/**
 * Flag explícita de isolamento: habilita campos de locação (Informação Técnica,
 * Medidas, Data Prevista para Locação, Data de Retirada) e o layout padrão
 * monocromático `locacao_eventos` exclusivamente para o tenant JC BoxTruss.
 */
export function isRentalEventsQuoteEnabled(clientId: string | null | undefined): boolean {
  return clientId === RENTAL_EVENTS_TENANT_ID;
}

export const RENTAL_EVENTS_DEFAULT_FISCAL = {
  brandTitle: "JC Locações de Equipamentos e Promoção de Vendas",
  legalName: "24.956.341 Cristiane Algarte Alves",
  cnpj: "24.956.341/0001-01",
  address: "Laudelino Ferreira Lopes, 3299 - Parque Industrial - Curitiba/PR",
  city: "Curitiba",
} as const;

