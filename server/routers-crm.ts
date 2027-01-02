/**
 * routers-crm.ts — Procedures tRPC para a página de Clientes (CRM)
 * O tenant é derivado exclusivamente da sessão operacional.
 */
import { z } from "zod";
import { router, megadeskProcedure } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import {
  listCrmClients,
  getCrmClientLifecycleCounts,
  getCrmClientById,
  createCrmClient,
  updateCrmClient,
  findDuplicateCrmClient,
  addCrmTimeline,
  listCrmLifecycleTimeline,
  listCrmTimeline,
} from "./db-crm";
import { getPool } from "./db";
import {
  linkChannelToCrmClient,
  listConversationsForCrmClient,
  listLinkedChannelsForCrmClient,
  searchLinkableChannelsForCrmClient,
  suggestChannelsForCrmClient,
  unlinkChannelFromCrmClient,
} from "./modules/crm/client-channels";
import { CUSTOMER_TYPES, parseCustomerType, customerTypeToCsv } from "../shared/crm";
import { isValidCpf, isValidCnpj } from "../shared/br-documents";
import { normalizeContactPhone } from "../shared/contact-phone";
import { changeCrmClientLifecycle, permanentlyDeleteCrmClient, CrmLifecycleError } from "./crm-client-lifecycle";
import { clientFilesRouter } from "./modules/crm/client-files/files-router";
import { leadsRouter } from "./modules/crm/leads/router";
import { pipelinesRouter } from "./modules/crm/pipeline/router";
import { opportunitiesRouter } from "./modules/crm/opportunities/router";
import { proposalsRouter } from "./modules/crm/proposals/router";
import { automationsRouter } from "./modules/crm/automations/router";
import { reportsRouter } from "./modules/crm/reports/router";
import { prospectingRouter } from "./modules/crm/prospecting/router";

import {
  requireCrmCustomerCommercialAccess,
  requireCrmCustomerLifecycleAccess,
  requireCrmCustomerAdminAccess,
} from "./crm-access";

function safeLifecycleError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof CrmLifecycleError) {
    const code = error.kind === "not_found" ? "NOT_FOUND" : error.kind === "conflict" ? "CONFLICT" : "BAD_REQUEST";
    throw new TRPCError({ code, message: error.message });
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a ação. Tente novamente." });
}

function publicCrmClient(client: Record<string, unknown>) {
  const { clientId: _tenantId, ...publicClient } = client;
  return publicClient;
}

function crmClientOrNotFound<T>(client: T | undefined | null): T {
  if (!client) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado." });
  }
  return client;
}

function timelineActor(ctx: { userName?: string; userEmail?: string }): string {
  return ctx.userName?.trim() || ctx.userEmail?.trim() || "Sistema";
}


const crmContactItemInputSchema = z.object({
  name: z.string().optional().default(""),
  role: z.string().optional().default(""),
  email: z.string().optional().default(""),
  phone: z.string().optional().default(""),
  whatsapp: z.string().optional().default(""),
  description: z.string().optional().default(""),
}).passthrough();

const crmClientInputSchema = z.object({
  customerType: z.enum(CUSTOMER_TYPES),
  companyName: z.string().trim().min(1, "Nome do cliente é obrigatório").max(255),
  responsibleName: z.string().max(180).optional().default(""),
  cpfCnpj: z.string().max(20).optional().default(""),
  phone: z.string().max(40).optional().default(""),
  whatsapp: z.string().max(40).optional().default(""),
  email: z.union([z.literal(""), z.string().email("E-mail inválido.").max(255)]).optional().default(""),
  address: z.string().max(255).optional().default(""),
  city: z.string().max(120).optional().default(""),
  state: z.string().max(2).optional().default(""),
  cep: z.string().max(10).optional().default(""),
  status: z.preprocess(
    (v) => (v === "cliente" ? "ativo" : v),
    z.enum(["lead", "ativo", "inativo", "cancelado", "inadimplente"]).optional().default("ativo")
  ),
  origin: z.enum(["whatsapp", "instagram", "facebook", "site", "indicacao", "outro"]).optional().default("outro"),
  internalResponsible: z.string().optional().default(""),
  tags: z.string().optional().default(""),
  observations: z.string().optional().default(""),
  contacts: z.array(crmContactItemInputSchema).optional().default([]), /*
    phone: z.string(),
    whatsapp: z.string(),
    description: z.string().optional(),
  */
}).strict();

