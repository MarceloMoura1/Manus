import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { trpc } from "@/lib/trpc";
import { socketOrigin } from "@/lib/trpc-url";

export interface UseCrmLiveSyncOptions {
  invalidateOpportunities?: boolean;
  invalidateLeads?: boolean;
  invalidateClients?: boolean;
  invalidateProspectingQueue?: boolean;
}

/**
 * Conecta no Socket.IO operacional (/api/ws/whatsapp) para invalidar consultas
 * do CRM em tempo real quando houver triagem B2B, movimentações de funil ou
 * alterações de leads no backend.
 */
export function useCrmLiveSync(options: UseCrmLiveSyncOptions = {}) {
  const {
    invalidateOpportunities = true,
    invalidateLeads = true,
    invalidateClients = false,
    invalidateProspectingQueue = false,
  } = options;

  const utils = trpc.useUtils();
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const socket = io(socketOrigin(), {
      path: "/api/ws/whatsapp",
      withCredentials: true,
    });

    let refreshTimer: number | undefined;

    const triggerRefresh = (target: "all" | "opportunities" | "leads") => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        if ((target === "all" || target === "opportunities") && invalidateOpportunities) {
          void utils.crm.opportunities.list.invalidate();
          void utils.crm.opportunities.metrics.invalidate();
          void utils.crm.opportunities.radar.invalidate();
          void utils.crm.opportunities.listActivities.invalidate();
        }
        if ((target === "all" || target === "leads") && invalidateLeads) {
          void utils.crm.leads.list.invalidate();
          void utils.crm.leads.summary.invalidate();
        }
        if (invalidateClients) {
          void utils.crm.list.invalidate();
        }
        if (invalidateProspectingQueue) {
          void utils.crm.prospecting.listQueue.invalidate();
          void utils.crm.prospecting.queueStatus.invalidate();
        }
      }, 200);
    };

    const handleConnect = () => {
      setIsConnected(true);
      triggerRefresh("all");
    };

    const handleDisconnect = () => {
      setIsConnected(false);
    };

    const handlePipelineUpdated = () => triggerRefresh("opportunities");
    const handleOpportunityChanged = () => triggerRefresh("opportunities");
    const handleLeadsUpdated = () => triggerRefresh("leads");
    const handleProspectingUpdated = () => triggerRefresh("all");

    const handleVisibleOrOnline = () => {
      if (document.visibilityState === "visible") {
        triggerRefresh("all");
      }
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("crm:pipeline_updated", handlePipelineUpdated);
    socket.on("crm:opportunity.changed", handleOpportunityChanged);
    socket.on("crm:leads_updated", handleLeadsUpdated);
    socket.on("crm:prospecting_updated", handleProspectingUpdated);

    window.addEventListener("focus", handleVisibleOrOnline);
    window.addEventListener("online", handleVisibleOrOnline);
    document.addEventListener("visibilitychange", handleVisibleOrOnline);

    if (socket.connected) {
      setIsConnected(true);
    }

    return () => {
      window.clearTimeout(refreshTimer);
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("crm:pipeline_updated", handlePipelineUpdated);
      socket.off("crm:opportunity.changed", handleOpportunityChanged);
      socket.off("crm:leads_updated", handleLeadsUpdated);
      socket.off("crm:prospecting_updated", handleProspectingUpdated);
      window.removeEventListener("focus", handleVisibleOrOnline);
      window.removeEventListener("online", handleVisibleOrOnline);
      document.removeEventListener("visibilitychange", handleVisibleOrOnline);
      socket.disconnect();
    };
  }, [utils, invalidateOpportunities, invalidateLeads, invalidateClients, invalidateProspectingQueue]);

  return { isConnected };
}

