/**
 * Bot Module — Cognitive Fallback Engine (Gemini + ERP/CRM Tools)
 * Processa mensagens em linguagem natural recebidas pelo WhatsApp
 * utilizando o Gemini com persona configurada do tenant e ferramentas do ERP/CRM.
 *
 * Política de Transbordo Elegante:
 * - Para orçamentos, cotações de produtos/serviços e dúvidas comerciais específicas,
 *   a IA acolhe o cliente, pede detalhes contextuais se útil e
 *   transfere para a equipe humana especializada.
 * - NUNCA inventa valores nem diz que o produto não existe.
 * - Elimina qualquer loop de saudação estática ("Olá! Como posso ajudar...").
 */

import { randomUUID } from "node:crypto";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, tool, isStepCount } from "ai";
import { z } from "zod";
import { getPool } from "../../db";
import { getClientGeminiToken } from "../../gemini-client";
import { queryErpProducts, queryTicketsByPhone, saveLead } from "./bot.router";
import { checkBotEligibility, deliverBotMessage, transferConversationToHuman } from "./bot-runtime";
import { recordGeminiUsage } from "../ai-usage/ai-usage.service";
import { formatTenantMemoryForPrompt, getTenantAiMemory, getTenantCompanyName } from "../ai-memory/tenant-ai-memory";
import { getTenantNicheContext, hasTenantDeliveryAccess } from "../niche-guard";
import { getRestaurantMenuCatalog, ingestExternalDeliveryOrder } from "../delivery/delivery.service";
import {
  findLatestEditableRestaurantOrderForPhone,
  lookupRestaurantCustomerByPhone,
  matchRestaurantCatalogItems,
  modifyPendingRestaurantOrderFromBot,
  normalizeRestaurantPaymentMethod,
} from "../delivery/restaurant-bot.service";
import { DEFAULT_BOT_SETTINGS, getBotSettings, stripEmojisFromText } from "./bot-settings.service";
import {
  ensurePipelineQualificationOpportunity,
  executeDismissB2bProspect,
  executeQualifyB2bProspect,
  executeRecordB2bInterestProgress,
  formatB2bHandoffMessage,
  isCommercialQualificationReason,
  loadB2bProspectingContext,
} from "../crm/prospecting/prospecting-triage";
import {
  formatHumanizedWhatsappReply,
  getBrasiliaClock,
  matchesPortfolioTrigger,
} from "../crm/prospecting/brasilia-greeting";
import {
  buildB2bSystemInstruction,
  enforceB2bIdentityGuard,
  isExplicitPdfResendRequest,
  isSimpleAcknowledgement,
  resolveB2bIdentityLabel,
} from "../crm/prospecting/b2b-prompt-builder";
import {
  buildPortfolioDownloadUrl,
  readPortfolioPdfFromDisk,
  type ProspectingPortfolioFileMeta,
} from "../crm/prospecting/portfolio-storage";

export interface ProcessBotMessageInput {
  tenantId: string;
  conversationId: string;
  phone: string;
  text: string;
  customerName?: string;
  isB2bProspecting?: boolean;
  now?: Date;
}

export interface BotProcessOutcome {
  replied: boolean;
  replyText?: string;
  transferredToHuman?: boolean;
  portfolioSent?: boolean;
  error?: string;
}

const activeCognitiveTurns = new Set<string>();

export const ELEGANT_TRANSFER_MESSAGE =
  "Compreendi perfeitamente o seu pedido! Estou encaminhando a sua solicitação para um de nossos especialistas para confirmar esses detalhes para você. Aguarde só um instante que nossa equipe já vai te responder por aqui.";

/**
 * Obtém a chave de API do Gemini configurada exclusivamente para o tenant (sem fallback global).
 */
