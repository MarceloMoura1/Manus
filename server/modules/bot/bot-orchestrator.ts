/**
 * Bot Module — Unified Bot Orchestrator
 *
 * Ponto central de execução do Bot para mensagens recebidas via WhatsApp:
 * 1. Verifica elegibilidade da conversa e se o bot está ativo para o tenant.
 * 2. Roteiros com palavra-chave (gatilho) respondem com o texto exato cadastrado.
 * 3. Executa o Typebot publicado ("Fluxo Principal Ativo") literalmente, balão a balão.
 * 4. A IA (Gemini) só atua conforme o modo de operação do tenant:
 *    - typebot_only: nunca (100% Typebot / roteiro estrito);
 *    - hybrid: Typebot primeiro + IA para dúvidas fora do fluxo / falhas;
 *    - ai: Gemini conduz o atendimento.
 * 5. Se o cliente solicitar atendimento humano, executa o transbordo para "Aguardando".
 */
import {
  checkBotEligibility,
  deliverBotMessage,
  transferConversationToHuman,
  isConversationInCognitiveMode,
  isConversationInExplicitTypebotHandoff,
  setConversationCognitiveMode,
  clearConversationCognitiveMode,
  resumeBotFromExplicitRestart,
  sendBotComposing,
  __resetCognitiveConversations,
} from "./bot-runtime";
import {
  resolvePublishedTypebot,
  runTypebotTurn,
  clearTypebotSession,
  hasActiveTypebotSession,
  type TypebotTurnResult,
} from "./typebot-runtime.service";
import { processCognitiveBotMessage } from "./bot-gemini-engine";
import { DEFAULT_BOT_SETTINGS, getBotSettings } from "./bot-settings.service";
import { findKeywordScriptForMessage } from "./bot-keyword-scripts.service";

export {
  isConversationInCognitiveMode,
  setConversationCognitiveMode,
  clearConversationCognitiveMode,
  __resetCognitiveConversations,
};

export interface BotDispatchInput {
  tenantId: string;
  conversationId: string;
  phone: string;
  text: string;
  customerName?: string;
  isB2bProspecting?: boolean;
}

const TYPEBOT_AI_HANDOFF_RE = /\[\[HANDOFF_AI(?::([A-Z0-9_]+))?\]\]/i;

function extractTypebotAiHandoff(turn: TypebotTurnResult): {
  handoffIntent: string | null;
  cleanedItems: TypebotTurnResult["items"];
} {
  let handoffIntent: string | null = null;
  const cleanedItems: TypebotTurnResult["items"] = [];
  for (const item of turn.items) {
    if (item.type === "text") {
      const match = item.text.match(TYPEBOT_AI_HANDOFF_RE);
      if (match) {
        handoffIntent = (match[1] || "GENERAL").toUpperCase();
      }
      const cleanedText = item.text.replace(/\[\[HANDOFF_AI(?::[A-Z0-9_]+)?\]\]/gi, "").trim();
      if (cleanedText) {
        cleanedItems.push({ ...item, text: cleanedText });
      }
    } else {
      cleanedItems.push(item);
    }
  }
  return { handoffIntent, cleanedItems };
}

function buildTypebotHandoffPromptText(intent: string, originalText: string): string {
  switch (intent) {
    case "RESTAURANT_ORDER":
      return "Quero fazer um novo pedido agora.";
    case "RESTAURANT_MODIFY_ORDER":
      return "Quero alterar o meu pedido recente.";
    default:
      return originalText;
  }
}

async function deliverTurnItems(
  input: BotDispatchInput,
  items: TypebotTurnResult["items"]
): Promise<{ transferred: boolean }> {
  const { tenantId, conversationId, phone } = input;
  let transferred = false;
  for (const item of items) {
    if (item.type === "text") {
      if (!item.text.trim()) continue;
      // Texto literal do Typebot — nunca reescrito por IA.
      await deliverBotMessage({ tenantId, conversationId, phone, text: item.text });
      if (/transferir|atendente humano|equipe dar[aá] continuidade|especialista humano/i.test(item.text)) {
        transferred = true;
      }
    } else {
      await deliverBotMessage({
        tenantId,
        conversationId,
        phone,
        media: {
          type: item.type,
          url: item.url,
          caption: "caption" in item ? item.caption : undefined,
        },
      });
    }
  }
  return { transferred };
}

