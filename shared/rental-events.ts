export const RENTAL_EVENTS_TENANT_ID = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";

/**
 * Flag explícita de isolamento: habilita campos de locação (Informação Técnica,
 * Medidas, Data Prevista para Locação, Data de Retirada) e o layout padrão
 * monocromático `locacao_eventos` exclusivamente para a FaYerS Company LTDA.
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

