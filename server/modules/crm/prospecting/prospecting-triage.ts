import { randomUUID } from "node:crypto";
import type { Pool } from "mysql2/promise";
import { getPool } from "../../../db";
import { normalizeContactPhone } from "../../../../shared/contact-phone";
import { emitOperationalTenantEventAsync } from "../../whatsapp/socket/whatsapp.socket";
import {
  DEFAULT_PORTFOLIO_TRIGGERS,
  type B2bConversationStyle,
  type B2bResponseLength,
} from "./brasilia-greeting";
import {
  parsePortfolioFilesJson,
  type ProspectingPortfolioFileMeta,
} from "./portfolio-storage";
import {
  parseUserIdentitiesJson,
  resolveDynamicB2bSpeakerIdentity,
  type B2bUserIdentityOverride,
} from "./b2b-prompt-builder";

export const DEFAULT_B2B_HANDOFF_MESSAGE =
  "Perfeito! Já anotei as informações aqui e passei para o nosso time comercial preparar seu orçamento. Em instantes um consultor já te chama por aqui!";

export interface B2bProspectingAiProfile {
  companyPresentation: string;
  outreachObjective: string;
  toneAndRules: string;
  qualificationCriteria: string;
  handoffMessage: string;
  conversationStyle?: B2bConversationStyle;
  responseLength?: B2bResponseLength;
  autoGreeting?: boolean;
  companyPhone?: string;
  companyEmail?: string;
  companyWebsite?: string;
  companySummary?: string;
  attendantName?: string;
  attendantRole?: string;
  elevatorPitch?: string;
  productsAndServices?: string;
  whatWeDoNotDo?: string;
  serviceRegion?: string;
  faqAndObjections?: string;
  instagramOrSocial?: string;
  portfolioTriggers?: string;
  portfolioFiles?: ProspectingPortfolioFileMeta[];
  userIdentities?: B2bUserIdentityOverride[];
}

export function formatB2bHandoffMessage(
  template: string | null | undefined,
  vars?: { empresa?: string | null; contato?: string | null }
): string | null {
  const base = String(template || "").trim();
  if (!base) return null;
  const empresa = String(vars?.empresa || "").trim();
  const contato = String(vars?.contato || "").trim();
  return base
    .replace(/\{empresa\}/gi, empresa || "sua empresa")
    .replace(/\{contato\}/gi, contato || "você")
    .trim();
}

export interface B2bProspectingContext {
  isB2bProspecting: boolean;
  leadId: string | null;
  companyName: string;
  niche: string;
  cityState: string;
  initialOutreachMessage: string | null;
  speakerUserId?: string | null;
  speakerUserName?: string | null;
  aiProfile: B2bProspectingAiProfile | null;
}