const crmClientUpdateInputSchema = z.object({
  customerType: z.enum(CUSTOMER_TYPES).optional(),
  companyName: z.string().trim().min(1, "Nome do cliente é obrigatório").max(255).optional(),
  responsibleName: z.string().max(180).optional(),
  cpfCnpj: z.string().max(20).optional(),
  phone: z.string().max(40).optional(),
  whatsapp: z.string().max(40).optional(),
  email: z.union([z.literal(""), z.string().email("E-mail inválido.").max(255)]).optional(),
  address: z.string().max(255).optional(),
  city: z.string().max(120).optional(),
  state: z.string().max(2).optional(),
  cep: z.string().max(10).optional(),
  status: z.enum(["lead", "ativo", "inativo", "cancelado", "inadimplente"]).optional(),
  origin: z.enum(["whatsapp", "instagram", "facebook", "site", "indicacao", "outro"]).optional(),
  internalResponsible: z.string().optional(),
  tags: z.string().optional(),
  observations: z.string().optional(),
  contacts: z.array(crmContactItemInputSchema).optional(), /*
    phone: z.string(),
    whatsapp: z.string(),
    description: z.string().optional(),
  */
}).strict();

function validateCustomerDocument(data: z.infer<typeof crmClientInputSchema>) {
  if (data.cpfCnpj) {
    const valid = data.customerType === "person" ? isValidCpf(data.cpfCnpj) : isValidCnpj(data.cpfCnpj);
    if (!valid) throw new TRPCError({ code: "BAD_REQUEST", message: data.customerType === "person" ? "CPF inválido." : "CNPJ inválido." });
  }
  for (const [label, value] of [["Telefone", data.phone], ["WhatsApp", data.whatsapp]] as const) {
    if (normalizeContactPhone(value).status === "invalid") throw new TRPCError({ code: "BAD_REQUEST", message: `${label} inválido.` });
  }
  return data;
}

function safeCrmWriteError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  const wrapped = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const dbError = wrapped.cause?.code ? wrapped.cause : wrapped;
  console.error("[CRM] Erro ao salvar cliente:", dbError.code || "", dbError.message || error);
  if (dbError.code === "ER_DUP_ENTRY") {
    const message = dbError.message ?? "";
    if (message.includes("tenant_document")) throw new TRPCError({ code: "CONFLICT", message: "Documento já cadastrado." });
    if (message.includes("tenant_phone")) throw new TRPCError({ code: "CONFLICT", message: "Telefone já cadastrado." });
    if (message.includes("tenant_email")) throw new TRPCError({ code: "CONFLICT", message: "E-mail já cadastrado." });
    throw new TRPCError({ code: "CONFLICT", message: "Cliente duplicado." });
  }
  if (dbError.code === "ER_DATA_TOO_LONG") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Um dos campos informados excede o tamanho máximo permitido." });
  }
  if (dbError.code === "ER_TRUNCATED_WRONG_VALUE" || dbError.code === "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Formato de dado inválido em um dos campos do cliente." });
  }
  if (error instanceof Error && /telefone|whatsapp|cpf|cnpj|e-mail|email/i.test(error.message)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível salvar o cliente. Tente novamente." });
}

