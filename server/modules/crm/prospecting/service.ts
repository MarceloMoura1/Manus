import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { getPool } from "../../../db";
import { evoCheckWhatsappNumbers } from "../../../evolution/client";
import {
  contactPhoneStorageDigitsVariants,
  formatContactPhone,
  normalizeContactPhone,
} from "../../../../shared/contact-phone";
import * as leadsRepo from "../leads/repository";
import {
  computeStaggeredScheduleDates,
  getBrasiliaParts,
  interpolateOutreachTemplate,
  isWithinBusinessWindow,
  makeBrasiliaDate,
  parseWindowMinutes,
  resolveConnectedEvolutionInstance,
  toMysqlTimestamp,
} from "./prospecting-queue-worker";
import {
  DEFAULT_PORTFOLIO_TRIGGERS,
  formatHumanizedWhatsappReply,
  getBrasiliaClock,
  matchesPortfolioTrigger,
} from "./brasilia-greeting";
import {
  buildB2bSystemInstruction,
  detectProspectAutoReply,
  enforceB2bIdentityGuard,
  isExplicitPdfResendRequest,
  isSimpleAcknowledgement,
  parseUserIdentitiesJson,
  resolveB2bIdentityLabel,
  resolveDynamicB2bSpeakerIdentity,
} from "./b2b-prompt-builder";
import { getTenantCompanyName } from "../../ai-memory/tenant-ai-memory";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, isStepCount, tool } from "ai";
import { z } from "zod";
import {
  buildPortfolioDownloadUrl,
  deletePortfolioPdfFromDisk,
  parsePortfolioFilesJson,
  PORTFOLIO_MAX_FILES_PER_TENANT,
  savePortfolioPdfToDisk,
} from "./portfolio-storage";
import type {
  ConversationHistoryFilter,
  EnqueueOutreachInput,
  ListQueueInput,
  PrepareDirectOutreachInput,
  ProspectingAiProfileInput,
  ProspectingAiProfileView,
  ProspectingImportInput,
  ProspectingQueueCounts,
  ProspectingQueueItemView,
  ProspectingQueueListResult,
  ProspectingQueueTab,
  ProspectingSearchInput,
  ProspectingSearchResult,
  ProspectingStopReason,
  ProspectedPlaceView,
  SavedProspectingSearchDetail,
  SavedProspectingSearchSummary,
  SimulateB2bReplyInput,
  SimulateB2bReplyResult,
  UpdateQueueItemInput,
  ValidateWhatsappInput,
  WebsiteFilter,
} from "./contracts";

export interface RawProspectedPlace {
  placeId: string;
  name: string;
  category: string;
  phone: string;
  formattedPhone: string;
  isProbableMobile: boolean;
  website: string;
  address: string;
  rating: number | null;
  userRatingCount: number | null;
  googleMapsUri: string;
  matchedTerm?: string;
}

export function normalizeBrazilianPhone(raw: string | null | undefined): {
  normalized: string;
  formatted: string;
  isProbableMobile: boolean;
  suffix8: string;
} {
  const digitsOnly = String(raw || "").replace(/\D/g, "");
  if (!digitsOnly || digitsOnly.length < 8) {
    return { normalized: "", formatted: "", isProbableMobile: false, suffix8: "" };
  }

  let normalized = digitsOnly;
  if (normalized.startsWith("0")) {
    normalized = normalized.replace(/^0+/, "");
  }
  if ((normalized.length === 10 || normalized.length === 11) && !normalized.startsWith("55")) {
    normalized = `55${normalized}`;
  }

  const national = normalized.startsWith("55") && normalized.length >= 12
    ? normalized.slice(2)
    : normalized;

  const isProbableMobile = national.length === 11 && national[2] === "9";

  let formatted = raw ? String(raw).trim() : normalized;
  if (national.length === 11) {
    formatted = `(${national.slice(0, 2)}) ${national.slice(2, 7)}-${national.slice(7)}`;
  } else if (national.length === 10) {
    formatted = `(${national.slice(0, 2)}) ${national.slice(2, 6)}-${national.slice(6)}`;
  }

  const suffix8 = normalized.slice(-8);
  return { normalized, formatted, isProbableMobile, suffix8 };
}

export function buildProspectingQuery(input: Pick<ProspectingSearchInput, "niche" | "city" | "state">): string {
  const niche = input.niche.trim();
  const city = input.city?.trim();
  const state = input.state?.trim().toUpperCase();
  if (city && state) return `${niche} em ${city} - ${state}, Brasil`;
  if (city) return `${niche} em ${city}, Brasil`;
  if (state) return `${niche} em ${state}, Brasil`;
  return `${niche}, Brasil`;
}

export function normalizeGooglePlacesResponse(places: unknown[]): RawProspectedPlace[] {
  if (!Array.isArray(places)) return [];
  const results: RawProspectedPlace[] = [];

  for (const raw of places) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, any>;
    if (String(item.businessStatus || "").toUpperCase() === "CLOSED_PERMANENTLY") {
      continue;
    }

    const name = String(item.displayName?.text || item.name || "").trim();
    if (!name) continue;

    const placeId = String(item.id || `gp-${results.length + 1}`).trim();
    const rawPhone = item.internationalPhoneNumber || item.nationalPhoneNumber || "";
    const phoneInfo = normalizeBrazilianPhone(rawPhone);
    const website = String(item.websiteUri || "").trim();
    const address = String(item.formattedAddress || "").trim();
    const category = String(item.primaryTypeDisplayName?.text || "").trim();
    const rating = typeof item.rating === "number" ? item.rating : null;
    const userRatingCount = typeof item.userRatingCount === "number" ? item.userRatingCount : null;
    const googleMapsUri = String(item.googleMapsUri || "").trim();

    results.push({
      placeId,
      name,
      category,
      phone: phoneInfo.normalized,
      formattedPhone: phoneInfo.formatted,
      isProbableMobile: phoneInfo.isProbableMobile,
      website,
      address,
      rating,
      userRatingCount,
      googleMapsUri,
    });
  }

  return results;
}

export function normalizeSerperPlacesResponse(places: unknown[]): RawProspectedPlace[] {
  if (!Array.isArray(places)) return [];
  const results: RawProspectedPlace[] = [];

  for (const raw of places) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, any>;
    const name = String(item.title || item.name || "").trim();
    if (!name) continue;

    const placeId = String(item.cid || item.placeId || `serper-${results.length + 1}`).trim();
    const phoneInfo = normalizeBrazilianPhone(item.phoneNumber || item.phone || "");
    const website = String(item.website || "").trim();
    const address = String(item.address || "").trim();
    const category = String(item.category || "").trim();
    const rating = typeof item.rating === "number" ? item.rating : null;
    const userRatingCount = typeof item.ratingCount === "number" ? item.ratingCount : null;
    const googleMapsUri = item.cid
      ? `https://www.google.com/maps?cid=${encodeURIComponent(String(item.cid))}`
      : address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}`
        : "";

    results.push({
      placeId,
      name,
      category,
      phone: phoneInfo.normalized,
      formattedPhone: phoneInfo.formatted,
      isProbableMobile: phoneInfo.isProbableMobile,
      website,
      address,
      rating,
      userRatingCount,
      googleMapsUri,
    });
  }

  return results;
}

export function hasValidProspectingPhone(raw: string | null | undefined): boolean {
  return normalizeContactPhone(raw).status === "valid";
}

export function filterProspectedPlaces<T extends { website: string; phone: string }>(
  items: T[],
  options: { websiteFilter: WebsiteFilter; onlyWithPhone: boolean }
): T[] {
  return items.filter((item) => {
    if (options.onlyWithPhone && !hasValidProspectingPhone(item.phone)) return false;
    const hasWebsite = Boolean(item.website && item.website.trim().length > 0);
    if (options.websiteFilter === "with_website" && !hasWebsite) return false;
    if (options.websiteFilter === "without_website" && hasWebsite) return false;
    return true;
  });
}

export function getActiveProspectingProvider(): "google_places" | "serper" | "none" {
  if (process.env.GOOGLE_PLACES_API_KEY?.trim()) return "google_places";
  if (process.env.SERPER_API_KEY?.trim()) return "serper";
  return "none";
}

async function fetchFromGooglePlaces(
  query: string,
  limit: number
): Promise<{ items: RawProspectedPlace[]; apiCallsCount: number }> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) return { items: [], apiCallsCount: 0 };

  const fieldMask = [
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.nationalPhoneNumber",
    "places.internationalPhoneNumber",
    "places.websiteUri",
    "places.googleMapsUri",
    "places.rating",
    "places.userRatingCount",
    "places.primaryTypeDisplayName",
    "places.businessStatus",
    "nextPageToken",
  ].join(",");

  const collected: RawProspectedPlace[] = [];
  const seenIds = new Set<string>();
  let pageToken: string | undefined;
  const maxPages = Math.min(5, Math.ceil(limit / 20));
  let apiCallsCount = 0;

  for (let page = 0; page < maxPages && collected.length < limit; page++) {
    const body: Record<string, unknown> = {
      textQuery: query,
      languageCode: "pt-BR",
      regionCode: "BR",
      pageSize: Math.min(20, limit - collected.length),
    };
    if (pageToken) body.pageToken = pageToken;

    apiCallsCount++;
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": fieldMask,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Erro na Google Places API (${response.status}): ${errText.slice(0, 200)}`);
    }

    const json = (await response.json()) as { places?: unknown[]; nextPageToken?: string };
    const normalized = normalizeGooglePlacesResponse(json.places || []);
    for (const item of normalized) {
      if (!seenIds.has(item.placeId)) {
        seenIds.add(item.placeId);
        collected.push(item);
      }
    }

    pageToken = json.nextPageToken;
    if (!pageToken) break;
  }

  return { items: collected.slice(0, limit), apiCallsCount };
}

export const GEO_EXPANSION_SECTORS = [
  "Centro",
  "Zona Norte",
  "Zona Sul",
  "Zona Leste",
  "Zona Oeste",
  "Região Metropolitana",
] as const;

export function calculateLeadScore(
  item: Pick<RawProspectedPlace, "phone" | "website" | "rating" | "userRatingCount">
): number {
  let score = 0;
  if (item.phone && item.phone.trim().length > 0) score += 40;
  if (item.website && item.website.trim().length > 0) score += 20;
  if (typeof item.rating === "number" && item.rating >= 4.0) score += 20;
  if (typeof item.userRatingCount === "number" && item.userRatingCount >= 10) score += 20;
  return score;
}

const COMMERCIAL_SYNONYM_FAMILIES: Array<{
  triggers: string[];
  terms: string[];
}> = [
  {
    triggers: ["mercado", "supermercado", "minimercado", "mercearia", "atacadista", "hipermercado"],
    terms: ["Supermercado", "Mercado", "Minimercado", "Mercearia", "Atacadista"],
  },
  {
    triggers: ["oficina", "mecanica", "automotivo", "auto eletrica", "funilaria"],
    terms: ["Oficina Mecânica", "Centro Automotivo", "Auto Mecânica", "Auto Elétrica", "Funilaria e Pintura"],
  },
  {
    triggers: ["clinica", "dentista", "odonto", "odontologia", "odontologica"],
    terms: ["Clínica Odontológica", "Consultório Odontológico", "Dentista", "Implantes Dentários"],
  },
  {
    triggers: ["academia", "fitness", "crossfit", "funcional", "treinamento"],
    terms: ["Academia", "Studio Funcional", "Crossfit", "Centro de Treinamento"],
  },
  {
    triggers: ["restaurante", "lanchonete", "hamburgueria", "pizzaria", "marmitaria"],
    terms: ["Restaurante", "Lanchonete", "Hamburgueria", "Pizzaria", "Marmitaria"],
  },
  {
    triggers: ["salao", "barbearia", "estetica", "beleza", "cabeleireiro"],
    terms: ["Salão de Beleza", "Barbearia", "Clínica de Estética", "Studio de Beleza"],
  },
  {
    triggers: ["pet", "veterinaria", "veterinario", "banho e tosa"],
    terms: ["Pet Shop", "Clínica Veterinária", "Hospital Veterinário", "Banho e Tosa"],
  },
  {
    triggers: ["contabilidade", "contador", "contabil"],
    terms: ["Escritório de Contabilidade", "Contabilidade", "Assessoria Contábil"],
  },
  {
    triggers: ["advocacia", "advogado", "juridica", "juridico"],
    terms: ["Escritório de Advocacia", "Advogado", "Assessoria Jurídica"],
  },
  {
    triggers: ["construtora", "engenharia", "empreiteira", "incorporadora"],
    terms: ["Construtora", "Engenharia Civil", "Empreiteira", "Incorporadora"],
  },
  {
    triggers: [
      "produtora de eventos",
      "produtoras de eventos",
      "eventos",
      "evento",
      "organizacao de eventos",
      "assessoria de eventos",
      "cerimonial",
      "buffet",
      "espaco para eventos",
      "locacao para eventos",
    ],
    terms: [
      "Produtora de Eventos",
      "Organização de Eventos",
      "Buffet e Eventos",
      "Espaço para Eventos",
      "Assessoria e Cerimonial",
      "Locação para Eventos",
    ],
  },
  {
    triggers: ["transportadora", "transportadoras", "transporte", "logistica", "frete", "mudanca"],
    terms: ["Transportadora", "Logística e Transporte", "Fretes e Mudanças", "Transporte de Cargas"],
  },
];

export function getDictionarySynonymsForTerm(rawTerm: string): string[] {
  const normBase = normalizeDedupText(rawTerm);
  if (!normBase) return [];
  for (const family of COMMERCIAL_SYNONYM_FAMILIES) {
    const matched = family.triggers.some(
      (trigger) => normBase === trigger || normBase.includes(trigger) || trigger.includes(normBase)
    );
    if (matched) {
      return family.terms.filter((term) => normalizeDedupText(term) !== normBase);
    }
  }
  return [];
}

export function parseSearchTerms(niche: string, extraTerms?: string[]): string[] {
  const rawParts = [
    ...String(niche || "")
      .split(/[,;]+/)
      .map((p) => p.trim()),
    ...(Array.isArray(extraTerms) ? extraTerms.map((t) => String(t || "").trim()) : []),
  ].filter((t) => t.length >= 2);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const term of rawParts) {
    const key = normalizeDedupText(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(term);
    if (unique.length >= 6) break;
  }
  return unique;
}

