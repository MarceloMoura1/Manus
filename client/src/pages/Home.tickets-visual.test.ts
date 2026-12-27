import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/contexts/ThemeContext";

const ticketState = vi.hoisted(() => ({
  tickets: [] as Array<Record<string, unknown>>,
  statusCounts: { total: 0, open: 0, in_progress: 0, waiting: 0, closed: 0, byStageLabel: {} as Record<string, number> },
  customStatuses: [] as Array<{ statusId: string; name: string; color: string; order: number }>,
}));

vi.mock("./RestaurantTrackingWorkspace", () => ({
  RestaurantTrackingWorkspace: () => null,
}));

vi.mock("./MotoboyWorkspace", () => ({
  MotoboyWorkspace: () => null,
}));

vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: { user: { id: "user-1", name: "Ana Operadora" } } }),
}));

vi.mock("@/lib/trpc", () => {
  const mutation = () => ({ isPending: false, mutateAsync: async () => undefined });
  const invalidate = async () => undefined;
  const query = (data: unknown) => ({ data, isLoading: false, refetch: async () => ({ data }) });

  return {
    trpc: {
      useUtils: () => ({
        chamados: { list: { invalidate }, getStatusCounts: { invalidate }, getDetail: { invalidate }, searchCustomers: { invalidate } },
        crm: { list: { invalidate }, lifecycleCounts: { invalidate } },
        delivery: { getByTicket: { invalidate }, liveOverview: { invalidate } },
      }),
      crm: {
        create: { useMutation: mutation },
      },
      chamados: {
        list: { useQuery: () => query({ chamados: ticketState.tickets, total: ticketState.tickets.length }) },
        getDetail: { useQuery: () => query(undefined) },
        getStatusCounts: { useQuery: () => query(ticketState.statusCounts) },
        getCollaborators: { useQuery: () => query({ collaborators: [] }) },
        update: { useMutation: mutation },
        addActivity: { useMutation: mutation },
        editActivity: { useMutation: mutation },
        create: { useMutation: mutation },
        searchCustomers: { useQuery: () => ({ ...query({ customers: [] }), isFetching: false, isError: false }) },
        updateCollaborators: { useMutation: mutation },
        registerActivity: { useMutation: mutation },
        uploadAttachment: { useMutation: mutation },
      },
      delivery: {
        updateStage: { useMutation: mutation },
        updateOrderDetails: { useMutation: mutation },
        getByTicket: { useQuery: () => query({ order: null }) },
        menuCatalog: { useQuery: () => query({ items: [] }) },
      },
      megadesk: {
        getClientUsers: { useQuery: () => query([]) },
        searchCustomerByCompany: { fetch: async () => [] },
      },
      megadeskSettings: {
        listTicketStatuses: { useQuery: () => query(ticketState.customStatuses) },
      },
    },
  };
});

import { filterTicketsByScope, getTicketAssignees, getTicketsSidebarItems, nextTicketSort, TicketsPage } from "./Home";

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

function renderTickets(withMobileMenu = false) {
  localStorage.setItem("megadesk_theme", "light");
  return renderToStaticMarkup(
    React.createElement(ThemeProvider, { defaultTheme: "light" }, React.createElement(TicketsPage, withMobileMenu ? { onOpenMobileMenu: () => undefined } : undefined)),
  );
}

beforeEach(() => {
  const local = createStorage();
  const session = createStorage();
  Object.assign(globalThis, {
    localStorage: local,
    sessionStorage: session,
    window: {
      location: { search: "", hash: "", href: "http://localhost/", origin: "http://localhost", pathname: "/" },
      localStorage: local,
      sessionStorage: session,
    },
  });
  ticketState.tickets = [];
  ticketState.statusCounts = { total: 0, open: 0, in_progress: 0, waiting: 0, closed: 0, byStageLabel: {} };
  ticketState.customStatuses = [];
});