function extractNicheFromTags(tagsRaw: string | null | undefined): string {
  const tokens = String(tagsRaw || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const found = tokens.find((t) => t.toLowerCase().startsWith("prospeccao:"));
  return found ? found.slice("prospeccao:".length).replace(/_/g, " ").trim() : "";
}

function replaceStageTags(
  tagsRaw: string | null | undefined,
  stageTag: string,
  extraTag?: string
): string {
  const tokens = String(tagsRaw || "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => Boolean(t) && !t.toLowerCase().startsWith("etapa:"));
  tokens.push(stageTag);
  if (extraTag && !tokens.some((t) => t.toLowerCase() === extraTag.toLowerCase())) {
    tokens.push(extraTag);
  }
  return tokens.join(", ");
}

export async function loadB2bProspectingContext(
  tenantId: string,
  conversationId: string,
  poolOverride?: Pick<Pool, "execute">
): Promise<B2bProspectingContext> {
  const pool = poolOverride ?? getPool();
  const [convRows] = (await pool.execute(
    `SELECT
       c.origin,
       c.crm_client_id AS crmClientId,
       c.phone,
       c.company,
       c.customer_name AS customerName,
       c.assigned_user_id AS assignedUserId,
       c.assigned_user_name AS assignedUserName
     FROM megadesk_domain_conversations c
     WHERE c.client_id = ? AND c.conversation_id = ?
     LIMIT 1`,
    [tenantId, conversationId]
  )) as [
    Array<{
      origin: string | null;
      crmClientId: string | null;
      phone: string | null;
      company: string | null;
      customerName: string | null;
      assignedUserId?: string | null;
      assignedUserName?: string | null;
    }>,
    unknown,
  ];

  const conv = convRows?.[0];
  if (!conv) {
    return {
      isB2bProspecting: false,
      leadId: null,
      companyName: "",
      niche: "",
      cityState: "",
      initialOutreachMessage: null,
      aiProfile: null,
    };
  }

  const phoneDigits = String(conv.phone || "").replace(/\D/g, "");
  const suffix8 = phoneDigits.slice(-8);

  // Busca lead associado por crm_client_id ou sufixo de telefone
  let leadRow:
    | {
        crmClientId: string;
        companyName: string;
        city: string;
        state: string;
        tags: string;
        origin: string;
      }
    | undefined;

  if (conv.crmClientId) {
    const [rows] = (await pool.execute(
      `SELECT crm_client_id AS crmClientId, company_name AS companyName, city, state, tags, origin
       FROM megadesk_crm_clients
       WHERE client_id = ? AND crm_client_id = ?
       LIMIT 1`,
      [tenantId, conv.crmClientId]
    )) as [Array<typeof leadRow>, unknown];
    leadRow = rows?.[0];
  } else if (suffix8) {
    const [rows] = (await pool.execute(
      `SELECT crm_client_id AS crmClientId, company_name AS companyName, city, state, tags, origin
       FROM megadesk_crm_clients
       WHERE client_id = ? AND lifecycle_state = 'active'
         AND (RIGHT(REGEXP_REPLACE(COALESCE(whatsapp, ''), '[^0-9]', ''), 8) = ?
           OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 8) = ?)
       ORDER BY updated_at DESC
       LIMIT 1`,
      [tenantId, suffix8, suffix8]
    )) as [Array<typeof leadRow>, unknown];
    leadRow = rows?.[0];
  }

  // Busca última mensagem enviada pela fila de prospecção B2B (incluindo user_id de quem prospectou)
  let queueRow:
    | {
        leadId: string;
        companyName: string;
        messageText: string;
        userId?: string | null;
      }
    | undefined;

  if (leadRow?.crmClientId) {
    const [qRows] = (await pool.execute(
      `SELECT lead_id AS leadId, company_name AS companyName, message_text AS messageText, user_id AS userId
       FROM megadesk_crm_prospecting_queue
       WHERE client_id = ? AND lead_id = ? AND status = 'sent'
       ORDER BY sent_at DESC
       LIMIT 1`,
      [tenantId, leadRow.crmClientId]
    )) as [Array<typeof queueRow>, unknown];
    queueRow = qRows?.[0];
  } else if (suffix8) {
    const [qRows] = (await pool.execute(
      `SELECT lead_id AS leadId, company_name AS companyName, message_text AS messageText, user_id AS userId
       FROM megadesk_crm_prospecting_queue
       WHERE client_id = ? AND RIGHT(phone, 8) = ? AND status = 'sent'
       ORDER BY sent_at DESC
       LIMIT 1`,
      [tenantId, suffix8]
    )) as [Array<typeof queueRow>, unknown];
    queueRow = qRows?.[0];
  }

  // Resolve centralizadamente QUEM enviou/prospectou/assumiu esta conversa (estritamente no tenantId):
  // 1) Responsável humano atribuído à conversa (assigned_user_id)
  // 2) Autor humano da última mensagem outbound enviada nesta conversa (sender_user_id em megadesk_domain_conversations_messages)
  // 3) Usuário que enfileirou/enviou a prospecção B2B (user_id em megadesk_crm_prospecting_queue)
  // 4) Operador registrado no evento created_outbound (operator_user_id em megadesk_conversation_events)
  const isHumanAssignee = (id: string | null | undefined): boolean => {
    const clean = String(id || "").trim();
    if (!clean) return false;
    const lower = clean.toLowerCase();
    return (
      lower !== "bot_system" &&
      lower !== "system" &&
      lower !== "operator" &&
      lower !== "bot" &&
      lower !== "prospeccao_b2b"
    );
  };

  let speakerUserId: string | null = isHumanAssignee(conv.assignedUserId)
    ? String(conv.assignedUserId).trim()
    : null;
  let speakerUserName: string | null = isHumanAssignee(conv.assignedUserId)
    ? String(conv.assignedUserName || "").trim() || null
    : null;
  let speakerUserEmail: string | null = null;

  // 2) Último usuário humano que enviou mensagem outbound na conversa
  if (!speakerUserId) {
    try {
      const [msgRows] = (await pool.execute(
        `SELECT sender_user_id AS senderUserId, sender_name_snapshot AS senderNameSnapshot
         FROM megadesk_domain_conversations_messages
         WHERE client_id = ? AND conversation_id = ? AND direction = 'outbound'
           AND sender_user_id IS NOT NULL AND TRIM(sender_user_id) <> ''
         ORDER BY timestamp DESC
         LIMIT 5`,
        [tenantId, conversationId]
      )) as [Array<{ senderUserId?: string | null; senderNameSnapshot?: string | null }>, unknown];
      const humanMsg = (msgRows || []).find((m) => isHumanAssignee(m.senderUserId));
      if (humanMsg?.senderUserId) {
        speakerUserId = String(humanMsg.senderUserId).trim();
        const snap = String(humanMsg.senderNameSnapshot || "").trim();
        if (snap && snap.toLowerCase() !== "prospecção b2b" && snap.toLowerCase() !== "bot virtual") {
          speakerUserName = snap;
        }
      }
    } catch {
      // Tabela/mock opcional em testes
    }
  }

  // 3) Usuário que disparou a campanha na fila de prospecção B2B
  if (!speakerUserId && isHumanAssignee(queueRow?.userId)) {
    speakerUserId = String(queueRow?.userId).trim();
  }

  // 4) Operador que criou a conversa outbound
  if (!speakerUserId) {
    try {
      const [evRows] = (await pool.execute(
        `SELECT operator_user_id AS operatorUserId
         FROM megadesk_conversation_events
         WHERE client_id = ? AND conversation_id = ? AND event_type = 'created_outbound'
         ORDER BY created_at DESC
         LIMIT 1`,
        [tenantId, conversationId]
      )) as [Array<{ operatorUserId?: string | null }>, unknown];
      const opId = evRows?.[0]?.operatorUserId;
      if (isHumanAssignee(opId)) {
        speakerUserId = String(opId).trim();
      }
    } catch {
      // Tabela/mock opcional em testes
    }
  }

  // Lookup canônico do usuário estritamente no mesmo client_id
  if (speakerUserId) {
    try {
      const [uRows] = (await pool.execute(
        `SELECT user_id AS userId, name, email
         FROM megadesk_domain_client_users
         WHERE client_id = ? AND (user_id = ? OR LOWER(email) = LOWER(?))
         LIMIT 1`,
        [tenantId, speakerUserId, speakerUserId]
      )) as [Array<{ userId?: string; name?: string; email?: string }>, unknown];
      const matchedUser = uRows?.[0];
      if (matchedUser) {
        if (matchedUser.userId) speakerUserId = String(matchedUser.userId).trim();
        if (matchedUser.name) speakerUserName = String(matchedUser.name).trim();
        if (matchedUser.email) speakerUserEmail = String(matchedUser.email).trim();
      } else {
        // Se o ID não pertence a nenhum usuário deste tenant, zera para não vazar identidade inválida
        speakerUserId = null;
        speakerUserName = null;
        speakerUserEmail = null;
      }
    } catch {
      // Fallback seguro caso o mock não implemente lookup de usuários
    }
  }

  const tagsLower = String(leadRow?.tags || "").toLowerCase();
  const isB2bProspecting =
    conv.origin === "prospeccao_b2b" ||
    leadRow?.origin === "prospeccao_google" ||
    leadRow?.origin === "prospeccao_b2b" ||
    tagsLower.includes("prospeccao:") ||
    tagsLower.includes("etapa:em_qualificacao") ||
    Boolean(queueRow);

  const cityState = [leadRow?.city?.trim(), leadRow?.state?.trim()]
    .filter(Boolean)
    .join("/");

  let aiProfile: B2bProspectingAiProfile | null = null;
  if (isB2bProspecting) {
    try {
      const [profileRows] = (await pool.execute(
        `SELECT
           company_presentation AS companyPresentation,
           outreach_objective AS outreachObjective,
           tone_and_rules AS toneAndRules,
           qualification_criteria AS qualificationCriteria,
           handoff_message AS handoffMessage,
           conversation_style AS conversationStyle,
           response_length AS responseLength,
           auto_greeting AS autoGreeting,
           company_phone AS companyPhone,
           company_email AS companyEmail,
           company_website AS companyWebsite,
           company_summary AS companySummary,
           attendant_name AS attendantName,
           attendant_role AS attendantRole,
           elevator_pitch AS elevatorPitch,
           products_and_services AS productsAndServices,
           what_we_do_not_do AS whatWeDoNotDo,
           service_region AS serviceRegion,
           faq_and_objections AS faqAndObjections,
           instagram_or_social AS instagramOrSocial,
           portfolio_triggers AS portfolioTriggers,
           portfolio_files_json AS portfolioFilesJson,
           user_identities_json AS userIdentitiesJson
         FROM megadesk_crm_prospecting_ai_profiles
         WHERE client_id = ?
         LIMIT 1`,
        [tenantId]
      )) as [Array<Record<string, unknown>>, unknown];

      const row = profileRows?.[0];
      if (row) {
        const styleRaw = row.conversationStyle;
        const lengthRaw = row.responseLength;
        const userIdentities = parseUserIdentitiesJson(row.userIdentitiesJson);
        const resolvedIdentity = resolveDynamicB2bSpeakerIdentity({
          profile: {
            attendantName: String(row.attendantName || "").trim(),
            attendantRole: String(row.attendantRole || "").trim(),
            userIdentities,
          },
          speakerUser:
            speakerUserId || speakerUserName || speakerUserEmail
              ? {
                  userId: speakerUserId,
                  userName: speakerUserName,
                  email: speakerUserEmail,
                }
              : null,
        });
        aiProfile = {
          companyPresentation: String(row.companyPresentation || ""),
          outreachObjective: String(row.outreachObjective || ""),
          toneAndRules: String(row.toneAndRules || ""),
          qualificationCriteria: String(row.qualificationCriteria || ""),
          handoffMessage: String(row.handoffMessage || "").trim(),
          conversationStyle:
            styleRaw === "direto_objetivo" ||
            styleRaw === "cordial_proximo" ||
            styleRaw === "natural_consultivo"
              ? styleRaw
              : "natural_consultivo",
          responseLength:
            lengthRaw === "curto" ||
            lengthRaw === "equilibrado" ||
            lengthRaw === "detalhado"
              ? lengthRaw
              : "curto",
          autoGreeting:
            row.autoGreeting === undefined || row.autoGreeting === null
              ? true
              : Boolean(row.autoGreeting),
          companyPhone: String(row.companyPhone || "").trim(),
          companyEmail: String(row.companyEmail || "").trim(),
          companyWebsite: String(row.companyWebsite || "").trim(),
          companySummary: String(row.companySummary || "").trim(),
          attendantName: resolvedIdentity.attendantName,
          attendantRole: resolvedIdentity.attendantRole,
          elevatorPitch: String(row.elevatorPitch || "").trim(),
          productsAndServices: String(row.productsAndServices || "").trim(),
          whatWeDoNotDo: String(row.whatWeDoNotDo || "").trim(),
          serviceRegion: String(row.serviceRegion || "").trim(),
          faqAndObjections: String(row.faqAndObjections || "").trim(),
          instagramOrSocial: String(row.instagramOrSocial || "").trim(),
          portfolioTriggers:
            String(row.portfolioTriggers || "").trim() || DEFAULT_PORTFOLIO_TRIGGERS,
          portfolioFiles: parsePortfolioFilesJson(row.portfolioFilesJson),
          userIdentities,
        };
      }
    } catch {
      aiProfile = null;
    }
  }

  return {
    isB2bProspecting,
    leadId: leadRow?.crmClientId || queueRow?.leadId || conv.crmClientId || null,
    companyName:
      leadRow?.companyName ||
      queueRow?.companyName ||
      conv.company ||
      conv.customerName ||
      "Empresa",
    niche: extractNicheFromTags(leadRow?.tags),
    cityState,
    initialOutreachMessage: queueRow?.messageText || null,
    speakerUserId,
    speakerUserName,
    aiProfile,
  };
}

async function ensureB2bLeadRecord(
  pool: Pick<Pool, "execute">,
  params: {
    tenantId: string;
    conversationId: string;
    candidateLeadId: string | null;
    companyName: string;
    contactName?: string;
    phone?: string | null;
    initialStatus: "lead" | "inativo";
    initialTags: string;
    initialObservation: string;
  }
): Promise<{
  leadId: string;
  existing: { tags: string; observations: string; responsibleName: string } | null;
  created: boolean;
}> {
  let leadId = params.candidateLeadId;
  let existing: { tags: string; observations: string; responsibleName: string } | null = null;

  const fetchLeadById = async (id: string) => {
    const [leadRows] = (await pool.execute(
      `SELECT tags, observations, responsible_name AS responsibleName
       FROM megadesk_crm_clients
       WHERE client_id = ? AND crm_client_id = ?
       LIMIT 1`,
      [params.tenantId, id]
    )) as [Array<{ tags: string; observations: string; responsibleName: string }>, unknown];
    return leadRows?.[0] ?? null;
  };

  if (leadId) {
    existing = await fetchLeadById(leadId);
    if (!existing) {
      // ID órfão/removido: tenta localizar por telefone ou recria o lead abaixo
      leadId = null;
    }
  }

  const normalizedPhone = normalizeContactPhone(params.phone || "");
  const canonicalPhone =
    normalizedPhone.status === "valid" && normalizedPhone.value
      ? normalizedPhone.value
      : String(params.phone || "").replace(/\D/g, "");
  const suffix8 = canonicalPhone.slice(-8);

  if (!leadId && suffix8) {
    try {
      const [existingByPhone] = (await pool.execute(
        `SELECT crm_client_id AS crmClientId, tags, observations, responsible_name AS responsibleName
         FROM megadesk_crm_clients
         WHERE client_id = ? AND lifecycle_state = 'active'
           AND (RIGHT(REGEXP_REPLACE(COALESCE(whatsapp, ''), '[^0-9]', ''), 8) = ?
             OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 8) = ?)
         ORDER BY updated_at DESC
         LIMIT 1`,
        [params.tenantId, suffix8, suffix8]
      )) as [
        Array<{ crmClientId: string; tags: string; observations: string; responsibleName: string }>,
        unknown,
      ];
      if (existingByPhone?.[0]?.crmClientId) {
        leadId = existingByPhone[0].crmClientId;
        existing = {
          tags: existingByPhone[0].tags ?? "",
          observations: existingByPhone[0].observations ?? "",
          responsibleName: existingByPhone[0].responsibleName ?? "",
        };
      }
    } catch (err) {
      console.error("[B2B Triage] Erro ao buscar lead por telefone:", err);
    }
  }

  if (!leadId) {
    const createdLeadId =
      params.candidateLeadId && params.candidateLeadId.startsWith("crm-")
        ? params.candidateLeadId
        : `crm-${randomUUID()}`;
    await pool.execute(
      `INSERT INTO megadesk_crm_clients
       (crm_client_id, client_id, customer_type, company_name, responsible_name, phone, whatsapp, status, origin, tags, observations, lifecycle_state, last_interaction_at, created_at, updated_at)
       VALUES (?, ?, 'company', ?, ?, ?, ?, ?, 'outro', ?, ?, 'active', NOW(), NOW(), NOW())`,
      [
        createdLeadId,
        params.tenantId,
        params.companyName || "Cliente B2B",
        params.contactName?.trim() || "",
        canonicalPhone || null,
        canonicalPhone || "",
        params.initialStatus,
        params.initialTags,
        params.initialObservation,
      ]
    );
    leadId = createdLeadId;
    console.log(`[B2B Qualify] Lead criado automaticamente: crmClientId=${leadId} tenant=${params.tenantId}`);
    return { leadId, existing: null, created: true };
  }

  return { leadId, existing, created: false };
}

export function isCommercialQualificationReason(text: string | null | undefined): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  return /or[çc]ament|cota[çc]|interess|compra|alugu|loca[çc]|contrat|proposta|venda|comercial|pre[çc]o|valor|frete|evento|parceria|reuni[aã]o|fechar|pedido/i.test(
    raw
  );
}

async function resolveOrCreateQualificationStage(
  pool: Pick<Pool, "execute">,
  tenantId: string
): Promise<{ pipelineId: number; stageId: number }> {
  const [stageRows] = (await pool.execute(
    `SELECT s.id AS stageId, s.pipeline_id AS pipelineId
     FROM megadesk_crm_stages s
     JOIN megadesk_crm_pipelines p
       ON p.client_id = s.client_id AND p.id = s.pipeline_id
     WHERE s.client_id = ? AND p.is_active = 1
     ORDER BY p.is_default DESC,
              CASE WHEN LOWER(s.name) LIKE '%qualifica%' THEN 0 ELSE 1 END,
              s.display_order ASC,
              s.id ASC
     LIMIT 1`,
    [tenantId]
  )) as [Array<{ stageId: number; pipelineId: number }>, unknown];

  let pipelineId = stageRows?.[0]?.pipelineId;
  let stageId = stageRows?.[0]?.stageId;

  if (!pipelineId || !stageId) {
    const pipelinePublicId = randomUUID();
    const [pipeRes] = (await pool.execute(
      `INSERT INTO megadesk_crm_pipelines
       (public_id, client_id, name, is_default, display_order, is_active, created_at, updated_at)
       VALUES (?, ?, 'Funil de Vendas Padrão', 1, 0, 1, NOW(), NOW())`,
      [pipelinePublicId, tenantId]
    )) as [{ insertId?: number }, unknown];
    pipelineId = Number(pipeRes?.insertId ?? 1);

    const defaultStages = [
      { name: "Qualificação", order: 0, pct: 20, color: "#3B82F6", sla: 3 },
      { name: "Contato / Apresentação", order: 1, pct: 40, color: "#8B5CF6", sla: 5 },
      { name: "Proposta Comercial", order: 2, pct: 70, color: "#F59E0B", sla: 7 },
      { name: "Fechado / Ganho", order: 3, pct: 100, color: "#10B981", sla: null },
      { name: "Perdido", order: 4, pct: 0, color: "#EF4444", sla: null },
    ];
    for (const st of defaultStages) {
      const [stgRes] = (await pool.execute(
        `INSERT INTO megadesk_crm_stages
         (public_id, client_id, pipeline_id, name, display_order, probability_pct, color, sla_days, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [randomUUID(), tenantId, pipelineId, st.name, st.order, st.pct, st.color, st.sla]
      )) as [{ insertId?: number }, unknown];
      if (st.order === 0) {
        stageId = Number(stgRes?.insertId ?? 1);
      }
    }
    console.log(
      `[B2B Qualify] Funil de Vendas Padrão inicializado automaticamente para tenant=${tenantId} (pipelineId=${pipelineId}, stageId=${stageId})`
    );
  }

  return { pipelineId, stageId };
}

export async function ensurePipelineQualificationOpportunity(
  params: {
    tenantId: string;
    conversationId: string;
    crmClientId: string;
    title: string;
    summary: string;
    sourceLabel?: string;
    estimatedValueCents?: number;
  },
  deps?: {
    pool?: Pick<Pool, "execute">;
    emitEvent?: (
      clientId: string,
      event: string,
      payload: Record<string, unknown>
    ) => Promise<void> | void;
  }
): Promise<{
  opportunityId: number | null;
  opportunityPublicId: string;
  stageId: number;
  alreadyExisted: boolean;
}> {
  const pool = deps?.pool ?? getPool();
  const emitEvent = deps?.emitEvent ?? emitOperationalTenantEventAsync;
  const { pipelineId, stageId } = await resolveOrCreateQualificationStage(pool, params.tenantId);
  const valueCents = Math.max(0, Math.round(Number(params.estimatedValueCents ?? 0)));
  const sourceLabel = params.sourceLabel || "Atendimento IA";

  const [existingRows] = (await pool.execute(
    `SELECT id, public_id AS publicId, observations
     FROM megadesk_crm_opportunities
     WHERE client_id = ? AND crm_client_id = ? AND status = 'open'
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.tenantId, params.crmClientId]
  )) as [Array<{ id: number; publicId: string; observations: string | null }>, unknown];

  const existingOpp = existingRows?.[0];
  if (existingOpp && existingOpp.id && existingOpp.publicId) {
    const mergedObs = [
      existingOpp.observations?.trim(),
      `[${sourceLabel} • Conversa ${params.conversationId}] ${params.summary.trim()}`,
    ]
      .filter(Boolean)
      .join("\n");
    await pool.execute(
      `UPDATE megadesk_crm_opportunities
       SET observations = ?,
           value_cents = CASE WHEN ? > 0 THEN ? ELSE value_cents END,
           updated_at = NOW()
       WHERE client_id = ? AND id = ?`,
      [mergedObs, valueCents, valueCents, params.tenantId, existingOpp.id]
    );
    await Promise.resolve(
      emitEvent(params.tenantId, "crm:pipeline_updated", {
        clientId: params.tenantId,
        opportunityId: existingOpp.publicId,
        stageId,
        action: "updated",
      })
    ).catch(() => {});
    return {
      opportunityId: Number(existingOpp.id),
      opportunityPublicId: existingOpp.publicId,
      stageId,
      alreadyExisted: true,
    };
  }

  const opportunityPublicId = randomUUID();
  const oppNotes = `[Origem: ${sourceLabel} | Conversa: ${params.conversationId}]\n${params.summary.trim()}`;
  const [oppRes] = (await pool.execute(
    `INSERT INTO megadesk_crm_opportunities
     (public_id, client_id, pipeline_id, stage_id, crm_client_id, title, value_cents, currency, status, internal_responsible, observations)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'BRL', 'open', '', ?)`,
    [
      opportunityPublicId,
      params.tenantId,
      pipelineId,
      stageId,
      params.crmClientId,
      params.title.slice(0, 255),
      valueCents,
      oppNotes,
    ]
  )) as [{ insertId?: number }, unknown];
  const opportunityId = oppRes?.insertId ? Number(oppRes.insertId) : null;

  if (opportunityId) {
    try {
      await pool.execute(
        `INSERT INTO megadesk_crm_opportunity_history
         (public_id, client_id, opportunity_id, from_stage_id, to_stage_id, from_value_cents, to_value_cents, author, notes)
         VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, ?)`,
        [
          randomUUID(),
          params.tenantId,
          opportunityId,
          stageId,
          valueCents,
          sourceLabel,
          `Card criado automaticamente na etapa Qualificação (${sourceLabel} • conversa ${params.conversationId}).`,
        ]
      );
    } catch {
      // ignore non-critical history error
    }
  }

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:pipeline_updated", {
      clientId: params.tenantId,
      opportunityId: opportunityPublicId,
      stageId,
      action: "created",
    })
  ).catch(() => {});
  await Promise.resolve(
    emitEvent(params.tenantId, "crm:leads_updated", {
      clientId: params.tenantId,
      leadId: params.crmClientId,
      action: "qualified",
    })
  ).catch(() => {});

  return {
    opportunityId,
    opportunityPublicId,
    stageId,
    alreadyExisted: false,
  };
}

