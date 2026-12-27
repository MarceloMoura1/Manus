import type { Express, Request, Response } from "express";
import { getPool } from "../../../db";
import {
  resolveOperationalSessionReadOnly,
  type OperationalIdentity,
} from "../../../_core/megadesk-session";
import {
  isModuleEnabled,
  resolveEffectiveUserModules,
  resolveTenantEnabledModules,
} from "../../../../shared/tenant-modules";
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

export type CampaignAccessChecker = (session: OperationalIdentity) => Promise<boolean>;

export async function defaultCampaignAccessChecker(
  session: OperationalIdentity
): Promise<boolean> {
  try {
    const pool = getPool();
    const [rows] = (await pool.execute(
      `SELECT niche_profile, enabled_modules FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1`,
      [session.tenantId]
    )) as any[];
    const client = rows?.[0];
    if (!client) return false;
    const companyModules = resolveTenantEnabledModules(
      client.niche_profile,
      client.enabled_modules
    );
    if (!isModuleEnabled(companyModules, "crm.campanhas")) {
      return false;
    }
    const effective = resolveEffectiveUserModules(companyModules, session.permissions);
    return isModuleEnabled(effective, "crm.campanhas");
  } catch (err: any) {
    console.error("[CampaignsAPI] Erro ao validar permissão crm.campanhas:", err?.message || err);
    return false;
  }
}

export interface CampaignRouteDeps {
  sessionResolver?: typeof resolveOperationalSessionReadOnly;
  accessChecker?: CampaignAccessChecker;
  listOptions?: typeof listCampaignFilterOptions;
  previewAudience?: typeof previewCampaignAudience;
  list?: typeof listCampaigns;
  getDetail?: typeof getCampaignDetail;
  create?: typeof createCampaign;
  update?: typeof updateCampaign;
  pause?: typeof pauseCampaign;
  resume?: typeof resumeCampaign;
}

export function registerCampaignRoutes(app: Express, deps: CampaignRouteDeps = {}): void {
  const sessionResolver = deps.sessionResolver ?? resolveOperationalSessionReadOnly;
  const accessChecker = deps.accessChecker ?? defaultCampaignAccessChecker;
  const listOptionsFn = deps.listOptions ?? listCampaignFilterOptions;
  const previewFn = deps.previewAudience ?? previewCampaignAudience;
  const listFn = deps.list ?? listCampaigns;
  const detailFn = deps.getDetail ?? getCampaignDetail;
  const createFn = deps.create ?? createCampaign;
  const updateFn = deps.update ?? updateCampaign;
  const pauseFn = deps.pause ?? pauseCampaign;
  const resumeFn = deps.resume ?? resumeCampaign;

  async function requireAuthorizedSession(
    req: Request,
    res: Response
  ): Promise<OperationalIdentity | null> {
    const session = await sessionResolver(req);
    if (!session || !session.tenantId) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Sessão inválida ou não autenticada.",
      });
      return null;
    }
    const allowed = await accessChecker(session);
    if (!allowed) {
      res.status(403).json({
        error: "FORBIDDEN",
        message: "Módulo Campanhas não está liberado para sua empresa ou usuário.",
      });
      return null;
    }
    return session;
  }

  // Opções dinâmicas de filtros do tenant (estágios do funil, produtos ativos, status)
  app.get("/api/campaigns/options", async (req: Request, res: Response) => {
    try {
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;
      const options = await listOptionsFn(session.tenantId);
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
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;

      const parsed = campaignPreviewRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Filtro de campanha inválido.",
          issues: parsed.error.issues,
        });
      }

      const preview = await previewFn(session.tenantId, parsed.data);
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
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;
      const items = await listFn(session.tenantId);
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
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;
      const detail = await detailFn(session.tenantId, String(req.params.id || ""));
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
      const session = await requireAuthorizedSession(req, res);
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
      const created = await createFn(session.tenantId, actor, parsed.data);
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
      const session = await requireAuthorizedSession(req, res);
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
      const updated = await updateFn(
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
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;
      const actor = session.userEmail || session.userId || "operator";
      const paused = await pauseFn(session.tenantId, String(req.params.id || ""), actor);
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
      const session = await requireAuthorizedSession(req, res);
      if (!session) return;
      const actor = session.userEmail || session.userId || "operator";
      const resumed = await resumeFn(session.tenantId, String(req.params.id || ""), actor);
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

