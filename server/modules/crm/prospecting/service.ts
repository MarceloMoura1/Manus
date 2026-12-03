import { getPool } from "../../../db";
import * as leadsRepo from "../leads/repository";
import type {
  ProspectingImportInput,
  ProspectingSearchInput,
  ProspectingSearchResult,
  ProspectedPlaceView,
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

async function fetchFromGooglePlaces(query: string, limit: number): Promise<RawProspectedPlace[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) return [];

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

  for (let page = 0; page < maxPages && collected.length < limit; page++) {
    const body: Record<string, unknown> = {
      textQuery: query,
      languageCode: "pt-BR",
      regionCode: "BR",
      pageSize: Math.min(20, limit - collected.length),
    };
    if (pageToken) body.pageToken = pageToken;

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

  return collected.slice(0, limit);
}

async function fetchFromSerper(query: string, limit: number): Promise<RawProspectedPlace[]> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) return [];

  const collected: RawProspectedPlace[] = [];
  const seenIds = new Set<string>();
  const maxPages = Math.min(5, Math.ceil(limit / 20));

  for (let page = 1; page <= maxPages && collected.length < limit; page++) {
    const response = await fetch("https://google.serper.dev/places", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": apiKey,
      },
      body: JSON.stringify({
        q: query,
        gl: "br",
        hl: "pt-br",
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

    for (const item of normalized) {
      if (!seenIds.has(item.placeId)) {
        seenIds.add(item.placeId);
        collected.push(item);
      }
    }
  }

  return collected.slice(0, limit);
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

export async function searchBusinesses(
  clientId: string,
  input: ProspectingSearchInput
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

  const rawItems =
    provider === "google_places"
      ? await fetchFromGooglePlaces(query, input.limit)
      : await fetchFromSerper(query, input.limit);

  const filtered = filterProspectedPlaces(rawItems, {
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