export async function suggestNicheSynonyms(
  niche: string,
  city?: string
): Promise<{ baseTerm: string; suggestions: string[]; source: "dictionary" | "ai" }> {
  const firstPart = String(niche || "")
    .split(/[,;]+/)[0]
    ?.trim();
  const baseTerm = firstPart || String(niche || "").trim();
  const normBase = normalizeDedupText(baseTerm);

  if (!normBase) {
    return { baseTerm, suggestions: [], source: "dictionary" };
  }

  // Camada 1: Dicionário comercial instantâneo (custo zero)
  const dictSuggestions = getDictionarySynonymsForTerm(baseTerm);
  if (dictSuggestions.length > 0) {
    return { baseTerm, suggestions: dictSuggestions, source: "dictionary" };
  }

  // Camada 2: Fallback inteligente via Gemini (gemini-2.5-flash-lite)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    return { baseTerm, suggestions: [], source: "ai" };
  }

  try {
    const cityHint = city?.trim() ? ` na região de ${city.trim()}` : "";
    const prompt = [
      `Você é um especialista em prospecção B2B no Google Maps do Brasil.`,
      `Para o nicho comercial "${baseTerm}"${cityHint}, retorne EXCLUSIVAMENTE um JSON array de strings com 4 a 5 sinônimos ou termos comerciais exatos usados por empresas desse ramo no Google Maps brasileiro.`,
      `Não repita "${baseTerm}", não inclua explicações, apenas o JSON array.`,
    ].join(" ");

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 200 },
        }),
      }
    );

    if (!response.ok) {
      return { baseTerm, suggestions: [], source: "ai" };
    }

    const json = (await response.json()) as any;
    const rawText = String(
      json?.candidates?.[0]?.content?.parts?.[0]?.text || ""
    ).trim();
    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) {
      return { baseTerm, suggestions: [], source: "ai" };
    }

    const seen = new Set<string>([normBase]);
    const suggestions: string[] = [];
    for (const entry of parsed) {
      const term = String(entry || "").trim();
      const normTerm = normalizeDedupText(term);
      if (term.length >= 2 && term.length <= 100 && normTerm && !seen.has(normTerm)) {
        seen.add(normTerm);
        suggestions.push(term);
        if (suggestions.length >= 5) break;
      }
    }

    return { baseTerm, suggestions, source: "ai" };
  } catch {
    return { baseTerm, suggestions: [], source: "ai" };
  }
}

export function buildGeoSectorQueries(
  input: Pick<ProspectingSearchInput, "niche" | "city" | "state">
): string[] {
  const niche = input.niche.trim();
  const city = input.city?.trim();
  const state = input.state?.trim().toUpperCase();
  if (!niche || (!city && !state)) return [];

  const locationSuffix = [city, state].filter(Boolean).join(" ");
  return GEO_EXPANSION_SECTORS.map(
    (sector) => `${niche} ${sector} ${locationSuffix}`.trim()
  );
}

function normalizeDedupText(raw: string | null | undefined): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function getPlaceDedupKeys(item: Pick<RawProspectedPlace, "placeId" | "name" | "phone" | "address">): string[] {
  const keys: string[] = [];
  const pid = String(item.placeId || "").trim();
  if (pid && !pid.startsWith("serper-") && !pid.startsWith("gp-")) {
    keys.push(`id:${pid}`);
  }
  const normName = normalizeDedupText(item.name);
  const digitsPhone = String(item.phone || "").replace(/\D/g, "");
  if (normName && digitsPhone.length >= 8) {
    keys.push(`np:${normName}|${digitsPhone.slice(-8)}`);
  }
  const normAddress = normalizeDedupText(item.address).slice(0, 48);
  if (normName && normAddress) {
    keys.push(`na:${normName}|${normAddress}`);
  }
  if (keys.length === 0 && normName) {
    keys.push(`n:${normName}`);
  }
  return keys;
}

function matchesSearchFilters(
  item: Pick<RawProspectedPlace, "website" | "phone">,
  options: { websiteFilter: WebsiteFilter; onlyWithPhone: boolean }
): boolean {
  if (options.onlyWithPhone && !hasValidProspectingPhone(item.phone)) return false;
  const hasWebsite = Boolean(item.website && item.website.trim().length > 0);
  if (options.websiteFilter === "with_website" && !hasWebsite) return false;
  if (options.websiteFilter === "without_website" && hasWebsite) return false;
  return true;
}

async function fetchFromSerper(params: {
  terms: string[];
  city?: string;
  state?: string;
  limit: number;
  websiteFilter: WebsiteFilter;
  onlyWithPhone: boolean;
  excludeWithConversationHistory?: boolean;
  conversationHistoryIndex?: Map<string, string>;
  effectiveCreditBudget: number;
  remainingThisMonth: number;
  maxCreditsPerSearch?: number;
}): Promise<{
  items: RawProspectedPlace[];
  apiCallsCount: number;
  stopReason: ProspectingStopReason;
  expandedTerms: string[];
  searchedRegions: string[];
}> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) {
    return {
      items: [],
      apiCallsCount: 0,
      stopReason: "exhausted",
      expandedTerms: [],
      searchedRegions: [],
    };
  }

  const collected: RawProspectedPlace[] = [];
  const seenKeys = new Set<string>();
  let apiCallsCount = 0;
  let stoppedByBudget = false;
  let phaseARawPlaces = 0;
  const expandedTermsUsed: string[] = [];
  const searchedRegionsSet = new Set<string>();
  const primaryLocationLabel =
    [params.city?.trim(), params.state?.trim().toUpperCase()].filter(Boolean).join("/") || "Brasil";
  searchedRegionsSet.add(primaryLocationLabel);

  const isDuplicate = (item: RawProspectedPlace): boolean => {
    const keys = getPlaceDedupKeys(item);
    return keys.some((k) => seenKeys.has(k));
  };

  const registerItem = (item: RawProspectedPlace, matchedTerm: string): boolean => {
    if (isDuplicate(item)) return false;
    for (const k of getPlaceDedupKeys(item)) {
      seenKeys.add(k);
    }
    const excludedByHistory = Boolean(
      params.excludeWithConversationHistory &&
        params.conversationHistoryIndex &&
        resolveConversationHistory(params.conversationHistoryIndex, item.phone)
          .hasConversationHistory
    );
    if (
      !excludedByHistory &&
      matchesSearchFilters(item, {
        websiteFilter: params.websiteFilter,
        onlyWithPhone: params.onlyWithPhone,
      })
    ) {
      collected.push({ ...item, matchedTerm });
    }
    return true;
  };

  const runSerperQueryPages = async (
    q: string,
    matchedTerm: string,
    maxPagesForQuery: number,
    trackPhaseARaw = false
  ) => {
    for (let page = 1; page <= maxPagesForQuery && collected.length < params.limit; page++) {
      if (apiCallsCount >= params.effectiveCreditBudget) {
        stoppedByBudget = true;
        return;
      }
      apiCallsCount++;
      const response = await fetch("https://google.serper.dev/places", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify({
          q,
          gl: "br",
          hl: "pt-br",
          num: 20,
          page,
        }),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error(`Erro na API Serper.dev (${response.status}): ${errText.slice(0, 200)}`);
      }

      const json = (await response.json()) as { places?: unknown[] };
      const normalized = normalizeSerperPlacesResponse(json.places || []);
      if (trackPhaseARaw) phaseARawPlaces += normalized.length;
      if (normalized.length === 0) break;

      let newlyRegisteredOnPage = 0;
      for (const item of normalized) {
        if (registerItem(item, matchedTerm)) {
          newlyRegisteredOnPage++;
        }
      }
      if (newlyRegisteredOnPage === 0) break;
    }
  };

  // Fase A: Cobertura ampla de todos os termos/sinônimos informados na cidade inteira (páginas 1..5)
  for (const term of params.terms) {
    if (collected.length >= params.limit || stoppedByBudget) break;
    const primaryQuery = buildProspectingQuery({
      niche: term,
      city: params.city || "",
      state: params.state || "",
    });
    await runSerperQueryPages(primaryQuery, term, 5, true);
  }

  // Fase B1: Auto-expansão inteligente de sinônimos correlatos quando a busca principal retornar poucos resultados (< 15, ex.: municípios menores ou nichos restritos)
  if (
    collected.length < params.limit &&
    !stoppedByBudget &&
    params.terms.length > 0 &&
    phaseARawPlaces < 15
  ) {
    const existingNorm = new Set(params.terms.map((t) => normalizeDedupText(t)));
    const autoSynonyms = getDictionarySynonymsForTerm(params.terms[0])
      .filter((syn) => {
        const k = normalizeDedupText(syn);
        return Boolean(k && !existingNorm.has(k));
      })
      .slice(0, 3);

    for (const syn of autoSynonyms) {
      if (collected.length >= params.limit || stoppedByBudget) break;
      expandedTermsUsed.push(syn);
      const synQuery = buildProspectingQuery({
        niche: syn,
        city: params.city || "",
        state: params.state || "",
      });
      await runSerperQueryPages(synQuery, syn, 2);
    }
  }

  // Fase B2: Expansão geográfica controlada (evita zonas cardeais vazias em municípios menores)
  if (collected.length < params.limit && !stoppedByBudget && (params.city?.trim() || params.state?.trim())) {
    const topTerms = [...params.terms, ...expandedTermsUsed].slice(0, 3);
    const locationSuffix = [params.city?.trim(), params.state?.trim().toUpperCase()]
      .filter(Boolean)
      .join(" ");
    const sectorsToUse: readonly string[] =
      phaseARawPlaces >= 15
        ? GEO_EXPANSION_SECTORS
        : ["Centro", "Região Metropolitana"];

    for (const sector of sectorsToUse) {
      if (collected.length >= params.limit || stoppedByBudget) break;
      searchedRegionsSet.add(`${sector} (${primaryLocationLabel})`);
      for (const term of topTerms) {
        if (collected.length >= params.limit || stoppedByBudget) break;
        const sectorQuery = `${term} ${sector} ${locationSuffix}`.trim();
        await runSerperQueryPages(sectorQuery, term, phaseARawPlaces >= 15 ? 3 : 2);
      }
    }
  }

  let stopReason: ProspectingStopReason;
  if (collected.length >= params.limit) {
    stopReason = "completed";
  } else if (stoppedByBudget || apiCallsCount >= params.effectiveCreditBudget) {
    stopReason =
      apiCallsCount >= params.remainingThisMonth
        ? "monthly_quota_reached"
        : "credit_cap_reached";
  } else {
    stopReason = "exhausted";
  }

  return {
    items: collected.slice(0, params.limit),
    apiCallsCount,
    stopReason,
    expandedTerms: expandedTermsUsed,
    searchedRegions: Array.from(searchedRegionsSet),
  };
}

export async function loadExistingTenantPhoneSuffixes(clientId: string): Promise<Set<string>> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT phone, whatsapp, contacts_json
     FROM megadesk_crm_clients
     WHERE client_id = ? AND lifecycle_state = 'active'`,
    [clientId]
  )) as any[];

  const suffixes = new Set<string>();
  const addPhone = (raw: string | null | undefined) => {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length >= 8) {
      suffixes.add(digits.slice(-8));
    }
  };

  for (const row of rows || []) {
    addPhone(row.phone);
    addPhone(row.whatsapp);
    if (row.contacts_json) {
      try {
        const parsed = typeof row.contacts_json === "string" ? JSON.parse(row.contacts_json) : row.contacts_json;
        if (Array.isArray(parsed)) {
          for (const contact of parsed) {
            addPhone(contact?.phone);
            addPhone(contact?.whatsapp);
          }
        }
      } catch {
        // ignore invalid contacts_json
      }
    }
  }

  return suffixes;
}

export const DEFAULT_MONTHLY_PROSPECTING_LIMIT = 100;

export interface ProspectingQuotaStatus {
  monthlyLimit: number;
  usedThisMonth: number;
  remainingThisMonth: number;
  percentUsed: number;
}

export interface ProspectingUsageLogItem {
  id: number;
  createdAt: string;
  userId: string;
  userName: string | null;
  provider: string;
  niche: string;
  city: string;
  state: string;
  requestedLimit: number;
  resultsCount: number;
  creditsUsed: number;
}

export interface AdminClientProspectingUsage {
  monthlyLimit: number;
  usedThisMonth: number;
  remainingThisMonth: number;
  estimatedCompaniesRemaining: number;
  searchesCountThisMonth: number;
  companiesFoundThisMonth: number;
  totalCreditsAllTime: number;
  page: number;
  pageSize: number;
  totalLogs: number;
  totalPages: number;
  logs: ProspectingUsageLogItem[];
}

export async function getClientMonthlyProspectingLimit(clientId: string): Promise<number> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT monthly_prospecting_limit
     FROM megadesk_domain_clients
     WHERE client_id = ?
     LIMIT 1`,
    [clientId]
  )) as any[];
  const raw = rows?.[0]?.monthly_prospecting_limit;
  if (raw === null || raw === undefined) return DEFAULT_MONTHLY_PROSPECTING_LIMIT;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEFAULT_MONTHLY_PROSPECTING_LIMIT;
}

export async function getMonthlyProspectingUsedCredits(clientId: string): Promise<number> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT COALESCE(SUM(credits_used), 0) AS used_credits
     FROM megadesk_crm_prospecting_usage_logs
     WHERE client_id = ?
       AND YEAR(created_at) = YEAR(NOW())
       AND MONTH(created_at) = MONTH(NOW())`,
    [clientId]
  )) as any[];
  return Math.max(0, Number(rows?.[0]?.used_credits ?? 0) || 0);
}

export async function getProspectingQuotaStatus(
  clientId: string
): Promise<ProspectingQuotaStatus> {
  const [monthlyLimit, usedThisMonth] = await Promise.all([
    getClientMonthlyProspectingLimit(clientId),
    getMonthlyProspectingUsedCredits(clientId),
  ]);

  const remainingThisMonth = Math.max(0, monthlyLimit - usedThisMonth);
  const percentUsed =
    monthlyLimit <= 0
      ? 100
      : Math.min(100, Math.round((usedThisMonth / monthlyLimit) * 100));

  return {
    monthlyLimit,
    usedThisMonth,
    remainingThisMonth,
    percentUsed,
  };
}

export async function recordProspectingUsageLog(params: {
  clientId: string;
  userId: string;
  userName?: string | null;
  provider: "serper" | "google_places";
  niche: string;
  city: string;
  state: string;
  requestedLimit: number;
  resultsCount: number;
  creditsUsed: number;
}): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO megadesk_crm_prospecting_usage_logs (
       client_id, user_id, user_name, provider, niche, city, state,
       requested_limit, results_count, credits_used
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.clientId,
      String(params.userId || "operator").slice(0, 64),
      params.userName ? String(params.userName).slice(0, 191) : null,
      params.provider,
      String(params.niche || "").trim().slice(0, 255),
      String(params.city || "").trim().slice(0, 120),
      String(params.state || "").trim().toUpperCase().slice(0, 16),
      Math.max(0, Math.floor(params.requestedLimit)),
      Math.max(0, Math.floor(params.resultsCount)),
      Math.max(1, Math.floor(params.creditsUsed)),
    ]
  );
}

export async function getAdminClientProspectingUsage(params: {
  clientId: string;
  page?: number;
  pageSize?: number;
}): Promise<AdminClientProspectingUsage> {
  const pool = getPool();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 15)));
  const offset = (page - 1) * pageSize;

  const [monthlyLimit, monthAggRes, allTimeAggRes, logsRes] = await Promise.all([
    getClientMonthlyProspectingLimit(params.clientId),
    pool.query(
      `SELECT
         COALESCE(SUM(credits_used), 0) AS used_this_month,
         COUNT(*) AS searches_count_this_month,
         COALESCE(SUM(results_count), 0) AS companies_found_this_month
       FROM megadesk_crm_prospecting_usage_logs
       WHERE client_id = ?
         AND YEAR(created_at) = YEAR(NOW())
         AND MONTH(created_at) = MONTH(NOW())`,
      [params.clientId]
    ) as Promise<any[]>,
    pool.query(
      `SELECT
         COALESCE(SUM(credits_used), 0) AS total_credits_all_time,
         COUNT(*) AS total_logs
       FROM megadesk_crm_prospecting_usage_logs
       WHERE client_id = ?`,
      [params.clientId]
    ) as Promise<any[]>,
    pool.query(
      `SELECT
         id, created_at, user_id, user_name, provider, niche, city, state,
         requested_limit, results_count, credits_used
       FROM megadesk_crm_prospecting_usage_logs
       WHERE client_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [params.clientId, pageSize, offset]
    ) as Promise<any[]>,
  ]);

  const monthRow = monthAggRes?.[0]?.[0] ?? {};
  const allTimeRow = allTimeAggRes?.[0]?.[0] ?? {};
  const logRows: any[] = logsRes?.[0] ?? [];

  const usedThisMonth = Math.max(0, Number(monthRow.used_this_month ?? 0) || 0);
  const searchesCountThisMonth = Math.max(0, Number(monthRow.searches_count_this_month ?? 0) || 0);
  const companiesFoundThisMonth = Math.max(0, Number(monthRow.companies_found_this_month ?? 0) || 0);
  const totalCreditsAllTime = Math.max(0, Number(allTimeRow.total_credits_all_time ?? 0) || 0);
  const totalLogs = Math.max(0, Number(allTimeRow.total_logs ?? 0) || 0);
  const remainingThisMonth = Math.max(0, monthlyLimit - usedThisMonth);
  const totalPages = Math.max(1, Math.ceil(totalLogs / pageSize));

  const logs: ProspectingUsageLogItem[] = logRows.map((row) => ({
    id: Number(row.id),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || ""),
    userId: String(row.user_id || ""),
    userName: row.user_name ? String(row.user_name) : null,
    provider: String(row.provider || "serper"),
    niche: String(row.niche || ""),
    city: String(row.city || ""),
    state: String(row.state || ""),
    requestedLimit: Number(row.requested_limit ?? 0) || 0,
    resultsCount: Number(row.results_count ?? 0) || 0,
    creditsUsed: Number(row.credits_used ?? 0) || 0,
  }));

  return {
    monthlyLimit,
    usedThisMonth,
    remainingThisMonth,
    estimatedCompaniesRemaining: remainingThisMonth * 20,
    searchesCountThisMonth,
    companiesFoundThisMonth,
    totalCreditsAllTime,
    page,
    pageSize,
    totalLogs,
    totalPages,
    logs,
  };
}

