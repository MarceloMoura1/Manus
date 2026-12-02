import { randomUUID } from "node:crypto";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { recordGeminiUsage, type AiActivityType } from "../modules/ai-usage/ai-usage.service";

export function getGeminiClient(apiKeyOverride?: string | null): GoogleGenerativeAI {
  const apiKey = apiKeyOverride?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

export interface GeminiMessage {
  role: "user" | "assistant";
  content: string;
}

export interface GeminiTelemetryContext {
  clientId?: string | null;
  geminiKey?: string | null;
  userId?: string | null;
  userEmail?: string | null;
  activityType?: AiActivityType;
  conversationId?: string | null;
  model?: string | null;
}

async function resolveCoreGeminiApiKey(telemetry?: GeminiTelemetryContext): Promise<string> {
  if (telemetry?.geminiKey && telemetry.geminiKey.trim().length > 5) {
    return telemetry.geminiKey.trim();
  }

  // Todo fluxo de tenant (client_id !== "megaadmin") exige chave própria em integrations_json.geminiKey
  if (telemetry?.clientId && telemetry.clientId !== "megaadmin") {
    const { getClientGeminiToken } = await import("../gemini-client");
    const tenantKey = await getClientGeminiToken(String(telemetry.clientId));
    if (!tenantKey || tenantKey.trim().length <= 5) {
      throw new Error(
        "Chave de API do Gemini não configurada para esta empresa. Solicite ao administrador a ativação em Configurações de API."
      );
    }
    return tenantKey.trim();
  }

  // Uso exclusivo de rotinas internas / MegaAdmin
  const envKey = process.env.GEMINI_API_KEY?.trim();
  if (!envKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }
  return envKey;
}

export async function generateAIResponse(
  messages: GeminiMessage[],
  systemPrompt?: string,
  telemetry?: GeminiTelemetryContext
): Promise<string> {
  const apiKey = await resolveCoreGeminiApiKey(telemetry);
  const client = getGeminiClient(apiKey);
  const defaultModel = telemetry?.model || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const model = client.getGenerativeModel({ model: defaultModel });

  // Construir histórico de conversa
  const history = messages.map((msg) => ({
    role: msg.role === "user" ? "user" : "model",
    parts: [{ text: msg.content }],
  }));

  // Se houver systemPrompt, adicionar como primeira mensagem do sistema
  const systemInstruction = systemPrompt
    ? `${systemPrompt}\n\nResponda sempre em português brasileiro de forma clara e concisa.`
    : "Você é um assistente IA útil. Responda sempre em português brasileiro de forma clara e concisa.";

  const chat = model.startChat({
    history: history.slice(0, -1), // Histórico sem a última mensagem
    systemInstruction: {
      role: "system",
      parts: [{ text: systemInstruction }],
    },
  });

  const lastMessage = messages[messages.length - 1];
  if (!lastMessage) {
    throw new Error("No messages provided");
  }

  const result = await chat.sendMessage(lastMessage.content);
  const response = result.response;
  const text = response.text();

  if (telemetry?.clientId) {
    try {
      await recordGeminiUsage({
        requestId: randomUUID(),
        clientId: String(telemetry.clientId),
        userId: telemetry.userId ?? null,
        userEmail: telemetry.userEmail ?? null,
        activityType: telemetry.activityType ?? "automacoes",
        model: defaultModel,
        conversationId: telemetry.conversationId ?? null,
        usage: { usageMetadata: (response as any)?.usageMetadata },
        promptText: messages.map((m) => m.content).join("\n"),
        completionText: text,
      });
    } catch (usageErr) {
      console.error("[ai-usage] failed to record in _core/gemini:", usageErr);
    }
  }

  return text;
}

export async function detectPlatformFromContext(url: string): Promise<"megaadmin" | "megadesk"> {
  // Detectar plataforma baseado na URL
  if (url.includes("/admin") || url.includes("admin.") || url.includes("megaadmin")) {
    return "megaadmin";
  }
  return "megadesk";
}

export function getSystemPromptForPlatform(platform: "megaadmin" | "megadesk"): string {
  if (platform === "megaadmin") {
    return `Você é um assistente IA especializado em suporte administrativo da plataforma MegaAdmin.
Você ajuda administradores com:
- Gestão de clientes e suas configurações
- Gerenciamento de administradores
- Liberação de módulos e acesso
- Análise de logs de auditoria
- Configuração de integrações

Sempre forneça respostas técnicas e precisas, focando em boas práticas de administração.`;
  } else {
    return `Você é um assistente IA especializado em suporte operacional da plataforma MegaDesk.
Você ajuda agentes e gerentes com:
- Atendimento ao cliente via WhatsApp
- Gestão de conversas e histórico de mensagens
- Criação e acompanhamento de chamados/tickets
- Rastreamento de encomendas
- Configuração do bot Gemini
- Dúvidas sobre o ERP

Sempre forneça respostas úteis e orientadas ao cliente, focando em resolver problemas rapidamente.`;
  }
}
