import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeOrderState, LIVE_REFRESH_SECONDS } from "@/lib/tracking-orders";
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
});
