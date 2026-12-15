/**
 * Helper determinístico de fuso horário de Brasília (America/Sao_Paulo),
 * saudação em tempo real, formatação humana anti-"textão" e gatilho de portfólio PDF
 * para o módulo de Prospecção B2B.
 */

export const BRASILIA_TIMEZONE = "America/Sao_Paulo";

export type BrasiliaGreeting = "Bom dia" | "Boa tarde" | "Boa noite";
export type B2bConversationStyle = "natural_consultivo" | "direto_objetivo" | "cordial_proximo";
export type B2bResponseLength = "curto" | "equilibrado" | "detalhado";

export interface BrasiliaClockInfo {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0 = Sun ... 6 = Sat
  hour: number;
  minute: number;
  second: number;
  dateBr: string;
  timeBr: string;
  dateTimeBr: string;
  greeting: BrasiliaGreeting;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const pad2 = (n: number) => String(n).padStart(2, "0");

export function getBrasiliaClock(date: Date = new Date()): BrasiliaClockInfo {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BRASILIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(byType.get("hour") ?? 0);
  const year = Number(byType.get("year") ?? 1970);
  const month = Number(byType.get("month") ?? 1);
  const day = Number(byType.get("day") ?? 1);
  const weekday = WEEKDAY_MAP[byType.get("weekday") ?? "Mon"] ?? 1;
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(byType.get("minute") ?? 0);
  const second = Number(byType.get("second") ?? 0);
  const dateBr = `${pad2(day)}/${pad2(month)}/${year}`;
  const timeBr = `${pad2(hour)}:${pad2(minute)}`;

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    second,
    dateBr,
    timeBr,
    dateTimeBr: `${dateBr} às ${timeBr}`,
    greeting: resolveBrasiliaGreetingFromHour(hour),
  };
}

export function resolveBrasiliaGreetingFromHour(hour: number): BrasiliaGreeting {
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

export function resolveBrasiliaGreeting(date: Date = new Date()): BrasiliaGreeting {
  return getBrasiliaClock(date).greeting;
}

export function formatBrasiliaTimeLabel(date: Date = new Date()): string {
  return getBrasiliaClock(date).timeBr;
}

/**
 * Atualiza a saudação da mensagem no instante real de envio em America/Sao_Paulo:
 * - Substitui {saudacao} restante pelo período atual;
 * - Quando autoGreeting = true, corrige saudações defasadas no início da mensagem
 *   (ex.: "Bom dia" enviado à tarde vira "Boa tarde"), preservando capitalização.
 */
export function refreshMessageGreetingForNow(
  messageText: string,
  now: Date = new Date(),
  autoGreeting = true
): string {
  const raw = String(messageText || "");
  if (!raw.trim()) return raw;

  const currentGreeting = resolveBrasiliaGreeting(now);
  let output = raw.replace(/\{saudacao\}/gi, currentGreeting);

  if (!autoGreeting) {
    return output;
  }

  output = output.replace(
    /^(\s*(?:(?:ol[áa]|oi|e\s+a[íi])[,!.\s]+)?)(bom\s+dia|boa\s+tarde|boa\s+noite)\b/i,
    (_full, prefix: string, matchedGreeting: string) => {
      const startsLower = matchedGreeting[0] === matchedGreeting[0].toLowerCase();
      const replacement = startsLower
        ? currentGreeting.charAt(0).toLowerCase() + currentGreeting.slice(1)
        : currentGreeting;
      return `${prefix}${replacement}`;
    }
  );

  return output;
}

const MAX_CHARS_BY_LENGTH: Record<B2bResponseLength, number> = {
  curto: 460,
  equilibrado: 820,
  detalhado: 1500,
};

/**
 * Normaliza uma resposta do bot para leitura humana e coesa no WhatsApp:
 * - Remove excesso de quebras de linha e cabeçalhos Markdown (###)
 * - Atualiza saudação inicial defasada conforme fuso de Brasília (se autoGreeting = true)
 * - Garante limite anti-"textão" conforme o perfil de tamanho escolhido pelo tenant
 */
export function formatHumanizedWhatsappReply(
  text: string,
  options?: {
    responseLength?: B2bResponseLength;
    autoGreeting?: boolean;
    now?: Date;
  }
): string {
  const responseLength = options?.responseLength ?? "curto";
  const autoGreeting = options?.autoGreeting ?? true;
  const now = options?.now ?? new Date();

  let cleaned = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!cleaned) return "";

  if (autoGreeting) {
    cleaned = refreshMessageGreetingForNow(cleaned, now, true);
  }

  // Em modo curto, compacta múltiplos parágrafos curtos demais em no máximo 2 blocos coesos
  if (responseLength === "curto") {
    const paragraphs = cleaned
      .split(/\n\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length > 2) {
      cleaned = [paragraphs[0], paragraphs.slice(1).join(" ")].join("\n\n");
    }
  }

  const maxChars = MAX_CHARS_BY_LENGTH[responseLength] ?? MAX_CHARS_BY_LENGTH.curto;
  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  // Corta preservando fim de frase natural quando exceder o teto anti-"textão"
  const slice = cleaned.slice(0, maxChars);
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("\n")
  );
  if (lastSentenceEnd >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim();
}