describe("Chamados visual workspace", () => {
  it("keeps attachment cards out of the history header and leaves attachments in the timeline", () => {
    const source = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");

    expect(source).not.toContain('data-testid="ticket-attachments-list"');
    expect(source).not.toContain("TicketAttachmentsPanel");
    expect(source).not.toContain("Remover do chamado");
    expect(source).toContain("<TimelineActivity activities={selectedChamado.activities} chamadoId={selectedChamado.id} />");
  });

  it("keeps the frozen light cards and pagination while rendering the premium ticket list", () => {
    ticketState.tickets = [{
      id: "ticket-1",
      number: 42,
      customerName: "Cliente Exemplo",
      company: "Empresa Exemplo",
      title: "Solicitação de suporte",
      assignedTo: "Cristiano Costa",
      assignedToUserId: "user-cristiano",
      collaborators: [
        { userId: "user-1", userName: "Ana Operadora" },
        { userId: "user-2", userName: "Marcelo Moura" },
      ],
      priority: "alta",
      status: "open",
      createdAt: "2026-09-12T10:00:00.000Z",
    }];
    ticketState.statusCounts = { total: 17, open: 8, in_progress: 4, waiting: 3, closed: 2 };

    const markup = renderTickets();

    expect(markup).not.toContain("Chamados:</label>");
    expect(markup).toContain('data-testid="ticket-scope-control"');
    expect(markup).toContain('aria-label="Escopo dos tickets"');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain("Todos");
    expect(markup).toContain("Meus");
    expect(markup).toContain("Novo Ticket");
    expect(markup).toContain("Cliente Exemplo");
    expect(markup).toContain("Solicitação de suporte");
    expect(markup).toContain("Abertos");
    expect(markup).toContain(">17</p>");
    expect(markup).toContain(">8</p>");
    expect(markup).toContain(">4</p>");
    expect(markup).toContain(">3</p>");
    expect(markup).toContain(">2</p>");
    expect(markup).toContain("from-slate-50 to-slate-100");
    expect(markup).toContain("from-blue-50 to-blue-100");
    expect(markup).toContain("from-amber-50 to-amber-100");
    expect(markup).toContain("from-orange-50 to-orange-100");
    expect(markup).toContain("from-emerald-50 to-emerald-100");
    expect(markup).toContain("hover:scale-102 hover:-translate-y-1");
    expect(markup).toContain("group-hover:scale-110");
    expect(markup).toContain("dark:from-slate-900/95");
    expect(markup).toContain("h-11 rounded-[10px] border-slate-200 bg-white pl-10");
    expect(markup).toContain("h-11 rounded-[10px] bg-blue-600 px-4");
    expect(markup).toContain('overflow-hidden rounded-[14px] border border-slate-200/80 bg-white');
    expect(markup).toContain('class="w-full min-w-[1080px] table-fixed"');
    expect(markup).toContain('border-b border-slate-200/80 bg-slate-50/70');
    expect(markup).toContain("Nome e cliente");
    expect(markup).toContain("Prioridade");
    expect(markup).toContain("h-8 w-8 shrink-0");
    expect(markup).toContain(">CE</span>");
    expect(markup).toContain(">CC</span>");
    expect(markup).toContain(">AO</span>");
    expect(markup).toContain("Cristiano Costa +2");
    expect(markup).toContain("07:00");
    expect(markup).toContain("Alta");
    expect(markup).toContain("hover:bg-slate-50/70");
    expect(markup).toContain("border-blue-200/80 bg-blue-50 text-blue-700");
    expect(markup).toContain('data-testid="tickets-premium-pagination"');
    expect(markup).toContain('aria-sort="descending"');
    expect(markup).toContain('aria-label="Ordenar por ID"');
  });

  it("keeps Todos and Meus tied only to canonical primary and collaborator IDs", () => {
    const tickets = [
      { id: "created", assignedTo: "Marcelo Moura", assignedToUserId: "user-1", collaborators: [] },
      { id: "transferred", assignedTo: "Marcelo Moura", assignedToUserId: "user-2", collaborators: [] },
      { id: "collaborative", assignedTo: "Ana Operadora", collaborators: [{ userId: "user-1", userName: "Marcelo Moura" }] },
      { id: "same-display-name", assignedTo: "Marcelo Moura", assignedToUserId: "user-3", collaborators: [] },
    ];

    expect(filterTicketsByScope(tickets, "all", "user-1").map(ticket => ticket.id))
      .toEqual(["created", "transferred", "collaborative", "same-display-name"]);
    expect(filterTicketsByScope(tickets, "mine", "user-1").map(ticket => ticket.id))
      .toEqual(["created", "collaborative"]);
    expect(filterTicketsByScope(tickets, "mine", "user-2").map(ticket => ticket.id))
      .toEqual(["transferred"]);
  });

  it("uses predictable initial direction and reverses each ticket table sort", () => {
    expect(nextTicketSort({ key: "createdAt", direction: "desc" }, "customer"))
      .toEqual({ key: "customer", direction: "asc" });
    expect(nextTicketSort({ key: "customer", direction: "asc" }, "customer"))
      .toEqual({ key: "customer", direction: "desc" });
    expect(nextTicketSort({ key: "customer", direction: "desc" }, "priority"))
      .toEqual({ key: "priority", direction: "desc" });
    for (const key of ["number", "createdAt", "customer", "title", "assignee", "priority", "status"] as const) {
      const initial = nextTicketSort({ key: "createdAt", direction: "desc" }, key);
      expect(nextTicketSort(initial, key).direction).not.toBe(initial.direction);
    }
  });

  it("renders the current primary attendant and compacts additional canonical collaborators", () => {
    expect(getTicketAssignees({ assignedTo: "Ana Operadora", assignedToUserId: "user-ana", collaborators: [] }))
      .toEqual([{ userId: "user-ana", userName: "Ana Operadora" }]);
    expect(getTicketAssignees({ assignedTo: "Cristiano Costa", collaborators: [] }))
      .toEqual([{ userId: "", userName: "Cristiano Costa" }]);
    expect(getTicketAssignees({
      assignedTo: "Marcelo Moura",
      collaborators: [
        { userId: "user-2", userName: "Cristiano Costa" },
        { userId: "user-3", userName: "Ana Operadora" },
      ],
    }).map(assignee => assignee.userName)).toEqual(["Marcelo Moura", "Cristiano Costa", "Ana Operadora"]);
  });

  it("keeps the original empty state in the light table", () => {
    const markup = renderTickets();

    expect(markup).toContain("Nenhum ticket encontrado");
    expect(markup).toContain('colSpan="7"');
    expect(markup).toContain("px-5 py-10 text-center text-sm text-slate-500");
    expect(markup).not.toContain("Ajuste os filtros ou crie um novo chamado para começar.");
  });

  it("keeps the menu action local to the mobile Tickets header instead of mounting the shared topbar", () => {
    const markup = renderTickets(true);

    expect(markup).toContain('aria-label="Abrir menu principal"');
    expect(markup).toContain("lg:hidden");
    expect(markup).not.toContain('data-testid="module-topbar-shell"');
  });

  it("keeps the MegaDesk user-facing navigation label strictly as Tickets and duplicates routes cleanly when both modes are enabled", () => {
    const source = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");

    expect(source).toContain('{ id: "tickets" as RouteId, label: "Tickets", icon: ClipboardList }');
    expect(source).toContain('{ id: "tickets-restaurant" as RouteId, label: "Tickets", icon: ClipboardList }');
    expect(source).not.toContain('label: "Tickets - Restaurante"');

    // Apenas chamados -> 1 item "Tickets" (/tickets, standard)
    expect(getTicketsSidebarItems(["atendimento", "chamados"])).toEqual([
      { id: "tickets", label: "Tickets", path: "/tickets", ticketMode: "standard" },
    ]);

    // Apenas chamados_restaurante -> 1 item "Tickets" (/tickets-restaurante, restaurant)
    expect(getTicketsSidebarItems(["atendimento", "chamados_restaurante"])).toEqual([
      { id: "tickets-restaurant", label: "Tickets", path: "/tickets-restaurante", ticketMode: "restaurant" },
    ]);

    // Ambos habilitados -> 2 itens distintos com label "Tickets" apontando para rotas/modos independentes
    expect(getTicketsSidebarItems(["atendimento", "chamados", "chamados_restaurante"])).toEqual([
      { id: "tickets", label: "Tickets", path: "/tickets", ticketMode: "standard" },
      { id: "tickets-restaurant", label: "Tickets", path: "/tickets-restaurante", ticketMode: "restaurant" },
    ]);
  });

  it("isolates standard and restaurant status cards completely without mixing all 10 cards", () => {
    ticketState.customStatuses = [
      { statusId: "st-1", name: "Novo Pedido", color: "#3b82f6", order: 1 },
      { statusId: "st-2", name: "Em Preparo", color: "#f59e0b", order: 2 },
      { statusId: "st-3", name: "Pronto p/ Motoboy", color: "#8b5cf6", order: 3 },
      { statusId: "st-4", name: "Em Rota com Motoboy", color: "#0ea5e9", order: 4 },
      { statusId: "st-5", name: "Entregue", color: "#10b981", order: 5 },
    ];
    ticketState.statusCounts = {
      total: 2,
      open: 0,
      in_progress: 0,
      waiting: 0,
      closed: 2,
      byStageLabel: { Entregue: 2 },
    };

    localStorage.setItem("megadesk_theme", "light");
    const standardMarkup = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { defaultTheme: "light" },
        React.createElement(TicketsPage, { ticketMode: "standard", enabledModules: ["atendimento", "chamados", "chamados_restaurante"] }),
      ),
    );
    expect(standardMarkup).toContain("Total");
    expect(standardMarkup).toContain("Abertos");
    expect(standardMarkup).toContain("Fechados");
    expect(standardMarkup).not.toContain("Novo Pedido");
    expect(standardMarkup).not.toContain("Em Preparo");
    expect(standardMarkup).not.toContain("Pronto p/ Motoboy");
    expect(standardMarkup).not.toContain("Em Rota com Motoboy");
    expect(standardMarkup).not.toContain("Entregue");

    const restaurantMarkup = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { defaultTheme: "light" },
        React.createElement(TicketsPage, { ticketMode: "restaurant", enabledModules: ["atendimento", "chamados", "chamados_restaurante"] }),
      ),
    );
    expect(restaurantMarkup).toContain("Total");
    expect(restaurantMarkup).toContain("Novo Pedido");
    expect(restaurantMarkup).toContain("Em Preparo");
    expect(restaurantMarkup).toContain("Pronto p/ Motoboy");
    expect(restaurantMarkup).toContain("Em Rota com Motoboy");
    expect(restaurantMarkup).toContain("Entregue");
    expect(restaurantMarkup).not.toContain(">Abertos</p>");
    expect(restaurantMarkup).not.toContain(">Em Progresso</p>");
    expect(restaurantMarkup).not.toContain(">Aguardando</p>");
    expect(restaurantMarkup).not.toContain(">Fechados</p>");
  });

  it("exclui Entregue do contador do card TOTAL no nicho Restaurante preservando a contagem de Entregue", () => {
    ticketState.customStatuses = [
      { statusId: "st-1", name: "Novo Pedido", color: "#3b82f6", order: 1 },
      { statusId: "st-2", name: "Em Preparo", color: "#f59e0b", order: 2 },
      { statusId: "st-3", name: "Pronto p/ Motoboy", color: "#8b5cf6", order: 3 },
      { statusId: "st-4", name: "Em Rota com Motoboy", color: "#0ea5e9", order: 4 },
      { statusId: "st-5", name: "Entregue", color: "#10b981", order: 5 },
    ];
    ticketState.statusCounts = {
      total: 8,
      open: 1,
      in_progress: 1,
      waiting: 0,
      closed: 6,
      byStageLabel: {
        "Novo Pedido": 1,
        "Em Preparo": 1,
        "Pronto p/ Motoboy": 0,
        "Em Rota com Motoboy": 0,
        Entregue: 6,
      },
    };

    localStorage.setItem("megadesk_theme", "light");
    const restaurantMarkup = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { defaultTheme: "light" },
        React.createElement(TicketsPage, { ticketMode: "restaurant", enabledModules: ["atendimento", "chamados_restaurante"] }),
      ),
    );

    const totalCardStart = restaurantMarkup.indexOf('data-testid="ticket-status-card-total"');
    const totalCardEnd = restaurantMarkup.indexOf("</button>", totalCardStart);
    const totalCardHtml = restaurantMarkup.slice(totalCardStart, totalCardEnd);
    expect(totalCardHtml).toContain(">2</p>");
    expect(totalCardHtml).not.toContain(">8</p>");

    const entregueCardStart = restaurantMarkup.indexOf('data-testid="ticket-status-card-stage:Entregue"');
    const entregueCardEnd = restaurantMarkup.indexOf("</button>", entregueCardStart);
    const entregueCardHtml = restaurantMarkup.slice(entregueCardStart, entregueCardEnd);
    expect(entregueCardHtml).toContain(">6</p>");
  });

});