export async function searchBusinesses(
  clientId: string,
  input: ProspectingSearchInput,
  actor?: { userId?: string; userName?: string }
): Promise<ProspectingSearchResult> {
  const terms = parseSearchTerms(input.niche, input.extraTerms);
  const primaryTerm = terms[0] || input.niche.trim();
  const query = buildProspectingQuery({
    niche: primaryTerm,
    city: input.city || "",
    state: input.state || "",
  });
  const provider = getActiveProspectingProvider();

  if (provider === "none") {
    return {
      configured: false,
      provider: "none",
      configurationMessage:
        "Provedor de busca B2B não configurado. Adicione GOOGLE_PLACES_API_KEY ou SERPER_API_KEY nas variáveis de ambiente da VPS para ativar a Prospecção B2B.",
      query,
      items: [],
      total: 0,
    };
  }

  // Trava estrita apenas se não houver nenhum crédito disponível antes da 1ª requisição
  const quota = await getProspectingQuotaStatus(clientId);
  if (quota.monthlyLimit <= 0 || quota.remainingThisMonth <= 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Cota mensal de Prospecção B2B esgotada (${quota.usedThisMonth}/${quota.monthlyLimit} créditos utilizados neste mês). Solicite ampliação de franquia ao suporte.`,
    });
  }

  const effectiveCreditBudget = Math.min(
    quota.remainingThisMonth,
    input.maxCreditsPerSearch ?? quota.remainingThisMonth
  );

  const excludeWithHistory = Boolean(
    input.excludeWithConversationHistory ||
      input.conversationHistoryFilter === "without_history"
  );
  const preloadedHistoryIndex = excludeWithHistory
    ? await loadAllTenantConversationHistoryIndex(clientId)
    : undefined;

  let rawItems: RawProspectedPlace[] = [];
  let creditsUsed = 1;
  let stopReason: ProspectingStopReason = "completed";
  let expandedTerms: string[] = [];
  let searchedRegions: string[] = [
    [input.city?.trim(), input.state?.trim().toUpperCase()].filter(Boolean).join("/") || "Brasil",
  ];

  if (provider === "google_places") {
    const fetched = await fetchFromGooglePlaces(query, input.limit);
    rawItems = fetched.items.map((item) => ({ ...item, matchedTerm: primaryTerm }));
    if (excludeWithHistory && preloadedHistoryIndex) {
      rawItems = rawItems.filter(
        (item) =>
          !resolveConversationHistory(preloadedHistoryIndex, item.phone)
            .hasConversationHistory
      );
    }
    creditsUsed = Math.max(1, fetched.apiCallsCount || Math.ceil(rawItems.length / 20));
    stopReason = rawItems.length >= input.limit ? "completed" : "exhausted";
  } else {
    const fetched = await fetchFromSerper({
      terms: terms.length > 0 ? terms : [primaryTerm],
      city: input.city,
      state: input.state,
      limit: input.limit,
      websiteFilter: input.websiteFilter,
      onlyWithPhone: input.onlyWithPhone,
      excludeWithConversationHistory: excludeWithHistory,
      conversationHistoryIndex: preloadedHistoryIndex,
      effectiveCreditBudget,
      remainingThisMonth: quota.remainingThisMonth,
      maxCreditsPerSearch: input.maxCreditsPerSearch,
    });
    rawItems = fetched.items;
    creditsUsed = Math.max(1, fetched.apiCallsCount || Math.ceil(rawItems.length / 20));
    stopReason = fetched.stopReason;
    expandedTerms = fetched.expandedTerms;
    if (fetched.searchedRegions.length > 0) {
      searchedRegions = fetched.searchedRegions;
    }
  }

  const filtered =
    provider === "serper"
      ? rawItems
      : filterProspectedPlaces(rawItems, {
          websiteFilter: input.websiteFilter,
          onlyWithPhone: input.onlyWithPhone,
        });

  const [existingSuffixes, conversationHistoryIndex] = await Promise.all([
    loadExistingTenantPhoneSuffixes(clientId),
    preloadedHistoryIndex
      ? Promise.resolve(preloadedHistoryIndex)
      : loadConversationHistoryIndex(
          clientId,
          filtered.map((item) => item.phone)
        ),
  ]);

  const items: ProspectedPlaceView[] = filtered.map((item) => {
    const suffix8 = item.phone ? item.phone.slice(-8) : "";
    const alreadyInCrm = Boolean(suffix8 && existingSuffixes.has(suffix8));
    const history = resolveConversationHistory(conversationHistoryIndex, item.phone);
    return {
      ...item,
      alreadyInCrm,
      hasConversationHistory: history.hasConversationHistory,
      lastConversationAt: history.lastConversationAt,
      matchedTerm: item.matchedTerm || primaryTerm,
      leadScore: calculateLeadScore(item),
    };
  });

  const effectiveHistoryFilter: ConversationHistoryFilter = excludeWithHistory
    ? "without_history"
    : input.conversationHistoryFilter;

  const visibleItems = filterPlacesByConversationHistory(
    items,
    effectiveHistoryFilter
  );

  const searchedTerms = Array.from(
    new Set([...(terms.length > 0 ? terms : [primaryTerm]), ...expandedTerms])
  );
  const nicheSummary = searchedTerms.join(", ").slice(0, 255);

  await recordProspectingUsageLog({
    clientId,
    userId: actor?.userId || "operator",
    userName: actor?.userName || null,
    provider,
    niche: nicheSummary,
    city: input.city || "",
    state: input.state || "",
    requestedLimit: input.limit,
    resultsCount: items.length,
    creditsUsed,
  });

  const searchId = `ps-${randomUUID()}`;
  const pool = getPool();
  await pool.query(
    `INSERT INTO megadesk_crm_prospecting_searches (
       id, client_id, user_id, niche, searched_terms_json, city, state,
       results_json, results_count, credits_used
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      searchId,
      clientId,
      String(actor?.userId || "operator").slice(0, 64),
      nicheSummary,
      JSON.stringify(searchedTerms),
      String(input.city || "").trim().slice(0, 120),
      String(input.state || "").trim().toUpperCase().slice(0, 16),
      JSON.stringify(items),
      items.length,
      creditsUsed,
    ]
  );

  return {
    configured: true,
    provider,
    searchId,
    query,
    items: visibleItems,
    total: visibleItems.length,
    meta: {
      creditsUsed,
      searchedTerms,
      ...(expandedTerms.length > 0 ? { expandedTerms } : {}),
      ...(searchedRegions.length > 1 ? { searchedRegions } : {}),
      stopReason,
      uniqueFound: visibleItems.length,
    },
  };
}

interface ExistingTenantLeadRef {
  crmClientId: string;
  companyName: string;
  phone: string;
  whatsapp: string;
  city: string;
  tags: string;
}

async function loadExistingTenantLeadIndex(clientId: string): Promise<{
  bySuffix8: Map<string, ExistingTenantLeadRef>;
  byNormName: Map<string, ExistingTenantLeadRef>;
}> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT crm_client_id, company_name, phone, whatsapp, city, tags, contacts_json
     FROM megadesk_crm_clients
     WHERE client_id = ? AND lifecycle_state = 'active'`,
    [clientId]
  )) as any[];

  const bySuffix8 = new Map<string, ExistingTenantLeadRef>();
  const byNormName = new Map<string, ExistingTenantLeadRef>();

  const registerPhone = (raw: string | null | undefined, ref: ExistingTenantLeadRef) => {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length >= 8) {
      bySuffix8.set(digits.slice(-8), ref);
    }
  };

  for (const row of rows || []) {
    const ref: ExistingTenantLeadRef = {
      crmClientId: String(row.crm_client_id || ""),
      companyName: String(row.company_name || ""),
      phone: String(row.phone || ""),
      whatsapp: String(row.whatsapp || ""),
      city: String(row.city || ""),
      tags: String(row.tags || ""),
    };
    registerPhone(row.phone, ref);
    registerPhone(row.whatsapp, ref);
    const norm = normalizeDedupText(row.company_name);
    if (norm) byNormName.set(norm, ref);

    if (row.contacts_json) {
      try {
        const parsed =
          typeof row.contacts_json === "string"
            ? JSON.parse(row.contacts_json)
            : row.contacts_json;
        if (Array.isArray(parsed)) {
          for (const contact of parsed) {
            registerPhone(contact?.phone, ref);
            registerPhone(contact?.whatsapp, ref);
          }
        }
      } catch {
        // ignore invalid json
      }
    }
  }

  return { bySuffix8, byNormName };
}

async function loadQueuedStatusIndex(clientId: string): Promise<{
  bySuffix8: Map<string, string>;
  byLeadId: Map<string, string>;
}> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT lead_id, phone, status
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND status IN ('pending', 'sent')
     ORDER BY created_at DESC`,
    [clientId]
  )) as any[];

  const bySuffix8 = new Map<string, string>();
  const byLeadId = new Map<string, string>();

  for (const row of rows || []) {
    const st = String(row.status || "");
    const leadId = String(row.lead_id || "");
    if (leadId && !byLeadId.has(leadId)) {
      byLeadId.set(leadId, st);
    }
    const digits = String(row.phone || "").replace(/\D/g, "");
    if (digits.length >= 8) {
      const s8 = digits.slice(-8);
      if (!bySuffix8.has(s8)) bySuffix8.set(s8, st);
    }
  }

  return { bySuffix8, byLeadId };
}

function toIsoTimestampOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const str = String(value).trim();
  if (!str) return null;
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str : parsed.toISOString();
}

function pickLatestIso(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b > a ? b : a;
}

export async function loadAllTenantConversationHistoryIndex(
  clientId: string
): Promise<Map<string, string>> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const index = new Map<string, string>();

  try {
    const pool = getPool();
    const [rows] = (await pool.query(
      `SELECT phone_raw, MAX(last_at) AS last_at
       FROM (
         SELECT
           REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '') AS phone_raw,
           COALESCE(updated_at, created_at) AS last_at
         FROM megadesk_domain_conversations
         WHERE client_id = ?
           AND phone IS NOT NULL
           AND phone != ''
         UNION ALL
         SELECT
           REGEXP_REPLACE(COALESCE(canonical_phone, ''), '[^0-9]', '') AS phone_raw,
           COALESCE(updated_at, created_at) AS last_at
         FROM megadesk_conversation_contacts
         WHERE client_id = ?
           AND canonical_phone IS NOT NULL
           AND canonical_phone != ''
       ) conv_hist
       GROUP BY phone_raw`,
      [tenantId, tenantId]
    )) as any[];

    for (const row of rows || []) {
      const digits = String(row.phone_raw || "").replace(/\D/g, "");
      if (digits.length < 8) continue;
      const iso = toIsoTimestampOrNull(row.last_at) ?? new Date(0).toISOString();

      const keys = new Set<string>([digits, digits.slice(-8)]);
      for (const variant of contactPhoneStorageDigitsVariants(digits)) {
        keys.add(variant);
        if (variant.length >= 8) keys.add(variant.slice(-8));
      }

      for (const key of keys) {
        const merged = pickLatestIso(index.get(key), iso);
        if (merged) index.set(key, merged);
      }
    }
  } catch {
    return index;
  }

  return index;
}

export async function loadConversationHistoryIndex(
  clientId: string,
  phones: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const suffixes8 = new Set<string>();

  for (const raw of phones) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length >= 8) {
      suffixes8.add(digits.slice(-8));
    }
    for (const variant of contactPhoneStorageDigitsVariants(raw)) {
      if (variant.length >= 8) {
        suffixes8.add(variant.slice(-8));
      }
    }
  }

  const index = new Map<string, string>();
  if (suffixes8.size === 0) return index;

  const suffixList = Array.from(suffixes8);
  const placeholders = suffixList.map(() => "?").join(", ");

  try {
    const pool = getPool();
    const [rows] = (await pool.query(
      `SELECT phone_raw, MAX(last_at) AS last_at
       FROM (
         SELECT
           REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '') AS phone_raw,
           COALESCE(updated_at, created_at) AS last_at
         FROM megadesk_domain_conversations
         WHERE client_id = ?
           AND phone IS NOT NULL
           AND phone != ''
           AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 8) IN (${placeholders})
         UNION ALL
         SELECT
           REGEXP_REPLACE(COALESCE(canonical_phone, ''), '[^0-9]', '') AS phone_raw,
           COALESCE(updated_at, created_at) AS last_at
         FROM megadesk_conversation_contacts
         WHERE client_id = ?
           AND canonical_phone IS NOT NULL
           AND canonical_phone != ''
           AND RIGHT(REGEXP_REPLACE(canonical_phone, '[^0-9]', ''), 8) IN (${placeholders})
       ) conv_hist
       GROUP BY phone_raw`,
      [tenantId, ...suffixList, tenantId, ...suffixList]
    )) as any[];

    for (const row of rows || []) {
      const digits = String(row.phone_raw || "").replace(/\D/g, "");
      if (digits.length < 8) continue;
      const iso = toIsoTimestampOrNull(row.last_at) ?? new Date(0).toISOString();

      const keys = new Set<string>([digits, digits.slice(-8)]);
      for (const variant of contactPhoneStorageDigitsVariants(digits)) {
        keys.add(variant);
        if (variant.length >= 8) keys.add(variant.slice(-8));
      }

      for (const key of keys) {
        const merged = pickLatestIso(index.get(key), iso);
        if (merged) index.set(key, merged);
      }
    }
  } catch {
    return index;
  }

  return index;
}