export const DEFAULT_PORTFOLIO_TRIGGERS =
  "portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais";

function stripAccentsLower(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function parsePortfolioTriggers(raw: string | null | undefined): string[] {
  const source = String(raw || "").trim() || DEFAULT_PORTFOLIO_TRIGGERS;
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of source.split(/[,;\n]+/)) {
    const cleaned = part.trim();
    const norm = stripAccentsLower(cleaned);
    if (norm.length >= 2 && !seen.has(norm)) {
      seen.add(norm);
      list.push(cleaned);
    }
  }
  return list;
}

/**
 * Verifica se a mensagem do lead aciona o envio automático do PDF de portfólio
 * com base nas palavras/intenções configuradas pelo tenant (insensível a acentos).
 */
export function matchesPortfolioTrigger(
  inboundText: string,
  triggersRaw: string | null | undefined
): { matched: boolean; matchedTrigger: string | null } {
  const normMsg = stripAccentsLower(inboundText);
  if (!normMsg) return { matched: false, matchedTrigger: null };

  // Evita disparar em negativa explícita ("não preciso de catálogo", "não quero catálogo", "sem interesse")
  if (
    /\b(nao\s+(precis[a-z]*|quer[a-z]*|tenho\s+interesse|temos\s+interesse|mand[a-z]*|envi[a-z]*)|dispens[a-z]*|sem\s+interesse)\b/.test(
      normMsg
    )
  ) {
    return { matched: false, matchedTrigger: null };
  }

  const triggers = parsePortfolioTriggers(triggersRaw);
  for (const trigger of triggers) {
    const normTrigger = stripAccentsLower(trigger);
    if (!normTrigger) continue;
    const escaped = normTrigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    if (regex.test(normMsg)) {
      return { matched: true, matchedTrigger: trigger };
    }
  }

  return { matched: false, matchedTrigger: null };
}

export function describeConversationStyle(style: B2bConversationStyle): string {
  switch (style) {
    case "direto_objetivo":
      return "Direto e objetivo: vá direto ao ponto com clareza, frases curtas e sem rodeios, mantendo educação comercial.";
    case "cordial_proximo":
      return "Cordial e próximo: acolhedor, leve e humano como um consultor atencioso no WhatsApp, sem exageros nem formalidade rígida.";
    case "natural_consultivo":
    default:
      return "Natural e consultivo: converse como um especialista humano que escuta o cliente e faz perguntas leves e pertinentes no WhatsApp, sem parecer robô.";
  }
}

export function describeResponseLength(length: B2bResponseLength): string {
  switch (length) {
    case "detalhado":
      return "Detalhado controlado: explique com clareza até 2–3 parágrafos objetivos quando necessário, ainda evitando paredes de texto.";
    case "equilibrado":
      return "Equilibrado: respostas de 2 a 4 frases curtas em uma única mensagem coesa, sem listas longas nem textão.";
    case "curto":
    default:
      return "Curto (anti-textão): responda em 1 a 3 frases curtas e naturais de WhatsApp (máx. ~350 caracteres), em uma ÚNICA mensagem coesa, sem listas longas, sem cabeçalhos e sem repetições.";
  }
}