export const crmRouter = router({
  files: clientFilesRouter,
  leads: leadsRouter,
  pipelines: pipelinesRouter,
  opportunities: opportunitiesRouter,
  proposals: proposalsRouter,
  automations: automationsRouter,
  reports: reportsRouter,
  prospecting: prospectingRouter,
  findDuplicate: megadeskProcedure
    .input(z.object({ cpfCnpj: z.string().max(20).optional().default(""), phone: z.string().max(40).optional().default("") }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const duplicate = await findDuplicateCrmClient(tenantId, input, undefined, { walletOnly: true });
      return duplicate ? {
        crmClientId: duplicate.crmClientId,
        companyName: duplicate.companyName,
        matchedField: input.cpfCnpj && duplicate.cpfCnpj === input.cpfCnpj.replace(/\D/g, "") ? "cpfCnpj" as const : "phone" as const,
      } : null;
    }),
  // Listar clientes CRM do tenant
  list: megadeskProcedure
    .input(z.object({
      search: z.string().optional(),
      lifecycle: z.enum(["active", "inactive", "archived", "all"]).optional().default("active"),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const clients = await listCrmClients(tenantId, input.search, input.lifecycle);
      return { clients: clients.map((client) => publicCrmClient(client as unknown as Record<string, unknown>)) };
    }),

  lifecycleCounts: megadeskProcedure.query(async ({ ctx }) => {
    const tenantId = requireCrmCustomerCommercialAccess(ctx);
    return getCrmClientLifecycleCounts(tenantId);
  }),

  exportCsv: megadeskProcedure
    .input(z.void())
    .query(async ({ ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const clients = await listCrmClients(tenantId);
      return {
        rows: clients.map((client) => ({
          companyName: client.companyName,
          customerType: client.customerType,
          tipo: customerTypeToCsv(client.customerType),
          responsibleName: client.responsibleName,
          cpfCnpj: client.cpfCnpj,
          phone: client.phone,
          whatsapp: client.whatsapp,
          email: client.email,
          address: client.address,
          city: client.city,
          state: client.state,
          cep: client.cep,
          status: client.status,
          origin: client.origin,
          observations: client.observations,
        })),
      };
    }),

  // Buscar cliente CRM por ID
  getById: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const client = crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      return { client: publicCrmClient(client as unknown as Record<string, unknown>) };
    }),

  // Criar novo cliente CRM
  create: megadeskProcedure
    .input(z.object({
      data: crmClientInputSchema,
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      try {
        const result = await createCrmClient(tenantId, validateCustomerDocument(input.data));
        const savedClient = await getCrmClientById(result.crmClientId, tenantId).catch(() => null);
        return {
          success: true,
          crmClientId: result.crmClientId,
          deduplicated: result.deduplicated,
          promotedFromLead: result.promotedFromLead,
          reactivated: result.reactivated,
          client: savedClient
            ? publicCrmClient(savedClient as unknown as Record<string, unknown>)
            : null,
        };
      } catch (error) { safeCrmWriteError(error); }
    }),

  // Atualizar cliente CRM com registro de histórico na timeline
  update: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
      data: crmClientUpdateInputSchema,
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const existing = crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      if (existing.lifecycleState === "archived") throw new TRPCError({ code: "BAD_REQUEST", message: "Restaure o cliente antes de editar o cadastro." });
      const merged = { ...existing, ...input.data };
      if (!merged.customerType) throw new TRPCError({ code: "BAD_REQUEST", message: "Selecione Pessoa ou Empresa antes de salvar." });
      validateCustomerDocument({
        companyName: merged.companyName,
        customerType: merged.customerType,
        responsibleName: merged.responsibleName ?? "", cpfCnpj: merged.cpfCnpj ?? "", phone: merged.phone ?? "", whatsapp: merged.whatsapp ?? "",
        email: merged.email ?? "", address: merged.address ?? "", city: merged.city ?? "", state: merged.state ?? "", cep: merged.cep ?? "",
        status: merged.status, origin: merged.origin, internalResponsible: merged.internalResponsible ?? "", tags: merged.tags ?? "", observations: merged.observations ?? "", contacts: input.data.contacts ?? [],
      });
      try {
        const updatePayload = { ...input.data };
        const effectiveStatus = updatePayload.status ?? existing.status;
        if (effectiveStatus === "ativo") {
          const baseTags = updatePayload.tags !== undefined ? updatePayload.tags : (existing.tags ?? "");
          const cleanedTags = String(baseTags || "")
            .split(",")
            .map((t) => t.trim())
            .filter((t) => {
              const lower = t.toLowerCase();
              return Boolean(t) && lower !== "etapa:descartado" && lower !== "sem_demanda_atual";
            })
            .join(", ");
          if (cleanedTags !== baseTags) {
            updatePayload.tags = cleanedTags;
          }
        }
        await updateCrmClient(input.crmClientId, tenantId, updatePayload);
        const actor = timelineActor(ctx);
        const statusChanged = input.data.status !== undefined && input.data.status !== existing.status;
        const updatedFields = Object.keys(input.data).filter(field => field !== "status");
        if (statusChanged) {
          await addCrmTimeline(input.crmClientId, tenantId, {
            type: "status_change",
            description: `Status comercial alterado de ${existing.status} para ${input.data.status} por ${actor}.`,
            author: actor,
          });
        }
        if (updatedFields.length > 0 || !statusChanged) {
          await addCrmTimeline(input.crmClientId, tenantId, {
            type: "edit",
            description: `Cadastro editado por ${actor}`,
            author: actor,
          });
        }
        return { success: true };
      } catch (error) { safeCrmWriteError(error); }
    }),

  changeLifecycle: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1).max(80),
      action: z.enum(["deactivate", "reactivate", "archive", "restore"]),
      expectedVersion: z.number().int().positive(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerLifecycleAccess(ctx);
      try {
        return await changeCrmClientLifecycle({ ...input, tenantId, operatorUserId: ctx.operationalUserId, operatorRole: ctx.operationalUserRole });
      } catch (error) { safeLifecycleError(error); }
    }),

  deletePermanently: megadeskProcedure
    .input(z.object({ crmClientId: z.string().min(1).max(80), expectedVersion: z.number().int().positive() }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerAdminAccess(ctx);
      try {
        return await permanentlyDeleteCrmClient({ ...input, tenantId, operatorUserId: ctx.operationalUserId, operatorRole: ctx.operationalUserRole });
      } catch (error) { safeLifecycleError(error); }
    }),

  // Buscar chamados vinculados ao cliente CRM pelo nome/empresa
  getChamados: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));

      const [directRows] = await pool.execute(
        `SELECT chamadoId AS chamado_id, chamadoNumber AS chamado_number,
                customerName AS customer_name, company, title, status, priority,
                createdAt AS created_at
         FROM megadesk_domain_chamados
         WHERE clientId = ? AND customerId = ?
         ORDER BY createdAt DESC LIMIT 50`,
        [tenantId, input.crmClientId]
      ) as any[];

      return {
        chamados: (directRows as any[]).map(r => ({
          id: r.chamado_id,
          number: r.chamado_number,
          customerName: r.customer_name,
          company: r.company,
          title: r.title,
          status: r.status,
          priority: r.priority,
          createdAt: r.created_at,
        })),
      };
    }),

  // Buscar conversas multi-canal (WhatsApp, Instagram, Facebook, OLX) vinculadas ao cliente CRM
  getConversas: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      const conversas = await listConversationsForCrmClient(tenantId, input.crmClientId, pool);
      return { conversas };
    }),

  // Listar canais de atendimento vinculados ao cliente CRM (Instagram, WhatsApp, Facebook, OLX)
  getLinkedChannels: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      const channels = await listLinkedChannelsForCrmClient(tenantId, input.crmClientId, pool);
      return { channels };
    }),

  // Desvincular canal/contato específico do cliente CRM preservando conversas e histórico
  unlinkChannel: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
      contactId: z.string().min(1),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      const result = await unlinkChannelFromCrmClient(tenantId, input.crmClientId, input.contactId, pool);
      if (!result.unlinked) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Canal vinculado não encontrado para este cliente." });
      }
      return { ok: true };
    }),

  // Sugerir canais/contatos ainda não vinculados (WhatsApp, Instagram, etc.) compatíveis com o cliente CRM (sem vincular automaticamente)
  getSuggestedChannels: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      const client = crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      if (client.lifecycleState !== "active") {
        return { suggestions: [] };
      }
      const additionalPhones: string[] = [];
      if (client.contactsJson) {
        try {
          const parsed = JSON.parse(client.contactsJson);
          if (Array.isArray(parsed)) {
            for (const entry of parsed) {
              if (entry && typeof entry === "object") {
                const phoneVal = (entry as { phone?: unknown }).phone;
                const whatsappVal = (entry as { whatsapp?: unknown }).whatsapp;
                if (typeof phoneVal === "string" && phoneVal.trim()) additionalPhones.push(phoneVal.trim());
                if (typeof whatsappVal === "string" && whatsappVal.trim()) additionalPhones.push(whatsappVal.trim());
              }
            }
          }
        } catch {
          // Ignora JSON malformado legado sem interromper sugestões
        }
      }
      const suggestions = await suggestChannelsForCrmClient(
        {
          clientId: tenantId,
          crmClientId: input.crmClientId,
          companyName: client.companyName,
          responsibleName: client.responsibleName,
          phone: client.phone,
          whatsapp: client.whatsapp,
          additionalPhones,
        },
        pool
      );
      return { suggestions };
    }),

  // Buscar contatos/canais ainda não vinculados para vincular manualmente ao cliente CRM
  searchLinkableChannels: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
      search: z.string().trim().max(120),
      channel: z.enum(["all", "whatsapp", "instagram", "facebook", "olx"]).optional(),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      const client = crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      if (client.lifecycleState !== "active" || input.search.trim().length < 2) {
        return { items: [] };
      }
      const items = await searchLinkableChannelsForCrmClient(
        {
          clientId: tenantId,
          search: input.search,
          channel: input.channel ?? "all",
          limit: 12,
        },
        pool
      );
      return { items };
    }),

  // Vincular explicitamente um contato/canal (WhatsApp, Instagram, etc.) ao cliente CRM sem sobrescrever telefone/empresa/responsável
  linkChannel: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
      contactId: z.string().min(1),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const pool = getPool();
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      const result = await linkChannelToCrmClient(tenantId, input.crmClientId, input.contactId, pool);
      if (!result.linked) {
        if (result.reason === "already_linked_other_client") {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Este canal já está vinculado a outro cliente. Desvincule antes de transferir.",
          });
        }
        if (result.reason === "contact_not_found") {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contato/canal não encontrado para este tenant.",
          });
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Cliente indisponível para vínculo de canal.",
        });
      }
      return { ok: true, alreadyLinked: result.alreadyLinked };
    }),

  // Buscar timeline do cliente CRM
  getTimeline: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
    }).strict())
    .query(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      const [entries, lifecycleEntries] = await Promise.all([
        listCrmTimeline(input.crmClientId, tenantId),
        listCrmLifecycleTimeline(input.crmClientId, tenantId),
      ]);
      return {
        entries: [...entries, ...lifecycleEntries]
          .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()),
      };
    }),

  // Adicionar entrada manual na timeline
  addTimelineEntry: megadeskProcedure
    .input(z.object({
      crmClientId: z.string().min(1),
      description: z.string().min(1),
      type: z.enum(["note", "call", "meeting", "email", "edit", "status_change", "other"]).optional().default("note"),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      const client = crmClientOrNotFound(await getCrmClientById(input.crmClientId, tenantId));
      if (client.lifecycleState === "archived") throw new TRPCError({ code: "BAD_REQUEST", message: "Restaure o cliente antes de adicionar registros." });
      await addCrmTimeline(input.crmClientId, tenantId, {
        type: input.type,
        description: input.description,
        author: timelineActor(ctx),
      });
      return { success: true };
    }),

  // Importar clientes em massa via CSV (array de objetos já parseados)
  importCsv: megadeskProcedure
    .input(z.object({
      rows: z.array(z.object({
        customerType: z.string().optional().default(""),
        companyName: z.string().min(1),
        responsibleName: z.string().optional().default(""),
        cpfCnpj: z.string().optional().default(""),
        phone: z.string().optional().default(""),
        whatsapp: z.string().optional().default(""),
        email: z.string().optional().default(""),
        address: z.string().optional().default(""),
        city: z.string().optional().default(""),
        state: z.string().optional().default(""),
        cep: z.string().optional().default(""),
        status: z.string().optional().default("lead"),
        origin: z.string().optional().default("outro"),
        observations: z.string().optional().default(""),
      }).strict()).max(500, "Máximo de 500 registros por importação"),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const tenantId = requireCrmCustomerCommercialAccess(ctx);
      let imported = 0;
      let errors = 0;
      const errorMessages: string[] = [];

      for (const row of input.rows) {
        try {
          const customerType = parseCustomerType(row.customerType);
          const status = ["lead", "ativo", "inativo", "cancelado", "inadimplente"].includes(row.status ?? "")
            ? (row.status as any)
            : "lead";
          const origin = ["whatsapp", "instagram", "facebook", "site", "indicacao", "outro"].includes(row.origin ?? "")
            ? (row.origin as any)
            : "outro";

          await createCrmClient(tenantId, {
            customerType,
            companyName: row.companyName,
            responsibleName: row.responsibleName ?? "",
            cpfCnpj: row.cpfCnpj ?? "",
            phone: row.phone ?? "",
            whatsapp: row.whatsapp ?? "",
            email: row.email ?? "",
            address: row.address ?? "",
            city: row.city ?? "",
            state: (row.state ?? "").slice(0, 2),
            cep: row.cep ?? "",
            status,
            origin,
            internalResponsible: "",
            tags: "",
            observations: row.observations ?? "",
          });
          imported++;
        } catch (err: unknown) {
          errors++;
          errorMessages.push(`Linha "${row.companyName}": ${err instanceof Error ? err.message : "Erro desconhecido"}`);
        }
      }

      return { imported, errors, errorMessages };
    }),
});
