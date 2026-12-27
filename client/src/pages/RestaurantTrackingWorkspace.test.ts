import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeOrderState, LIVE_REFRESH_SECONDS } from "@/lib/tracking-orders";
import {
  RESTAURANT_PAYMENT_OPTIONS,
  buildRestaurantOrderTitle,
  formatCustomerDeliveryAddress,
  formatRestaurantOrderDisplayTitle,
  formatTicketStatusBadgeLabel,
  resolveTicketCompanySubtitle,
} from "@/components/DeliveryMenuItemsPicker";
import { getShellWorkspaceLayout } from "./Home";

describe("Torre de Controle & Rastreamento (layout lista esquerda + mapa direita + GPS em tempo real)", () => {
  it("remove a topbar padrão residual no topo para a página de Rastreamento do Restaurante", () => {
    expect(getShellWorkspaceLayout("tracking", { restaurantTracking: true })).toEqual({
      moduleTopbar: "mobile-only",
      mainContentClassName: "overflow-auto p-0",
      settingsPageLayout: "standalone",
    });
    expect(getShellWorkspaceLayout("tracking", { restaurantTracking: false }).moduleTopbar).toBe("standard");
  });

  it("classifica corretamente o estado de cada pedido na lista do motoboy", () => {
    expect(describeOrderState({ deliveryStatus: "in_route", acceptedAt: "2026-12-24T12:00:00Z" }).label).toBe("Em rota");
    expect(describeOrderState({ deliveryStatus: "assigned", acceptedAt: "2026-12-24T12:00:00Z" }).label).toBe("Aceito");
    expect(describeOrderState({ deliveryStatus: "assigned", acceptedAt: null }).label).toBe("Aguardando aceite");
    expect(LIVE_REFRESH_SECONDS).toBe(4);
  });

  it("posiciona a lista de motoboys e pedidos à esquerda e o mapa interativo à direita com sync Socket.IO em tempo real", () => {
    const trackingSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/RestaurantTrackingWorkspace.tsx"),
      "utf8"
    );

    const leftIdx = trackingSource.indexOf('data-testid="tracking-left-panel"');
    const mapIdx = trackingSource.indexOf('data-testid="tracking-map-panel"');
    expect(leftIdx).toBeGreaterThan(-1);
    expect(mapIdx).toBeGreaterThan(leftIdx);

    // Tempo real via Socket.IO conectado no socketOrigin com credenciais
    expect(trackingSource).toContain("io(socketOrigin(), {");
    expect(trackingSource).toContain("withCredentials: true");
    expect(trackingSource).toContain('socket.on("delivery:location"');
    expect(trackingSource).toContain('socket.on("delivery:updated"');
    expect(trackingSource).toContain("map.invalidateSize()");
    expect(trackingSource).toContain("mb.orders ?? []");
  });

  it("ativa GPS imediatamente ao aceitar corrida e sincroniza novos tickets via Socket.IO no portal do motoboy", () => {
    const motoboySource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/MotoboyWorkspace.tsx"),
      "utf8"
    );

    expect(motoboySource).toContain("const shouldShareGps = orders.length > 0;");
    expect(motoboySource).toContain("io(socketOrigin(), {");
    expect(motoboySource).toContain('socket.on("delivery:updated"');

    // Botão ACEITAR CORRIDA captura e transmite leitura GPS imediata dentro do gesto do usuário
    const acceptIdx = motoboySource.indexOf('data-testid={`motoboy-accept-order-${order.ticketId}`}');
    expect(acceptIdx).toBeGreaterThan(-1);
    const acceptBlock = motoboySource.slice(acceptIdx, acceptIdx + 1400);
    expect(acceptBlock).toContain("navigator.geolocation.getCurrentPosition(");
    expect(acceptBlock).toContain("sendGpsReadingRef.current(pos, order.id)");
    expect(acceptBlock).toContain("acceptOrderMutation.mutate({ ticketId: order.ticketId })");
  });

  it("gera título interno só com itens para pedidos do Restaurante e renderiza modal Novo Pedido horizontal sem campo Título e com modo escuro", () => {
    expect(
      buildRestaurantOrderTitle("João Silva", [
        { productPublicId: "p1", name: "X-Burger", quantity: 2, unitPrice: 30 },
        { productPublicId: "p2", name: "Coca-Cola", quantity: 1, unitPrice: 8 },
      ])
    ).toBe("2x X-Burger + 1x Coca-Cola");
    expect(
      buildRestaurantOrderTitle("FaYers Company", [
        { productPublicId: "p3", name: "BoxTruss", quantity: 2, unitPrice: 150 },
      ])
    ).toBe("2x BoxTruss");
    expect(buildRestaurantOrderTitle("Maria", [])).toBe("Itens a definir");
    expect(buildRestaurantOrderTitle("", [])).toBe("Itens a definir");

    // Formatação de pedidos legados na coluna Pedido (sem empresa e sem palavra "Pedido")
    expect(
      formatRestaurantOrderDisplayTitle("Pedido — FaYers Company (2x BoxTruss)", null)
    ).toBe("2x BoxTruss");
    expect(
      formatRestaurantOrderDisplayTitle("Pedido — João Silva (2x X-Burger, 1x Coca-Cola)", null)
    ).toBe("2x X-Burger + 1x Coca-Cola");
    expect(
      formatRestaurantOrderDisplayTitle("Pedido — Pizza Calabresa + Coca 2L", null)
    ).toBe("Pizza Calabresa + Coca 2L");
    expect(
      formatRestaurantOrderDisplayTitle("Pedido cliente", "2x BoxTruss (R$ 300,00)")
    ).toBe("2x BoxTruss");

    // Deduplicação de nome em Pessoa Física na coluna "Nome e cliente"
    expect(resolveTicketCompanySubtitle("Luiz", "Luiz")).toBeNull();
    expect(resolveTicketCompanySubtitle(" luiz ", "LUIZ")).toBeNull();
    expect(resolveTicketCompanySubtitle("Marcelo Moura", "FaYers Company")).toBe("FaYers Company");
    expect(resolveTicketCompanySubtitle("Ana", "")).toBeNull();

    // Badge "Em Rota com Motoboy" compacto em linha única com tooltip completo
    expect(formatTicketStatusBadgeLabel("Em Rota com Motoboy")).toEqual({
      text: "Em Rota",
      fullTitle: "Em Rota com Motoboy",
    });
    expect(formatTicketStatusBadgeLabel("Em Preparo")).toEqual({
      text: "Em Preparo",
      fullTitle: "Em Preparo",
    });

    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain("buildRestaurantOrderTitle(selectedCrmCustomer?.name || customerSearch, newDeliveryItems)");
    expect(homeSource).toContain("{ key: 'title', label: isRestaurantNiche ? 'Pedido' : 'Título' }");
    expect(homeSource).toContain("resolveTicketCompanySubtitle(chamado.customerName, chamado.company)");
    expect(homeSource).toContain("formatRestaurantOrderDisplayTitle(chamado.title, chamado.deliveryItemsSummary)");
    expect(homeSource).toContain("formatTicketStatusBadgeLabel(disp.label)");
    expect(homeSource).toContain("whitespace-nowrap rounded-full border px-2.5 py-0.5");
    expect(homeSource).toContain("bg-[#020617]");
    expect(homeSource).toContain("rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900");
    expect(homeSource).toContain("transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg");
    expect(homeSource).toContain("utils.delivery.getByTicket.invalidate({ ticketId: selectedChamado.id })");

    const modalStart = homeSource.indexOf('data-testid={isRestaurantNiche ? "restaurant-new-order-modal"');
    expect(modalStart).toBeGreaterThan(-1);
    const branchSplit = homeSource.indexOf("            ) : (\r\n              <div className=\"space-y-4\">", modalStart);
    const branchSplitLf = homeSource.indexOf("            ) : (\n              <div className=\"space-y-4\">", modalStart);
    const splitIdx = branchSplit > -1 ? branchSplit : branchSplitLf;
    expect(splitIdx).toBeGreaterThan(modalStart);

    const restaurantBranch = homeSource.slice(modalStart, splitIdx);
    // Horizontal 2 colunas + modo escuro + sem campo Título
    expect(restaurantBranch).toContain("sm:max-w-4xl lg:max-w-5xl");
    expect(restaurantBranch).toContain("dark:bg-slate-900");
    expect(restaurantBranch).toContain("dark:bg-slate-950");
    expect(restaurantBranch).toContain("lg:grid-cols-12");
    expect(restaurantBranch).toContain("lg:col-span-5");
    expect(restaurantBranch).toContain("lg:col-span-7");
    expect(restaurantBranch).not.toContain(">Título<");
    expect(restaurantBranch).not.toContain("newChamadoForm.title");
  });

  it("redesenha DeliveryTicketCard e DeliveryMenuItemsPicker com suporte completo ao modo escuro e stepper de etapas", () => {
    const cardSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/DeliveryTicketCard.tsx"),
      "utf8"
    );
    expect(cardSource).toContain('data-testid="delivery-stage-stepper"');
    expect(cardSource).toContain('data-testid="confirm-order-to-kitchen-btn"');
    expect(cardSource).toContain('data-testid="cancel-delivery-order-btn"');
    expect(cardSource).toContain("trpc.delivery.confirmOrderToKitchen.useMutation");
    expect(cardSource).toContain("Aceitar e Enviar p/ Cozinha");
    expect(cardSource).toContain("dark:bg-slate-900");
    expect(cardSource).toContain("dark:bg-slate-950");
    expect(cardSource).toContain("dark:border-slate-800");
    expect(cardSource).toContain("dark:text-slate-100");
    expect(cardSource).toContain("assignMutation.mutate(");
    expect(cardSource).toContain("syncAllTicketQueries");
    expect(cardSource).toContain("utils.chamados.list.invalidate()");
    expect(cardSource).toContain("utils.chamados.getDetail.invalidate({ chamadoId: ticketId })");
    expect(cardSource).toContain("utils.chamados.getStatusCounts.invalidate()");
    expect(cardSource).not.toContain('data-testid="kitchen-observations-banner"');
    expect(cardSource).not.toContain("Observações para a Cozinha");
    expect(cardSource).toContain('data-testid="delivery-order-observation"');
    expect(cardSource).toContain("Obs:");
    expect(cardSource).toContain('data-testid="delivery-stage-confirm-modal"');
    expect(cardSource).toContain("Tem certeza que deseja mudar o status de");

    const homeSourceForTicket = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSourceForTicket).toContain('data-testid="ticket-customer-view-profile"');
    expect(homeSourceForTicket).toContain("Ver perfil");
    expect(homeSourceForTicket).toContain('data-testid="ticket-status-confirm-modal"');
    expect(homeSourceForTicket).toContain('observations={selectedChamado.observations || ""}');
    expect(homeSourceForTicket).toContain("{!isRestaurantNiche && (");
    expect(homeSourceForTicket).toContain("requestRestaurantStageChange(value)");
    expect(homeSourceForTicket).toContain('data-testid="ticket-collaborators-modal"');
    expect(homeSourceForTicket).toContain('data-testid="ticket-forward-modal"');
    expect(homeSourceForTicket).toContain("updateDeliveryOrderDetailsMutation.mutateAsync");
    expect(homeSourceForTicket).toContain("dark:file:bg-emerald-950/60 dark:file:text-emerald-300");

    const pickerSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/DeliveryMenuItemsPicker.tsx"),
      "utf8"
    );
    expect(pickerSource).toContain("dark:bg-slate-950");
    expect(pickerSource).toContain("dark:border-slate-800");
    expect(pickerSource).toContain("dark:text-slate-100");
    expect(pickerSource).toContain('data-testid="delivery-pickup-fee-badge"');
    expect(pickerSource).toContain("R$ 0,00");
    expect(pickerSource).not.toContain("R$ 0,00 (Pessoalmente)");

    // Pagamento em lista pronta para restaurante + cadastro rápido + entrega Pessoalmente no modal Novo Pedido
    expect(RESTAURANT_PAYMENT_OPTIONS).toEqual([
      "Pix",
      "Dinheiro",
      "Crédito",
      "Débito",
      "Vale Refeição / Alimentação",
      "Outro",
    ]);

    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain('data-testid="quick-customer-open-btn"');
    expect(homeSource).toContain('data-testid="quick-customer-form"');
    expect(homeSource).toContain('data-testid="quick-customer-name"');
    expect(homeSource).toContain('data-testid="quick-customer-phone"');
    expect(homeSource).toContain('data-testid="quick-customer-save-btn"');
    expect(homeSource).toContain("trpc.crm.create.useMutation()");
    expect(homeSource).toContain("handleSelectCustomer(createdCustomer)");
    expect(homeSource).toContain('data-testid="new-order-delivery-type"');
    expect(homeSource).toContain('Pessoalmente (Retirada / Balcão)</SelectItem>');
    expect(homeSource).toContain('cursor-pointer transition-colors duration-150 hover:border-slate-400');
    expect(homeSource).toContain('data-testid="new-order-pickup-notice"');
    expect(homeSource).toContain("Retirada no balcão · sem taxa e sem endereço");
    expect(homeSource).toContain("pickupMode={isPickupOrder}");
    expect(homeSource).toContain("deliveryFee={isPickupOrder ? '0' : newDeliveryForm.deliveryFee}");
    expect(homeSource).toContain("...(nextType === 'pessoalmente' ? { deliveryFee: '0' } : {})");
    expect(homeSource).toContain('data-testid="new-order-payment-method"');
    expect(homeSource).toContain("RESTAURANT_PAYMENT_OPTIONS.map");

    // Autopreenchimento de endereço ao selecionar cliente cadastrado
    expect(
      formatCustomerDeliveryAddress({
        address: "Rua XV de Novembro, 100",
        city: "Curitiba",
        state: "PR",
      })
    ).toBe("Rua XV de Novembro, 100 - Curitiba/PR");
    expect(formatCustomerDeliveryAddress({ address: "Av. Brasil, 50", city: "", state: "" })).toBe(
      "Av. Brasil, 50"
    );
    expect(formatCustomerDeliveryAddress({ address: "", city: "", state: "" })).toBe("");
    expect(homeSource).toContain("const autoAddress = formatCustomerDeliveryAddress(customer);");
    expect(homeSource).toContain("deliveryAddress: autoAddress,");

    const routersChamadosSource = readFileSync(
      path.resolve(process.cwd(), "server/routers-chamados.ts"),
      "utf8"
    );
    expect(routersChamadosSource).toContain('address: client.address || ""');
  });

  it("expõe a aba Pedidos feitos na ficha do cliente exclusivamente para o nicho Restaurante com modo escuro e resumo p/ Campanhas", () => {
    const clientesSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/ClientesPage.tsx"),
      "utf8"
    );
    expect(clientesSource).toContain('{ id: "pedidos", label: "Pedidos feitos"');
    expect(clientesSource).toContain('(isRestaurantNiche || tab.id !== "pedidos")');
    expect(clientesSource).toContain('data-testid="client-restaurant-orders-tab"');
    expect(clientesSource).toContain('data-testid="client-restaurant-orders-summary"');
    expect(clientesSource).toContain("trpc.delivery.customerOrders.useQuery");
    expect(clientesSource).toContain("Itens preferidos (base p/ campanhas)");
    expect(clientesSource).toContain("dark:bg-slate-900");
  });
});
