export const FALLBACK_CITIES_BY_UF: Record<string, string[]> = {
  AC: ["Rio Branco", "Cruzeiro do Sul", "Sena Madureira", "Tarauacá"],
  AL: ["Maceió", "Arapiraca", "Rio Largo", "Palmeira dos Índios"],
  AP: ["Macapá", "Santana", "Laranjal do Jari", "Oiapoque"],
  AM: ["Manaus", "Parintins", "Itacoatiara", "Manacapuru"],
  BA: ["Salvador", "Feira de Santana", "Vitória da Conquista", "Camaçari", "Lauro de Freitas", "Itabuna", "Ilhéus", "Juazeiro"],
  CE: ["Fortaleza", "Caucaia", "Juazeiro do Norte", "Maracanaú", "Sobral", "Crato"],
  DF: ["Brasília", "Taguatinga", "Ceilândia", "Águas Claras", "Gama"],
  ES: ["Vitória", "Vila Velha", "Serra", "Cariacica", "Cachoeiro de Itapemirim", "Linhares"],
  GO: ["Goiânia", "Aparecida de Goiânia", "Anápolis", "Rio Verde", "Luziânia", "Águas Lindas de Goiás"],
  MA: ["São Luís", "Imperatriz", "São José de Ribamar", "Timon", "Caxias"],
  MT: ["Cuiabá", "Várzea Grande", "Rondonópolis", "Sinop", "Tangará da Serra", "Sorriso"],
  MS: ["Campo Grande", "Dourados", "Três Lagoas", "Corumbá", "Ponta Porã"],
  MG: ["Belo Horizonte", "Uberlândia", "Contagem", "Juiz de Fora", "Betim", "Montes Claros", "Uberaba", "Governador Valadares", "Ipatinga"],
  PA: ["Belém", "Ananindeua", "Santarém", "Marabá", "Parauapebas", "Castanhal"],
  PB: ["João Pessoa", "Campina Grande", "Santa Rita", "Patos", "Bayeux"],
  PR: [
    "Curitiba",
    "Londrina",
    "Maringá",
    "Ponta Grossa",
    "Cascavel",
    "São José dos Pinhais",
    "Foz do Iguaçu",
    "Colombo",
    "Guarapuava",
    "Paranaguá",
    "Araucária",
    "Toledo",
    "Apucarana",
    "Pinhais",
    "Campo Largo",
    "Arapongas",
    "Almirante Tamandaré",
    "Fazenda Rio Grande",
    "Umuarama",
    "Piraquara",
    "Sarandi",
    "Campo Mourão",
    "Francisco Beltrão",
    "Pato Branco",
    "Paranavaí",
  ],
  PE: ["Recife", "Jaboatão dos Guararapes", "Olinda", "Caruaru", "Petrolina", "Paulista"],
  PI: ["Teresina", "Parnaíba", "Picos", "Piripiri", "Floriano"],
  RJ: ["Rio de Janeiro", "São Gonçalo", "Duque de Caxias", "Nova Iguaçu", "Niterói", "Campos dos Goytacazes", "Petrópolis", "Volta Redonda", "Macaé"],
  RN: ["Natal", "Mossoró", "Parnamirim", "São Gonçalo do Amarante", "Macaíba"],
  RS: ["Porto Alegre", "Caxias do Sul", "Canoas", "Pelotas", "Santa Maria", "Gravataí", "Novo Hamburgo", "São Leopoldo", "Passo Fundo", "Gramado"],
  RO: ["Porto Velho", "Ji-Paraná", "Ariquemes", "Vilhena", "Cacoal"],
  RR: ["Boa Vista", "Rorainópolis", "Caracaraí", "Alto Alegre"],
  SC: ["Florianópolis", "Joinville", "Blumenau", "São José", "Chapecó", "Itajaí", "Criciúma", "Jaraguá do Sul", "Palhoça", "Balneário Camboriú"],
  SP: [
    "São Paulo",
    "Guarulhos",
    "Campinas",
    "São Bernardo do Campo",
    "Santo André",
    "Osasco",
    "São José dos Campos",
    "Ribeirão Preto",
    "Sorocaba",
    "Santos",
    "São José do Rio Preto",
    "Mogi das Cruzes",
    "Jundiaí",
    "Piracicaba",
    "Bauru",
    "Barueri",
  ],
  SE: ["Aracaju", "Nossa Senhora do Socorro", "Lagarto", "Itabaiana", "Estância"],
  TO: ["Palmas", "Araguaína", "Gurupi", "Porto Nacional", "Paraíso do Tocantins"],
};