export function resolveConversationHistory(
  historyIndex: Map<string, string>,
  phone: string | null | undefined
): { hasConversationHistory: boolean; lastConversationAt: string | null } {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 8) {
    return { hasConversationHistory: false, lastConversationAt: null };
  }

  let matchedAt: string | null = null;
  const candidates = new Set<string>([digits, digits.slice(-8)]);
  for (const variant of contactPhoneStorageDigitsVariants(phone)) {
    candidates.add(variant);
    if (variant.length >= 8) candidates.add(variant.slice(-8));
  }

  for (const key of candidates) {
    const found = historyIndex.get(key);
    if (found) {
      matchedAt = pickLatestIso(matchedAt, found);
    }
  }

  return {
    hasConversationHistory: Boolean(matchedAt),
    lastConversationAt: matchedAt,
  };
}

export function filterPlacesByConversationHistory<
  T extends { hasConversationHistory?: boolean },
>(items: T[], filter: ConversationHistoryFilter = "all"): T[] {
  if (filter === "without_history") {
    return items.filter((item) => !item.hasConversationHistory);
  }
  if (filter === "with_history") {
    return items.filter((item) => Boolean(item.hasConversationHistory));
  }
  return items;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function assertValidProspectingTenantId(clientId: string | null | undefined): string {
  const clean = String(clientId || "").trim();
  if (!clean) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Tenant inválido ou não identificado para Prospecção B2B.",
    });
  }
  return clean;
}

export async function listSavedProspectingSearches(
  clientId: string
): Promise<SavedProspectingSearchSummary[]> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT id, niche, searched_terms_json, city, state, results_count, credits_used, created_at, updated_at
     FROM megadesk_crm_prospecting_searches
     WHERE client_id = ?
     ORDER BY created_at DESC
     LIMIT 20`,
    [tenantId]
  )) as any[];

  return (rows || []).map((row: any) => ({
    id: String(row.id),
    niche: String(row.niche || ""),
    searchedTerms: parseJsonSafe<string[]>(row.searched_terms_json, []),
    city: String(row.city || ""),
    state: String(row.state || ""),
    resultsCount: Number(row.results_count ?? 0) || 0,
    creditsUsed: Number(row.credits_used ?? 0) || 0,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || ""),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || ""),
  }));
}

export async function getSavedProspectingSearch(
  clientId: string,
  searchId?: string,
  conversationHistoryFilter: ConversationHistoryFilter = "all"
): Promise<SavedProspectingSearchDetail | null> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const [rows] = searchId
    ? ((await pool.query(
        `SELECT id, niche, searched_terms_json, city, state, results_json, results_count, credits_used, created_at, updated_at
         FROM megadesk_crm_prospecting_searches
         WHERE client_id = ? AND id = ?
         LIMIT 1`,
        [tenantId, searchId]
      )) as any[])
    : ((await pool.query(
        `SELECT id, niche, searched_terms_json, city, state, results_json, results_count, credits_used, created_at, updated_at
         FROM megadesk_crm_prospecting_searches
         WHERE client_id = ?
         ORDER BY created_at DESC
         LIMIT 1`,
        [tenantId]
      )) as any[]);

  const row = rows?.[0];
  if (!row) return null;

  const rawItems = parseJsonSafe<ProspectedPlaceView[]>(row.results_json, []);
  const [leadIndex, queueIndex, conversationHistoryIndex] = await Promise.all([
    loadExistingTenantLeadIndex(clientId),
    loadQueuedStatusIndex(clientId),
    loadConversationHistoryIndex(
      clientId,
      rawItems.map((item) => item.phone)
    ),
  ]);

  const items: ProspectedPlaceView[] = rawItems.map((item) => {
    const suffix8 = item.phone ? item.phone.replace(/\D/g, "").slice(-8) : "";
    const normName = normalizeDedupText(item.name);
    const matchedLead =
      (suffix8 ? leadIndex.bySuffix8.get(suffix8) : undefined) ??
      (normName ? leadIndex.byNormName.get(normName) : undefined);

    const queuedStatus =
      (matchedLead?.crmClientId ? queueIndex.byLeadId.get(matchedLead.crmClientId) : undefined) ??
      (suffix8 ? queueIndex.bySuffix8.get(suffix8) : undefined) ??
      null;

    const alreadyImported = Boolean(matchedLead);
    const history = resolveConversationHistory(conversationHistoryIndex, item.phone);
    const tagsLower = String(matchedLead?.tags || "").toLowerCase();
    const phoneInfo = normalizeBrazilianPhone(item.phone);
    const resolvedPhone = phoneInfo.normalized || item.phone || "";
    const resolvedFormattedPhone =
      item.formattedPhone?.trim() ||
      phoneInfo.formatted ||
      (hasValidProspectingPhone(resolvedPhone) ? formatContactPhone(resolvedPhone) : "");
    const persistedWaStatus =
      item.whatsappStatus === "active" || item.whatsappStatus === "inactive"
        ? item.whatsappStatus
        : tagsLower.includes("whatsapp:ativo")
          ? "active"
          : tagsLower.includes("whatsapp:inativo")
            ? "inactive"
            : item.whatsappStatus;

    return {
      ...item,
      phone: resolvedPhone,
      formattedPhone: resolvedFormattedPhone,
      alreadyInCrm: alreadyImported,
      alreadyImported,
      existingLeadId: matchedLead?.crmClientId ?? null,
      alreadyQueued: Boolean(queuedStatus),
      queuedStatus,
      hasConversationHistory: history.hasConversationHistory,
      lastConversationAt: history.lastConversationAt,
      whatsappStatus: persistedWaStatus,
      leadScore: typeof item.leadScore === "number" ? item.leadScore : calculateLeadScore(item),
      matchedTerm: item.matchedTerm || String(row.niche || "").split(",")[0]?.trim() || "",
    };
  });

  const visibleItems = filterPlacesByConversationHistory(
    items,
    conversationHistoryFilter
  );

  return {
    id: String(row.id),
    niche: String(row.niche || ""),
    searchedTerms: parseJsonSafe<string[]>(row.searched_terms_json, []),
    city: String(row.city || ""),
    state: String(row.state || ""),
    resultsCount: visibleItems.length,
    creditsUsed: Number(row.credits_used ?? 0) || 0,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || ""),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || ""),
    items: visibleItems,
  };
}

export async function deleteSavedProspectingSearch(
  clientId: string,
  searchId: string
): Promise<{ deleted: boolean }> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const [result] = (await pool.query(
    `DELETE FROM megadesk_crm_prospecting_searches
     WHERE client_id = ? AND id = ?`,
    [tenantId, searchId]
  )) as any[];
  return { deleted: Number(result?.affectedRows ?? 0) > 0 };
}

async function persistWhatsappValidationToSavedSearch(
  clientId: string,
  searchId: string,
  checkResults: Record<string, { hasWhatsapp: boolean; jid: string | null; canonicalPhone: string }>
): Promise<void> {
  const pool = getPool();
  const [rows] = (await pool.query(
    `SELECT results_json
     FROM megadesk_crm_prospecting_searches
     WHERE client_id = ? AND id = ?
     LIMIT 1`,
    [clientId, searchId]
  )) as any[];

  const row = rows?.[0];
  if (!row) return;

  const items = parseJsonSafe<ProspectedPlaceView[]>(row.results_json, []);
  if (!Array.isArray(items) || items.length === 0) return;

  let changed = false;
  const updated = items.map((item) => {
    const info = normalizeBrazilianPhone(item.phone);
    if (!info.normalized) return item;
    const found =
      checkResults[item.phone] ??
      checkResults[info.normalized] ??
      Object.values(checkResults).find(
        (v) => v.canonicalPhone.slice(-8) === info.suffix8
      );
    if (!found) return item;
    changed = true;
    return {
      ...item,
      whatsappStatus: found.hasWhatsapp ? ("active" as const) : ("inactive" as const),
      whatsappJid: found.jid,
    };
  });

  if (changed) {
    await pool.query(
      `UPDATE megadesk_crm_prospecting_searches
       SET results_json = ?, updated_at = NOW()
       WHERE client_id = ? AND id = ?`,
      [JSON.stringify(updated), clientId, searchId]
    );
  }
}

export function extractCityAndStateFromAddress(
  address?: string | null,
  fallbackCity?: string | null,
  fallbackState?: string | null
): { city: string; state: string } {
  const cleanFallbackCity = String(fallbackCity || "").trim();
  const cleanFallbackState = String(fallbackState || "").trim().toUpperCase().slice(0, 2);
  const rawAddr = String(address || "").trim();

  if (rawAddr) {
    // Ex.: "Av. Sete de Setembro, 1000 - Batel, Curitiba - PR, 80250-210, Brasil"
    const brPattern = /([^,\-–]+?)\s*[-–]\s*([A-Z]{2})(?:[,\s]+\d{5}-?\d{3})?(?:[,\s]+Brasil)?$/i;
    const m1 = brPattern.exec(rawAddr);
    if (m1) {
      const parsedCity = m1[1].trim().replace(/^.*,/, "").trim();
      const parsedState = m1[2].trim().toUpperCase();
      if (parsedCity.length >= 2) {
        return {
          city: cleanFallbackCity || parsedCity,
          state: cleanFallbackState || parsedState,
        };
      }
    }

    // Ex.: "Rua X, 123, Curitiba, PR"
    const commaPattern = /,\s*([^,]{2,80}),\s*([A-Z]{2})(?:\s*,\s*Brasil)?$/i;
    const m2 = commaPattern.exec(rawAddr);
    if (m2) {
      return {
        city: cleanFallbackCity || m2[1].trim(),
        state: cleanFallbackState || m2[2].trim().toUpperCase(),
      };
    }
  }

  return { city: cleanFallbackCity, state: cleanFallbackState };
}

export const DEFAULT_B2B_HANDOFF_MESSAGE =
  "Perfeito! Já anotei as informações aqui e passei para o nosso time comercial preparar seu orçamento. Em instantes um consultor já te chama por aqui!";

export const DEFAULT_PROSPECTING_AI_PROFILE: ProspectingAiProfileInput = {
  companyPresentation:
    "Somos especialistas em soluções para otimizar a operação e atendimento de empresas.",
  outreachObjective:
    "Apresentar nossa solução, identificar demanda atual e qualificar o contato para o time comercial.",
  toneAndRules:
    "Tom consultivo, educado, direto e humano para WhatsApp. Mensagens curtas sem textões ou jargões.",
  qualificationCriteria:
    "Considerar qualificado quando houver interesse em orçamento, catálogo ou conversa com especialista (coletando nome, necessidade e cidade).",
  handoffMessage: "",
  conversationStyle: "natural_consultivo" as const,
  responseLength: "curto" as const,
  autoGreeting: true,
  companyPhone: "",
  companyEmail: "",
  companyWebsite: "",
  companySummary: "",
  attendantName: "",
  attendantRole: "",
  elevatorPitch: "",
  productsAndServices: "",
  whatWeDoNotDo: "",
  serviceRegion: "",
  faqAndObjections: "",
  instagramOrSocial: "",
  portfolioTriggers: DEFAULT_PORTFOLIO_TRIGGERS,
  userIdentities: [],
};

function normalizeCompanyPhoneInput(raw: string | null | undefined): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const norm = normalizeContactPhone(trimmed);
  if (norm.status === "valid" && norm.value) {
    return formatContactPhone(norm.value);
  }
  return trimmed.slice(0, 40);
}

function normalizeCompanyWebsiteInput(raw: string | null | undefined): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 500);
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`.slice(0, 500);
  return trimmed.slice(0, 500);
}

function normalizeConversationStyle(
  raw: unknown
): ProspectingAiProfileInput["conversationStyle"] {
  if (raw === "direto_objetivo" || raw === "cordial_proximo" || raw === "natural_consultivo") {
    return raw;
  }
  return "natural_consultivo";
}

function normalizeResponseLength(
  raw: unknown
): ProspectingAiProfileInput["responseLength"] {
  if (raw === "curto" || raw === "equilibrado" || raw === "detalhado") {
    return raw;
  }
  return "curto";
}

async function listActiveTenantTeamMembers(
  tenantId: string
): Promise<Array<{ userId: string; name: string; email: string; role: string }>> {
  try {
    const pool = getPool();
    const [rows] = (await pool.query(
      `SELECT user_id AS userId, name, email, role
       FROM megadesk_domain_client_users
       WHERE client_id = ? AND status = 'active'
       ORDER BY name ASC`,
      [tenantId]
    )) as any[];
    return (rows ?? []).map((row: any) => ({
      userId: String(row.userId || "").trim(),
      name: String(row.name || "").trim(),
      email: String(row.email || "").trim(),
      role: String(row.role || "agent").trim(),
    })).filter((u: any) => Boolean(u.userId));
  } catch {
    return [];
  }
}

