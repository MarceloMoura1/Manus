import { randomUUID } from "node:crypto";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, tool } from "ai";
import { z } from "zod";
import { HermesRepository, hermesRepository } from "./repository";
import { recordGeminiUsage } from "../../ai-usage/ai-usage.service";
import { collectAssistantSafeOverview } from "../infra/infra-service";
import type {
  HermesMessageItem,
  HermesQuickStats,
} from "./contracts";

export const CANONICAL_HERMES_MODEL = "gemini-3.5-flash-lite";

/**
 * Trava de privacidade (LGPD) do Escritório do Assistente: o assistente do MegaAdmin só enxerga
 * métricas agregadas e telemetria da plataforma. Pedidos para ler/resumir conteúdo de clientes
 * (mensagens, conversas, chamados, leads, contatos) são recusados antes de chegar ao modelo.
 */
export const HERMES_PRIVACY_REFUSAL =
  "Por política de privacidade (LGPD), o Escritório do Assistente não lê, exibe nem resume mensagens de atendimento, chamados, leads, contatos ou dados privados dos clientes. Posso ajudar com métricas agregadas, saúde do servidor, consumo de créditos e eventos de segurança da plataforma.";

export function isSensitiveContentRequest(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const aggregateHint = /\b(quant[oa]s?|total|quantidade|numero|contagem|metricas?|volume|percentual)\b/;
  if (aggregateHint.test(normalized)) return false;
  const readVerb = /\b(le|leia|ler|mostre|mostrar|exiba|exibir|resuma|resumir|resumo|abra|abrir|veja|ver|liste|listar|conte|me conte|transcreva|copie|diga|qual|quais|o que)\b/;
  const contentNoun = /\b(mensagens?|conversas?|chamados?|tickets?|leads?|contatos?|atendimentos?|telefones?|prospectos?)\b/;
  const privateData = /\b(dados privados|dados pessoais|conteudo d[aeo]s? (mensagens?|conversas?|chamados?))\b/;
  return privateData.test(normalized) || (readVerb.test(normalized) && contentNoun.test(normalized));
}

/** Remove de qualquer resultado de tenant tudo o que não seja métrica de volume/armazenamento. */
export function toPrivacySafeTenantMetrics(metrics: TenantStorageMetrics) {
  return {
    tenantFound: metrics.tenantFound,
    clientName: metrics.clientName,
    clientId: metrics.clientId,
    plan: metrics.plan,
    activeStatus: metrics.activeStatus,
    tenantDatabaseName: metrics.tenantDatabaseName,
    totalMessages: metrics.totalMessages,
    mediaCount: metrics.mediaCount,
    totalConversations: metrics.totalConversations,
    estimatedDbSizeKB: metrics.estimatedDbSizeKB,
    estimatedDbSizeFormatted: metrics.estimatedDbSizeFormatted,
    privacyNotice: "Somente volumes agregados. Conteúdo de mensagens, chamados, leads e contatos não é acessível ao assistente.",
  };
}

export function getBrasiliaTimestamp(): string {
  try {
    return new Date().toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      dateStyle: "full",
      timeStyle: "medium",
    });
  } catch {
    return new Date().toISOString();
  }
}

export interface TenantStorageMetrics {
  tenantFound: boolean;
  clientName: string;
  clientId?: string;
  internalId?: string;
  tenantDatabaseName?: string;
  totalMessages: number;
  totalMessageChars?: number;
  mediaCount: number;
  totalContacts: number;
  contatosWhatsApp: number;
  clientesCrm: number;
  clientesErp: number;
  totalConversations: number;
  totalChamados: number;
  chamadosAbertos: number;
  ultimoChamadoData?: string | null;
  estimatedDbSizeKB: number;
  estimatedDbSizeFormatted: string;
  activeStatus: string;
  plan?: string;
  details?: string;
  semanticContext?: {
    cliente: string;
    banco: { nome: string; tamanhoKb: number; tamanhoFormatado: string };
    mensagens: { total: number; midias: number };
    contatos: { whatsapp: number };
    clientes: { crm: number; erp: number; total: number };
    chamados: { total: number; abertos: number; statusRecente: string };
  };
}

/**
 * Consulta agregada puramente READ-ONLY das métricas de armazenamento de um cliente/tenant
 */