const memoryCitiesCache = new Map<string, string[]>();
const SESSION_CACHE_PREFIX = "megadesk_ibge_cities_v1_";

export function normalizeCitySearchText(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function getFallbackCitiesByUf(uf: string): string[] {
  const code = String(uf || "").trim().toUpperCase();
  if (!code) return [];
  return [...(FALLBACK_CITIES_BY_UF[code] ?? [])].sort((a, b) =>
    a.localeCompare(b, "pt-BR")
  );
}

export function getCachedOrFallbackCitiesByUf(uf: string): string[] {
  const code = String(uf || "").trim().toUpperCase();
  if (!code) return [];
  const mem = memoryCitiesCache.get(code);
  if (mem && mem.length > 0) return mem;
  return getFallbackCitiesByUf(code);
}

export function clearCitiesCacheForTests(): void {
  memoryCitiesCache.clear();
}

export async function fetchCitiesByUf(
  uf: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string[]> {
  const code = String(uf || "").trim().toUpperCase();
  if (!code) return [];

  const cachedMem = memoryCitiesCache.get(code);
  if (cachedMem && cachedMem.length > 0) {
    return cachedMem;
  }

  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${code}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
          if (cleaned.length > 0) {
            memoryCitiesCache.set(code, cleaned);
            return cleaned;
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }

  if (typeof fetchImpl !== "function") {
    return getFallbackCitiesByUf(code);
  }

  try {
    const response = await fetchImpl(
      `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${encodeURIComponent(code)}/municipios?orderBy=nome`,
      { method: "GET" }
    );
    if (!response.ok) {
      return getFallbackCitiesByUf(code);
    }
    const json = (await response.json()) as Array<{ nome?: string }>;
    if (!Array.isArray(json) || json.length === 0) {
      return getFallbackCitiesByUf(code);
    }

    const cities = Array.from(
      new Set(
        json
          .map((item) => String(item?.nome || "").trim())
          .filter((name) => name.length > 0)
      )
    ).sort((a, b) => a.localeCompare(b, "pt-BR"));

    if (cities.length === 0) {
      return getFallbackCitiesByUf(code);
    }

    memoryCitiesCache.set(code, cities);
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${code}`, JSON.stringify(cities));
      }
    } catch {
      // ignore storage quota errors
    }

    return cities;
  } catch {
    return getFallbackCitiesByUf(code);
  }
}

export function filterCitiesByQuery(
  cities: string[],
  query: string,
  maxResults = 80
): string[] {
  const normQuery = normalizeCitySearchText(query);
  if (!normQuery) return cities.slice(0, maxResults);

  const startsWithMatches: string[] = [];
  const containsMatches: string[] = [];

  for (const city of cities) {
    const normCity = normalizeCitySearchText(city);
    if (normCity.startsWith(normQuery)) {
      startsWithMatches.push(city);
    } else if (normCity.includes(normQuery)) {
      containsMatches.push(city);
    }
  }

  return [...startsWithMatches, ...containsMatches].slice(0, maxResults);
}

export function resolveCityForStateChange(
  currentCity: string,
  nextStateCities: string[]
): string {
  const normCurrent = normalizeCitySearchText(currentCity);
  if (!normCurrent) return "";
  const match = nextStateCities.find(
    (c) => normalizeCitySearchText(c) === normCurrent
  );
  return match ?? "";
}