export async function getProspectingAiProfile(
  clientId: string,
  actor?: { userId?: string | null; email?: string | null } | null
): Promise<ProspectingAiProfileView> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const [[rows], teamMembers] = await Promise.all([
    pool.query(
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
         user_identities_json AS userIdentitiesJson,
         updated_at AS updatedAt
       FROM megadesk_crm_prospecting_ai_profiles
       WHERE client_id = ?
       LIMIT 1`,
      [tenantId]
    ) as Promise<[any[], unknown]>,
    listActiveTenantTeamMembers(tenantId),
  ]);

  const actorIdRaw = String(actor?.userId || "").trim();
  const actorEmailRaw = String(actor?.email || "").trim().toLowerCase();
  const matchedActor =
    actorIdRaw || actorEmailRaw
      ? teamMembers.find(
          (m) =>
            (actorIdRaw && m.userId === actorIdRaw) ||
            (actorEmailRaw && m.email.toLowerCase() === actorEmailRaw)
        )
      : undefined;
  const currentUserId = matchedActor?.userId ?? null;

  const row = rows?.[0];
  if (!row) {
    return {
      clientId: tenantId,
      currentUserId,
      ...DEFAULT_PROSPECTING_AI_PROFILE,
      configured: false,
      updatedAt: null,
      portfolioFiles: [],
      teamMembers,
    };
  }

  const parsedFiles = parsePortfolioFilesJson(row.portfolioFilesJson);
  const parsedUserIdentities = parseUserIdentitiesJson(row.userIdentitiesJson).map((item) => ({
    userId: item.userId,
    displayName: item.displayName || "",
    roleTitle: item.roleTitle || "",
  }));
  return {
    clientId: tenantId,
    currentUserId,
    companyPresentation: String(row.companyPresentation || ""),
    outreachObjective: String(row.outreachObjective || ""),
    toneAndRules: String(row.toneAndRules || ""),
    qualificationCriteria: String(row.qualificationCriteria || ""),
    handoffMessage: String(row.handoffMessage || "").trim(),
    conversationStyle: normalizeConversationStyle(row.conversationStyle),
    responseLength: normalizeResponseLength(row.responseLength),
    autoGreeting:
      row.autoGreeting === undefined || row.autoGreeting === null
        ? true
        : Boolean(row.autoGreeting),
    companyPhone: String(row.companyPhone || "").trim(),
    companyEmail: String(row.companyEmail || "").trim(),
    companyWebsite: String(row.companyWebsite || "").trim(),
    companySummary: String(row.companySummary || "").trim(),
    attendantName: String(row.attendantName || "").trim(),
    attendantRole: String(row.attendantRole || "").trim(),
    elevatorPitch: String(row.elevatorPitch || "").trim(),
    productsAndServices: String(row.productsAndServices || "").trim(),
    whatWeDoNotDo: String(row.whatWeDoNotDo || "").trim(),
    serviceRegion: String(row.serviceRegion || "").trim(),
    faqAndObjections: String(row.faqAndObjections || "").trim(),
    instagramOrSocial: String(row.instagramOrSocial || "").trim(),
    portfolioTriggers:
      String(row.portfolioTriggers || "").trim() || DEFAULT_PORTFOLIO_TRIGGERS,
    userIdentities: parsedUserIdentities,
    portfolioFiles: parsedFiles.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      byteSize: file.byteSize,
      uploadedAt: file.uploadedAt,
      downloadUrl: buildPortfolioDownloadUrl(file.id),
    })),
    teamMembers,
    configured: true,
    updatedAt:
      row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || ""),
  };
}

export async function saveProspectingAiProfile(
  clientId: string,
  input: ProspectingAiProfileInput,
  actor?: { userId?: string | null; email?: string | null } | null
): Promise<ProspectingAiProfileView> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const id = `paip-${randomUUID()}`;
  const cleanHandoff = (input.handoffMessage || "").trim();
  const conversationStyle = normalizeConversationStyle(input.conversationStyle);
  const responseLength = normalizeResponseLength(input.responseLength);
  const autoGreeting = input.autoGreeting === false ? 0 : 1;
  const companyPhone = normalizeCompanyPhoneInput(input.companyPhone);
  const companyEmail = String(input.companyEmail || "").trim().toLowerCase();
  const companyWebsite = normalizeCompanyWebsiteInput(input.companyWebsite);
  const companySummary = String(input.companySummary || "").trim();
  const attendantName = String(input.attendantName || "").trim();
  const attendantRole = String(input.attendantRole || "").trim();
  const elevatorPitch = String(input.elevatorPitch || "").trim();
  const productsAndServices = String(input.productsAndServices || "").trim();
  const whatWeDoNotDo = String(input.whatWeDoNotDo || "").trim();
  const serviceRegion = String(input.serviceRegion || "").trim();
  const faqAndObjections = String(input.faqAndObjections || "").trim();
  const instagramOrSocial = String(input.instagramOrSocial || "").trim();
  const portfolioTriggers =
    String(input.portfolioTriggers || "").trim() || DEFAULT_PORTFOLIO_TRIGGERS;
  const sanitizedUserIdentities = parseUserIdentitiesJson(input.userIdentities ?? []).filter(
    (entry) => Boolean(entry.displayName || entry.roleTitle)
  );
  const userIdentitiesJson =
    sanitizedUserIdentities.length > 0 ? JSON.stringify(sanitizedUserIdentities) : null;

  await pool.query(
    `INSERT INTO megadesk_crm_prospecting_ai_profiles (
       id, client_id, company_presentation, outreach_objective, tone_and_rules,
       qualification_criteria, handoff_message, conversation_style, response_length,
       auto_greeting, company_phone, company_email, company_website, company_summary,
       attendant_name, attendant_role, elevator_pitch, products_and_services,
       what_we_do_not_do, service_region, faq_and_objections, instagram_or_social,
       portfolio_triggers, user_identities_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       company_presentation = VALUES(company_presentation),
       outreach_objective = VALUES(outreach_objective),
       tone_and_rules = VALUES(tone_and_rules),
       qualification_criteria = VALUES(qualification_criteria),
       handoff_message = VALUES(handoff_message),
       conversation_style = VALUES(conversation_style),
       response_length = VALUES(response_length),
       auto_greeting = VALUES(auto_greeting),
       company_phone = VALUES(company_phone),
       company_email = VALUES(company_email),
       company_website = VALUES(company_website),
       company_summary = VALUES(company_summary),
       attendant_name = VALUES(attendant_name),
       attendant_role = VALUES(attendant_role),
       elevator_pitch = VALUES(elevator_pitch),
       products_and_services = VALUES(products_and_services),
       what_we_do_not_do = VALUES(what_we_do_not_do),
       service_region = VALUES(service_region),
       faq_and_objections = VALUES(faq_and_objections),
       instagram_or_social = VALUES(instagram_or_social),
       portfolio_triggers = VALUES(portfolio_triggers),
       user_identities_json = VALUES(user_identities_json),
       updated_at = NOW()`,
    [
      id,
      tenantId,
      input.companyPresentation.trim(),
      input.outreachObjective.trim(),
      input.toneAndRules.trim(),
      input.qualificationCriteria.trim(),
      cleanHandoff,
      conversationStyle,
      responseLength,
      autoGreeting,
      companyPhone || null,
      companyEmail || null,
      companyWebsite || null,
      companySummary || null,
      attendantName || null,
      attendantRole || null,
      elevatorPitch || null,
      productsAndServices || null,
      whatWeDoNotDo || null,
      serviceRegion || null,
      faqAndObjections || null,
      instagramOrSocial || null,
      portfolioTriggers,
      userIdentitiesJson,
    ]
  );

  return getProspectingAiProfile(tenantId, actor);
}

/**
 * Simulador prático (dry-run) do Bot de Prospecção B2B para testes reais antes de disparar.
 * Usa exatamente o mesmo prompt, detectores e modelo do tenant, sem enviar WhatsApp nem gravar no CRM.
 */
export async function simulateB2bProspectingReply(
  clientId: string,
  input: SimulateB2bReplyInput,
  actorUser?: { userId?: string | null; userName?: string | null; email?: string | null } | null
): Promise<SimulateB2bReplyResult> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();
  const { getClientGeminiToken } = await import("../../../gemini-client");
  const [savedProfile, companyName, apiKey] = await Promise.all([
    getProspectingAiProfile(tenantId),
    getTenantCompanyName(tenantId, pool),
    getClientGeminiToken(tenantId).catch(() => null),
  ]);

  const rawMerged = {
    ...savedProfile,
    ...(input.profileDraft ?? {}),
    companyName,
    portfolioFiles: savedProfile.portfolioFiles,
  };

  const requestedUserId =
    input.simulatedUserId === undefined
      ? actorUser?.userId || null
      : input.simulatedUserId?.trim() || null;

  const matchedMember = requestedUserId
    ? (savedProfile.teamMembers ?? []).find(
        (m) =>
          m.userId === requestedUserId ||
          (m.email && m.email.toLowerCase() === requestedUserId.toLowerCase())
      )
    : null;

  const speakerIdentity = resolveDynamicB2bSpeakerIdentity({
    profile: {
      attendantName: rawMerged.attendantName,
      attendantRole: rawMerged.attendantRole,
      userIdentities: rawMerged.userIdentities,
    },
    speakerUser: matchedMember
      ? { userId: matchedMember.userId, userName: matchedMember.name, email: matchedMember.email }
      : requestedUserId && actorUser?.userId === requestedUserId
        ? actorUser
        : null,
  });

  const merged = {
    ...rawMerged,
    attendantName: speakerIdentity.attendantName,
    attendantRole: speakerIdentity.attendantRole,
  };

  let simNow = new Date();
  if (input.simulatedHourBrasilia !== undefined) {
    const p = getBrasiliaParts(simNow);
    simNow = makeBrasiliaDate(p.year, p.month, p.day, input.simulatedHourBrasilia, 15, 0);
  }
  const clock = getBrasiliaClock(simNow);
  const autoReply = detectProspectAutoReply(input.prospectMessage);
  const portfolioAlreadySent = input.history.some((h) => h.sentPortfolioPdf);
  const explicitResend = isExplicitPdfResendRequest(input.prospectMessage);
  const triggerCheck =
    merged.portfolioFiles.length > 0
      ? matchesPortfolioTrigger(input.prospectMessage, merged.portfolioTriggers)
      : { matched: false, matchedTrigger: null };

  const systemInstruction = buildB2bSystemInstruction({
    profile: merged,
    prospectName: input.prospectName,
    prospectNiche: input.prospectNiche,
    prospectCityState: input.prospectCityState,
    initialOutreachMessage: input.initialOutreachMessage,
    inboundText: input.prospectMessage,
    portfolioAlreadySentRecently: portfolioAlreadySent,
    now: simNow,
  });

  if (!apiKey || apiKey.trim().length <= 5) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Chave de IA (Gemini) não configurada para esta empresa. Configure no MegaAdmin para rodar o simulador.",
    });
  }

  let actionTaken: SimulateB2bReplyResult["actionTaken"] = "continue_conversation";
  let actionSummary = "Continuar conversa natural";
  let toolRequestedPdf = false;
  let blockedDuplicatePdf = false;

  const historyMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const h of input.history) {
    if (h.role === "prospect") {
      historyMessages.push({ role: "user", content: h.text });
    } else {
      const marker = h.sentPortfolioPdf
        ? `[PORTFÓLIO PDF ENVIADO ANTERIORMENTE]\n${h.text}`
        : h.text;
      historyMessages.push({ role: "assistant", content: marker });
    }
  }
  while (historyMessages.length > 0 && historyMessages[0].role === "assistant") {
    historyMessages.shift();
  }
  historyMessages.push({ role: "user", content: input.prospectMessage });

  const simTools: Record<string, any> = {
    record_b2b_interest_progress: tool({
      description: "Registra progresso de interesse inicial enquanto coleta detalhes.",
      inputSchema: z.object({ summary: z.string().min(3) }),
      execute: async ({ summary }: { summary: string }) => {
        actionTaken = "record_progress";
        actionSummary = `Progresso registrado: ${summary}`;
        return { success: true, message: "Progresso anotado. Faça apenas 1 pergunta curta e aguarde." };
      },
    } as any),
    qualify_b2b_prospect: tool({
      description: "Qualifica o lead no Funil de Vendas quando já informou demanda concreta ou pediu orçamento/humano.",
      inputSchema: z.object({ summary: z.string().min(3) }),
      execute: async ({ summary }: { summary: string }) => {
        actionTaken = "qualify_to_pipeline";
        actionSummary = `Qualificado no Funil: ${summary}`;
        return {
          success: true,
          message: "Lead qualificado no Funil de Vendas. Escreva resposta final curta e natural confirmando o retorno do consultor.",
        };
      },
    } as any),
    dismiss_b2b_prospect: tool({
      description: "Marca como Sem Interesse / Fora de Região e encerra sem insistir.",
      inputSchema: z.object({ reason: z.string().min(3) }),
      execute: async ({ reason }: { reason: string }) => {
        actionTaken = "dismiss_prospect";
        actionSummary = `Encerrado (${reason})`;
        return { success: true, message: "Despedida cordial breve em 1 frase." };
      },
    } as any),
  };

  if (merged.portfolioFiles.length > 0 && (!portfolioAlreadySent || explicitResend)) {
    simTools.send_b2b_portfolio_pdf = tool({
      description: "Envia o PDF do portfólio da empresa para o prospect (apenas 1 vez).",
      inputSchema: z.object({ fileId: z.string().optional() }),
      execute: async () => {
        toolRequestedPdf = true;
        return {
          queuedForDelivery: true,
          message: "PDF pronto para envio junto com sua resposta. Escreva 1 a 2 frases curtas confirmando o envio.",
        };
      },
    } as any);
  }

  const googleInstance = createGoogleGenerativeAI({ apiKey: apiKey.trim() });
  const targetModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const aiResult = await generateText({
    model: googleInstance(targetModel),
    system: systemInstruction,
    messages: historyMessages,
    tools: simTools,
    stopWhen: isStepCount(4),
  });

  let replyText = formatHumanizedWhatsappReply(aiResult.text || "", {
    responseLength: merged.responseLength || "curto",
    autoGreeting: merged.autoGreeting !== false,
    now: simNow,
  });
  if (replyText) {
    replyText = enforceB2bIdentityGuard(replyText, merged).text;
  }

  let wouldSendPortfolioPdf = false;
  if (
    merged.portfolioFiles.length > 0 &&
    (toolRequestedPdf || triggerCheck.matched) &&
    !isSimpleAcknowledgement(input.prospectMessage)
  ) {
    if (portfolioAlreadySent && !explicitResend) {
      blockedDuplicatePdf = true;
    } else {
      wouldSendPortfolioPdf = true;
      if (actionTaken === "continue_conversation") {
        actionTaken = "send_portfolio_pdf";
        actionSummary = `Enviar PDF "${merged.portfolioFiles[0].fileName}"`;
      }
    }
  } else if (portfolioAlreadySent && isSimpleAcknowledgement(input.prospectMessage)) {
    blockedDuplicatePdf = true;
  }

  let usedFallbackReason: string | null = null;
  if (!replyText) {
    usedFallbackReason = "Resposta textual vazia após ferramenta; aplicado pitch seguro da empresa.";
    const identity = resolveB2bIdentityLabel(merged);
    replyText = merged.elevatorPitch
      ? `${clock.greeting}! Sou ${identity}. ${merged.elevatorPitch}`
      : `${clock.greeting}! Sou ${identity}. Como posso te ajudar por aí?`;
  }

  return {
    replyText,
    actionTaken,
    actionSummary,
    wouldSendPortfolioPdf,
    portfolioFileName: wouldSendPortfolioPdf ? merged.portfolioFiles[0]?.fileName ?? null : null,
    detectedAutoReply: autoReply.isAutoReply,
    blockedDuplicatePdf,
    brasiliaClockLabel: clock.dateTimeBr,
    brasiliaGreeting: clock.greeting,
    charCount: replyText.length,
    usedFallbackReason,
    resolvedSpeakerName: speakerIdentity.attendantName,
    resolvedSpeakerRole: speakerIdentity.attendantRole,
  };
}

export async function uploadProspectingPortfolioPdf(
  clientId: string,
  input: { fileName: string; mimeType: string; base64Data: string }
): Promise<ProspectingAiProfileView> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();

  const [rows] = (await pool.query(
    `SELECT portfolio_files_json AS portfolioFilesJson
     FROM megadesk_crm_prospecting_ai_profiles
     WHERE client_id = ?
     LIMIT 1`,
    [tenantId]
  )) as any[];

  const existingFiles = parsePortfolioFilesJson(rows?.[0]?.portfolioFilesJson);
  if (existingFiles.length >= PORTFOLIO_MAX_FILES_PER_TENANT) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Limite máximo de ${PORTFOLIO_MAX_FILES_PER_TENANT} PDFs de portfólio por empresa atingido. Remova um arquivo antes de enviar outro.`,
    });
  }

  let savedMeta;
  try {
    savedMeta = await savePortfolioPdfToDisk(tenantId, input);
  } catch (err: any) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: err?.message || "Arquivo PDF inválido.",
    });
  }

  const nextFiles = [...existingFiles, savedMeta];
  const id = `paip-${randomUUID()}`;
  await pool.query(
    `INSERT INTO megadesk_crm_prospecting_ai_profiles (
       id, client_id, company_presentation, outreach_objective, tone_and_rules,
       qualification_criteria, handoff_message, portfolio_triggers, portfolio_files_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       portfolio_files_json = VALUES(portfolio_files_json),
       updated_at = NOW()`,
    [
      id,
      tenantId,
      DEFAULT_PROSPECTING_AI_PROFILE.companyPresentation,
      DEFAULT_PROSPECTING_AI_PROFILE.outreachObjective,
      DEFAULT_PROSPECTING_AI_PROFILE.toneAndRules,
      DEFAULT_PROSPECTING_AI_PROFILE.qualificationCriteria,
      "",
      DEFAULT_PORTFOLIO_TRIGGERS,
      JSON.stringify(nextFiles),
    ]
  );

  return getProspectingAiProfile(tenantId);
}