const isExplicitRestartKeyword = (text: string): boolean =>
  /^(#reiniciar|\/reiniciar|menu)$/i.test(String(text || "").trim());

const activeOrchestratorTurns = new Set<string>();

export async function dispatchBotConversationMessage(input: BotDispatchInput): Promise<void> {
  const { tenantId, conversationId, phone, text, customerName } = input;
  const turnKey = `${tenantId}:${conversationId}`;
  if (activeOrchestratorTurns.has(turnKey)) {
    console.log(`[BotWebhook] Turno concorrente ignorado para evitar resposta duplicada: ${turnKey}`);
    return;
  }
  activeOrchestratorTurns.add(turnKey);
  try {
    await dispatchBotConversationMessageInternal(input);
  } finally {
    activeOrchestratorTurns.delete(turnKey);
  }
}

async function dispatchBotConversationMessageInternal(input: BotDispatchInput): Promise<void> {
  const { tenantId, conversationId, phone, text, customerName } = input;
  console.log(`[BotWebhook] Recebido gatilho para bot: tenant=${tenantId} conv=${conversationId} phone=${phone} text="${text.slice(0, 60)}"`);

  // 1. Verifica elegibilidade da conversa
  let eligibility = await checkBotEligibility(tenantId, conversationId);
  if (
    !eligibility.eligible &&
    isExplicitRestartKeyword(text) &&
    (eligibility.reason.includes("bot suspenso") || eligibility.reason.includes("assigned_user_id=NULL"))
  ) {
    const restarted = await resumeBotFromExplicitRestart(tenantId, conversationId);
    if (restarted) {
      eligibility = await checkBotEligibility(tenantId, conversationId);
    }
  }
  if (!eligibility.eligible) {
    console.log(`[BotWebhook] Conversa ${conversationId} ignorada pelo bot: ${eligibility.reason}`);
    return;
  }

  const botSettings = await getBotSettings(tenantId).catch(() => DEFAULT_BOT_SETTINGS);
  if (!botSettings.botEnabled) {
    console.log(`[BotWebhook] Bot pausado para tenant=${tenantId} (bot_enabled=0). Mensagem ignorada.`);
    return;
  }

  const mode = botSettings.botOperationMode;
  const allowAi = botSettings.botFallbackToAi && mode !== "typebot_only";

  // Indicador "digitando..." somente quando o bot realmente começa a processar/enviar.
  await sendBotComposing({ tenantId, conversationId, phone });

  // 2. Roteiros com palavra-chave: resposta exata cadastrada (fora de um passo ativo do Typebot e fora da triagem B2B)
  if (!input.isB2bProspecting && !hasActiveTypebotSession(tenantId, conversationId)) {
    const keywordScript = await findKeywordScriptForMessage(tenantId, text);
    if (keywordScript) {
      console.log(`[BotWebhook] Gatilho de roteiro "${keywordScript.name}" acionado. Enviando texto exato.`);
      await deliverBotMessage({ tenantId, conversationId, phone, text: keywordScript.responseText });
      return;
    }
  }

  // Modo IA Cognitiva ou Triagem B2B de Prospecção Ativa: Gemini conduz o atendimento.
  if (mode === "ai" || input.isB2bProspecting) {
    await processCognitiveBotMessage({
      tenantId,
      conversationId,
      phone,
      text,
      customerName,
      isB2bProspecting: input.isB2bProspecting,
    });
    return;
  }

  // 3. Resolve Typebot publicado (prioriza o Fluxo Principal Ativo escolhido pelo cliente)
  let publishedTypebot = null;
  try {
    publishedTypebot = await resolvePublishedTypebot(tenantId, botSettings.activeTypebotId);
  } catch (err: any) {
    console.error(`[BotWebhook] Erro ao consultar Typebot publicado para tenant=${tenantId}:`, err?.message || err);
  }

  // Se o cliente pedir explicitamente para voltar ao menu/reiniciar, limpa o handoff cognitivo.
  if (isExplicitRestartKeyword(text)) {
    clearConversationCognitiveMode(tenantId, conversationId);
    clearTypebotSession(tenantId, conversationId);
  }

  // Prioridade estrita do Typebot: remove trava legada de modo cognitivo,
  // mas preserva handoff explícito iniciado pelo próprio fluxo do Typebot (ex: Restaurante).
  if (
    (mode === "typebot_only" ||
      (botSettings.botKeepTypebotPriority && !isConversationInExplicitTypebotHandoff(tenantId, conversationId))) &&
    publishedTypebot
  ) {
    clearConversationCognitiveMode(tenantId, conversationId);
  }

  if (isConversationInCognitiveMode(tenantId, conversationId) && allowAi) {
    console.log(`[BotWebhook] Conversa ${conversationId} em modo cognitivo contínuo. Roteando direto para o Gemini...`);
    await processCognitiveBotMessage({ tenantId, conversationId, phone, text, customerName });
    return;
  }

  if (publishedTypebot) {
    console.log(`[BotWebhook] Typebot publicado encontrado: "${publishedTypebot.name}" (publicId=${publishedTypebot.publicId}). Executando turno... (modo=${mode})`);
    try {
      let turn = await runTypebotTurn({
        tenantId,
        conversationId,
        typebot: publishedTypebot,
        text,
        phone,
        customerName,
      });

      console.log(`[BotWebhook] Turno Typebot concluído com ${turn.items.length} itens. flowEnded=${turn.flowEnded}`);

      // Modo 100% Typebot: pergunta fora do padrão não aciona IA — reinicia o fluxo (reprompt).
      if (turn.items.length === 0 && turn.flowEnded && !allowAi) {
        console.log(`[BotWebhook] Modo 100% Typebot: reiniciando o fluxo publicado (sem acionar IA).`);
        clearTypebotSession(tenantId, conversationId);
        turn = await runTypebotTurn({
          tenantId,
          conversationId,
          typebot: publishedTypebot,
          text,
          phone,
          customerName,
        });
      }

      const { handoffIntent, cleanedItems } = extractTypebotAiHandoff(turn);

      if (handoffIntent && allowAi) {
        console.log(`[BotWebhook] Handoff explícito do Typebot para IA (${handoffIntent}) na conversa ${conversationId}.`);
        if (cleanedItems.length > 0) {
          await deliverTurnItems(input, cleanedItems);
        }
        clearTypebotSession(tenantId, conversationId);
        setConversationCognitiveMode(tenantId, conversationId, true, { explicitTypebotHandoff: true });
        await processCognitiveBotMessage({
          tenantId,
          conversationId,
          phone,
          text: buildTypebotHandoffPromptText(handoffIntent, text),
          customerName,
        });
        return;
      }

      if (handoffIntent && !allowAi && cleanedItems.length === 0) {
        console.warn(`[BotWebhook] Diretiva [[HANDOFF_AI:${handoffIntent}]] ignorada em modo 100% Typebot sem texto alternativo — transferindo para atendente para evitar loop.`);
        await deliverBotMessage({
          tenantId,
          conversationId,
          phone,
          text: "Vou transferir você para um de nossos atendentes dar continuidade ao seu pedido. Aguarde só um instante por favor!",
        });
        await transferConversationToHuman({
          tenantId,
          conversationId,
          phone,
          reason: `Handoff de IA (${handoffIntent}) acionado em modo 100% Typebot`,
        });
        clearConversationCognitiveMode(tenantId, conversationId);
        clearTypebotSession(tenantId, conversationId);
        return;
      }

      const { transferred } = await deliverTurnItems(input, cleanedItems);
      const explicitHumanRequest = /falar com atendente|quero atendente|atendimento humano|falar com humano/i.test(text);

      // Se o fluxo concluiu naturalmente (flowEnded=true após enviar balões) ou pediu atendente humano:
      // limpa a sessão do Typebot e suspende o bot (transbordo humano) para não reiniciar no "ok obrigado".
      if (transferred || explicitHumanRequest || (turn.flowEnded && cleanedItems.length > 0)) {
        await transferConversationToHuman({
          tenantId,
          conversationId,
          phone,
          reason:
            transferred || explicitHumanRequest
              ? "Transferência automática indicada pelo fluxo do Typebot"
              : "Fluxo do Typebot concluído — aguardando atendimento humano",
        });
        clearConversationCognitiveMode(tenantId, conversationId);
        clearTypebotSession(tenantId, conversationId);
        return;
      }

      if (turn.flowEnded) {
        // Sem prioridade do Typebot, mantém o comportamento legado de travar no Gemini.
        if (!botSettings.botKeepTypebotPriority && allowAi) {
          setConversationCognitiveMode(tenantId, conversationId, true);
        }

        if (turn.items.length === 0 && allowAi) {
          console.log(`[BotWebhook] Fluxo Typebot encerrou sem mensagens de saída. Acionando IA Gemini para responder a pergunta...`);
          await processCognitiveBotMessage({ tenantId, conversationId, phone, text, customerName });
        }
      }

      return;
    } catch (typebotErr: any) {
      if (!allowAi) {
        console.error(`[BotWebhook] Falha ao executar Typebot: ${typebotErr?.message || typebotErr}. Modo 100% Typebot: IA não será acionada.`);
        return;
      }
      console.error(`[BotWebhook] Falha ao executar Typebot: ${typebotErr?.message || typebotErr}. Acionando fallback Gemini...`);
    }
  } else if (!allowAi) {
    console.log(`[BotWebhook] Nenhum Typebot publicado para tenant=${tenantId} e a IA está desativada (modo=${mode}). Nada a enviar.`);
    return;
  } else {
    console.log(`[BotWebhook] Nenhum Typebot publicado encontrado para tenant=${tenantId}. Usando Fallback Cognitivo Gemini...`);
  }

  // 4. Fallback Cognitivo com IA (Gemini) — apenas quando permitido pelo modo de operação
  try {
    const outcome = await processCognitiveBotMessage({
      tenantId,
      conversationId,
      phone,
      text,
      customerName,
    });
    console.log(`[BotWebhook] Fallback Gemini finalizado: replied=${outcome.replied} error=${outcome.error || "none"}`);
  } catch (geminiErr: any) {
    console.error(`[BotWebhook] Falha crítica no processamento cognitivo do bot:`, geminiErr);
  }
}