async function getGeminiApiKey(tenantId: string): Promise<string | null> {
  try {
    const tenantKey = await getClientGeminiToken(tenantId);
    const trimmed = tenantKey?.trim() ?? "";
    return trimmed.length > 5 ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Motor cognitivo de resposta do Bot via Gemini com Política de Transbordo Elegante.
 */
export async function processCognitiveBotMessage(
  input: ProcessBotMessageInput
): Promise<BotProcessOutcome> {
  const { tenantId, conversationId, phone, text, customerName } = input;
  const now = input.now ?? new Date();
  const cognitiveTurnKey = `${tenantId}:${conversationId}`;

  if (activeCognitiveTurns.has(cognitiveTurnKey)) {
    console.log(`[BotGeminiEngine] Turno concorrente bloqueado para evitar duplicidade: ${cognitiveTurnKey}`);
    return { replied: false, error: "CONCURRENT_TURN_BLOCKED" };
  }
  activeCognitiveTurns.add(cognitiveTurnKey);

  try {
    const pool = getPool();

    // 1. Verifica elegibilidade da conversa via runtime compartilhado
    const eligibility = await checkBotEligibility(tenantId, conversationId);
    if (!eligibility.eligible) {
      console.log(`[BotGeminiEngine] Conversa ${conversationId} ignorada: ${eligibility.reason}`);
      return { replied: false, error: eligibility.reason };
    }

    // 2. Busca o nome da empresa, configurações do bot, roteiros ativos e base de conhecimento do tenant
    const botSettings = await getBotSettings(tenantId, pool).catch(() => DEFAULT_BOT_SETTINGS);
    const companyName = await getTenantCompanyName(tenantId, pool);
    const tenantMemory = await getTenantAiMemory(tenantId, pool).catch(() => null);
    const tenantMemoryBlock = formatTenantMemoryForPrompt(companyName, tenantMemory);
    const nicheCtx = await getTenantNicheContext(tenantId, pool).catch(() => null);
    const isRestaurantNiche = hasTenantDeliveryAccess(nicheCtx);
    const restaurantMenu = isRestaurantNiche
      ? await getRestaurantMenuCatalog(tenantId, undefined, pool).catch(() => [])
      : [];
    const restaurantCustomer =
      isRestaurantNiche && !input.isB2bProspecting
        ? await lookupRestaurantCustomerByPhone(tenantId, phone, pool).catch(() => null)
        : null;
    const recentEditableOrder =
      isRestaurantNiche && !input.isB2bProspecting
        ? await findLatestEditableRestaurantOrderForPhone(tenantId, phone, pool).catch(() => null)
        : null;
    const b2bCtx = input.isB2bProspecting
      ? await loadB2bProspectingContext(tenantId, conversationId, pool).catch(() => null)
      : null;

    let activeScripts: Array<{ name: string; description: string; systemPrompt: string; initialMessage: string }> = [];
    try {
      const [scriptRows] = (await pool.execute(
        `SELECT name, description, system_prompt, initial_message
         FROM megadesk_domain_bot_scripts
         WHERE client_id = ? AND active = 1
         ORDER BY created_at ASC
         LIMIT 10`,
        [tenantId]
      )) as any[];
      activeScripts = (scriptRows || []).map((r: any) => ({
        name: String(r.name || ""),
        description: String(r.description || ""),
        systemPrompt: String(r.system_prompt || ""),
        initialMessage: String(r.initial_message || ""),
      }));
    } catch {
      activeScripts = [];
    }

    const activeScriptsBlock =
      activeScripts.length > 0
        ? `\n\n=== ROTEIROS ATIVOS DO CLIENTE ===\n${activeScripts
            .map(
              (s, idx) =>
                `${idx + 1}. Roteiro "${s.name}"${s.description ? ` (${s.description})` : ""}:\n   - Instrução: ${s.systemPrompt}${
                  s.initialMessage ? `\n   - Texto pronto / Mensagem inicial: ${s.initialMessage}` : ""
                }`
            )
            .join("\n")}`
        : "";

    const apiKey = await getGeminiApiKey(tenantId);
    if (!apiKey) {
      console.info(
        `[BotGeminiEngine] Bot IA pausado: chave API Gemini não configurada para o cliente (${tenantId})`
      );
      return { replied: false, error: "MISSING_TENANT_GEMINI_KEY" };
    }

    // 3. Carrega histórico recente da conversa (últimas 8 mensagens) incluindo tipo de mídia
    const [msgRows] = await pool.execute(
      `SELECT sender, message, direction, message_type AS messageType
       FROM megadesk_domain_conversations_messages
       WHERE conversation_id = ? AND client_id = ?
       ORDER BY timestamp DESC
       LIMIT 8`,
      [conversationId, tenantId]
    ) as any[];

    const historyMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
    const ordered = (msgRows || []).reverse();
    let historyHasSentDocument = false;
    for (const m of ordered) {
      const content = String(m.message || "").trim();
      const isDoc = String(m.messageType || m.message_type || "").toLowerCase() === "document";
      if (!content && !isDoc) continue;
      if (m.sender === "customer" || m.direction === "inbound") {
        historyMessages.push({ role: "user", content });
      } else {
        if (isDoc) {
          historyHasSentDocument = true;
          historyMessages.push({
            role: "assistant",
            content: `[PORTFÓLIO PDF ENVIADO ANTERIORMENTE]\n${content}`,
          });
        } else {
          historyMessages.push({ role: "assistant", content });
        }
      }
    }

    // Gemini exige que o histórico comece com turno de usuário e termine com turno de usuário
    while (historyMessages.length > 0 && historyMessages[0].role === "assistant") {
      historyMessages.shift();
    }

    const lastHist = historyMessages[historyMessages.length - 1];
    if (!lastHist || lastHist.role !== "user" || lastHist.content !== text.trim()) {
      historyMessages.push({ role: "user", content: text.trim() });
    }

    // 3.5 Em modo B2B, verifica ANTES do prompt/tools se já enviamos o PDF nas últimas 24h
    const b2bPortfolioFiles: ProspectingPortfolioFileMeta[] =
      b2bCtx?.aiProfile?.portfolioFiles ?? [];
    let portfolioAlreadySentRecently = historyHasSentDocument;
    if (b2bCtx?.isB2bProspecting && b2bPortfolioFiles.length > 0 && !portfolioAlreadySentRecently) {
      try {
        const [sentDocRows] = (await pool.execute(
          `SELECT message_id
           FROM megadesk_domain_conversations_messages
           WHERE conversation_id = ? AND client_id = ? AND message_type = 'document'
             AND sender = 'bot'
             AND timestamp >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
           LIMIT 1`,
          [conversationId, tenantId]
        )) as any[];
        portfolioAlreadySentRecently = Boolean(sentDocRows?.length);
      } catch {
        portfolioAlreadySentRecently = false;
      }
    }
    const explicitPdfResendRequested = isExplicitPdfResendRequest(text);
    const simpleAckMessage = isSimpleAcknowledgement(text);
    const allowPortfolioPdfThisTurn =
      Boolean(b2bCtx?.isB2bProspecting) &&
      b2bPortfolioFiles.length > 0 &&
      !simpleAckMessage &&
      (!portfolioAlreadySentRecently || explicitPdfResendRequested);

    // 4. Declaração das ferramentas cognitivas integradas ao ERP/CRM
    let requestedHumanTransfer = false;
    let b2bTriageHandled = false;
    let b2bProgressRecorded = false;
    let b2bQualifiedHandoffText: string | null = null;
    let b2bPortfolioRequestedByTool = false;
    let b2bPortfolioFileIdRequested: string | null = null;
    let transferReason = "Solicitado via atendimento inteligente";
    const brasiliaClock = getBrasiliaClock(now);
    const portfolioTriggerMatch = allowPortfolioPdfThisTurn
      ? matchesPortfolioTrigger(text, b2bCtx?.aiProfile?.portfolioTriggers)
      : { matched: false, matchedTrigger: null };

    const tools: Record<string, any> = {
      get_erp_products: tool({
        description: "Consulta o catálogo de produtos e serviços do ERP, seus preços e disponibilidade em estoque.",
        inputSchema: z.object({
          search: z.string().optional().describe("Termo de busca, nome do produto, serviço ou código"),
        }),
        execute: async ({ search }: { search?: string }) => {
          try {
            const queryTerm = (search || text || "").trim();
            const results = await queryErpProducts(tenantId, queryTerm);
            if (results.length === 0) {
              return {
                found: false,
                message: "Item não localizado no catálogo padrão ou requer cotação personalizada. Acolha cordialmente o cliente, informe que a equipe especializada irá verificar a disponibilidade e valores exatos, solicite detalhes contextuais se útil, e acione transfer_to_human.",
              };
            }
            return {
              found: true,
              products: results.slice(0, 5).map(p => ({
                nome: p.name,
                preco: `R$ ${p.price.toFixed(2).replace(".", ",")}`,
                disponivel: p.inStock ? "Em estoque" : "Indisponível no momento",
              })),
            };
          } catch (err: any) {
            return {
              found: false,
              error: err?.message || "Erro na consulta ao catálogo. Transfira para a equipe humana.",
            };
          }
        },
      } as any),

      get_open_tickets: tool({
        description: "Consulta chamados de suporte abertos ou recentes vinculados ao telefone do cliente.",
        inputSchema: z.object({
          phone: z.string().optional().describe("Número de telefone a consultar. Se omitido, usa o do cliente atual."),
        }),
        execute: async ({ phone: queryPhone }: { phone?: string }) => {
          try {
            const phoneToUse = queryPhone || phone;
            const tickets = await queryTicketsByPhone(tenantId, phoneToUse);
            if (tickets.length === 0) {
              return { found: false, message: "Nenhum chamado aberto encontrado para este número." };
            }
            return {
              found: true,
              tickets: tickets.slice(0, 5).map(t => ({
                numero: `#${t.number}`,
                titulo: t.title,
                status: t.status,
                data: t.createdAt,
              })),
            };
          } catch (err: any) {
            return { found: false, error: err?.message || "Erro ao consultar chamados." };
          }
        },
      } as any),

      capture_lead: tool({
        description: "Registra ou atualiza os dados cadastrais e interesse do cliente (lead) no CRM.",
        inputSchema: z.object({
          name: z.string().optional().describe("Nome do contato ou cliente"),
          phone: z.string().optional().describe("Telefone de contato"),
          email: z.string().optional().describe("E-mail de contato"),
          notes: z.string().describe("Resumo da necessidade, interesse ou observações do cliente"),
        }),
        execute: async ({ name, phone: leadPhone, email, notes }: { name?: string; phone?: string; email?: string; notes: string }) => {
          try {
            const res = await saveLead(tenantId, {
              name: name || customerName,
              phone: leadPhone || phone,
              email,
              notes,
            });
            try {
              await pool.execute(
                `UPDATE megadesk_domain_conversations
                 SET crm_client_id = COALESCE(crm_client_id, ?), updated_at = NOW()
                 WHERE client_id = ? AND conversation_id = ?`,
                [res.lead.crmClientId, tenantId, conversationId]
              );
              await ensurePipelineQualificationOpportunity(
                {
                  tenantId,
                  conversationId,
                  crmClientId: res.lead.crmClientId,
                  title: `${name || customerName || "Lead"} — ${notes.slice(0, 90)}`,
                  summary: notes,
                  sourceLabel: "Atendimento IA",
                },
                { pool }
              );
              b2bTriageHandled = true;
            } catch (pipelineErr) {
              console.error("[BotGeminiEngine] Falha ao criar oportunidade em Qualificação via capture_lead:", pipelineErr);
            }
            return {
              success: true,
              message: "Lead registrado/atualizado e qualificado no Funil de Vendas com sucesso.",
              leadId: res.lead.crmClientId,
            };
          } catch (err: any) {
            return { success: false, error: err?.message || "Erro ao salvar lead no CRM." };
          }
        },
      } as any),

      transfer_to_human: tool({
        description: "Transfere o atendimento imediatamente para a equipe de especialistas humanos e silencia o robô por 24h.",
        inputSchema: z.object({
          reason: z.string().optional().describe("Motivo da transferência para atendente humano"),
        }),
        execute: async ({ reason }: { reason?: string }) => {
          if (reason) transferReason = reason;
          // Em Prospecção B2B, qualquer transferência por interesse deve qualificar no Funil de Vendas
          if (b2bCtx?.isB2bProspecting && !b2bTriageHandled) {
            try {
              const res = await executeQualifyB2bProspect(
                {
                  tenantId,
                  conversationId,
                  phone,
                  summary: (reason || text || "Interesse demonstrado via Prospecção B2B").trim(),
                  contactName: customerName,
                },
                { pool }
              );
              b2bTriageHandled = true;
              const customHandoff = formatB2bHandoffMessage(
                b2bCtx.aiProfile?.handoffMessage,
                { empresa: b2bCtx.companyName, contato: customerName }
              );
              b2bQualifiedHandoffText = customHandoff;
              return {
                ...res,
                transferred: true,
                ...(customHandoff ? { handoffMessage: customHandoff } : {}),
                message: customHandoff
                  ? "Lead qualificado no Funil de Vendas e transferido para fila humana. Envie exatamente a mensagem de encaminhamento configurada."
                  : "Lead qualificado no Funil de Vendas e transferido para fila humana. Gere agora uma resposta final curta, natural e contextualizada com base na conversa avisando que o time comercial dará sequência.",
              };
            } catch (err: any) {
              console.error("[BotGeminiEngine] Falha ao qualificar B2B via transfer_to_human:", err);
            }
          } else if (!b2bTriageHandled && isCommercialQualificationReason(reason || text)) {
            try {
              const summaryText = (reason || text || "Interesse comercial identificado no atendimento").trim();
              const leadRes = await saveLead(tenantId, {
                name: customerName || phone,
                phone,
                notes: summaryText,
              });
              await pool.execute(
                `UPDATE megadesk_domain_conversations
                 SET crm_client_id = COALESCE(crm_client_id, ?), updated_at = NOW()
                 WHERE client_id = ? AND conversation_id = ?`,
                [leadRes.lead.crmClientId, tenantId, conversationId]
              );
              await ensurePipelineQualificationOpportunity(
                {
                  tenantId,
                  conversationId,
                  crmClientId: leadRes.lead.crmClientId,
                  title: `${customerName || "Lead"} — ${summaryText.slice(0, 90)}`,
                  summary: summaryText,
                  sourceLabel: "Atendimento IA",
                },
                { pool }
              );
              b2bTriageHandled = true;
            } catch (pipelineErr) {
              console.error("[BotGeminiEngine] Falha ao qualificar lead comercial no Funil via transfer_to_human:", pipelineErr);
            }
          }
          requestedHumanTransfer = true;
          return {
            transferred: true,
            message: `Atendimento transferido para fila humana com sucesso. Motivo: ${transferReason}`,
          };
        },
      } as any),

      record_b2b_interest_progress: tool({
        description:
          "Registra imediatamente o progresso de interesse inicial de um prospect B2B quando ele respondeu demonstrando interesse (sem ser apenas recusa ou navegação de URA), mantendo-o em Em Qualificação enquanto você coleta detalhes finais antes de qualificar no funil.",
        inputSchema: z.object({
          summary: z
            .string()
            .min(5)
            .describe("Resumo breve do avanço ou interesse demonstrado pelo contato nesta mensagem"),
        }),
        execute: async ({ summary }: { summary: string }) => {
          try {
            const res = await executeRecordB2bInterestProgress(
              { tenantId, conversationId, summary },
              { pool }
            );
            b2bProgressRecorded = true;
            return {
              ...res,
              message: "Progresso da triagem salvo no CRM em tempo real. Agora faça apenas a pergunta curta para coletar os dados do orçamento e aguarde o cliente responder.",
            };
          } catch (err: any) {
            return {
              success: false,
              error: err?.message || "Falha ao registrar progresso B2B.",
            };
          }
        },
      } as any),

      qualify_b2b_prospect: tool({
        description:
          "Qualifica uma empresa prospectada via B2B SOMENTE quando ela já informou a demanda/itens/prazo necessários OU pediu explicitamente para falar com um atendente/orçamentista. Cria o card na etapa Qualificação do Funil de Vendas, gera tarefa de retorno em Atividades e transfere a conversa para a fila humana.",
        inputSchema: z.object({
          summary: z
            .string()
            .min(5)
            .describe("Resumo objetivo do que o cliente precisa (itens/serviço, data ou prazo, quantidade e cidade/local)"),
          estimatedValue: z
            .number()
            .min(0)
            .optional()
            .describe("Valor estimado em reais se mencionado pelo contato (padrão 0)"),
          contactName: z
            .string()
            .optional()
            .describe("Nome do decisor ou contato caso ele tenha se identificado"),
        }),
        execute: async ({
          summary,
          estimatedValue,
          contactName,
        }: {
          summary: string;
          estimatedValue?: number;
          contactName?: string;
        }) => {
          try {
            const res = await executeQualifyB2bProspect(
              {
                tenantId,
                conversationId,
                phone,
                summary,
                estimatedValue,
                contactName,
              },
              { pool }
            );
            b2bTriageHandled = true;
            const customHandoff = formatB2bHandoffMessage(
              b2bCtx?.aiProfile?.handoffMessage,
              {
                empresa: b2bCtx?.companyName,
                contato: contactName || customerName,
              }
            );
            b2bQualifiedHandoffText = customHandoff;
            return {
              ...res,
              ...(customHandoff ? { handoffMessage: customHandoff } : {}),
              message: customHandoff
                ? "Lead qualificado no Funil de Vendas, atividade criada e conversa transferida para especialista humano."
                : "Lead qualificado no Funil de Vendas, atividade criada e conversa transferida para especialista humano. Escreva agora uma resposta final curta, natural e contextualizada com o que o cliente informou, confirmando que nosso time comercial já vai retornar com o orçamento.",
            };
          } catch (err: any) {
            console.error("[B2B Qualify] Erro ao executar qualify_b2b_prospect:", err);
            return {
              success: false,
              error: err?.message || "Falha ao qualificar prospect B2B.",
            };
          }
        },
      } as any),

      dismiss_b2b_prospect: tool({
        description:
          "Marca uma empresa prospectada via B2B como Descartado / Sem Interesse quando o contato informar que não precisa no momento, já possui fornecedor ou não tem interesse, encerrando a atuação da IA sem gerar card no Funil.",
        inputSchema: z.object({
          reason: z
            .string()
            .min(3)
            .describe("Motivo informado (ex: Sem demanda no momento, Já possui fornecedor, Número incorreto)"),
        }),
        execute: async ({ reason }: { reason: string }) => {
          try {
            const res = await executeDismissB2bProspect(
              { tenantId, conversationId, reason },
              { pool }
            );
            b2bTriageHandled = true;
            return {
              ...res,
              message:
                "Lead marcado como Sem Interesse / Descartado e IA encerrada. Agradeça cordialmente pela atenção e despeça-se de forma breve.",
            };
          } catch (err: any) {
            console.error("[B2B Dismiss] Erro ao executar dismiss_b2b_prospect:", err);
            return {
              success: false,
              error: err?.message || "Falha ao registrar descarte B2B.",
            };
          }
        },
      } as any),
    };

    if (allowPortfolioPdfThisTurn) {
      tools.send_b2b_portfolio_pdf = tool({
        description:
          "Anexa e envia o PDF oficial do portfólio/catálogo da empresa para o lead no WhatsApp quando ele pedir ou aceitar receber o material. Use no máximo uma vez por turno e acompanhe com uma mensagem curta e natural confirmando o envio.",
        inputSchema: z.object({
          fileId: z
            .string()
            .optional()
            .describe("ID opcional de um arquivo específico do portfólio; se omitido, envia o PDF principal configurado."),
        }),
        execute: async ({ fileId }: { fileId?: string }) => {
          b2bPortfolioRequestedByTool = true;
          b2bPortfolioFileIdRequested = fileId?.trim() || null;
          return {
            queuedForDelivery: true,
            filesAvailable: b2bPortfolioFiles.map((f) => ({ id: f.id, fileName: f.fileName })),
            message:
              "O PDF do portfólio será enviado junto com a sua resposta. Escreva apenas 1 ou 2 frases curtas e naturais confirmando o envio do material e se colocando à disposição (sem textão).",
          };
        },
      } as any);
    }

    // Ferramentas exclusivas para tenants do nicho Restaurante:
    // batimento de cardápio, criação de pedido (Entrega ou Pessoalmente) em "Novo Pedido" e alteração de pedido recém-criado.
    if (isRestaurantNiche) {
      tools.validate_restaurant_menu_items = tool({
        description:
          "Valida itens solicitados pelo cliente contra o cardápio oficial do restaurante (ERP > Produtos), retornando preços exatos, candidatos em caso de ambiguidade ou itens não encontrados. Use sempre que precisar conferir preços, quantidades ou tirar ambiguidades antes de apresentar o resumo.",
        inputSchema: z.object({
          items: z
            .array(
              z.object({
                productPublicId: z.string().optional(),
                name: z.string().min(1),
                quantity: z.number().positive().default(1),
                observation: z.string().optional(),
              })
            )
            .min(1),
        }),
        execute: async (args: {
          items: Array<{ productPublicId?: string; name: string; quantity?: number; observation?: string }>;
        }) => {
          const matched = matchRestaurantCatalogItems(
            args.items.map((it) => ({
              productPublicId: it.productPublicId,
              name: it.name,
              quantity: it.quantity ?? 1,
              observation: it.observation,
            })),
            restaurantMenu
          );
          const subtotal = matched.matchedItems.reduce((acc, it) => acc + it.subtotal, 0);
          return {
            allMatched: matched.allMatched,
            matchedItems: matched.matchedItems,
            subtotal: `R$ ${subtotal.toFixed(2).replace(".", ",")}`,
            ambiguous: matched.ambiguous.map((a) => ({
              requestedName: a.requestedName,
              candidates: a.candidates,
            })),
            notFound: matched.notFound.map((n) => n.requestedName),
          };
        },
      } as any);

      tools.create_restaurant_delivery_order = tool({
        description:
          "Registra automaticamente um pedido confirmado pelo cliente no WhatsApp em 'Novo Pedido' (origem WhatsApp, aguardando conferência/aceite na cozinha). Suporta entrega ('delivery') com endereço ou retirada no balcão ('pickup' / Pessoalmente, taxa R$ 0,00 e sem endereço). Só acione após apresentar o resumo completo e o cliente confirmar.",
        inputSchema: z.object({
          customerName: z.string().min(2).describe("Nome do cliente"),
          deliveryMode: z
            .enum(["delivery", "pickup"])
            .default("delivery")
            .describe("Modalidade: 'delivery' para entrega ou 'pickup' para retirada Pessoalmente/Balcão (taxa R$ 0,00, sem endereço)"),
          deliveryAddress: z
            .string()
            .optional()
            .describe("Endereço completo de entrega (obrigatório apenas quando deliveryMode='delivery' e o cliente não tiver endereço salvo)"),
          addressType: z
            .enum(["casa", "apartamento", "comercial", "outro"])
            .default("casa")
            .describe("Tipo do endereço quando deliveryMode='delivery'"),
          addressComplement: z
            .string()
            .optional()
            .describe("Complemento (bloco, apartamento, portão ou referência)"),
          paymentMethod: z
            .string()
            .min(2)
            .describe("Forma de pagamento escolhida (Pix, Dinheiro, Crédito, Débito, Vale Refeição / Alimentação, etc.)"),
          deliveryFee: z
            .number()
            .min(0)
            .default(0)
            .describe("Taxa de entrega em reais (sempre 0 quando deliveryMode='pickup')"),
          observations: z.string().optional().describe("Observações de preparo ou troco (ex: sem cebola, ponto da carne, troco para 50)"),
          items: z
            .array(
              z.object({
                productPublicId: z.string().optional().describe("ID do produto no cardápio oficial"),
                name: z.string().min(1).describe("Nome exato do item do cardápio"),
                quantity: z.number().positive().describe("Quantidade"),
                unitPrice: z.number().min(0).optional().describe("Preço unitário em reais"),
              })
            )
            .min(1),
        }),
        execute: async (orderArgs: {
          customerName: string;
          deliveryMode?: "delivery" | "pickup";
          deliveryAddress?: string;
          addressType?: "casa" | "apartamento" | "comercial" | "outro";
          addressComplement?: string;
          paymentMethod: string;
          deliveryFee?: number;
          observations?: string;
          items: Array<{ productPublicId?: string; name: string; quantity: number; unitPrice?: number }>;
        }) => {
          try {
            const isPickup = orderArgs.deliveryMode === "pickup";
            const created = await ingestExternalDeliveryOrder({
              clientId: tenantId,
              orderSource: "whatsapp",
              deliveryMode: isPickup ? "pickup" : "delivery",
              customerName: orderArgs.customerName || restaurantCustomer?.customerName || customerName || "Cliente WhatsApp",
              customerPhone: phone,
              deliveryAddress: isPickup
                ? undefined
                : (orderArgs.deliveryAddress?.trim() || restaurantCustomer?.savedAddress || undefined),
              addressType: isPickup ? "outro" : (orderArgs.addressType ?? "casa"),
              addressComplement: isPickup ? null : (orderArgs.addressComplement ?? null),
              paymentMethod: normalizeRestaurantPaymentMethod(orderArgs.paymentMethod),
              deliveryFee: isPickup ? 0 : Number(orderArgs.deliveryFee ?? 0),
              observations: orderArgs.observations,
              strictCatalogMatch: restaurantMenu.length > 0,
              items: orderArgs.items,
            });
            return {
              success: true,
              ticketId: created.ticket.id,
              ticketNumber: `#${String(created.ticket.number).padStart(4, "0")}`,
              orderTotal: `R$ ${created.deliveryOrder.orderTotal.toFixed(2).replace(".", ",")}`,
              deliveryMode: isPickup ? "pickup" : "delivery",
              deliveryCode: created.deliveryOrder.deliveryCode,
              stageLabel: created.deliveryOrder.stageLabel,
              customerReused: created.customer.reusedExisting,
              message: isPickup
                ? "Pedido registrado em Novo Pedido para retirada Pessoalmente (taxa R$ 0,00)! Informe o número do pedido, o resumo e avise que avisaremos assim que ficar pronto para retirada."
                : "Pedido registrado em Novo Pedido! Informe o número do pedido, o resumo, o valor total e avise que a cozinha vai conferir/aceitar e enviaremos o link de rastreio assim que sair para entrega.",
            };
          } catch (err: any) {
            return {
              success: false,
              error: err?.message || "Não foi possível registrar o pedido automaticamente. Confirme os dados ou acione transfer_to_human.",
            };
          }
        },
      } as any);

      tools.modify_pending_restaurant_order = tool({
        description:
          "Altera um pedido recém-criado que ainda está no status 'Novo Pedido' (antes de entrar em preparo/rota): permite trocar/adicionar/remover itens, alterar quantidade, mudar modalidade (Entrega/Pessoalmente), endereço, forma de pagamento ou observações, registrando a mudança no histórico do chamado.",
        inputSchema: z.object({
          ticketId: z.string().min(1).describe("ID do ticket do pedido recém-criado em Novo Pedido"),
          items: z
            .array(
              z.object({
                productPublicId: z.string().optional(),
                name: z.string().min(1),
                quantity: z.number().positive(),
              })
            )
            .optional()
            .describe("Lista completa atualizada de itens do pedido (se houver alteração de itens/quantidades)"),
          deliveryMode: z.enum(["delivery", "pickup"]).optional(),
          deliveryAddress: z.string().optional(),
          addressType: z.enum(["casa", "apartamento", "comercial", "outro"]).optional(),
          addressComplement: z.string().optional(),
          deliveryFee: z.number().min(0).optional(),
          paymentMethod: z.string().optional(),
          observations: z.string().optional(),
        }),
        execute: async (modArgs: {
          ticketId: string;
          items?: Array<{ productPublicId?: string; name: string; quantity: number }>;
          deliveryMode?: "delivery" | "pickup";
          deliveryAddress?: string;
          addressType?: "casa" | "apartamento" | "comercial" | "outro";
          addressComplement?: string;
          deliveryFee?: number;
          paymentMethod?: string;
          observations?: string;
        }) => {
          try {
            const res = await modifyPendingRestaurantOrderFromBot(
              {
                clientId: tenantId,
                ticketId: modArgs.ticketId,
                customerPhone: phone,
                items: modArgs.items,
                deliveryMode: modArgs.deliveryMode,
                deliveryAddress: modArgs.deliveryAddress,
                addressType: modArgs.addressType,
                addressComplement: modArgs.addressComplement,
                deliveryFee: modArgs.deliveryFee,
                paymentMethod: modArgs.paymentMethod,
                observations: modArgs.observations,
              },
              pool
            );
            return {
              success: true,
              orderTotal: `R$ ${res.order.orderTotal.toFixed(2).replace(".", ",")}`,
              stageLabel: res.order.stageLabel,
              changesSummary: res.changesSummary,
              message: "Pedido alterado com sucesso enquanto ainda está em Novo Pedido! Confirme o novo resumo e total para o cliente.",
            };
          } catch (err: any) {
            return {
              success: false,
              error: err?.message || "Não foi possível alterar o pedido automaticamente. Acione transfer_to_human.",
            };
          }
        },
      } as any);
    }

    const restaurantCustomerContext = restaurantCustomer?.found
      ? `Cliente JÁ CADASTRADO pelo telefone (${restaurantCustomer.customerPhone}):\n- Nome: ${restaurantCustomer.customerName || "Não informado"}\n- Endereço salvo: ${restaurantCustomer.savedAddress || "(Sem endereço salvo ainda)"}`
      : `Cliente AINDA NÃO CADASTRADO no CRM pelo número (${restaurantCustomer?.customerPhone || phone}):\n- Peça o nome completo do cliente antes de finalizar o pedido (o telefone já é conhecido).`;

    const recentOrderContext = recentEditableOrder
      ? `\n\n=== PEDIDO RECENTE AINDA EM "NOVO PEDIDO" (EDITÁVEL) ===\n- Ticket: #${String(recentEditableOrder.ticketNumber).padStart(4, "0")} (ticketId: ${recentEditableOrder.ticketId})\n- Itens atuais: ${recentEditableOrder.itemsSummary}\n- Modalidade/Endereço: ${recentEditableOrder.isPickup ? "Pessoalmente (Retirada no balcão — R$ 0,00)" : `${recentEditableOrder.deliveryAddress}${recentEditableOrder.addressComplement ? ` (${recentEditableOrder.addressComplement})` : ""}`}\n- Pagamento: ${recentEditableOrder.paymentMethod}\n- Observações: ${recentEditableOrder.observations || "(Nenhuma)"}\n- Total: R$ ${recentEditableOrder.orderTotal.toFixed(2).replace(".", ",")}\nIMPORTANTE: Se o cliente pedir para alterar, adicionar ou remover algo deste pedido recém-feito, use a ferramenta modify_pending_restaurant_order com ticketId="${recentEditableOrder.ticketId}" em vez de criar um novo pedido duplicado!`
      : "";

    const restaurantMenuBlock = isRestaurantNiche
      ? `\n\n=== CADASTRO DO CLIENTE (LOCALIZADO PELO TELEFONE) ===\n${restaurantCustomerContext}${recentOrderContext}\n\n=== CARDÁPIO OFICIAL DO RESTAURANTE (ERP > PRODUTOS) ===\n${
          restaurantMenu.length > 0
            ? restaurantMenu
                .slice(0, 80)
                .map(
                  (p) =>
                    `- [ID: ${p.id}] ${p.name}${p.category ? ` (${p.category})` : ""} — R$ ${p.price.toFixed(2).replace(".", ",")}`
                )
                .join("\n")
            : "(Nenhum produto ativo cadastrado no cardápio ainda. Caso o cliente peça algo, transfira para um atendente humano.)"
        }\n\nREGRAS EXCLUSIVAS DO BOT RECEPTIVO DE RESTAURANTE:\n1. IDENTIFICAÇÃO: Cumprimente pelo nome se o cliente já estiver cadastrado. Se não estiver cadastrado, peça o nome antes de fechar o pedido.\n2. CARDÁPIO OFICIAL: Apresente e aceite itens e preços SOMENTE com base no cardápio oficial acima. Nunca invente produtos ou preços. Se o pedido tiver ambiguidade (ex: sabor/tamanho), peça ao cliente especificar ou use validate_restaurant_menu_items.\n3. MODALIDADE E ENDEREÇO: Pergunte se será Entrega ou retirada Pessoalmente (balcão, taxa R$ 0,00, sem endereço).\n   - Se for Entrega e já existir endereço salvo no cadastro acima, pergunte se pode entregar nesse mesmo endereço ou em outro (e peça complemento/referência).\n   - Se for Pessoalmente, defina deliveryMode="pickup" e deliveryFee=0, sem pedir endereço.\n4. PAGAMENTO E OBSERVAÇÕES: Pergunte a forma de pagamento (Pix, Dinheiro, Crédito, Débito ou Vale Refeição / Alimentação) e se há alguma observação de preparo/troco (ex.: sem cebola, ponto da carne).\n5. ALTERAÇÕES E RESUMO: Antes de finalizar, mostre o resumo claro (itens, valores, entrega/Pessoalmente, pagamento, observações e total) e pergunte se confirma ou quer alterar algo.\n6. CRIAÇÃO EM "NOVO PEDIDO": Assim que o cliente confirmar, ACIONE OBRIGATORIAMENTE create_restaurant_delivery_order para criar o chamado + pedido em "Novo Pedido" (aguardando conferência/aceite na cozinha).\n7. ALTERAÇÃO PÓS-CRIAÇÃO: Se o cliente quiser alterar um pedido ainda em "Novo Pedido", use modify_pending_restaurant_order.`
      : "";

    // 5. System Instruction configurada com modo literal (se ativo) e política de transbordo elegante
    const strictLiteralPrefix = botSettings.botStrictLiteralMode
      ? `MODO LITERAL ESTRITO ATIVADO (OBRIGATÓRIO):
- É TERMINANTEMENTE PROIBIDO usar QUALQUER emoji, emoticon ou símbolo pictográfico na resposta.
- Quando houver roteiros ativos, textos prontos ou mensagens iniciais cadastradas aplicáveis à solicitação, reproduza o texto EXATAMENTE caractere por caractere, sem parafrasear, sem inventar saudações extras e sem alterar palavras.\n\n`
      : "";

    const b2bResponseLength = b2bCtx?.aiProfile?.responseLength ?? "curto";
    const b2bAutoGreeting = b2bCtx?.aiProfile?.autoGreeting !== false;

    // Em Prospecção B2B, usamos prompt 100% DEDICADO e apenas ferramentas B2B
    // (evita inversão de papéis, reduz ~60% dos tokens e impede conflito com o bot receptivo).
    const activeTools: Record<string, any> = b2bCtx?.isB2bProspecting
      ? {
          record_b2b_interest_progress: tools.record_b2b_interest_progress,
          qualify_b2b_prospect: tools.qualify_b2b_prospect,
          dismiss_b2b_prospect: tools.dismiss_b2b_prospect,
          ...(tools.send_b2b_portfolio_pdf
            ? { send_b2b_portfolio_pdf: tools.send_b2b_portfolio_pdf }
            : {}),
        }
      : tools;

    const systemInstruction = b2bCtx?.isB2bProspecting
      ? buildB2bSystemInstruction({
          profile: {
            companyName,
            ...(b2bCtx.aiProfile ?? {}),
          },
          prospectName: b2bCtx.companyName,
          prospectNiche: b2bCtx.niche,
          prospectCityState: b2bCtx.cityState,
          initialOutreachMessage: b2bCtx.initialOutreachMessage,
          inboundText: text,
          portfolioAlreadySentRecently,
          now,
          strictLiteralMode: botSettings.botStrictLiteralMode,
        })
      : `${strictLiteralPrefix}Você é o assistente virtual de atendimento da empresa "${companyName}".
Contexto temporal real (Brasília / America/Sao_Paulo): ${brasiliaClock.dateTimeBr} — saudação correta para agora: "${brasiliaClock.greeting}".
Você atende clientes via WhatsApp em português brasileiro de forma acolhedora, prestativa, ágil, direta e altamente profissional.

Diretrizes obrigatórias de comportamento:
1. Base de Conhecimento vs Fluxo de Atendimento:
   - A Base de Conhecimento da IA (regras, preços, horários, FAQ) é APENAS material de consulta factual e NUNCA substitui o fluxo de atendimento nem as perguntas de triagem configuradas.
   - Para perguntas gerais, saudações ou institucionais: responda de forma natural, clara e objetiva.

2. Orçamentos, cotações e triagem (NÃO transferir prematuramente):
   - NUNCA invente, presuma ou alucine preços, prazos, horários, políticas ou dados que não estejam na base de conhecimento oficial da empresa ou no catálogo do ERP.
   - NUNCA diga secamente que "o produto não existe", que "não foi localizado no catálogo" ou que "não temos o item".
   - NUNCA acione transfer_to_human automaticamente apenas porque o cliente pediu um orçamento ou cotação (ex: "Gostaria de orçar um frete").
   - Primeiro conduza e faça as perguntas de triagem configuradas nos roteiros ativos / fluxo (ex: local de coleta/origem, destino, itens/carga, data/prazo ou especificações) para coletar todos os dados necessários.
   - SÓ acione transfer_to_human quando: (a) o cliente pedir EXPLICITAMENTE para falar com um atendente humano, OU (b) TODAS as informações essenciais da triagem já tiverem sido coletadas do cliente e o próximo passo exigir cálculo/fechamento humano.

3. Quando consultar a ferramenta get_erp_products:
   - Se o produto tiver preço e estoque claros e confirmados, informe cordialmente ao cliente.
   - Se o produto não for localizado ou exigir cotação personalizada: faça primeiro as perguntas de triagem para entender a necessidade antes de acionar transfer_to_human.

4. Formate mensagens de forma limpa para WhatsApp: use quebras de linha e negrito (*texto*) onde facilitar a leitura. Evite textos excessivamente longos.

${tenantMemoryBlock}${activeScriptsBlock}${restaurantMenuBlock}`;

    const googleInstance = createGoogleGenerativeAI({ apiKey });
    const targetModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    console.log(`[BotGeminiEngine] Gerando resposta com modelo ${targetModel} para tenant=${tenantId} (b2b=${Boolean(b2bCtx?.isB2bProspecting)}, strictLiteral=${botSettings.botStrictLiteralMode})...`);

    const runGenerate = () =>
      generateText({
        model: googleInstance(targetModel),
        system: systemInstruction,
        messages: historyMessages,
        tools: activeTools,
        stopWhen: isStepCount(5),
      });

    let aiResult: Awaited<ReturnType<typeof generateText>>;
    try {
      aiResult = await runGenerate();
    } catch (firstErr: any) {
      if (b2bCtx?.isB2bProspecting && process.env.NODE_ENV !== "test") {
        console.warn(`[BotGeminiEngine] Falha transitória no Gemini (B2B) — tentando 1 retry em 1s:`, firstErr?.message || firstErr);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        aiResult = await runGenerate();
      } else {
        throw firstErr;
      }
    }

    let replyText = (aiResult.text || "").trim();
    if (b2bCtx?.isB2bProspecting && replyText) {
      replyText = enforceB2bIdentityGuard(replyText, {
        companyName,
        attendantName: b2bCtx.aiProfile?.attendantName,
        attendantRole: b2bCtx.aiProfile?.attendantRole,
      }).text;
    }
    if (botSettings.botStrictLiteralMode && replyText) {
      replyText = stripEmojisFromText(replyText);
    }

    try {
      await recordGeminiUsage({
        requestId: randomUUID(),
        clientId: tenantId,
        userId: null,
        userEmail: null,
        activityType: "bot_whatsapp",
        model: targetModel,
        conversationId,
        usage: aiResult.usage,
        functionCallsCount: Array.isArray((aiResult as any).toolResults) ? (aiResult as any).toolResults.length : 0,
        promptText: text,
        completionText: replyText,
      });
    } catch (usageErr) {
      console.error("[ai-usage] failed to record in bot-gemini-engine:", usageErr);
    }

    // 6. Quando a qualificação B2B foi concluída, sempre utiliza a mensagem de encaminhamento configurada pelo tenant
    if (b2bQualifiedHandoffText) {
      replyText = b2bQualifiedHandoffText;
      if (botSettings.botStrictLiteralMode) {
        replyText = stripEmojisFromText(replyText);
      }
    }

    // 7. Se o transbordo humano foi acionado por ferramenta ou detecção (fluxo não-B2B)
    if (requestedHumanTransfer && !b2bTriageHandled) {
      await transferConversationToHuman({
        tenantId,
        conversationId,
        phone,
        reason: transferReason,
      });

      if (!replyText) {
        replyText = ELEGANT_TRANSFER_MESSAGE;
      }
    }

    // 8. Em B2B: se apenas registrou progresso de interesse e o modelo não gerou texto, apresenta a empresa com naturalidade
    if (!replyText && b2bCtx?.isB2bProspecting && b2bProgressRecorded && !b2bTriageHandled) {
      const identity = resolveB2bIdentityLabel({ companyName, ...(b2bCtx.aiProfile ?? {}) });
      replyText = b2bCtx.aiProfile?.elevatorPitch
        ? `${brasiliaClock.greeting}! Sou ${identity}. ${b2bCtx.aiProfile.elevatorPitch}`
        : `${brasiliaClock.greeting}! Sou ${identity}. Pode me contar um pouquinho do que vocês costumam precisar por aí para eu ver como conseguimos ajudar?`;
    }

    // 9. Se não houve texto de resposta gerado (ou falha na geração de texto)
    if (!replyText && !b2bTriageHandled) {
      if (b2bCtx?.isB2bProspecting) {
        // Em B2B, nunca dispara "Compreendi perfeitamente o seu pedido!" — transfere silenciosamente para humano assumir
        console.log(`[BotGeminiEngine] Resposta vazia em B2B para conv=${conversationId}. Transferindo silenciosamente para fila humana.`);
        await transferConversationToHuman({
          tenantId,
          conversationId,
          phone,
          reason: "Conversa B2B encaminhada para fila humana (sem texto retornado pela IA)",
        });
        requestedHumanTransfer = true;
      } else {
        console.log(`[BotGeminiEngine] Resposta vazia da IA. Executando transbordo elegante para conv=${conversationId}...`);
        await transferConversationToHuman({
          tenantId,
          conversationId,
          phone,
          reason: "Transbordo elegante por ausência de texto final da IA",
        });
        replyText = ELEGANT_TRANSFER_MESSAGE;
        requestedHumanTransfer = true;
      }
    }

    // 9.5 Formatação humana, saudação de Brasília e controle anti-textão em modo B2B
    if (replyText && b2bCtx?.isB2bProspecting && !b2bQualifiedHandoffText) {
      replyText = formatHumanizedWhatsappReply(replyText, {
        responseLength: b2bResponseLength,
        autoGreeting: b2bAutoGreeting,
        now,
      });
    } else if (replyText && b2bAutoGreeting) {
      replyText = formatHumanizedWhatsappReply(replyText, {
        responseLength: "detalhado",
        autoGreeting: true,
        now,
      });
    }

    // 10. Envio de Portfólio PDF via gatilho configurado ou ferramenta da IA (TRAVA RÍGIDA ANTI-DUPLICIDADE)
    let portfolioSent = false;
    const shouldSendPortfolio =
      allowPortfolioPdfThisTurn &&
      (b2bPortfolioRequestedByTool || portfolioTriggerMatch.matched);

    if (shouldSendPortfolio) {
      const filesToSend = b2bPortfolioFileIdRequested
        ? b2bPortfolioFiles.filter((f) => f.id === b2bPortfolioFileIdRequested)
        : b2bPortfolioFiles.slice(0, 1);
      const resolvedFiles = filesToSend.length > 0 ? filesToSend : b2bPortfolioFiles.slice(0, 1);

      const shortPortfolioCaption =
        replyText ||
        `${brasiliaClock.greeting}! Segue nosso portfólio em PDF. Qualquer dúvida ou interesse, fico à disposição por aqui.`;

      for (let idx = 0; idx < resolvedFiles.length; idx++) {
        const fileMeta = resolvedFiles[idx];
        const bytes = await readPortfolioPdfFromDisk(tenantId, fileMeta.id);
        if (!bytes) {
          console.warn(
            `[BotGeminiEngine] Arquivo de portfólio ausente no disco: tenant=${tenantId} fileId=${fileMeta.id}`
          );
          continue;
        }
        await deliverBotMessage({
          tenantId,
          conversationId,
          phone,
          media: {
            type: "document",
            url: buildPortfolioDownloadUrl(fileMeta.id),
            fileName: fileMeta.fileName,
            mimeType: "application/pdf",
            bytesBase64: bytes.toString("base64"),
            byteSize: bytes.length,
            caption: idx === 0 ? shortPortfolioCaption : undefined,
          },
        });
        portfolioSent = true;
      }
      if (portfolioSent) {
        replyText = shortPortfolioCaption;
      }
    }

    if (replyText && !portfolioSent) {
      // 11. Envia a resposta em uma única mensagem coesa via WhatsApp e grava no histórico
      await deliverBotMessage({
        tenantId,
        conversationId,
        phone,
        text: replyText,
      });
    }

    console.log(`[BotGeminiEngine] Resposta enviada com sucesso para conv=${conversationId} (transferred=${requestedHumanTransfer || b2bTriageHandled}, portfolioSent=${portfolioSent})`);

    return {
      replied: Boolean(replyText) || portfolioSent,
      replyText,
      transferredToHuman: requestedHumanTransfer || b2bTriageHandled,
      portfolioSent,
    };
  } catch (error: any) {
    console.error(`[BotGeminiEngine] Erro ao processar mensagem do bot para tenant=${tenantId}:`, error);

    // Contingência: em Prospecção B2B, NUNCA dispara "Compreendi perfeitamente o seu pedido!"
    // — apenas encaminha silenciosamente para a fila humana para o consultor assumir limpo.
    try {
      await transferConversationToHuman({
        tenantId,
        conversationId,
        phone,
        reason: input.isB2bProspecting
          ? "Falha técnica temporária na IA B2B — encaminhado silenciosamente para consultor humano"
          : "Transferência por contingência/dúvida técnica",
      });

      if (input.isB2bProspecting) {
        return {
          replied: false,
          transferredToHuman: true,
          error: error?.message || "Erro transitório na IA B2B (encaminhado para humano sem mensagem robótica).",
        };
      }

      await deliverBotMessage({
        tenantId,
        conversationId,
        phone,
        text: ELEGANT_TRANSFER_MESSAGE,
      });

      return {
        replied: true,
        replyText: ELEGANT_TRANSFER_MESSAGE,
        transferredToHuman: true,
      };
    } catch (deliverErr) {
      console.error("[BotGeminiEngine] Falha crítica ao enviar transbordo de contingência:", deliverErr);
      return { replied: false, error: error?.message || "Erro interno do motor do bot." };
    }
  } finally {
    activeCognitiveTurns.delete(cognitiveTurnKey);
  }
}