export async function deleteProspectingPortfolioPdf(
  clientId: string,
  fileId: string
): Promise<ProspectingAiProfileView> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const pool = getPool();

  const [rows] = (await pool.query(
    `SELECT portfolio_files_json AS portfolioFilesJson
     FROM megadesk_crm_prospecting_ai_profiles
     WHERE client_id = ?
     LIMIT 1`,
    [tenantId]
  )) as any[];

  const existingFiles = parsePortfolioFilesJson(rows?.[0]?.portfolioFilesJson);
  const target = existingFiles.find((f) => f.id === fileId);
  if (!target) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Arquivo PDF do portfólio não encontrado para esta empresa.",
    });
  }

  const nextFiles = existingFiles.filter((f) => f.id !== fileId);
  await pool.query(
    `UPDATE megadesk_crm_prospecting_ai_profiles
     SET portfolio_files_json = ?, updated_at = NOW()
     WHERE client_id = ?`,
    [JSON.stringify(nextFiles), tenantId]
  );
  await deletePortfolioPdfFromDisk(tenantId, target.id);

  return getProspectingAiProfile(tenantId);
}

export async function prepareDirectOutreachFromPlaces(
  clientId: string,
  input: PrepareDirectOutreachInput,
  actor: string
): Promise<{
  leads: Array<{
    crmClientId: string;
    companyName: string;
    phone: string;
    whatsapp: string;
    city: string;
    tags: string;
    hasConversationHistory?: boolean;
    lastConversationAt?: string | null;
  }>;
  importedCount: number;
  reusedCount: number;
  validationWarning?: string;
}> {
  const leadIndex = await loadExistingTenantLeadIndex(clientId);
  const nicheClean = input.niche.trim();
  const nicheTag = `prospeccao:${nicheClean.toLowerCase().replace(/\s+/g, "_")}`;

  const preparedLeads: Array<{
    crmClientId: string;
    companyName: string;
    phone: string;
    whatsapp: string;
    city: string;
    tags: string;
  }> = [];
  const seenLeadIds = new Set<string>();
  let importedCount = 0;
  let reusedCount = 0;

  for (const item of input.items) {
    const phoneInfo = normalizeBrazilianPhone(item.phone);
    const normName = normalizeDedupText(item.name);
    const resolvedLocation = extractCityAndStateFromAddress(
      item.address,
      item.city || input.city,
      item.state || input.state
    );
    const existing =
      (phoneInfo.suffix8 ? leadIndex.bySuffix8.get(phoneInfo.suffix8) : undefined) ??
      (normName ? leadIndex.byNormName.get(normName) : undefined);

    if (existing && existing.crmClientId) {
      if (!existing.city && resolvedLocation.city) {
        const pool = getPool();
        await pool
          .query(
            `UPDATE megadesk_crm_clients
             SET city = ?, state = CASE WHEN state = '' THEN ? ELSE state END, updated_at = NOW()
             WHERE client_id = ? AND crm_client_id = ? AND city = ''`,
            [resolvedLocation.city, resolvedLocation.state, clientId, existing.crmClientId]
          )
          .catch(() => {});
      }
      if (!seenLeadIds.has(existing.crmClientId)) {
        seenLeadIds.add(existing.crmClientId);
        reusedCount++;
        preparedLeads.push({
          crmClientId: existing.crmClientId,
          companyName: existing.companyName || item.name.trim(),
          phone: existing.phone || phoneInfo.normalized,
          whatsapp: existing.whatsapp || phoneInfo.normalized,
          city: existing.city || resolvedLocation.city,
          tags: existing.tags || `origem:prospeccao_google, ${nicheTag}`,
        });
      }
      continue;
    }

    const noteLines: string[] = [
      `[Prospecção B2B • Google]`,
      item.category ? `Categoria: ${item.category}` : null,
      item.address ? `Endereço: ${item.address}` : null,
      `Site: ${item.website?.trim() ? item.website.trim() : "Sem site próprio"}`,
      item.rating != null
        ? `Avaliação Google: ★ ${item.rating.toFixed(1)}${item.userRatingCount ? ` (${item.userRatingCount} avaliações)` : ""}`
        : null,
      item.googleMapsUri ? `Google Maps: ${item.googleMapsUri}` : null,
    ].filter((line): line is string => Boolean(line));

    const tags = `origem:prospeccao_google, ${nicheTag}`;
    const created = await leadsRepo.createLead(
      clientId,
      {
        companyName: item.name.trim(),
        customerType: "company",
        responsibleName: "",
        cpfCnpj: "",
        phone: phoneInfo.normalized,
        whatsapp: phoneInfo.normalized,
        email: "",
        origin: "prospeccao_google",
        internalResponsible: "",
        tags,
        observations: noteLines.join("\n"),
        address: item.address?.trim() || "",
        city: resolvedLocation.city,
        state: resolvedLocation.state,
        contacts: [],
      },
      actor
    );

    const leadId = created.crmClientId;
    if (!seenLeadIds.has(leadId)) {
      seenLeadIds.add(leadId);
      if (created.deduplicated) reusedCount++;
      else importedCount++;

      const ref: ExistingTenantLeadRef = {
        crmClientId: leadId,
        companyName: item.name.trim(),
        phone: phoneInfo.normalized,
        whatsapp: phoneInfo.normalized,
        city: resolvedLocation.city,
        tags,
      };
      if (phoneInfo.suffix8) leadIndex.bySuffix8.set(phoneInfo.suffix8, ref);
      if (normName) leadIndex.byNormName.set(normName, ref);
      preparedLeads.push(ref);
    }
  }

  // Valida automaticamente números ainda não verificados na Evolution API
  const unvalidatedLeads = preparedLeads.filter((l) => {
    const t = String(l.tags || "").toLowerCase();
    return (
      !t.includes("whatsapp:ativo") &&
      !t.includes("whatsapp:inativo") &&
      String(l.whatsapp || l.phone || "").replace(/\D/g, "").length >= 10
    );
  });

  let validationWarning: string | undefined;
  if (unvalidatedLeads.length > 0) {
    try {
      const val = await validateWhatsappNumbers(clientId, {
        phones: unvalidatedLeads.map((l) => l.whatsapp || l.phone),
        leadIds: unvalidatedLeads.map((l) => l.crmClientId),
        searchId: input.searchId,
      });
      for (const lead of preparedLeads) {
        const info = normalizeBrazilianPhone(lead.whatsapp || lead.phone);
        const found = val.results[lead.whatsapp] ?? val.results[info.normalized];
        if (found) {
          lead.tags = mergeWhatsappStatusTag(lead.tags, found.hasWhatsapp);
          if (found.hasWhatsapp) {
            lead.whatsapp = found.canonicalPhone;
          }
        }
      }
    } catch (err) {
      validationWarning =
        err instanceof Error
          ? err.message
          : "Não foi possível validar WhatsApp automaticamente.";
    }
  }

  const conversationHistoryIndex = await loadConversationHistoryIndex(
    clientId,
    preparedLeads.map((l) => l.whatsapp || l.phone)
  );

  const enrichedLeads = preparedLeads.map((lead) => {
    const history = resolveConversationHistory(
      conversationHistoryIndex,
      lead.whatsapp || lead.phone
    );
    return {
      ...lead,
      hasConversationHistory: history.hasConversationHistory,
      lastConversationAt: history.lastConversationAt,
    };
  });

  return {
    leads: enrichedLeads,
    importedCount,
    reusedCount,
    validationWarning,
  };
}

export async function importProspectedLeads(
  clientId: string,
  input: ProspectingImportInput,
  actor: string
): Promise<{ importedCount: number; skippedDuplicatesCount: number; importedPlaceIds: string[] }> {
  const existingSuffixes = await loadExistingTenantPhoneSuffixes(clientId);
  const nicheClean = input.niche.trim();
  const nicheTag = `prospeccao:${nicheClean.toLowerCase().replace(/\s+/g, "_")}`;

  let importedCount = 0;
  let skippedDuplicatesCount = 0;
  const importedPlaceIds: string[] = [];

  for (const item of input.items) {
    const phoneInfo = normalizeBrazilianPhone(item.phone);
    const resolvedLocation = extractCityAndStateFromAddress(
      item.address,
      item.city || input.city,
      item.state || input.state
    );

    if (phoneInfo.suffix8 && existingSuffixes.has(phoneInfo.suffix8)) {
      skippedDuplicatesCount++;
      continue;
    }

    const noteLines: string[] = [
      `[Prospecção B2B • Google]`,
      item.category ? `Categoria: ${item.category}` : null,
      item.address ? `Endereço: ${item.address}` : null,
      `Site: ${item.website?.trim() ? item.website.trim() : "Sem site próprio"}`,
      item.rating != null
        ? `Avaliação Google: ★ ${item.rating.toFixed(1)}${item.userRatingCount ? ` (${item.userRatingCount} avaliações)` : ""}`
        : null,
      item.googleMapsUri ? `Google Maps: ${item.googleMapsUri}` : null,
    ].filter((line): line is string => Boolean(line));

    const created = await leadsRepo.createLead(
      clientId,
      {
        companyName: item.name.trim(),
        customerType: "company",
        responsibleName: "",
        cpfCnpj: "",
        phone: phoneInfo.normalized,
        whatsapp: phoneInfo.normalized,
        email: "",
        origin: "prospeccao_google",
        internalResponsible: "",
        tags: `origem:prospeccao_google, ${nicheTag}`,
        observations: noteLines.join("\n"),
        address: item.address?.trim() || "",
        city: resolvedLocation.city,
        state: resolvedLocation.state,
        contacts: [],
      },
      actor
    );

    if (created.deduplicated) {
      skippedDuplicatesCount++;
    } else {
      importedCount++;
      importedPlaceIds.push(item.placeId);
      if (phoneInfo.suffix8) {
        existingSuffixes.add(phoneInfo.suffix8);
      }
    }
  }

  return {
    importedCount,
    skippedDuplicatesCount,
    importedPlaceIds,
  };
}

function mergeWhatsappStatusTag(tagsRaw: string | null | undefined, hasWhatsapp: boolean): string {
  const tokens = String(tagsRaw || "")
    .split(",")
    .map((t) => t.trim())
    .filter(
      (t) =>
        Boolean(t) &&
        t.toLowerCase() !== "whatsapp:ativo" &&
        t.toLowerCase() !== "whatsapp:inativo"
    );
  tokens.push(hasWhatsapp ? "whatsapp:ativo" : "whatsapp:inativo");
  return tokens.join(", ");
}

function extractNicheFromLeadTags(tagsRaw: string | null | undefined): string {
  const tokens = String(tagsRaw || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const nicheToken = tokens.find((t) => t.toLowerCase().startsWith("prospeccao:"));
  if (!nicheToken) return "";
  return nicheToken.slice("prospeccao:".length).replace(/_/g, " ").trim();
}

export async function validateWhatsappNumbers(
  clientId: string,
  input: ValidateWhatsappInput
): Promise<{
  results: Record<string, { hasWhatsapp: boolean; jid: string | null; canonicalPhone: string }>;
  activeCount: number;
  inactiveCount: number;
}> {
  let instanceName: string;
  try {
    instanceName = await resolveConnectedEvolutionInstance(clientId);
  } catch (err) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        err instanceof Error
          ? err.message
          : "Nenhuma instância WhatsApp conectada. Conecte seu WhatsApp em Configurações > Conexões.",
    });
  }

  const normalizedInputs = input.phones
    .map((p) => ({ raw: p, info: normalizeBrazilianPhone(p) }))
    .filter((p) => p.info.normalized.length >= 10);

  const checkMap = await evoCheckWhatsappNumbers(
    instanceName,
    normalizedInputs.map((p) => p.info.normalized)
  );

  const results: Record<
    string,
    { hasWhatsapp: boolean; jid: string | null; canonicalPhone: string }
  > = {};

  let activeCount = 0;
  let inactiveCount = 0;

  for (const { raw, info } of normalizedInputs) {
    const found = checkMap[info.normalized] ?? {
      hasWhatsapp: false,
      jid: null,
      canonicalPhone: info.normalized,
    };
    results[raw] = found;
    results[info.normalized] = found;
    if (found.hasWhatsapp) activeCount++;
    else inactiveCount++;
  }

  if (input.leadIds && input.leadIds.length > 0) {
    const pool = getPool();
    const placeholders = input.leadIds.map(() => "?").join(",");
    const [leadRows] = (await pool.execute(
      `SELECT crm_client_id AS crmClientId, phone, whatsapp, tags
       FROM megadesk_crm_clients
       WHERE client_id = ? AND crm_client_id IN (${placeholders})`,
      [clientId, ...input.leadIds]
    )) as [
      Array<{ crmClientId: string; phone: string | null; whatsapp: string; tags: string }>,
      unknown,
    ];

    for (const lead of leadRows || []) {
      const candidateInfo = normalizeBrazilianPhone(lead.whatsapp || lead.phone);
      if (!candidateInfo.normalized) continue;
      const checked =
        checkMap[candidateInfo.normalized] ??
        Object.values(checkMap).find(
          (v) => v.canonicalPhone.slice(-8) === candidateInfo.suffix8
        );
      if (!checked) continue;

      const updatedTags = mergeWhatsappStatusTag(lead.tags, checked.hasWhatsapp);
      const updatedWhatsapp = checked.hasWhatsapp
        ? checked.canonicalPhone
        : lead.whatsapp || candidateInfo.normalized;

      await pool.execute(
        `UPDATE megadesk_crm_clients
         SET tags = ?, whatsapp = ?, updated_at = NOW()
         WHERE client_id = ? AND crm_client_id = ?`,
        [updatedTags, updatedWhatsapp, clientId, lead.crmClientId]
      );
    }
  }

  if (input.searchId) {
    await persistWhatsappValidationToSavedSearch(clientId, input.searchId, results);
  }

  return { results, activeCount, inactiveCount };
}

