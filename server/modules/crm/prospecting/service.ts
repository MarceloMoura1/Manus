import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { getPool } from "../../../db";
import { evoCheckWhatsappNumbers } from "../../../evolution/client";
import * as leadsRepo from "../leads/repository";
import {
  computeStaggeredScheduleDates,
  getBrasiliaParts,
  interpolateOutreachTemplate,
  isWithinBusinessWindow,
  makeBrasiliaDate,
  resolveConnectedEvolutionInstance,
  toMysqlTimestamp,
} from "./prospecting-queue-worker";
import type {
  EnqueueOutreachInput,
  ProspectingImportInput,
  ProspectingSearchInput,
  ProspectingSearchResult,
  ProspectedPlaceView,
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

export function filterProspectedPlaces<T extends { website: string; phone: string }>(
  items: T[],
  options: { websiteFilter: WebsiteFilter; onlyWithPhone: boolean }
): T[] {
  return items.filter((item) => {
    if (options.onlyWithPhone && !item.phone) return false;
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
  if (options.onlyWithPhone && !item.phone) return false;
  const hasWebsite = Boolean(item.website && item.website.trim().length > 0);
  if (options.websiteFilter === "with_website" && !hasWebsite) return false;
  if (options.websiteFilter === "without_website" && hasWebsite) return false;
  return true;
}

async function fetchFromSerper(params: {
  query: string;
  input: Pick<ProspectingSearchInput, "niche" | "city" | "state">;
  limit: number;
  websiteFilter: WebsiteFilter;
  onlyWithPhone: boolean;
  maxApiCalls: number;
}): Promise<{ items: RawProspectedPlace[]; apiCallsCount: number }> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) return { items: [], apiCallsCount: 0 };

  const collected: RawProspectedPlace[] = [];
  const seenKeys = new Set<string>();
  let apiCallsCount = 0;

  const isDuplicate = (item: RawProspectedPlace): boolean => {
    const keys = getPlaceDedupKeys(item);
    return keys.some((k) => seenKeys.has(k));
  };

  const registerItem = (item: RawProspectedPlace): boolean => {
    if (isDuplicate(item)) return false;
    for (const k of getPlaceDedupKeys(item)) {
      seenKeys.add(k);
    }
    if (
      matchesSearchFilters(item, {
        websiteFilter: params.websiteFilter,
        onlyWithPhone: params.onlyWithPhone,
      })
    ) {
      collected.push(item);
    }
    return true;
  };

  const runSerperQueryPages = async (q: string, maxPagesForQuery: number) => {
    for (
      let page = 1;
      page <= maxPagesForQuery &&
      collected.length < params.limit &&
      apiCallsCount < params.maxApiCalls;
      page++
    ) {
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
      if (normalized.length === 0) break;

      let newlyRegisteredOnPage = 0;
      for (const item of normalized) {
        if (registerItem(item)) {
          newlyRegisteredOnPage++;
        }
      }
      if (newlyRegisteredOnPage === 0) break;
    }
  };

  // 1) Busca principal: até 5 páginas sequenciais (1..5)
  await runSerperQueryPages(params.query, 5);

  // 2) Expansão geográfica automática por zonas/setores quando ainda faltar para atingir o limite
  if (collected.length < params.limit && apiCallsCount < params.maxApiCalls) {
    const sectorQueries = buildGeoSectorQueries(params.input);
    for (const sectorQuery of sectorQueries) {
      if (collected.length >= params.limit || apiCallsCount >= params.maxApiCalls) {
        break;
      }
      await runSerperQueryPages(sectorQuery, 3);
    }
  }

  return { items: collected.slice(0, params.limit), apiCallsCount };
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
  const query = buildProspectingQuery(input);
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

  // Trava estrita de cota mensal por tenant antes de consumir API externa
  const quota = await getProspectingQuotaStatus(clientId);
  if (quota.monthlyLimit <= 0 || quota.usedThisMonth >= quota.monthlyLimit) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Cota mensal de Prospecção B2B esgotada (${quota.usedThisMonth}/${quota.monthlyLimit} créditos utilizados neste mês). Solicite ampliação de franquia ao suporte.`,
    });
  }

  const maxApiCalls = Math.min(
    Math.max(1, quota.remainingThisMonth),
    Math.max(12, Math.ceil(input.limit / 5))
  );

  const fetched =
    provider === "google_places"
      ? await fetchFromGooglePlaces(query, input.limit)
      : await fetchFromSerper({
          query,
          input,
          limit: input.limit,
          websiteFilter: input.websiteFilter,
          onlyWithPhone: input.onlyWithPhone,
          maxApiCalls,
        });

  const rawItems = fetched.items;
  const creditsUsed = Math.max(1, fetched.apiCallsCount || Math.ceil(rawItems.length / 20));

  const filtered =
    provider === "serper"
      ? rawItems
      : filterProspectedPlaces(rawItems, {
          websiteFilter: input.websiteFilter,
          onlyWithPhone: input.onlyWithPhone,
        });

  const existingSuffixes = await loadExistingTenantPhoneSuffixes(clientId);

  const items: ProspectedPlaceView[] = filtered.map((item) => {
    const suffix8 = item.phone ? item.phone.slice(-8) : "";
    const alreadyInCrm = Boolean(suffix8 && existingSuffixes.has(suffix8));
    return {
      ...item,
      alreadyInCrm,
    };
  });

  await recordProspectingUsageLog({
    clientId,
    userId: actor?.userId || "operator",
    userName: actor?.userName || null,
    provider,
    niche: input.niche,
    city: input.city || "",
    state: input.state || "",
    requestedLimit: input.limit,
    resultsCount: items.length,
    creditsUsed,
  });

  return {
    configured: true,
    provider,
    query,
    items,
    total: items.length,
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
    `SELECT crm_client_id AS crmClientId, company_name AS companyName, phone, whatsapp, city, tags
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

    eligibleLeads.push({
      crmClientId: lead.crmClientId,
      companyName: lead.companyName,
      phone: canonicalPhone,
      city: lead.city || "",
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

  const sentToday = Number(sentTodayRows?.[0]?.sentToday ?? 0);
  const scheduledDates = computeStaggeredScheduleDates({
    count: eligibleLeads.length,
    startAt: now,
    sentTodayCount: sentToday,
    dailyLimit: input.dailyLimit,
    minDelaySeconds: input.minDelaySeconds,
    maxDelaySeconds: input.maxDelaySeconds,
    allowSaturdayMorning: input.allowSaturdayMorning,
  });

  for (let i = 0; i < eligibleLeads.length; i++) {
    const lead = eligibleLeads[i];
    const scheduledAt = scheduledDates[i];
    const messageText = interpolateOutreachTemplate(input.messageTemplate, {
      empresa: lead.companyName,
      cidade: lead.city,
      nicho: lead.niche,
      scheduledAt,
    });

    await pool.execute(
      `INSERT INTO megadesk_crm_prospecting_queue
       (id, client_id, user_id, lead_id, company_name, phone, message_text, status, daily_limit, scheduled_for)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        `pq-${randomUUID()}`,
        clientId,
        userId,
        lead.crmClientId,
        lead.companyName.slice(0, 255),
        lead.phone.slice(0, 32),
        messageText,
        input.dailyLimit,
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

