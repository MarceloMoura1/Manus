import type { Express, Request, Response } from "express";
import { resolveOperationalSessionReadOnly } from "../../../_core/megadesk-session";
import {
  campaignPreviewRequestSchema,
  campaignUpsertSchema,
} from "./contracts";
import {
  createCampaign,
  getCampaignDetail,
  listCampaignFilterOptions,
  listCampaigns,
  pauseCampaign,
  previewCampaignAudience,
  resumeCampaign,
  updateCampaign,
} from "./service";

async function requireTenantSession(req: Request, res: Response) {
  const session = await resolveOperationalSessionReadOnly(req);
  if (!session || !session.tenantId) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Sessão inválida ou não autenticada.",
    });
    return null;
  }
  return session;
}

export function registerCampaignRoutes(app: Express): void {
  // Opções dinâmicas de filtros do tenant (estágios do funil, produtos ativos, status)
  app.get("/api/campaigns/options", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;
      const options = await listCampaignFilterOptions(session.tenantId);
      return res.status(200).json(options);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em GET /api/campaigns/options:", error?.message || error);
      return res.status(500).json({
        error: "INTERNAL_ERROR",
        message: "Falha ao carregar opções de filtro para campanhas.",
      });
    }
  });

  // Prévia instantânea do público (contadores + amostra paginada)
  app.post("/api/campaigns/preview", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;

      const parsed = campaignPreviewRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Filtro de campanha inválido.",
          issues: parsed.error.issues,
        });
      }

      const preview = await previewCampaignAudience(session.tenantId, parsed.data);
      return res.status(200).json(preview);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em POST /api/campaigns/preview:", error?.message || error);
      return res.status(500).json({
        error: "INTERNAL_ERROR",
        message: "Falha ao calcular prévia de público da campanha.",
      });
    }
  });

  // Listar campanhas do tenant com status e métricas
  app.get("/api/campaigns", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;
      const items = await listCampaigns(session.tenantId);
      return res.status(200).json({ items });
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em GET /api/campaigns:", error?.message || error);
      return res.status(500).json({
        error: "INTERNAL_ERROR",
        message: "Falha ao listar campanhas.",
      });
    }
  });

  // Detalhe de uma campanha + log de destinatários
  app.get("/api/campaigns/:id", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;
      const detail = await getCampaignDetail(session.tenantId, String(req.params.id || ""));
      if (!detail) {
        return res.status(404).json({
          error: "NOT_FOUND",
          message: "Campanha não encontrada.",
        });
      }
      return res.status(200).json(detail);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em GET /api/campaigns/:id:", error?.message || error);
      return res.status(500).json({
        error: "INTERNAL_ERROR",
        message: "Falha ao carregar detalhes da campanha.",
      });
    }
  });

  // Criar rascunho ou iniciar/agendar campanha
  app.post("/api/campaigns", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;

      const parsed = campaignUpsertSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Dados inválidos para criação da campanha.",
          issues: parsed.error.issues,
        });
      }

      const actor = session.userEmail || session.userId || "operator";
      const created = await createCampaign(session.tenantId, actor, parsed.data);
      return res.status(201).json(created);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em POST /api/campaigns:", error?.message || error);
      return res.status(400).json({
        error: "BAD_REQUEST",
        message: error?.message || "Falha ao criar campanha.",
      });
    }
  });

  // Editar campanha existente (rascunho, agendada ou pausada)
  app.put("/api/campaigns/:id", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;

      const parsed = campaignUpsertSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Dados inválidos para edição da campanha.",
          issues: parsed.error.issues,
        });
      }

      const actor = session.userEmail || session.userId || "operator";
      const updated = await updateCampaign(
        session.tenantId,
        String(req.params.id || ""),
        actor,
        parsed.data
      );
      if (!updated) {
        return res.status(404).json({
          error: "NOT_FOUND",
          message: "Campanha não encontrada.",
        });
      }
      return res.status(200).json(updated);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em PUT /api/campaigns/:id:", error?.message || error);
      return res.status(400).json({
        error: "BAD_REQUEST",
        message: error?.message || "Falha ao atualizar campanha.",
      });
    }
  });

  // Pausar disparo com segurança
  app.post("/api/campaigns/:id/pause", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;
      const actor = session.userEmail || session.userId || "operator";
      const paused = await pauseCampaign(session.tenantId, String(req.params.id || ""), actor);
      if (!paused) {
        return res.status(404).json({
          error: "NOT_FOUND",
          message: "Campanha não encontrada.",
        });
      }
      return res.status(200).json(paused);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em POST /api/campaigns/:id/pause:", error?.message || error);
      return res.status(400).json({
        error: "BAD_REQUEST",
        message: error?.message || "Não foi possível pausar a campanha.",
      });
    }
  });

  // Retomar disparo com segurança dentro da janela comercial
  app.post("/api/campaigns/:id/resume", async (req: Request, res: Response) => {
    try {
      const session = await requireTenantSession(req, res);
      if (!session) return;
      const actor = session.userEmail || session.userId || "operator";
      const resumed = await resumeCampaign(session.tenantId, String(req.params.id || ""), actor);
      if (!resumed) {
        return res.status(404).json({
          error: "NOT_FOUND",
          message: "Campanha não encontrada.",
        });
      }
      return res.status(200).json(resumed);
    } catch (error: any) {
      console.error("[CampaignsAPI] Erro em POST /api/campaigns/:id/resume:", error?.message || error);
      return res.status(400).json({
        error: "BAD_REQUEST",
        message: error?.message || "Não foi possível retomar a campanha.",
      });
    }
  });
}