export async function enqueueOutreachCampaign(
  clientId: string,
  userId: string,
  input: EnqueueOutreachInput
): Promise<{
  queuedCount: number;
  skippedCount: number;
  estimatedCompletionAt: string | null;
}> {
  let instanceName: string;
  try {
    instanceName = await resolveConnectedEvolutionInstance(clientId);
  } catch (err) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        err instanceof Error
          ? err.message
          : "Nenhuma instância WhatsApp conectada. Conecte seu WhatsApp em Configurações > Conexões.",
    });
  }

  const pool = getPool();
  const uniqueLeadIds = Array.from(new Set(input.leadIds));
  const placeholders = uniqueLeadIds.map(() => "?").join(",");
  const [leadRows] = (await pool.execute(
    `SELECT crm_client_id AS crmClientId, company_name AS companyName, phone, whatsapp, city, address, observations, tags
     FROM megadesk_crm_clients
     WHERE client_id = ? AND lifecycle_state = 'active' AND crm_client_id IN (${placeholders})`,
    [clientId, ...uniqueLeadIds]
  )) as [
    Array<{
      crmClientId: string;
      companyName: string;
      phone: string | null;
      whatsapp: string;
      city: string;
      address?: string;
      observations?: string;
      tags: string;
    }>,
    unknown,
  ];

  if (!leadRows || leadRows.length === 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Nenhum lead válido encontrado para este cliente.",
    });
  }

  // Leads que ainda não foram validados como ativo/inativo passam por validação automática
  const leadsNeedingValidation = leadRows.filter((l) => {
    const t = String(l.tags || "").toLowerCase();
    return !t.includes("whatsapp:ativo") && !t.includes("whatsapp:inativo");
  });

  const autoValidatedMap = new Map<string, { hasWhatsapp: boolean; canonicalPhone: string }>();
  if (leadsNeedingValidation.length > 0) {
    const phonesToValidate = leadsNeedingValidation
      .map((l) => normalizeBrazilianPhone(l.whatsapp || l.phone).normalized)
      .filter((p) => p.length >= 10);

    if (phonesToValidate.length > 0) {
      const checkMap = await evoCheckWhatsappNumbers(instanceName, phonesToValidate);
      for (const lead of leadsNeedingValidation) {
        const info = normalizeBrazilianPhone(lead.whatsapp || lead.phone);
        const checked = info.normalized ? checkMap[info.normalized] : undefined;
        const hasWa = Boolean(checked?.hasWhatsapp);
        const canonical = checked?.canonicalPhone || info.normalized;
        autoValidatedMap.set(lead.crmClientId, {
          hasWhatsapp: hasWa,
          canonicalPhone: canonical,
        });
        const nextTags = mergeWhatsappStatusTag(lead.tags, hasWa);
        await pool.execute(
          `UPDATE megadesk_crm_clients
           SET tags = ?, whatsapp = ?, updated_at = NOW()
           WHERE client_id = ? AND crm_client_id = ?`,
          [nextTags, hasWa ? canonical : lead.whatsapp, clientId, lead.crmClientId]
        );
      }
    }
  }

  // Carrega telefones abordados nos últimos 30 dias + já pendentes na fila
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [recentQueueRows] = (await pool.execute(
    `SELECT phone FROM megadesk_crm_prospecting_queue
     WHERE client_id = ?
       AND (status = 'pending' OR (status = 'sent' AND sent_at >= ?))`,
    [clientId, toMysqlTimestamp(thirtyDaysAgo)]
  )) as [Array<{ phone: string }>, unknown];

  const blockedSuffixes = new Set(
    (recentQueueRows || [])
      .map((r) => String(r.phone || "").replace(/\D/g, "").slice(-8))
      .filter(Boolean)
  );

  const eligibleLeads: Array<{
    crmClientId: string;
    companyName: string;
    phone: string;
    city: string;
    niche: string;
  }> = [];
  let skippedCount = 0;

  for (const lead of leadRows) {
    const tagsLower = String(lead.tags || "").toLowerCase();
    const autoCheck = autoValidatedMap.get(lead.crmClientId);
    const hasWhatsapp = tagsLower.includes("whatsapp:ativo")
      ? true
      : tagsLower.includes("whatsapp:inativo")
        ? false
        : Boolean(autoCheck?.hasWhatsapp);

    const phoneInfo = normalizeBrazilianPhone(
      autoCheck?.canonicalPhone || lead.whatsapp || lead.phone
    );
    const canonicalPhone = phoneInfo.normalized;

    if (
      !hasWhatsapp ||
      !canonicalPhone ||
      (phoneInfo.suffix8 && blockedSuffixes.has(phoneInfo.suffix8))
    ) {
      skippedCount++;
      continue;
    }

    if (phoneInfo.suffix8) {
      blockedSuffixes.add(phoneInfo.suffix8);
    }

    const resolvedLeadLoc = extractCityAndStateFromAddress(
      lead.address || lead.observations,
      lead.city,
      ""
    );

    eligibleLeads.push({
      crmClientId: lead.crmClientId,
      companyName: lead.companyName,
      phone: canonicalPhone,
      city: resolvedLeadLoc.city,
      niche: extractNicheFromLeadTags(lead.tags),
    });
  }

  if (eligibleLeads.length === 0) {
    return {
      queuedCount: 0,
      skippedCount,
      estimatedCompletionAt: null,
    };
  }

  const now = new Date();
  const p = getBrasiliaParts(now);
  const dayStartUtc = makeBrasiliaDate(p.year, p.month, p.day, 0, 0, 0);
  const [sentTodayRows] = (await pool.execute(
    `SELECT COUNT(*) AS sentToday
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND status = 'sent' AND sent_at >= ?`,
    [clientId, toMysqlTimestamp(dayStartUtc)]
  )) as [Array<{ sentToday: number }>, unknown];

  const windowStart = input.windowStart || "08:30";
  const windowEnd = input.windowEnd || "18:30";
  const cadenceMode = input.cadenceMode || "distribute_window";
  const allowSat = Boolean(input.allowSaturdayMorning);
  const customMessages = input.customMessagesByLeadId ?? {};

  const sentToday = Number(sentTodayRows?.[0]?.sentToday ?? 0);
  const scheduledDates = computeStaggeredScheduleDates({
    count: eligibleLeads.length,
    startAt: now,
    sentTodayCount: sentToday,
    dailyLimit: input.dailyLimit,
    minDelaySeconds: input.minDelaySeconds ?? 60,
    maxDelaySeconds: input.maxDelaySeconds ?? 150,
    allowSaturdayMorning: allowSat,
    windowStart,
    windowEnd,
    cadenceMode,
  });

  // Resolve nome/cargo dinâmicos do usuário que disparou a campanha para placeholders {consultor}/{cargo}
  // e garante que user_id gravado na fila seja sempre o user_id canônico do tenant
  let speakerNameForTemplate = "";
  let speakerRoleForTemplate = "";
  let effectiveQueueUserId = userId;
  try {
    const aiProf = await getProspectingAiProfile(clientId);
    const member = (aiProf.teamMembers ?? []).find(
      (m) =>
        m.userId === userId ||
        (m.email && m.email.toLowerCase() === String(userId || "").toLowerCase())
    );
    if (member?.userId) {
      effectiveQueueUserId = member.userId;
    }
    const resolvedSpeaker = resolveDynamicB2bSpeakerIdentity({
      profile: {
        attendantName: aiProf.attendantName,
        attendantRole: aiProf.attendantRole,
        userIdentities: aiProf.userIdentities,
      },
      speakerUser: member
        ? { userId: member.userId, userName: member.name, email: member.email }
        : null,
    });
    speakerNameForTemplate = resolvedSpeaker.attendantName;
    speakerRoleForTemplate = resolvedSpeaker.attendantRole;
  } catch {
    // Fallback silencioso em testes com pool parcial
  }

  for (let i = 0; i < eligibleLeads.length; i++) {
    const lead = eligibleLeads[i];
    const scheduledAt = scheduledDates[i];
    const rawTemplate =
      customMessages[lead.crmClientId]?.trim() || input.messageTemplate;
    const messageText = interpolateOutreachTemplate(rawTemplate, {
      empresa: lead.companyName,
      cidade: lead.city,
      nicho: lead.niche,
      consultor: speakerNameForTemplate,
      cargo: speakerRoleForTemplate,
      scheduledAt,
    });

    await pool.execute(
      `INSERT INTO megadesk_crm_prospecting_queue
       (id, client_id, user_id, lead_id, company_name, phone, message_text, status, daily_limit, window_start, window_end, allow_saturday_morning, scheduled_for)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [
        `pq-${randomUUID()}`,
        clientId,
        effectiveQueueUserId,
        lead.crmClientId,
        lead.companyName.slice(0, 255),
        lead.phone.slice(0, 32),
        messageText,
        input.dailyLimit,
        windowStart,
        windowEnd,
        allowSat ? 1 : 0,
        toMysqlTimestamp(scheduledAt),
      ]
    );
  }

  const lastScheduled = scheduledDates[scheduledDates.length - 1];
  return {
    queuedCount: eligibleLeads.length,
    skippedCount,
    estimatedCompletionAt: lastScheduled ? lastScheduled.toISOString() : null,
  };
}

export async function getProspectingQueueStatus(clientId: string): Promise<{
  pending: number;
  sentToday: number;
  dailyLimit: number;
  sentTotal: number;
  failed: number;
  cancelled: number;
  skipped: number;
  isPaused: boolean;
  withinBusinessWindow: boolean;
  conversion: {
    dispatched: number;
    replied: number;
    qualified: number;
    dismissed: number;
  };
  recentItems: Array<{
    id: string;
    leadId: string;
    companyName: string;
    phone: string;
    status: string;
    scheduledFor: string;
    sentAt: string | null;
    errorMessage: string | null;
  }>;
}> {
  const pool = getPool();
  const now = new Date();
  const p = getBrasiliaParts(now);
  const dayStartUtc = makeBrasiliaDate(p.year, p.month, p.day, 0, 0, 0);

  const [summaryRows] = (await pool.execute(
    `SELECT
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sentTotal,
       SUM(CASE WHEN status = 'sent' AND sent_at >= ? THEN 1 ELSE 0 END) AS sentToday,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
       SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
       COALESCE(MAX(CASE WHEN status = 'pending' THEN daily_limit ELSE NULL END), MAX(daily_limit), 40) AS dailyLimit
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ?`,
    [toMysqlTimestamp(dayStartUtc), clientId]
  )) as [
    Array<{
      pending: number;
      sentTotal: number;
      sentToday: number;
      failed: number;
      cancelled: number;
      skipped: number;
      dailyLimit: number;
    }>,
    unknown,
  ];

  const [conversionRows] = (await pool.execute(
    `SELECT
       (SELECT COUNT(DISTINCT q.lead_id)
        FROM megadesk_crm_prospecting_queue q
        JOIN megadesk_domain_conversations c
          ON c.client_id = q.client_id AND c.crm_client_id = q.lead_id
        WHERE q.client_id = ?
          AND q.status = 'sent'
          AND EXISTS (
            SELECT 1 FROM megadesk_domain_conversations_messages m
            WHERE m.client_id = c.client_id
              AND m.conversation_id = c.conversation_id
              AND m.direction = 'inbound'
          )) AS replied,
       (SELECT COUNT(*)
        FROM megadesk_crm_clients l
        WHERE l.client_id = ?
          AND l.origin = 'prospeccao_google'
          AND (
            LOWER(COALESCE(l.tags, '')) LIKE '%etapa:qualificado%'
            OR EXISTS (
              SELECT 1 FROM megadesk_crm_opportunities o
              WHERE o.client_id = l.client_id AND o.crm_client_id = l.crm_client_id AND o.status = 'open'
            )
          )) AS qualified,
       (SELECT COUNT(*)
        FROM megadesk_crm_clients l
        WHERE l.client_id = ?
          AND l.origin = 'prospeccao_google'
          AND (
            l.status IN ('inativo', 'cancelado')
            OR LOWER(COALESCE(l.tags, '')) LIKE '%sem_demanda_atual%'
            OR LOWER(COALESCE(l.tags, '')) LIKE '%etapa:descartado%'
          )) AS dismissed`,
    [clientId, clientId, clientId]
  )) as [
    Array<{ replied: number; qualified: number; dismissed: number }>,
    unknown,
  ];

  const [recentItems] = (await pool.execute(
    `SELECT
       id,
       lead_id AS leadId,
       company_name AS companyName,
       phone,
       status,
       scheduled_for AS scheduledFor,
       sent_at AS sentAt,
       error_message AS errorMessage
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ?
     ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, scheduled_for ASC, created_at DESC
     LIMIT 25`,
    [clientId]
  )) as [
    Array<{
      id: string;
      leadId: string;
      companyName: string;
      phone: string;
      status: string;
      scheduledFor: string;
      sentAt: string | null;
      errorMessage: string | null;
    }>,
    unknown,
  ];

  const s = summaryRows?.[0];
  const conv = conversionRows?.[0];
  const pending = Number(s?.pending ?? 0);
  const sentTotal = Number(s?.sentTotal ?? 0);
  const withinWindow = isWithinBusinessWindow(now, false);

  return {
    pending,
    sentToday: Number(s?.sentToday ?? 0),
    dailyLimit: Number(s?.dailyLimit ?? 40),
    sentTotal,
    failed: Number(s?.failed ?? 0),
    cancelled: Number(s?.cancelled ?? 0),
    skipped: Number(s?.skipped ?? 0),
    isPaused: pending > 0 && !withinWindow,
    withinBusinessWindow: withinWindow,
    conversion: {
      dispatched: sentTotal,
      replied: Number(conv?.replied ?? 0),
      qualified: Number(conv?.qualified ?? 0),
      dismissed: Number(conv?.dismissed ?? 0),
    },
    recentItems: recentItems || [],
  };
}

export async function cancelPendingProspectingQueue(
  clientId: string
): Promise<{ cancelledCount: number }> {
  const pool = getPool();
  const [result] = (await pool.execute(
    `UPDATE megadesk_crm_prospecting_queue
     SET status = 'cancelled'
     WHERE client_id = ? AND status = 'pending'`,
    [clientId]
  )) as [{ affectedRows?: number }, unknown];

  return {
    cancelledCount: Number(result?.affectedRows ?? 0),
  };
}

const QUEUE_IS_QUALIFIED_SQL = `(
  l.crm_client_id IS NOT NULL AND (
    LOWER(COALESCE(l.tags, '')) LIKE '%etapa:qualificado%'
    OR EXISTS (
      SELECT 1 FROM megadesk_crm_opportunities o_q
      WHERE o_q.client_id = q.client_id
        AND o_q.crm_client_id = q.lead_id
        AND o_q.status = 'open'
    )
  )
)`;

const QUEUE_IS_DISMISSED_SQL = `(
  l.crm_client_id IS NOT NULL AND (
    l.status IN ('inativo', 'cancelado')
    OR LOWER(COALESCE(l.tags, '')) LIKE '%sem_demanda_atual%'
    OR LOWER(COALESCE(l.tags, '')) LIKE '%etapa:descartado%'
  )
)`;

export async function listProspectingQueue(
  clientId: string,
  input?: ListQueueInput
): Promise<ProspectingQueueListResult> {
  const pool = getPool();
  const page = Math.max(1, input?.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, input?.pageSize ?? 25));
  const search = input?.search?.trim() ?? "";

  const baseWhere: string[] = ["q.client_id = ?"];
  const baseParams: unknown[] = [clientId];

  if (search) {
    const like = `%${search}%`;
    const digits = search.replace(/\D/g, "");
    if (digits.length >= 3) {
      baseWhere.push(
        "(q.company_name LIKE ? OR q.phone LIKE ? OR q.phone LIKE ? OR q.message_text LIKE ?)"
      );
      baseParams.push(like, like, `%${digits}%`, like);
    } else {
      baseWhere.push("(q.company_name LIKE ? OR q.phone LIKE ? OR q.message_text LIKE ?)");
      baseParams.push(like, like, like);
    }
  }

  const baseWhereSql = baseWhere.join(" AND ");

  const [countRows] = (await pool.query(
    `SELECT
       COUNT(*) AS totalAll,
       COALESCE(SUM(CASE WHEN q.status = 'pending' THEN 1 ELSE 0 END), 0) AS totalScheduled,
       COALESCE(SUM(CASE WHEN q.status = 'sent' AND (${QUEUE_IS_QUALIFIED_SQL} OR ${QUEUE_IS_DISMISSED_SQL}) THEN 1 ELSE 0 END), 0) AS totalCompleted,
       COALESCE(SUM(CASE WHEN q.status = 'sent' AND NOT (${QUEUE_IS_QUALIFIED_SQL} OR ${QUEUE_IS_DISMISSED_SQL}) THEN 1 ELSE 0 END), 0) AS totalSent,
       COALESCE(SUM(CASE WHEN q.status IN ('failed', 'cancelled', 'skipped') THEN 1 ELSE 0 END), 0) AS totalFailed
     FROM megadesk_crm_prospecting_queue q
     LEFT JOIN megadesk_crm_clients l
       ON l.client_id = q.client_id AND l.crm_client_id = q.lead_id
     WHERE ${baseWhereSql}`,
    baseParams
  )) as [
    Array<{
      totalAll: number;
      totalScheduled: number;
      totalCompleted: number;
      totalSent: number;
      totalFailed: number;
    }>,
    unknown,
  ];

  const c = countRows?.[0];
  const counts: ProspectingQueueCounts = {
    scheduled: Number(c?.totalScheduled ?? 0),
    sent: Number(c?.totalSent ?? 0),
    completed: Number(c?.totalCompleted ?? 0),
    failed: Number(c?.totalFailed ?? 0),
    all: Number(c?.totalAll ?? 0),
  };

  const activeTab: ProspectingQueueTab =
    input?.tab ?? (counts.scheduled > 0 ? "scheduled" : "all");

  let tabCondition = "1 = 1";
  let orderBySql =
    "CASE WHEN q.status = 'pending' THEN 0 ELSE 1 END, COALESCE(q.scheduled_for, q.created_at) DESC";

  if (activeTab === "scheduled") {
    tabCondition = "q.status = 'pending'";
    orderBySql = "q.scheduled_for ASC, q.created_at ASC";
  } else if (activeTab === "sent") {
    tabCondition = `q.status = 'sent' AND NOT (${QUEUE_IS_QUALIFIED_SQL} OR ${QUEUE_IS_DISMISSED_SQL})`;
    orderBySql = "q.sent_at DESC, q.created_at DESC";
  } else if (activeTab === "completed") {
    tabCondition = `q.status = 'sent' AND (${QUEUE_IS_QUALIFIED_SQL} OR ${QUEUE_IS_DISMISSED_SQL})`;
    orderBySql = "COALESCE(l.updated_at, q.sent_at, q.created_at) DESC";
  } else if (activeTab === "failed") {
    tabCondition = "q.status IN ('failed', 'cancelled', 'skipped')";
    orderBySql = "q.created_at DESC";
  }

  const totalCount =
    activeTab === "scheduled"
      ? counts.scheduled
      : activeTab === "sent"
        ? counts.sent
        : activeTab === "completed"
          ? counts.completed
          : activeTab === "failed"
            ? counts.failed
            : counts.all;

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  const [rows] = (await pool.query(
    `SELECT
       q.id,
       q.lead_id AS leadId,
       q.company_name AS companyName,
       q.phone,
       q.message_text AS messageText,
       q.status,
       q.scheduled_for AS scheduledFor,
       q.sent_at AS sentAt,
       q.window_start AS windowStart,
       q.window_end AS windowEnd,
       q.error_message AS errorMessage,
       (SELECT MIN(m.timestamp)
        FROM megadesk_domain_conversations_messages m
        JOIN megadesk_domain_conversations conv
          ON conv.client_id = m.client_id AND conv.conversation_id = m.conversation_id
        WHERE conv.client_id = q.client_id
          AND conv.crm_client_id = q.lead_id
          AND m.direction = 'inbound'
          AND (q.sent_at IS NULL OR m.timestamp >= q.sent_at)) AS repliedAt,
       (SELECT conv2.conversation_id
        FROM megadesk_domain_conversations conv2
        WHERE conv2.client_id = q.client_id AND conv2.crm_client_id = q.lead_id
        ORDER BY conv2.updated_at DESC
        LIMIT 1) AS conversationId,
       (SELECT o3.public_id
        FROM megadesk_crm_opportunities o3
        WHERE o3.client_id = q.client_id AND o3.crm_client_id = q.lead_id
        ORDER BY o3.created_at DESC
        LIMIT 1) AS opportunityId,
       CASE WHEN ${QUEUE_IS_QUALIFIED_SQL} THEN 1 ELSE 0 END AS isQualified,
       CASE WHEN ${QUEUE_IS_DISMISSED_SQL} THEN 1 ELSE 0 END AS isDismissed
     FROM megadesk_crm_prospecting_queue q
     LEFT JOIN megadesk_crm_clients l
       ON l.client_id = q.client_id AND l.crm_client_id = q.lead_id
     WHERE ${baseWhereSql} AND (${tabCondition})
     ORDER BY ${orderBySql}
     LIMIT ${Number(pageSize)} OFFSET ${Number(offset)}`,
    baseParams
  )) as [
    Array<{
      id: string;
      leadId: string;
      companyName: string;
      phone: string;
      messageText: string;
      status: string;
      scheduledFor: string;
      sentAt: string | null;
      windowStart: string | null;
      windowEnd: string | null;
      errorMessage: string | null;
      repliedAt: string | null;
      conversationId: string | null;
      opportunityId: string | null;
      isQualified: number;
      isDismissed: number;
    }>,
    unknown,
  ];

  const items: ProspectingQueueItemView[] = (rows || []).map((row) => {
    let effectiveStatus: ProspectingQueueItemView["effectiveStatus"] = "pending";
    if (row.status === "pending") {
      effectiveStatus = "pending";
    } else if (row.status === "sent") {
      if (Number(row.isQualified)) effectiveStatus = "qualified";
      else if (Number(row.isDismissed)) effectiveStatus = "dismissed";
      else if (row.repliedAt) effectiveStatus = "replied";
      else effectiveStatus = "sent";
    } else if (row.status === "failed") {
      effectiveStatus = "failed";
    } else if (row.status === "cancelled") {
      effectiveStatus = "cancelled";
    } else {
      effectiveStatus = "skipped";
    }

    return {
      id: row.id,
      leadId: row.leadId,
      companyName: row.companyName,
      phone: row.phone,
      messageText: row.messageText || "",
      status: row.status,
      effectiveStatus,
      scheduledFor: row.scheduledFor,
      sentAt: row.sentAt ?? null,
      repliedAt: row.repliedAt ?? null,
      windowStart: row.windowStart || "08:30",
      windowEnd: row.windowEnd || "18:30",
      errorMessage: row.errorMessage ?? null,
      conversationId: row.conversationId ?? null,
      opportunityId: row.opportunityId ?? null,
    };
  });

  return {
    items,
    totalCount,
    page: safePage,
    pageSize,
    totalPages,
    activeTab,
    counts,
  };
}

export async function cancelProspectingQueueItem(
  clientId: string,
  queueId: string
): Promise<{ cancelled: boolean }> {
  const pool = getPool();
  const [result] = (await pool.execute(
    `UPDATE megadesk_crm_prospecting_queue
     SET status = 'cancelled'
     WHERE client_id = ? AND id = ? AND status = 'pending'`,
    [clientId, queueId]
  )) as [{ affectedRows?: number }, unknown];

  return { cancelled: Number(result?.affectedRows ?? 0) > 0 };
}

function formatMinutesAsHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export async function updateProspectingQueueItem(
  clientId: string,
  input: UpdateQueueItemInput
): Promise<{
  id: string;
  scheduledFor: string;
  messageText: string;
  windowStart: string;
  windowEnd: string;
  status: string;
}> {
  const tenantId = assertValidProspectingTenantId(clientId);
  const parsedDate = new Date(input.scheduledFor);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Data/hora de agendamento inválida.",
    });
  }

  const trimmedMessage =
    input.message !== undefined ? input.message.trim() : undefined;
  if (trimmedMessage !== undefined && trimmedMessage.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A mensagem de abordagem não pode ficar vazia.",
    });
  }

  const pool = getPool();
  const [rows] = (await pool.execute(
    `SELECT id, status, message_text AS messageText,
            window_start AS windowStart, window_end AS windowEnd
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND id = ?
     LIMIT 1`,
    [tenantId, input.id]
  )) as [
    Array<{
      id: string;
      status: string;
      messageText: string | null;
      windowStart: string | null;
      windowEnd: string | null;
    }>,
    unknown,
  ];

  const existing = rows?.[0];
  if (!existing) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Item da fila não encontrado.",
    });
  }

  const editableStatuses = new Set(["pending", "scheduled", "queued"]);
  if (!editableStatuses.has(String(existing.status || "").toLowerCase())) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Não é possível editar um disparo que já foi enviado, está em processamento ou foi cancelado.",
    });
  }

  const scheduledForMysql = toMysqlTimestamp(parsedDate);
  const nextMessage = trimmedMessage ?? String(existing.messageText || "");

  // Se o operador agendou explicitamente fora da janela atual do item, amplia a janela desse item
  // para que o worker não adie novamente para o próximo dia útil.
  const currentStartStr = existing.windowStart || "08:30";
  const currentEndStr = existing.windowEnd || "18:30";
  const startMin = parseWindowMinutes(currentStartStr, 8 * 60 + 30);
  const endMin = parseWindowMinutes(currentEndStr, 18 * 60 + 30);
  const brParts = getBrasiliaParts(parsedDate);
  const chosenMin = brParts.hour * 60 + brParts.minute;
  const nextWindowStart =
    chosenMin < startMin ? formatMinutesAsHhmm(chosenMin) : currentStartStr;
  const nextWindowEnd =
    chosenMin > endMin
      ? formatMinutesAsHhmm(Math.min(23 * 60 + 59, chosenMin + 30))
      : currentEndStr;

  const [updateResult] = (await pool.execute(
    `UPDATE megadesk_crm_prospecting_queue
     SET scheduled_for = ?,
         message_text = ?,
         window_start = ?,
         window_end = ?,
         error_message = NULL
     WHERE client_id = ? AND id = ? AND status IN ('pending', 'scheduled', 'queued')`,
    [
      scheduledForMysql,
      nextMessage,
      nextWindowStart,
      nextWindowEnd,
      tenantId,
      input.id,
    ]
  )) as [{ affectedRows?: number }, unknown];

  if (Number(updateResult?.affectedRows ?? 0) === 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Este disparo não está mais disponível para edição.",
    });
  }

  return {
    id: existing.id,
    scheduledFor: scheduledForMysql,
    messageText: nextMessage,
    windowStart: nextWindowStart,
    windowEnd: nextWindowEnd,
    status: existing.status,
  };
}

export async function retryFailedProspectingQueueItem(
  clientId: string,
  queueId: string
): Promise<{ requeued: boolean; scheduledFor: string }> {
  const pool = getPool();
  const [rows] = (await pool.execute(
    `SELECT id, status, window_start AS windowStart, window_end AS windowEnd,
            allow_saturday_morning AS allowSaturdayMorning, daily_limit AS dailyLimit
     FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND id = ?
     LIMIT 1`,
    [clientId, queueId]
  )) as [
    Array<{
      id: string;
      status: string;
      windowStart: string | null;
      windowEnd: string | null;
      allowSaturdayMorning: number | null;
      dailyLimit: number | null;
    }>,
    unknown,
  ];

  const row = rows?.[0];
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Item da fila não encontrado." });
  }
  if (!["failed", "cancelled", "skipped"].includes(row.status)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Apenas itens com falha, cancelados ou pulados podem ser reenviados.",
    });
  }

  const [nextDate] = computeStaggeredScheduleDates({
    count: 1,
    startAt: new Date(),
    sentTodayCount: 0,
    minDelaySeconds: 60,
    maxDelaySeconds: 150,
    windowStart: row.windowStart || "08:30",
    windowEnd: row.windowEnd || "18:30",
    allowSaturdayMorning: Boolean(row.allowSaturdayMorning),
    dailyLimit: Number(row.dailyLimit || 40),
    cadenceMode: "moderate",
  });
  const scheduledFor = toMysqlTimestamp(nextDate);

  const [updateRes] = (await pool.execute(
    `UPDATE megadesk_crm_prospecting_queue
     SET status = 'pending',
         scheduled_for = ?,
         sent_at = NULL,
         error_message = NULL
     WHERE client_id = ? AND id = ?`,
    [scheduledFor, clientId, queueId]
  )) as [{ affectedRows?: number }, unknown];

  return {
    requeued: Number(updateRes?.affectedRows ?? 0) > 0,
    scheduledFor,
  };
}

export async function clearFinishedProspectingQueue(
  clientId: string,
  scope: "failed_and_cancelled" | "all_finished"
): Promise<{ deletedCount: number }> {
  const pool = getPool();
  const statusFilter =
    scope === "failed_and_cancelled"
      ? "status IN ('failed', 'cancelled', 'skipped')"
      : "status <> 'pending'";

  const [result] = (await pool.execute(
    `DELETE FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND ${statusFilter}`,
    [clientId]
  )) as [{ affectedRows?: number }, unknown];

  return { deletedCount: Number(result?.affectedRows ?? 0) };
}

export async function removeProspectingQueueItem(
  clientId: string,
  queueId: string
): Promise<{ deleted: boolean }> {
  const pool = getPool();
  const [result] = (await pool.execute(
    `DELETE FROM megadesk_crm_prospecting_queue
     WHERE client_id = ? AND id = ? AND status <> 'pending'`,
    [clientId, queueId]
  )) as [{ affectedRows?: number }, unknown];

  return { deleted: Number(result?.affectedRows ?? 0) > 0 };
}

