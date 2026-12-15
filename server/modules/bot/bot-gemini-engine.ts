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
  describeConversationStyle,
  describeResponseLength,
  formatHumanizedWhatsappReply,
  getBrasiliaClock,
  matchesPortfolioTrigger,
  parsePortfolioTriggers,
} from "../crm/prospecting/brasilia-greeting";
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

    // 3. Carrega histórico recente da conversa (últimas 6 mensagens) para contexto
    const [msgRows] = await pool.execute(
      `SELECT sender, message, direction
       FROM megadesk_domain_conversations_messages
       WHERE conversation_id = ? AND client_id = ?
       ORDER BY timestamp DESC
       LIMIT 6`,
      [conversationId, tenantId]
    ) as any[];

    const historyMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
    const ordered = (msgRows || []).reverse();
    for (const m of ordered) {
      const content = String(m.message || "").trim();
      if (!content) continue;
      if (m.sender === "customer" || m.direction === "inbound") {
        historyMessages.push({ role: "user", content });
      } else {
        historyMessages.push({ role: "assistant", content });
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

    // 4. Declaração das ferramentas cognitivas integradas ao ERP/CRM
    let requestedHumanTransfer = false;
    let b2bTriageHandled = false;
    let b2bProgressRecorded = false;
    let b2bQualifiedHandoffText: string | null = null;
    let b2bPortfolioRequestedByTool = false;
    let b2bPortfolioFileIdRequested: string | null = null;
    let transferReason = "Solicitado via atendimento inteligente";
    const brasiliaClock = getBrasiliaClock(now);
    const b2bPortfolioFiles: ProspectingPortfolioFileMeta[] =
      b2bCtx?.aiProfile?.portfolioFiles ?? [];
    const portfolioTriggerMatch =
      b2bCtx?.isB2bProspecting && b2bPortfolioFiles.length > 0
        ? matchesPortfolioTrigger(text, b2bCtx.aiProfile?.portfolioTriggers)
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

    if (b2bCtx?.isB2bProspecting && b2bPortfolioFiles.length > 0) {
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

    // Ferramenta exclusiva para tenants do nicho Restaurante: fechamento estruturado de pedido delivery
    if (isRestaurantNiche) {
      tools.create_restaurant_delivery_order = tool({
        description:
          "Registra automaticamente um pedido de delivery confirmado pelo cliente no WhatsApp, criando o Ticket, o Pedido de Delivery (código de 4 dígitos e link de rastreio) e a Venda no ERP > Vendas. Só acione após o cliente confirmar os itens, endereço completo e forma de pagamento.",
        inputSchema: z.object({
          customerName: z.string().min(2).describe("Nome do cliente"),
          deliveryAddress: z.string().min(3).describe("Endereço completo de entrega (rua, número, bairro)"),
          addressType: z
            .enum(["casa", "apartamento", "comercial", "outro"])
            .default("casa")
            .describe("Tipo do endereço"),
          addressComplement: z
            .string()
            .optional()
            .describe("Complemento (bloco, apartamento, portão ou referência)"),
          paymentMethod: z
            .string()
            .min(2)
            .describe("Forma de pagamento escolhida (ex: Pix, Cartão na entrega, Dinheiro/Troco, Pago online)"),
          deliveryFee: z.number().min(0).default(0).describe("Taxa de entrega em reais (se informada na base do restaurante)"),
          observations: z.string().optional().describe("Observações de preparo (ex: sem cebola, ponto da carne)"),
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
          deliveryAddress: string;
          addressType?: "casa" | "apartamento" | "comercial" | "outro";
          addressComplement?: string;
          paymentMethod: string;
          deliveryFee?: number;
          observations?: string;
          items: Array<{ productPublicId?: string; name: string; quantity: number; unitPrice?: number }>;
        }) => {
          try {
            const created = await ingestExternalDeliveryOrder({
              clientId: tenantId,
              orderSource: "whatsapp",
              customerName: orderArgs.customerName || customerName || "Cliente WhatsApp",
              customerPhone: phone,
              deliveryAddress: orderArgs.deliveryAddress,
              addressType: orderArgs.addressType ?? "casa",
              addressComplement: orderArgs.addressComplement ?? null,
              paymentMethod: orderArgs.paymentMethod,
              deliveryFee: Number(orderArgs.deliveryFee ?? 0),
              observations: orderArgs.observations,
              items: orderArgs.items,
            });
            return {
              success: true,
              ticketNumber: `#${String(created.ticket.number).padStart(4, "0")}`,
              orderTotal: `R$ ${created.deliveryOrder.orderTotal.toFixed(2).replace(".", ",")}`,
              deliveryCode: created.deliveryOrder.deliveryCode,
              stageLabel: created.deliveryOrder.stageLabel,
              erpSaleCreated: Boolean(created.deliveryOrder.erpSalePublicId),
              message: "Pedido registrado com sucesso! Informe o número do pedido, o resumo, o valor total e avise que enviaremos o link de rastreio assim que o motoboy sair para entrega.",
            };
          } catch (err: any) {
            return {
              success: false,
              error: err?.message || "Não foi possível registrar o pedido automaticamente. Acione transfer_to_human.",
            };
          }
        },
      } as any);
    }

    const restaurantMenuBlock = isRestaurantNiche
      ? `\n\n=== CARDÁPIO OFICIAL DO RESTAURANTE (ERP > PRODUTOS) ===\n${
          restaurantMenu.length > 0
            ? restaurantMenu
                .slice(0, 80)
                .map(
                  (p) =>
                    `- [ID: ${p.id}] ${p.name}${p.category ? ` (${p.category})` : ""} — R$ ${p.price.toFixed(2).replace(".", ",")}`
                )
                .join("\n")
            : "(Nenhum produto ativo cadastrado no cardápio ainda. Caso o cliente peça algo, transfira para um atendente humano.)"
        }\n\nREGRAS EXCLUSIVAS DE PEDIDO DELIVERY:\n- Apresente itens e preços SOMENTE com base no cardápio oficial acima.\n- Antes de finalizar um pedido, confirme com o cliente: (1) itens e quantidades, (2) endereço completo, se é Casa/Apartamento/Comercial e complemento/bloco/apto, (3) forma de pagamento.\n- Assim que o cliente confirmar o pedido, ACIONE OBRIGATORIAMENTE a ferramenta create_restaurant_delivery_order com os itens do cardápio (informando productPublicId, name, quantity e unitPrice) para criar automaticamente o Ticket, o Delivery e a Venda no ERP.`
      : "";

    // 5. System Instruction configurada com modo literal (se ativo) e política de transbordo elegante
    const strictLiteralPrefix = botSettings.botStrictLiteralMode
      ? `MODO LITERAL ESTRITO ATIVADO (OBRIGATÓRIO):
- É TERMINANTEMENTE PROIBIDO usar QUALQUER emoji, emoticon ou símbolo pictográfico na resposta.
- Quando houver roteiros ativos, textos prontos ou mensagens iniciais cadastradas aplicáveis à solicitação, reproduza o texto EXATAMENTE caractere por caractere, sem parafrasear, sem inventar saudações extras e sem alterar palavras.\n\n`
      : "";

    const b2bConversationStyle = b2bCtx?.aiProfile?.conversationStyle ?? "natural_consultivo";
    const b2bResponseLength = b2bCtx?.aiProfile?.responseLength ?? "curto";
    const b2bAutoGreeting = b2bCtx?.aiProfile?.autoGreeting !== false;

    const officialCompanyDataLines: string[] = [];
    if (b2bCtx?.aiProfile?.companyPhone) {
      officialCompanyDataLines.push(`- Telefone / WhatsApp Oficial: ${b2bCtx.aiProfile.companyPhone}`);
    }
    if (b2bCtx?.aiProfile?.companyEmail) {
      officialCompanyDataLines.push(`- E-mail Oficial: ${b2bCtx.aiProfile.companyEmail}`);
    }
    if (b2bCtx?.aiProfile?.companyWebsite) {
      officialCompanyDataLines.push(`- Site / Portfólio Web: ${b2bCtx.aiProfile.companyWebsite}`);
    }
    if (b2bCtx?.aiProfile?.companySummary) {
      officialCompanyDataLines.push(`- Resumo Essencial da Empresa: ${b2bCtx.aiProfile.companySummary}`);
    }
    const officialCompanyDataBlock =
      officialCompanyDataLines.length > 0
        ? `\nDADOS OFICIAIS DA EMPRESA (FONTE ÚNICA VERDADEIRA):\n${officialCompanyDataLines.join("\n")}\n- REGRA ANTI-PLACEHOLDER (OBRIGATÓRIA): Use EXCLUSIVAMENTE os telefones, e-mails, sites e dados listados acima. NUNCA invente números fictícios (como "(41) 99999-9999"), e-mails genéricos ou URLs inexistentes. Se algum dado não foi informado acima, diga de forma natural que o consultor humano confirma ou encaminha em seguida.\n`
        : `\nREGRA ANTI-PLACEHOLDER (OBRIGATÓRIA): NUNCA invente números de telefone fictícios (como "(41) 99999-9999"), e-mails genéricos ou links/sites que não estejam explicitamente na base do cliente.\n`;

    const portfolioDirectiveBlock =
      b2bPortfolioFiles.length > 0
        ? `\nPORTFÓLIO PDF CONFIGURADO (${b2bPortfolioFiles.length} arquivo(s): ${b2bPortfolioFiles
            .map((f) => `"${f.fileName}"`)
            .join(", ")}):\n- Gatilhos configurados: ${parsePortfolioTriggers(b2bCtx?.aiProfile?.portfolioTriggers).join(", ")}.\n- Sempre que o contato pedir portfólio, catálogo, apresentação, PDF ou aceitar receber o material, acione \`send_b2b_portfolio_pdf\` e responda em 1 a 2 frases curtas confirmando o envio do arquivo.\n`
        : "";

    const aiProfileBlock = b2bCtx?.aiProfile
      ? `\nPERSONALIDADE E INSTRUÇÕES COMERCIAIS DO CLIENTE:
${b2bCtx.aiProfile.companyPresentation ? `- Identidade & Apresentação do Cliente: ${b2bCtx.aiProfile.companyPresentation}\n` : ""}${b2bCtx.aiProfile.outreachObjective ? `- Objetivo Comercial da Abordagem: ${b2bCtx.aiProfile.outreachObjective}\n` : ""}${b2bCtx.aiProfile.toneAndRules ? `- Regras e Tom de Voz: ${b2bCtx.aiProfile.toneAndRules}\n` : ""}${b2bCtx.aiProfile.qualificationCriteria ? `- Critérios para Qualificar no Funil: ${b2bCtx.aiProfile.qualificationCriteria}\n` : ""}- Estilo de Conversa: ${describeConversationStyle(b2bConversationStyle)}
- Tamanho da Resposta (Anti-Textão): ${describeResponseLength(b2bResponseLength)}
- Regra de Saudação: ${b2bAutoGreeting ? `Sempre que cumprimentar, use EXATAMENTE "${brasiliaClock.greeting}" (horário oficial de Brasília: ${brasiliaClock.dateTimeBr}). NUNCA use saudação de outro período do dia.` : "Só cumprimente se fizer sentido natural no contexto."}
${officialCompanyDataBlock}${portfolioDirectiveBlock}`
      : "";

    const b2bProspectingBlock = b2bCtx?.isB2bProspecting
      ? `\n\n=== CONTEXTO DE PROSPECÇÃO B2B ATIVA ===
- Data e hora atual (Brasília / America/Sao_Paulo): ${brasiliaClock.dateTimeBr}
- Saudação correta neste momento: "${brasiliaClock.greeting}"
- Empresa prospectada: ${b2bCtx.companyName}
${b2bCtx.niche ? `- Nicho pesquisado: ${b2bCtx.niche}\n` : ""}${b2bCtx.cityState ? `- Cidade/UF: ${b2bCtx.cityState}\n` : ""}${
          b2bCtx.initialOutreachMessage
            ? `- Mensagem de abordagem inicial já enviada por nós:\n"${b2bCtx.initialOutreachMessage}"\n`
            : ""
        }${aiProfileBlock}
DIRETRIZES OBRIGATÓRIAS PARA RESPOSTAS DE PROSPECÇÃO B2B:
- NAVEGAÇÃO EM MENUS AUTOMÁTICOS (URAs / BOTS): Se a empresa abordada responder com um menu automático numerado ou lista de setores (ex.: [Opções do Menu Recebido]), NUNCA repita sua apresentação nem ignore o menu. Analise as opções disponíveis e responda imediatamente escolhendo apenas o número ou o nome exato da opção mais alinhada ao objetivo da abordagem (ex.: 'Compras', 'Comercial', 'Vendas', 'Orçamentos' ou 'Informações Gerais'), para avançar até um atendente humano ou setor responsável.
- COMUNICAÇÃO HUMANA E ANTI-TEXTÃO: Escreva como um consultor humano experiente no WhatsApp — natural, direto, educado e em uma ÚNICA mensagem coesa (sem blocos gigantes, sem listas extensas e sem parecer robô).
- Se o contato disser que NÃO precisa no momento, que já tem fornecedor ou não tem interesse: chame IMEDIATAMENTE \`dismiss_b2b_prospect\` com o motivo e despeça-se agradecendo de forma cordial.
- NÃO ATROPELE A PRÓPRIA PERGUNTA DE QUALIFICAÇÃO: se o contato apenas cumprimentou ou disse algo genérico como "Tenho interesse" / "Quero saber mais" SEM ainda informar qual produto/equipamento precisa, quantidade/medida ou data/prazo (e sem pedir catálogo/tabela/portfólio nem falar com humano), registre o avanço com \`record_b2b_interest_progress\`, faça APENAS 1 pergunta curta e objetiva para coletar esses dados e AGUARDE a resposta do cliente. NUNCA chame \`qualify_b2b_prospect\` nem \`transfer_to_human\` no mesmo turno em que você ainda está perguntando os detalhes iniciais!
- ACIONE \`qualify_b2b_prospect\` assim que o contato: (a) informar a demanda/itens/prazo mínimos para orçamento, (b) pedir explicitamente tabela de preços ou cadastro como fornecedor/parceiro, OU (c) pedir para falar com um consultor/orçamentista humano. Em modo Prospecção B2B, prefira SEMPRE \`qualify_b2b_prospect\` em vez de \`transfer_to_human\`.`
      : "";

    const systemInstruction = `${strictLiteralPrefix}Você é o assistente virtual de atendimento da empresa "${companyName}".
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

${tenantMemoryBlock}${activeScriptsBlock}${restaurantMenuBlock}${b2bProspectingBlock}`;

    const googleInstance = createGoogleGenerativeAI({ apiKey });
    const targetModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    console.log(`[BotGeminiEngine] Gerando resposta com modelo ${targetModel} para tenant=${tenantId} (strictLiteral=${botSettings.botStrictLiteralMode})...`);

    const aiResult = await generateText({
      model: googleInstance(targetModel),
      system: systemInstruction,
      messages: historyMessages,
      tools,
      stopWhen: isStepCount(5),
    });

    let replyText = (aiResult.text || "").trim();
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

    // 8. Em B2B: se apenas registrou progresso de interesse e o modelo não gerou texto, faz pergunta curta SEM transferir prematuramente
    if (!replyText && b2bCtx?.isB2bProspecting && b2bProgressRecorded && !b2bTriageHandled) {
      replyText =
        "Ótimo! Para eu já organizar seu orçamento com a nossa equipe, pode me informar qual item ou equipamento você precisa, a quantidade aproximada e a data prevista?";
    }

    // 9. Se não houve texto de resposta gerado (ou falha na geração de texto), aciona transbordo elegante
    if (!replyText && !b2bTriageHandled) {
      if (b2bCtx?.isB2bProspecting) {
        try {
          await executeQualifyB2bProspect(
            {
              tenantId,
              conversationId,
              phone,
              summary: (text || "Interesse na Prospecção B2B").trim(),
              contactName: customerName,
            },
            { pool }
          );
          b2bTriageHandled = true;
          replyText =
            formatB2bHandoffMessage(b2bCtx.aiProfile?.handoffMessage, {
              empresa: b2bCtx.companyName,
              contato: customerName,
            }) || "";
        } catch (qualifyFallbackErr) {
          console.error("[BotGeminiEngine] Falha no fallback de qualificação B2B:", qualifyFallbackErr);
        }
      }
      if (!replyText && !b2bTriageHandled) {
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

    // 10. Envio de Portfólio PDF via gatilho configurado ou ferramenta da IA (sem duplicidade)
    let portfolioSent = false;
    const shouldSendPortfolio =
      Boolean(b2bCtx?.isB2bProspecting) &&
      b2bPortfolioFiles.length > 0 &&
      (b2bPortfolioRequestedByTool || portfolioTriggerMatch.matched);

    if (shouldSendPortfolio) {
      let alreadySentRecently = false;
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
        alreadySentRecently = Boolean(sentDocRows?.length);
      } catch {
        alreadySentRecently = false;
      }

      if (!alreadySentRecently || b2bPortfolioRequestedByTool) {
        const filesToSend = b2bPortfolioFileIdRequested
          ? b2bPortfolioFiles.filter((f) => f.id === b2bPortfolioFileIdRequested)
          : b2bPortfolioFiles.slice(0, 1);
        const resolvedFiles = filesToSend.length > 0 ? filesToSend : b2bPortfolioFiles.slice(0, 1);

        const shortPortfolioCaption =
          replyText ||
          `${brasiliaClock.greeting}! Segue nosso portfólio em PDF. Se quiser, já posso te ajudar com um orçamento sob medida.`;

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

    // Contingência elegante: transfere para atendimento humano com aviso educado
    try {
      await transferConversationToHuman({
        tenantId,
        conversationId,
        phone,
        reason: "Transferência por contingência/dúvida técnica",
      });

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
