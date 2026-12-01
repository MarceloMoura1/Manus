export interface GeminiModelPricing {
  model: string;
  inputPer1MUSD: number;
  cachedInputPer1MUSD: number;
  outputPer1MUSD: number;
  thinkingPer1MUSD: number;
}

export const DEFAULT_USD_TO_BRL_RATE = 5.8;

/**
 * Tabela oficial de preços por modelo Gemini (USD por 1M de tokens).
 * Tokens de raciocínio (thoughtsTokenCount) são precificados explicitamente
 * por modelo para evitar subestimação financeira em modelos thinking.
 */
export const GEMINI_PRICING_TABLE: Record<string, GeminiModelPricing> = {
  "gemini-3.5-flash-lite": {
    model: "gemini-3.5-flash-lite",
    inputPer1MUSD: 0.1,
    cachedInputPer1MUSD: 0.025,
    outputPer1MUSD: 0.4,
    thinkingPer1MUSD: 0.4,
  },
  "gemini-2.5-flash-lite": {
    model: "gemini-2.5-flash-lite",
    inputPer1MUSD: 0.1,
    cachedInputPer1MUSD: 0.025,
    outputPer1MUSD: 0.4,
    thinkingPer1MUSD: 0.4,
  },
  "gemini-2.5-flash": {
    model: "gemini-2.5-flash",
    inputPer1MUSD: 0.3,
    cachedInputPer1MUSD: 0.075,
    outputPer1MUSD: 2.5,
    thinkingPer1MUSD: 2.5,
  },
  "gemini-2.5-pro": {
    model: "gemini-2.5-pro",
    inputPer1MUSD: 1.25,
    cachedInputPer1MUSD: 0.3125,
    outputPer1MUSD: 10.0,
    thinkingPer1MUSD: 10.0,
  },
  "gemini-2.0-flash": {
    model: "gemini-2.0-flash",
    inputPer1MUSD: 0.1,
    cachedInputPer1MUSD: 0.025,
    outputPer1MUSD: 0.4,
    thinkingPer1MUSD: 0.4,
  },
  "gemini-2.0-flash-lite": {
    model: "gemini-2.0-flash-lite",
    inputPer1MUSD: 0.075,
    cachedInputPer1MUSD: 0.01875,
    outputPer1MUSD: 0.3,
    thinkingPer1MUSD: 0.3,
  },
  "gemini-1.5-flash": {
    model: "gemini-1.5-flash",
    inputPer1MUSD: 0.075,
    cachedInputPer1MUSD: 0.01875,
    outputPer1MUSD: 0.3,
    thinkingPer1MUSD: 0.3,
  },
  "gemini-1.5-pro": {
    model: "gemini-1.5-pro",
    inputPer1MUSD: 1.25,
    cachedInputPer1MUSD: 0.3125,
    outputPer1MUSD: 5.0,
    thinkingPer1MUSD: 5.0,
  },
};

const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";

export function getUsdToBrlRate(overrideRate?: number | null): number {
  if (typeof overrideRate === "number" && Number.isFinite(overrideRate) && overrideRate > 0) {
    return overrideRate;
  }
  const envVal = Number(process.env.USD_TO_BRL_RATE);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  return DEFAULT_USD_TO_BRL_RATE;
}

export function resolveGeminiModelPricing(model?: string | null): GeminiModelPricing {
  const normalized = String(model || "").trim().toLowerCase();
  if (normalized && GEMINI_PRICING_TABLE[normalized]) {
    return GEMINI_PRICING_TABLE[normalized];
  }

  // Correspondência por prefixo (ex: "gemini-2.5-flash-preview-..." -> "gemini-2.5-flash")
  if (normalized) {
    const sortedKeys = Object.keys(GEMINI_PRICING_TABLE).sort((a, b) => b.length - a.length);
    for (const key of sortedKeys) {
      if (normalized.startsWith(key)) {
        return GEMINI_PRICING_TABLE[key];
      }
    }
    if (normalized.includes("pro")) {
      return GEMINI_PRICING_TABLE["gemini-2.5-pro"];
    }
    if (normalized.includes("2.5-flash")) {
      return GEMINI_PRICING_TABLE["gemini-2.5-flash"];
    }
  }

  return GEMINI_PRICING_TABLE[DEFAULT_FALLBACK_MODEL];
}

export interface CalculateGeminiCostInput {
  model?: string | null;
  promptTokens: number;
  candidatesTokens: number;
  thinkingTokens?: number;
  cachedTokens?: number;
  usdToBrlRate?: number;
}

export interface CalculatedGeminiCost {
  model: string;
  pricing: GeminiModelPricing;
  usdToBrlRate: number;
  inputCostUsd: number;
  outputCostUsd: number;
  thinkingCostUsd: number;
  costUsd: number;
  costBrl: number;
}

export function calculateGeminiCost(input: CalculateGeminiCostInput): CalculatedGeminiCost {
  const pricing = resolveGeminiModelPricing(input.model);
  const rate = getUsdToBrlRate(input.usdToBrlRate);

  const promptTokens = Math.max(0, Number(input.promptTokens) || 0);
  const candidatesTokens = Math.max(0, Number(input.candidatesTokens) || 0);
  const thinkingTokens = Math.max(0, Number(input.thinkingTokens) || 0);
  const cachedTokens = Math.min(promptTokens, Math.max(0, Number(input.cachedTokens) || 0));
  const uncachedPromptTokens = Math.max(0, promptTokens - cachedTokens);

  const rawInputCostUsd =
    (uncachedPromptTokens / 1_000_000) * pricing.inputPer1MUSD +
    (cachedTokens / 1_000_000) * pricing.cachedInputPer1MUSD;
  const rawOutputCostUsd = (candidatesTokens / 1_000_000) * pricing.outputPer1MUSD;
  const rawThinkingCostUsd = (thinkingTokens / 1_000_000) * pricing.thinkingPer1MUSD;
  const rawTotalUsd = rawInputCostUsd + rawOutputCostUsd + rawThinkingCostUsd;
  const rawTotalBrl = rawTotalUsd * rate;

  return {
    model: input.model ? String(input.model).trim() : pricing.model,
    pricing,
    usdToBrlRate: rate,
    inputCostUsd: Number(rawInputCostUsd.toFixed(6)),
    outputCostUsd: Number(rawOutputCostUsd.toFixed(6)),
    thinkingCostUsd: Number(rawThinkingCostUsd.toFixed(6)),
    costUsd: Number(rawTotalUsd.toFixed(6)),
    costBrl: Number(rawTotalBrl.toFixed(4)),
  };
}