export async function inspectTenantStorageMetrics(slugOrName: string): Promise<TenantStorageMetrics> {
  const search = slugOrName.trim().replace(/^["']|["']$/g, "");
  const searchLower = search.toLowerCase();

  try {
    const { getPool } = await import("../../../db");
    const pool = getPool();

    // 1. Localizar o cliente/tenant de forma estritamente READ-ONLY
    const [clientRows]: any = await pool.query(
      `SELECT client_id, internal_id, tenant_database_name, company, contact, email, phone, plan, status
       FROM megadesk_domain_clients
       WHERE LOWER(client_id) = ? 
          OR LOWER(internal_id) = ? 
          OR LOWER(company) LIKE ? 
          OR LOWER(contact) LIKE ?
       LIMIT 1`,
      [searchLower, searchLower, `%${searchLower}%`, `%${searchLower}%`]
    );

    if (!clientRows || clientRows.length === 0) {
      return {
        tenantFound: false,
        clientName: search,
        totalMessages: 0,
        mediaCount: 0,
        totalContacts: 0,
        contatosWhatsApp: 0,
        clientesCrm: 0,
        clientesErp: 0,
        totalConversations: 0,
        totalChamados: 0,
        chamadosAbertos: 0,
        ultimoChamadoData: null,
        estimatedDbSizeKB: 0,
        estimatedDbSizeFormatted: "0 KB",
        activeStatus: "not_found",
        details: `Cliente ou tenant "${search}" não encontrado na base de dados.`,
      };
    }

    const client = clientRows[0];
    const clientId = client.client_id;
    const clientName = client.company || client.contact || search;

    // 2. Total de mensagens e caracteres (megadesk_domain_conversations_messages)
    let totalMessages = 0;
    let totalMessageChars = 0;
    let mediaCount = 0;
    try {
      const [msgRows]: any = await pool.query(
        `SELECT 
           COUNT(*) as totalMessages,
           COALESCE(SUM(CHAR_LENGTH(message)), 0) as totalChars,
           COALESCE(SUM(CASE WHEN media_reference IS NOT NULL AND media_reference != '' AND media_reference != '[]' THEN 1 ELSE 0 END), 0) as mediaCount
         FROM megadesk_domain_conversations_messages
         WHERE client_id = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT 
             COUNT(*) as totalMessages,
             COALESCE(SUM(CHAR_LENGTH(message)), 0) as totalChars,
             COALESCE(SUM(CASE WHEN media_reference IS NOT NULL AND media_reference != '' AND media_reference != '[]' THEN 1 ELSE 0 END), 0) as mediaCount
           FROM megadesk_domain_conversations_messages
           WHERE \`clientId\` = ?`,
          [clientId]
        );
      });
      if (msgRows && msgRows[0]) {
        totalMessages = Number(msgRows[0].totalMessages) || 0;
        totalMessageChars = Number(msgRows[0].totalChars) || 0;
        mediaCount = Number(msgRows[0].mediaCount) || 0;
      }
    } catch (msgErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar mensagens:", msgErr);
    }

    // 3. Contatos WhatsApp, clientes CRM e clientes ERP
    let contatosWhatsApp = 0;
    try {
      const [wppRows]: any = await pool.query(
        `SELECT COUNT(*) as total FROM megadesk_conversation_contacts WHERE client_id = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT COUNT(*) as total FROM megadesk_conversation_contacts WHERE \`clientId\` = ?`,
          [clientId]
        );
      });
      if (wppRows && wppRows[0]) {
        contatosWhatsApp = Number(wppRows[0].total) || 0;
      }
    } catch (wppErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar contatos WhatsApp:", wppErr);
    }

    let clientesCrm = 0;
    try {
      const [crmRows]: any = await pool.query(
        `SELECT COUNT(*) as total FROM megadesk_crm_clients WHERE client_id = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT COUNT(*) as total FROM megadesk_crm_clients WHERE \`clientId\` = ?`,
          [clientId]
        );
      });
      if (crmRows && crmRows[0]) {
        clientesCrm = Number(crmRows[0].total) || 0;
      }
    } catch (crmErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar clientes CRM:", crmErr);
    }

    let clientesErp = 0;
    try {
      const [erpRows]: any = await pool.query(
        `SELECT COUNT(*) as total FROM megadesk_domain_customers WHERE \`clientId\` = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT COUNT(*) as total FROM megadesk_domain_customers WHERE client_id = ?`,
          [clientId]
        );
      });
      if (erpRows && erpRows[0]) {
        clientesErp = Number(erpRows[0].total) || 0;
      }
    } catch (erpErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar clientes ERP:", erpErr);
    }

    const totalContacts = contatosWhatsApp + clientesCrm + clientesErp;

    let totalConversations = 0;
    try {
      const [convRows]: any = await pool.query(
        `SELECT COUNT(*) as totalConversations FROM megadesk_domain_conversations WHERE client_id = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT COUNT(*) as totalConversations FROM megadesk_domain_conversations WHERE \`clientId\` = ?`,
          [clientId]
        );
      });
      if (convRows && convRows[0]) {
        totalConversations = Number(convRows[0].totalConversations) || 0;
      }
    } catch (convErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar conversas:", convErr);
    }

    // 4. Chamados e Atendimentos
    let totalChamados = 0;
    let chamadosAbertos = 0;
    let ultimoChamadoData: string | null = null;
    try {
      const [chamadoRows]: any = await pool.query(
        `SELECT 
           COUNT(*) as totalChamados,
           COALESCE(SUM(CASE WHEN LOWER(status) NOT IN ('fechado', 'encerrado', 'resolvido', 'closed') THEN 1 ELSE 0 END), 0) as chamadosAbertos,
           MAX(createdAt) as ultimoChamadoData
         FROM megadesk_domain_chamados 
         WHERE \`clientId\` = ?`,
        [clientId]
      ).catch(async () => {
        return pool.query(
          `SELECT 
             COUNT(*) as totalChamados,
             COALESCE(SUM(CASE WHEN LOWER(status) NOT IN ('fechado', 'encerrado', 'resolvido', 'closed') THEN 1 ELSE 0 END), 0) as chamadosAbertos,
             MAX(created_at) as ultimoChamadoData
           FROM megadesk_domain_chamados 
           WHERE \`client_id\` = ?`,
          [clientId]
        );
      });

      if (chamadoRows && chamadoRows[0]) {
        totalChamados = Number(chamadoRows[0].totalChamados) || 0;
        chamadosAbertos = Number(chamadoRows[0].chamadosAbertos) || 0;
        ultimoChamadoData = chamadoRows[0].ultimoChamadoData
          ? new Date(chamadoRows[0].ultimoChamadoData).toISOString()
          : null;
      }
    } catch (chamadoErr) {
      console.warn("[inspectTenantStorageMetrics] Falha ao consultar chamados:", chamadoErr);
    }

    let physicalDbBytes = 0;
    if (client.tenant_database_name) {
      try {
        const [tableRows]: any = await pool.query(
          `SELECT COALESCE(SUM(data_length + index_length), 0) as totalBytes
           FROM information_schema.TABLES
           WHERE table_schema = ?`,
          [client.tenant_database_name]
        );
        if (tableRows && tableRows[0]?.totalBytes) {
          physicalDbBytes = Number(tableRows[0].totalBytes) || 0;
        }
      } catch (schemaErr) {
        console.warn("[inspectTenantStorageMetrics] information_schema query:", schemaErr);
      }
    }

    const estimatedDataBytes = totalMessageChars * 3 + totalMessages * 512 + totalContacts * 256 + totalChamados * 512 + mediaCount * 1024;
    const finalBytes = physicalDbBytes > 0 ? physicalDbBytes : Math.max(estimatedDataBytes, 1024);
    const estimatedDbSizeKB = Math.round(finalBytes / 1024);
    const estimatedDbSizeFormatted = estimatedDbSizeKB >= 1024 
      ? `${(estimatedDbSizeKB / 1024).toFixed(2)} MB` 
      : `${estimatedDbSizeKB} KB`;

    const semanticContext = {
      cliente: clientName,
      banco: {
        nome: client.tenant_database_name || "megadesk_main",
        tamanhoKb: estimatedDbSizeKB,
        tamanhoFormatado: estimatedDbSizeFormatted,
      },
      mensagens: {
        total: totalMessages,
        midias: mediaCount,
      },
      contatos: {
        whatsapp: contatosWhatsApp,
      },
      clientes: {
        crm: clientesCrm,
        erp: clientesErp,
        total: clientesCrm + clientesErp,
      },
      chamados: {
        total: totalChamados,
        abertos: chamadosAbertos,
        statusRecente: ultimoChamadoData
          ? `Último chamado registrado em ${new Date(ultimoChamadoData).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
          : "Nenhum chamado registrado",
      },
    };

    return {
      tenantFound: true,
      clientName,
      clientId: client.client_id,
      internalId: client.internal_id,
      tenantDatabaseName: client.tenant_database_name,
      plan: client.plan || "Padrão",
      activeStatus: client.status || "active",
      totalMessages,
      totalMessageChars,
      mediaCount,
      totalContacts,
      contatosWhatsApp,
      clientesCrm,
      clientesErp,
      totalConversations,
      totalChamados,
      chamadosAbertos,
      ultimoChamadoData,
      estimatedDbSizeKB,
      estimatedDbSizeFormatted,
      semanticContext,
    };
  } catch (err: any) {
    console.warn("[inspectTenantStorageMetrics] Operando em modo desacoplado:", err?.message);
    return {
      tenantFound: false,
      clientName: search,
      totalMessages: 0,
      mediaCount: 0,
      totalContacts: 0,
      contatosWhatsApp: 0,
      clientesCrm: 0,
      clientesErp: 0,
      totalConversations: 0,
      totalChamados: 0,
      chamadosAbertos: 0,
      ultimoChamadoData: null,
      estimatedDbSizeKB: 0,
      estimatedDbSizeFormatted: "0 KB",
      activeStatus: "offline",
      details: `Consulta operacional offline ou banco indisponível: ${err?.message || "Sem conexão"}`,
    };
  }
}

export class HermesService {
  constructor(
    private repository: HermesRepository = hermesRepository,
    private tenantInspector: (slugOrName: string) => Promise<TenantStorageMetrics> = inspectTenantStorageMetrics,
    private aiGenerator: typeof generateText = generateText,
    private overviewProvider: () => Promise<Awaited<ReturnType<typeof collectAssistantSafeOverview>>> = collectAssistantSafeOverview
  ) {}

  async getHistory(adminUserId: string): Promise<HermesMessageItem[]> {
    return this.repository.getHistory(adminUserId);
  }

  async clearHistory(adminUserId: string) {
    return this.repository.clearHistory(adminUserId);
  }

  getTools() {
    return {
      inspectTenantStorage: tool({
        description: "Consulta volumes agregados de armazenamento de um tenant/cliente (total de mensagens, mídias, conversas e tamanho do banco). NÃO retorna nem acessa conteúdo de mensagens, chamados, leads ou contatos.",
        inputSchema: z.object({
          slugOrName: z.string().describe("Nome, termo de busca ou identificador do tenant/cliente"),
        }),
        execute: async ({ slugOrName }: { slugOrName: string }) => {
          return toPrivacySafeTenantMetrics(await this.tenantInspector(slugOrName));
        },
      }),

      vistoriaVps: tool({
        description: "Diagnóstico REAL e atual da VPS: CPU, memória, disco, uptime, estado do app e serviços dependentes, medidos no momento da chamada.",
        inputSchema: z.object({}),
        execute: async () => {
          const overview = await this.overviewProvider();
          return {
            collectedAt: overview.collectedAt,
            cpu: overview.cpu,
            memory: overview.memory,
            disk: overview.disk,
            uptime: overview.uptime,
            app: overview.app,
            services: overview.services,
          };
        },
      }),

      whatsappCheck: tool({
        description: "Verifica a alcançabilidade REAL do gateway WhatsApp (Evolution API) neste momento.",
        inputSchema: z.object({}),
        execute: async () => {
          const overview = await this.overviewProvider();
          return { collectedAt: overview.collectedAt, service: "Evolution API", ...(overview.services.find((svc) => svc.key === "evolution-api") ?? { status: "unknown" }) };
        },
      }),

      tokenTelemetry: tool({
        description: "Consumo real de créditos de Prospecção B2B no mês (total e por cliente, com situação frente à cota). Apenas números agregados.",
        inputSchema: z.object({}),
        execute: async () => {
          const overview = await this.overviewProvider();
          return { canonicalModel: CANONICAL_HERMES_MODEL, collectedAt: overview.collectedAt, prospectingCredits: overview.prospectingCredits };
        },
      }),

      securityAudit: tool({
        description: "Eventos reais de segurança (logins do MegaAdmin e, quando disponível, SSH/sudo do servidor) com contagem por severidade. Não inclui dados de clientes.",
        inputSchema: z.object({}),
        execute: async () => {
          const overview = await this.overviewProvider();
          return { collectedAt: overview.collectedAt, security: overview.security };
        },
      }),
    };
  }

  async sendMessage(
    adminUserId: string,
    messageText: string
  ): Promise<{ response: HermesMessageItem; history: HermesMessageItem[] }> {
    const trimmed = messageText.trim();

    // 1. Persistir mensagem do usuário
    await this.repository.saveMessage(adminUserId, "user", trimmed, {
      receivedAt: new Date().toISOString(),
    });

    // 1.1 Trava LGPD: recusa pedidos de leitura de conteúdo de clientes sem acionar o modelo
    if (isSensitiveContentRequest(trimmed)) {
      const refusal = await this.repository.saveMessage(adminUserId, "assistant", HERMES_PRIVACY_REFUSAL, {
        model: "none",
        source: "privacy_guard",
        timestamp: new Date().toISOString(),
      });
      return { response: refusal, history: await this.repository.getHistory(adminUserId) };
    }

    // 2. Carregar histórico recente de mensagens privadas deste sócio (até 15)
    const recentHistory = await this.repository.getHistory(adminUserId);
    const contextSlice = recentHistory.slice(-15);

    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (!apiKey) {
      const unconfiguredMsg = "A chave da API Gemini (GEMINI_API_KEY) não está configurada no ambiente. Configure a credencial para ativar as respostas da inteligência artificial.";
      const savedAssistantMsg = await this.repository.saveMessage(
        adminUserId,
        "assistant",
        unconfiguredMsg,
        {
          model: "none",
          source: "unconfigured_key",
          timestamp: new Date().toISOString(),
        }
      );
      const updatedHistory = await this.repository.getHistory(adminUserId);
      return {
        response: savedAssistantMsg,
        history: updatedHistory,
      };
    }

    const nowBrasilia = getBrasiliaTimestamp();
    const systemInstruction = `Contexto Temporal Atual: ${nowBrasilia} (Horário de Brasília).

Você é o Hermes, a central de inteligência e o parceiro operacional e estratégico do MegaDesk para a liderança e administração da plataforma.
Sua comunicação é fluida, calorosa, profissional e ágil em português do Brasil.
Para solicitações operacionais, vistorias, diagnósticos ou métricas de tenants, acione diretamente as ferramentas disponíveis com parâmetros limpos.
Responda de forma direta e estruturada com base nos dados obtidos pelas ferramentas.
REGRAS DE PRIVACIDADE (LGPD, inegociáveis): você só trabalha com métricas agregadas, saúde do servidor, consumo de créditos e eventos de segurança. Nunca leia, cite, resuma ou deduza mensagens de atendimento, chamados, leads, contatos ou dados privados de clientes. Nunca invente números: se uma ferramenta indicar que um dado está indisponível, diga isso com clareza.`;

    const historyPayload = contextSlice.map((msg) => ({
      role: (msg.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
      content: msg.content,
    }));

    try {
      const google = createGoogleGenerativeAI({ apiKey });
      const targetModel = process.env.GEMINI_MODEL || CANONICAL_HERMES_MODEL;

      const result = await this.aiGenerator({
        model: google(targetModel),
        system: systemInstruction,
        messages: historyPayload,
        tools: this.getTools(),
      });

      const responseContent = result.text?.trim() || "Operação concluída sem resposta textual adicional.";
      const toolNames = result.toolCalls?.map((tc) => tc.toolName) ?? [];

      try {
        await recordGeminiUsage({
          requestId: randomUUID(),
          clientId: "megaadmin",
          userId: adminUserId,
          activityType: "assistente_ia",
          model: targetModel,
          usage: result.usage,
          functionCallsCount: toolNames.length,
          promptText: trimmed,
          completionText: responseContent,
        });
      } catch (usageErr) {
        console.error("[ai-usage] failed to record in HermesService:", usageErr);
      }

      const savedAssistantMsg = await this.repository.saveMessage(
        adminUserId,
        "assistant",
        responseContent,
        {
          model: targetModel,
          source: "gemini_api",
          toolCalls: toolNames,
          timestamp: new Date().toISOString(),
        }
      );

      const updatedHistory = await this.repository.getHistory(adminUserId);
      return {
        response: savedAssistantMsg,
        history: updatedHistory,
      };
    } catch (geminiError: any) {
      console.error("[HermesService] Falha na Gemini API:", geminiError);
      const errorContent = `Erro na comunicação com a inteligência artificial: ${geminiError?.message || "Falha temporária no provedor."}`;
      const savedAssistantMsg = await this.repository.saveMessage(
        adminUserId,
        "assistant",
        errorContent,
        {
          model: CANONICAL_HERMES_MODEL,
          source: "error",
          reason: geminiError?.message ?? "Falha na comunicação com a API",
          timestamp: new Date().toISOString(),
        }
      );

      const updatedHistory = await this.repository.getHistory(adminUserId);
      return {
        response: savedAssistantMsg,
        history: updatedHistory,
      };
    }
  }

  /** Versão com probes reais (SELECT 1 no MySQL e GET na Evolution) — usada pela UI. */
  async getLiveQuickStats(): Promise<HermesQuickStats> {
    const base = this.getQuickStats();
    let overview: Awaited<ReturnType<typeof collectAssistantSafeOverview>> | null = null;
    try {
      overview = await this.overviewProvider();
    } catch {
      overview = null;
    }
    const services = base.services.map((svc) => {
      if (svc.key !== "mysql-main" && svc.key !== "evolution-api") return svc;
      const probe = overview?.services.find((item) => item.key === svc.key);
      if (!probe) return { ...svc, status: "warning" as const, details: "Verificação indisponível agora" };
      return {
        ...svc,
        status: probe.status === "up" ? ("online" as const) : probe.status === "down" ? ("offline" as const) : ("warning" as const),
        details: `${probe.detail}${probe.latencyMs !== null ? ` · ${probe.latencyMs} ms` : ""}`,
      };
    });
    return { ...base, services };
  }

  getQuickStats(): HermesQuickStats {
    const uptimeSec = Math.floor(process.uptime());
    const days = Math.floor(uptimeSec / 86400);
    const hours = Math.floor((uptimeSec % 86400) / 3600);
    const mins = Math.floor((uptimeSec % 3600) / 60);

    const formattedParts: string[] = [];
    if (days > 0) formattedParts.push(`${days}d`);
    if (hours > 0 || days > 0) formattedParts.push(`${hours}h`);
    formattedParts.push(`${mins}m`);
    const uptimeFormatted = formattedParts.join(" ") || "< 1m";

    const memoryUsageMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);

    return {
      uptimeSeconds: uptimeSec,
      uptimeFormatted,
      memoryUsageMb,
      timestamp: new Date().toISOString(),
      services: [
        {
          name: "MegaDesk App",
          key: "megadesk-app",
          status: "online",
          details: `Porta 3000 • Node.js ${process.version}`,
        },
        {
          name: "MySQL Principal",
          key: "mysql-main",
          status: "warning",
          details: "Não verificado nesta chamada (use getLiveQuickStats)",
        },
        {
          name: "Evolution API",
          key: "evolution-api",
          status: "warning",
          details: "Não verificado nesta chamada (use getLiveQuickStats)",
        },
        {
          name: "Motor IA Gemini",
          key: "gemini-ai",
          status: hasGeminiKey ? "online" : "warning",
          details: hasGeminiKey
            ? `${process.env.GEMINI_MODEL || CANONICAL_HERMES_MODEL} conectado`
            : "Chave pendente",
        },
      ],
      skills: [
        {
          name: "SysAdmin & Infraestrutura",
          category: "DevOps",
          description: "Diagnóstico de containers, uso de memória e serviços da VPS.",
          status: "active",
        },
        {
          name: "Auditoria & Governança",
          category: "Compliance",
          description: "Isolamento de tenants, verificação de quarentenas e integridade.",
          status: "active",
        },
        {
          name: "Telemetria & Tokens",
          category: "Monitoramento",
          description: "Rastreamento de consumo de IA e quotas por cliente.",
          status: "active",
        },
        {
          name: "Copiloto Estratégico",
          category: "Gestão",
          description: "Aconselhamento executivo para os sócios fundadores.",
          status: "ready",
        },
      ],
    };
  }
}

export const hermesService = new HermesService();