export async function executeQualifyB2bProspect(
  params: {
    tenantId: string;
    conversationId: string;
    phone: string;
    summary: string;
    estimatedValue?: number;
    contactName?: string;
  },
  deps?: {
    pool?: Pick<Pool, "execute">;
    emitEvent?: (
      clientId: string,
      event: string,
      payload: Record<string, unknown>
    ) => Promise<void> | void;
  }
): Promise<{
  success: true;
  leadId: string | null;
  opportunityPublicId: string;
  activityPublicId: string;
  title: string;
}> {
  const pool = deps?.pool ?? getPool();
  const emitEvent =
    deps?.emitEvent ??
    ((clientId: string, event: string, payload: Record<string, unknown>) =>
      emitOperationalTenantEventAsync(clientId, event, payload));

  const ctx = await loadB2bProspectingContext(
    params.tenantId,
    params.conversationId,
    pool
  );
  const companyName = ctx.companyName || "Cliente B2B";

  // 1. Garante existência do Lead em megadesk_crm_clients (recria se NULL ou órfão, sem jamais promover para 'ativo')
  const ensured = await ensureB2bLeadRecord(pool, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    candidateLeadId: ctx.leadId,
    companyName,
    contactName: params.contactName,
    phone: params.phone,
    initialStatus: "lead",
    initialTags: "origem:prospeccao_google, etapa:qualificado",
    initialObservation: `[Triagem IA • Qualificado] ${params.summary.trim()}`,
  });
  const leadId = ensured.leadId;

  if (!ensured.created && ensured.existing) {
    const currentLead = ensured.existing;
    const nextTags = replaceStageTags(currentLead.tags, "etapa:qualificado");
    const nextResponsible =
      params.contactName?.trim() || currentLead.responsibleName || "";
    const nextObservations = [
      currentLead.observations?.trim(),
      `[Triagem IA • Qualificado] ${params.summary.trim()}`,
    ]
      .filter(Boolean)
      .join("\n");

    await pool.execute(
      `UPDATE megadesk_crm_clients
       SET status = CASE WHEN status = 'ativo' THEN 'ativo' ELSE 'lead' END,
           tags = ?,
           responsible_name = ?,
           observations = ?,
           last_interaction_at = NOW(),
           updated_at = NOW()
       WHERE client_id = ? AND crm_client_id = ?`,
      [nextTags, nextResponsible, nextObservations, params.tenantId, leadId]
    );
  }

  // 2. Localiza a etapa "Qualificação" (ou inicializa o Funil de Vendas Padrão completo para o tenant)
  const [stageRows] = (await pool.execute(
    `SELECT s.id AS stageId, s.pipeline_id AS pipelineId
     FROM megadesk_crm_stages s
     JOIN megadesk_crm_pipelines p
       ON p.client_id = s.client_id AND p.id = s.pipeline_id
     WHERE s.client_id = ? AND p.is_active = 1
     ORDER BY p.is_default DESC,
              CASE WHEN LOWER(s.name) LIKE '%qualifica%' THEN 0 ELSE 1 END,
              s.display_order ASC,
              s.id ASC
     LIMIT 1`,
    [params.tenantId]
  )) as [Array<{ stageId: number; pipelineId: number }>, unknown];

  let pipelineId = stageRows?.[0]?.pipelineId;
  let stageId = stageRows?.[0]?.stageId;

  if (!pipelineId || !stageId) {
    // Bootstrap canônico do Funil de Vendas Padrão completo caso o tenant ainda não tenha aberto o Funil
    const pipelinePublicId = randomUUID();
    const [pipeRes] = (await pool.execute(
      `INSERT INTO megadesk_crm_pipelines
       (public_id, client_id, name, is_default, display_order, is_active, created_at, updated_at)
       VALUES (?, ?, 'Funil de Vendas Padrão', 1, 0, 1, NOW(), NOW())`,
      [pipelinePublicId, params.tenantId]
    )) as [{ insertId?: number }, unknown];
    pipelineId = Number(pipeRes?.insertId ?? 1);

    const defaultStages = [
      { name: "Qualificação", order: 0, pct: 20, color: "#3B82F6", sla: 3 },
      { name: "Contato / Apresentação", order: 1, pct: 40, color: "#8B5CF6", sla: 5 },
      { name: "Proposta Comercial", order: 2, pct: 70, color: "#F59E0B", sla: 7 },
      { name: "Fechado / Ganho", order: 3, pct: 100, color: "#10B981", sla: null },
      { name: "Perdido", order: 4, pct: 0, color: "#EF4444", sla: null },
    ];
    for (const st of defaultStages) {
      const [stgRes] = (await pool.execute(
        `INSERT INTO megadesk_crm_stages
         (public_id, client_id, pipeline_id, name, display_order, probability_pct, color, sla_days, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [randomUUID(), params.tenantId, pipelineId, st.name, st.order, st.pct, st.color, st.sla]
      )) as [{ insertId?: number }, unknown];
      if (st.order === 0) {
        stageId = Number(stgRes?.insertId ?? 1);
      }
    }
    console.log(`[B2B Qualify] Funil de Vendas Padrão inicializado automaticamente para tenant=${params.tenantId} (pipelineId=${pipelineId}, stageId=${stageId})`);
  }

  // 3. Cria ou atualiza oportunidade aberta no Funil de Vendas (evitando duplicata aberta para o mesmo lead)
  const shortSummary = params.summary.trim().slice(0, 90);
  const title = `[Prospecção B2B] ${companyName} — ${shortSummary}`.slice(0, 255);
  const valueCents = Math.max(0, Math.round(Number(params.estimatedValue ?? 0) * 100));
  let opportunityPublicId: string = randomUUID();
  let opportunityId: number | null = null;
  let existingOpp:
    | { id: number; publicId: string; title: string; observations: string | null }
    | undefined;

  if (leadId) {
    try {
      const [existingOppRows] = (await pool.execute(
        `SELECT id, public_id AS publicId, title, observations
         FROM megadesk_crm_opportunities
         WHERE client_id = ? AND crm_client_id = ? AND status = 'open'
         ORDER BY created_at DESC
         LIMIT 1`,
        [params.tenantId, leadId]
      )) as [
        Array<{ id: number; publicId: string; title: string; observations: string | null }>,
        unknown,
      ];
      existingOpp = existingOppRows?.[0];
    } catch {
      existingOpp = undefined;
    }
  }

  if (existingOpp && existingOpp.id && existingOpp.publicId) {
    opportunityId = Number(existingOpp.id);
    opportunityPublicId = existingOpp.publicId;
    const mergedObs = [
      existingOpp.observations?.trim(),
      `[Prospecção B2B • Conversa ${params.conversationId}] ${params.summary.trim()}`,
    ]
      .filter(Boolean)
      .join("\n");
    await pool.execute(
      `UPDATE megadesk_crm_opportunities
       SET observations = ?,
           value_cents = CASE WHEN ? > 0 THEN ? ELSE value_cents END,
           updated_at = NOW()
       WHERE client_id = ? AND id = ?`,
      [mergedObs, valueCents, valueCents, params.tenantId, opportunityId]
    );
  } else {
    const oppNotes = `[Origem: prospeccao_b2b | Conversa: ${params.conversationId}]\n${params.summary.trim()}`;
    const [oppRes] = (await pool.execute(
      `INSERT INTO megadesk_crm_opportunities
       (public_id, client_id, pipeline_id, stage_id, crm_client_id, title, value_cents, currency, status, internal_responsible, observations)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'BRL', 'open', '', ?)`,
      [
        opportunityPublicId,
        params.tenantId,
        pipelineId,
        stageId,
        leadId,
        title,
        valueCents,
        oppNotes,
      ]
    )) as [{ insertId?: number }, unknown];

    opportunityId = oppRes?.insertId ? Number(oppRes.insertId) : null;

    if (opportunityId) {
      console.log(
        `[B2B Qualify] Opportunity created: publicId=${opportunityPublicId} id=${opportunityId} tenant=${params.tenantId} lead=${leadId} stageId=${stageId}`
      );
      try {
        await pool.execute(
          `INSERT INTO megadesk_crm_opportunity_history
           (public_id, client_id, opportunity_id, from_stage_id, to_stage_id, from_value_cents, to_value_cents, author, notes)
           VALUES (?, ?, ?, NULL, ?, NULL, ?, 'IA Prospecção B2B', ?)`,
          [
            randomUUID(),
            params.tenantId,
            opportunityId,
            stageId,
            valueCents,
            `Card criado automaticamente via qualificação B2B (conversa ${params.conversationId}).`,
          ]
        );
      } catch (historyErr) {
        console.error("[B2B Qualify] Erro ao gravar histórico da oportunidade:", historyErr);
      }
    }
  }

  // 4. Cria atividade/tarefa de retorno para hoje
  const activityPublicId = randomUUID();
  await pool.execute(
    `INSERT INTO megadesk_crm_activities
     (public_id, client_id, opportunity_id, crm_client_id, type, title, description, due_at, status, assigned_to, created_by)
     VALUES (?, ?, ?, ?, 'task', 'Enviar proposta / contatar lead qualificado via Prospecção B2B', ?, NOW(), 'pending', '', 'ai_triage')`,
    [
      activityPublicId,
      params.tenantId,
      opportunityId,
      leadId,
      params.summary.trim(),
    ]
  );

  // 5. Transfere conversa da aba BOT para atendimento humano e suspende IA por 24h
  await pool.execute(
    `UPDATE megadesk_domain_conversations
     SET status = 'open',
         ia_active = 0,
         assigned_user_id = NULL,
         assigned_user_name = NULL,
         crm_client_id = COALESCE(crm_client_id, ?),
         bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
         updated_at = NOW()
     WHERE client_id = ? AND conversation_id = ?`,
    [leadId, params.tenantId, params.conversationId]
  );

  await Promise.resolve(
    emitEvent(params.tenantId, "conversation:updated", {
      clientId: params.tenantId,
      conversationId: params.conversationId,
      status: "open",
      iaActive: 0,
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "wa:conversation_updated", {
      conversation: {
        id: params.conversationId,
        status: "open",
        assignedUserId: null,
        iaActive: 0,
      },
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "wa:transfer_to_human", {
      conversationId: params.conversationId,
      phone: params.phone,
      status: "AGUARDANDO_HUMANO",
      reason: "Lead qualificado na Prospecção B2B",
      timestamp: new Date().toISOString(),
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:opportunity.changed", {
      clientId: params.tenantId,
      opportunityPublicId,
      crmClientId: leadId,
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:pipeline_updated", {
      clientId: params.tenantId,
      opportunityId: opportunityPublicId,
      stageId,
      action: "qualified",
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:leads_updated", {
      clientId: params.tenantId,
      leadId,
      action: "qualified",
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:activities_updated", {
      clientId: params.tenantId,
      activityPublicId,
      opportunityPublicId,
      leadId,
      action: "created",
    })
  ).catch(() => {});

  return {
    success: true,
    leadId,
    opportunityPublicId,
    activityPublicId,
    title,
  };
}

export async function executeDismissB2bProspect(
  params: {
    tenantId: string;
    conversationId: string;
    reason: string;
  },
  deps?: {
    pool?: Pick<Pool, "execute">;
    emitEvent?: (
      clientId: string,
      event: string,
      payload: Record<string, unknown>
    ) => Promise<void> | void;
  }
): Promise<{
  success: true;
  leadId: string | null;
}> {
  const pool = deps?.pool ?? getPool();
  const emitEvent =
    deps?.emitEvent ??
    ((clientId: string, event: string, payload: Record<string, unknown>) =>
      emitOperationalTenantEventAsync(clientId, event, payload));

  const ctx = await loadB2bProspectingContext(
    params.tenantId,
    params.conversationId,
    pool
  );
  const ensured = await ensureB2bLeadRecord(pool, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    candidateLeadId: ctx.leadId,
    companyName: ctx.companyName || "Cliente B2B",
    initialStatus: "inativo",
    initialTags: "origem:prospeccao_google, etapa:descartado, sem_demanda_atual",
    initialObservation: `[Triagem IA • Descartado / Sem Interesse] ${params.reason.trim()}`,
  });
  const leadId = ensured.leadId;

  if (!ensured.created && ensured.existing) {
    const currentLead = ensured.existing;
    const nextTags = replaceStageTags(
      currentLead.tags,
      "etapa:descartado",
      "sem_demanda_atual"
    );
    const nextObservations = [
      currentLead.observations?.trim(),
      `[Triagem IA • Descartado / Sem Interesse] ${params.reason.trim()}`,
    ]
      .filter(Boolean)
      .join("\n");

    await pool.execute(
      `UPDATE megadesk_crm_clients
       SET status = CASE WHEN status = 'ativo' THEN 'ativo' ELSE 'inativo' END,
           tags = ?,
           observations = ?,
           last_interaction_at = NOW(),
           updated_at = NOW()
       WHERE client_id = ? AND crm_client_id = ?`,
      [nextTags, nextObservations, params.tenantId, leadId]
    );
  }

  // Desativa a IA na conversa sem criar card no Funil de Vendas
  await pool.execute(
    `UPDATE megadesk_domain_conversations
     SET ia_active = 0,
         bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
         updated_at = NOW()
     WHERE client_id = ? AND conversation_id = ?`,
    [params.tenantId, params.conversationId]
  );

  await Promise.resolve(
    emitEvent(params.tenantId, "conversation:updated", {
      clientId: params.tenantId,
      conversationId: params.conversationId,
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:leads_updated", {
      clientId: params.tenantId,
      leadId,
      action: "dismissed",
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:pipeline_updated", {
      clientId: params.tenantId,
      opportunityId: null,
      stageId: null,
      action: "dismissed",
    })
  ).catch(() => {});

  return {
    success: true,
    leadId,
  };
}

export async function executeRecordB2bInterestProgress(
  params: {
    tenantId: string;
    conversationId: string;
    summary: string;
  },
  deps?: {
    pool?: Pick<Pool, "execute">;
    emitEvent?: (
      clientId: string,
      event: string,
      payload: Record<string, unknown>
    ) => Promise<void> | void;
  }
): Promise<{
  success: true;
  leadId: string | null;
}> {
  const pool = deps?.pool ?? getPool();
  const emitEvent =
    deps?.emitEvent ??
    ((clientId: string, event: string, payload: Record<string, unknown>) =>
      emitOperationalTenantEventAsync(clientId, event, payload));

  const ctx = await loadB2bProspectingContext(
    params.tenantId,
    params.conversationId,
    pool
  );
  const trimmedSummary = params.summary.trim();
  const entryLine = `[Triagem IA • Em Qualificação] ${trimmedSummary}`;
  const ensured = await ensureB2bLeadRecord(pool, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    candidateLeadId: ctx.leadId,
    companyName: ctx.companyName || "Cliente B2B",
    initialStatus: "lead",
    initialTags: "origem:prospeccao_google, etapa:em_qualificacao",
    initialObservation: entryLine,
  });
  const leadId = ensured.leadId;

  if (!ensured.created && ensured.existing) {
    const currentLead = ensured.existing;
    const nextTags = replaceStageTags(currentLead.tags, "etapa:em_qualificacao");
    const existingObs = currentLead.observations?.trim() || "";
    const nextObservations =
      trimmedSummary && !existingObs.includes(trimmedSummary)
        ? [existingObs, entryLine].filter(Boolean).join("\n")
        : existingObs;

    await pool.execute(
      `UPDATE megadesk_crm_clients
       SET status = CASE WHEN status = 'ativo' THEN 'ativo' ELSE 'lead' END,
           tags = ?,
           observations = ?,
           last_interaction_at = NOW(),
           updated_at = NOW()
       WHERE client_id = ? AND crm_client_id = ?`,
      [nextTags, nextObservations, params.tenantId, leadId]
    );
  }

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:leads_updated", {
      clientId: params.tenantId,
      leadId,
      action: "progress",
    })
  ).catch(() => {});

  await Promise.resolve(
    emitEvent(params.tenantId, "crm:pipeline_updated", {
      clientId: params.tenantId,
      opportunityId: null,
      stageId: null,
      action: "progress",
    })
  ).catch(() => {});

  return {
    success: true,
    leadId,
  };
}

