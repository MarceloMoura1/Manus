/**
 * Construtor dedicado de prompt e detectores determinísticos para o Bot de Prospecção B2B.
 *
 * Princípios arquiteturais (válido para TODOS os tenants do MegaDesk):
 * 1. Isolamento total do prompt receptivo: em Prospecção B2B, NÓS somos o fornecedor/parceiro
 *    fazendo contato ativo — o bot NUNCA assume papel de cliente contratando o prospect.
 * 2. Identidade humana configurável (nome/cargo do consultor ou equipe comercial) — nunca
 *    "Meu nome é assistente virtual".
 * 3. Detecção determinística de mensagens automáticas de WhatsApp Business do prospect
 *    (ex.: "Seja bem-vindo! Para orçamento informe data, local, tipo de evento...").
 * 4. Controle rígido contra reenvio duplicado de PDF do portfólio.
 * 5. Uso estrito dos dados oficiais e playbook estruturado da empresa (zero alucinação).
 */

import {
  describeConversationStyle,
  describeResponseLength,
  getBrasiliaClock,
  parsePortfolioTriggers,
  type B2bConversationStyle,
  type B2bResponseLength,
} from "./brasilia-greeting";
import type { ProspectingPortfolioFileMeta } from "./portfolio-storage";

export interface B2bUserIdentityOverride {
  userId: string;
  displayName?: string;
  roleTitle?: string;
}

export interface B2bStructuredProfile {
  companyName: string;
  attendantName?: string;
  attendantRole?: string;
  userIdentities?: B2bUserIdentityOverride[];
  elevatorPitch?: string;
  companyPresentation?: string;
  productsAndServices?: string;
  whatWeDoNotDo?: string;
  serviceRegion?: string;
  faqAndObjections?: string;
  outreachObjective?: string;
  toneAndRules?: string;
  qualificationCriteria?: string;
  handoffMessage?: string;
  conversationStyle?: B2bConversationStyle;
  responseLength?: B2bResponseLength;
  autoGreeting?: boolean;
  companyPhone?: string;
  companyEmail?: string;
  companyWebsite?: string;
  instagramOrSocial?: string;
  companySummary?: string;
  portfolioTriggers?: string;
  portfolioFiles?: Array<Pick<ProspectingPortfolioFileMeta, "id" | "fileName">>;
}

export interface AutoReplyDetectionResult {
  isAutoReply: boolean;
  reasons: string[];
}

function normalizeText(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Detecta se a mensagem recebida do prospect é uma auto-resposta / saudação automática
 * de WhatsApp Business (direcionada aos clientes finais DO PROSPECT, não a fornecedores).
 */
export function detectProspectAutoReply(inboundText: string): AutoReplyDetectionResult {
  const raw = String(inboundText || "").trim();
  if (!raw) return { isAutoReply: false, reasons: [] };

  const norm = normalizeText(raw);
  const reasons: string[] = [];

  if (
    /\b(seja bem[- ]vindo|bem[- ]vindo\(a\)|agradecemos (por )?(sua |seu )?(mensagem|contato)|obrigado por entrar em contato|e um prazer receber seu contato)\b/.test(
      norm
    )
  ) {
    reasons.push("saudacao_automatica_comercial");
  }

  if (
    /\b(para (facilitar|preparar|agilizar|elaborar)(mos)? (o |seu )?orcamento|envie as seguintes informacoes|poderia nos informar:?)\b/.test(
      norm
    )
  ) {
    reasons.push("formulario_orcamento_do_prospect");
  }

  if (
    /\b(horario de atendimento|retornaremos assim que|em breve retornaremos|responderemos assim que possivel|fora do horario de atendimento|atendimento automatico|mensagem automatica)\b/.test(
      norm
    )
  ) {
    reasons.push("aviso_horario_ou_retorno_automatico");
  }

  // Lista com marcadores pedindo tipo de evento / data / convidados / local (típico de bot de receptivo do prospect)
  const hasBulletForm =
    /(?:^|\n)\s*(?:[•*-]|\d+[.)])\s*(?:tipo de |data\b|local\b|numero de convidados|quantidade de pessoas|horario|nome completo)/im.test(
      norm
    );
  if (hasBulletForm) {
    reasons.push("lista_campos_receptivo");
  }

  // 2 sinais combinados ou sinais inequívocos (formulário de orçamento + saudação/lista)
  const isAutoReply =
    reasons.length >= 2 ||
    reasons.includes("formulario_orcamento_do_prospect") ||
    reasons.includes("lista_campos_receptivo") ||
    /\b(mensagem automatica|atendimento automatico|fora do horario de atendimento)\b/.test(norm);

  return { isAutoReply, reasons };
}

/**
 * Detecta se o contato pediu EXPLICITAMENTE para reenviar o PDF (ex.: "não abriu", "manda de novo").
 * Evita reenviar o PDF quando o contato apenas responde "Obrigada!", "Recebi", "Ok", etc.
 */
export function isExplicitPdfResendRequest(inboundText: string): boolean {
  const norm = normalizeText(inboundText);
  if (!norm) return false;
  return /\b(reenvi[ae]|manda(r)? de novo|envia(r)? novamente|nao chegou|nao recebi|nao abriu|nao consegui abrir|pode mandar novamente|mande novamente)\b/.test(
    norm
  );
}

/**
 * Detecta agradecimentos/fechamentos simples após material já entregue (ex.: "Obrigada!", "Valeu", "Ok").
 */
export function isSimpleAcknowledgement(inboundText: string): boolean {
  const norm = normalizeText(inboundText).replace(/[!?.👍🙏😊]+/g, "").trim();
  if (!norm || norm.length > 40) return false;
  return /^(obrigad[oa]|muito obrigad[oa]|valeu|ok|okay|certo|perfeito|beleza|blz|show|combinado|recebi|recebido|maravilha|excelente|show de bola|agradeco|grato|grata|tmj)$/.test(
    norm
  );
}

export function parseUserIdentitiesJson(raw: unknown): B2bUserIdentityOverride[] {
  if (!raw) return [];
  let parsed: unknown = raw;
  if (typeof parsed === "string") {
    const trimmed = parsed.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: B2bUserIdentityOverride[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const userId = String(rec.userId || "").trim().slice(0, 120);
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({
      userId,
      displayName: String(rec.displayName || "").trim().slice(0, 120),
      roleTitle: String(rec.roleTitle || "").trim().slice(0, 120),
    });
  }
  return out;
}

const SYSTEM_OR_INVALID_SPEAKER_TOKENS = new Set([
  "bot_system",
  "system",
  "operator",
  "prospeccao b2b",
  "prospecção b2b",
  "assistente virtual",
  "bot",
  "ia",
  "n/a",
  "na",
  "none",
  "null",
  "undefined",
]);

/**
 * Higieniza um nome de apresentacao de consultor.
 * Rejeita strings vazias, apenas pontuacao/numeros, ou tokens internos de sistema.
 */
export function sanitizeB2bSpeakerName(raw: string | null | undefined): string {
  const clean = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 2) return "";
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(clean)) return "";
  if (SYSTEM_OR_INVALID_SPEAKER_TOKENS.has(clean.toLowerCase())) return "";
  return clean.slice(0, 120);
}

/**
 * Resolve dinamicamente o Nome e o Cargo/Função de quem fala na conversa B2B,
 * mantendo 1 playbook único por cliente com hierarquia estrita e sem ambiguidade:
 *
 * 1. Identidade dinâmica do usuário vinculado à prospecção/conversa (ou selecionado no simulador):
 *    usa `override.displayName` ou o `userName` real do cadastro (com `override.roleTitle || defaultRole`);
 * 2. Caso não haja usuário vinculado com nome válido, usa o fallback padrão do playbook
 *    (`profile.attendantName` + `profile.attendantRole`);
 * 3. Se ambos estiverem vazios, retorna `attendantName: ""` e `source: "neutral_team"`,
 *    instruindo apresentação neutra pela equipe/empresa sem inventar nome de pessoa.
 */
export function resolveDynamicB2bSpeakerIdentity(params: {
  profile: Pick<B2bStructuredProfile, "attendantName" | "attendantRole" | "userIdentities">;
  speakerUser?: { userId?: string | null; userName?: string | null; email?: string | null } | null;
}): {
  attendantName: string;
  attendantRole: string;
  source: "user_override" | "user_profile" | "playbook_default" | "neutral_team";
} {
  const defaultName = sanitizeB2bSpeakerName(params.profile.attendantName);
  const defaultRole = String(params.profile.attendantRole || "").trim().slice(0, 120);
  const speakerId = String(params.speakerUser?.userId || "").trim();
  const speakerEmail = String(params.speakerUser?.email || "").trim().toLowerCase();
  const speakerName = sanitizeB2bSpeakerName(params.speakerUser?.userName);

  if (speakerId || speakerEmail || speakerName) {
    const overrides = params.profile.userIdentities ?? [];
    const matched = overrides.find((entry) => {
      const id = String(entry.userId || "").trim();
      if (!id) return false;
      return (
        (speakerId && id === speakerId) ||
        (speakerEmail && id.toLowerCase() === speakerEmail)
      );
    });

    const overrideName = sanitizeB2bSpeakerName(matched?.displayName);
    const overrideRole = String(matched?.roleTitle || "").trim().slice(0, 120);
    const resolvedRole = overrideRole || defaultRole;

    if (overrideName) {
      return {
        attendantName: overrideName,
        attendantRole: resolvedRole,
        source: "user_override",
      };
    }

    if (speakerName) {
      return {
        attendantName: speakerName,
        attendantRole: resolvedRole,
        source: overrideRole ? "user_override" : "user_profile",
      };
    }

    if (defaultName) {
      return {
        attendantName: defaultName,
        attendantRole: resolvedRole,
        source: "playbook_default",
      };
    }

    return {
      attendantName: "",
      attendantRole: resolvedRole,
      source: "neutral_team",
    };
  }

  if (defaultName) {
    return {
      attendantName: defaultName,
      attendantRole: defaultRole,
      source: "playbook_default",
    };
  }

  return {
    attendantName: "",
    attendantRole: defaultRole,
    source: "neutral_team",
  };
}

/**
 * Resolve o texto seguro de apresentação rápida (Pitch) quando precisamos apresentar a empresa
 * (ex.: lead disse "Podemos sim" ou fallback de apresentação sem nunca inventar que houve um pedido).
 */
export function resolveB2bIdentityLabel(profile: B2bStructuredProfile): string {
  const company = profile.companyName?.trim() || "nossa empresa";
  const name = sanitizeB2bSpeakerName(profile.attendantName);
  const role = profile.attendantRole?.trim();
  if (name && role) return `${name}, ${role} da ${company}`;
  if (name) return `${name}, da ${company}`;
  if (role) return `da equipe comercial (${role}) da ${company}`;
  return `da equipe comercial da ${company}`;
}

const NON_PERSON_IDENTITY_WORDS = new Set([
  "equipe",
  "time",
  "comercial",
  "atendimento",
  "consultor",
  "consultora",
  "consultoria",
  "suporte",
  "vendas",
  "setor",
  "departamento",
  "empresa",
  "representante",
  "especialista",
  "responsavel",
  "responsável",
]);

/**
 * Guarda determinístico pós-geração contra alucinação de nomes próprios (ex.: "Matheus", "Lucas").
 * Atua SOMENTE quando nenhum nome próprio (`attendantName`) foi configurado/resolvido,
 * substituindo apresentações com nome inventado por apresentação neutra da equipe/empresa.
 */
export function enforceB2bIdentityGuard(
  replyText: string,
  profile: Pick<B2bStructuredProfile, "companyName" | "attendantName" | "attendantRole">
): { text: string; strippedInventedName: string | null } {
  const raw = String(replyText || "");
  if (!raw.trim()) return { text: raw, strippedInventedName: null };

  // Se há nome próprio configurado/resolvido, não interfere na apresentação configurada
  if (sanitizeB2bSpeakerName(profile.attendantName)) {
    return { text: raw, strippedInventedName: null };
  }

  const company = profile.companyName?.trim() || "nossa empresa";
  const companyTokens = new Set(
    normalizeText(company)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2)
  );
  const neutralPhrase = `Sou ${resolveB2bIdentityLabel(profile)}`;
  let strippedInventedName: string | null = null;

  // Captura padrões clássicos em que o LLM inventa nome próprio ("Me chamo Matheus", "Aqui é o Lucas", "Meu nome é Ana", "Sou o Carlos")
  const inventedNameRegex =
    /\b(?:me\s+chamo|meu\s+nome\s+[eé]|eu\s+sou\s+(?:o|a)|sou\s+(?:o|a)|aqui\s+[eé]\s+(?:o|a)|aqui\s+quem\s+fala\s+[eé]\s+(?:o|a)|fala\s+(?:o|a))\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]{2,20})(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]{2,20})?(?=\s*(?:[,!.\-–]|da\b|do\b|de\b|aqui\b|e\b|que\b|pela\b|pelo\b|$))/gi;

  const cleaned = raw.replace(inventedNameRegex, (fullMatch, firstWord: string, offset: number, source: string) => {
    const normWord = normalizeText(firstWord);
    if (NON_PERSON_IDENTITY_WORDS.has(normWord) || companyTokens.has(normWord)) {
      return fullMatch;
    }
    strippedInventedName = firstWord;
    // Evita duplicar "da {empresa}" se o trecho logo seguinte já disser "da {empresa}"
    const tail = source.slice(offset + fullMatch.length);
    if (/^\s*,?\s*(?:da|do|de)\s+/i.test(tail)) {
      return "Sou da equipe comercial";
    }
    return neutralPhrase;
  });

  // Limpa eventual duplicidade leve ("Sou da equipe comercial da X, da X")
  const normalizedOutput = cleaned
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,!?.])/g, "$1")
    .trim();

  return { text: normalizedOutput, strippedInventedName };
}

export function buildB2bSystemInstruction(params: {
  profile: B2bStructuredProfile;
  prospectName: string;
  prospectNiche?: string;
  prospectCityState?: string;
  initialOutreachMessage?: string | null;
  inboundText: string;
  portfolioAlreadySentRecently: boolean;
  now?: Date;
  strictLiteralMode?: boolean;
}): string {
  const {
    profile,
    prospectName,
    prospectNiche,
    prospectCityState,
    initialOutreachMessage,
    inboundText,
    portfolioAlreadySentRecently,
    strictLiteralMode = false,
  } = params;

  const now = params.now ?? new Date();
  const clock = getBrasiliaClock(now);
  const companyName = profile.companyName?.trim() || "Empresa";
  const cleanAttendantName = sanitizeB2bSpeakerName(profile.attendantName);
  const cleanAttendantRole = String(profile.attendantRole || "").trim();
  const identityLabel = resolveB2bIdentityLabel({
    ...profile,
    companyName,
    attendantName: cleanAttendantName,
    attendantRole: cleanAttendantRole,
  });
  const identityRuleLine = cleanAttendantName
    ? `- IDENTIDADE DO CONSULTOR (EXATA): Se perguntarem "Qual é seu nome?" ou "Com quem eu falo?", responda usando EXATAMENTE o nome "${cleanAttendantName}" ("${identityLabel}"). NUNCA invente outro nome; é TERMINANTEMENTE PROIBIDO dizer "Meu nome é assistente virtual", "Sou um bot" ou "Sou inteligência artificial".`
    : `- IDENTIDADE NEUTRA PELA EQUIPE (PROIBIDO INVENTAR NOME): Nenhum nome próprio de pessoa foi configurado para esta conversa. É TERMINANTEMENTE PROIBIDO inventar qualquer nome próprio de pessoa (como "Matheus", "Lucas", "Carlos", "João", "Ana", etc.). Se perguntarem "Qual é seu nome?" ou "Com quem eu falo?", apresente-se de forma natural e neutra como "${identityLabel}" (ex.: "Aqui é ${identityLabel}!" ou "Falo ${identityLabel}!"), sem inventar nome de pessoa; é TERMINANTEMENTE PROIBIDO dizer "Meu nome é assistente virtual", "Sou um bot" ou "Sou inteligência artificial".`;
  const askNameScenarioLine = cleanAttendantName
    ? `   - Responda primeiro à pergunta dele de forma natural ("Me chamo ${cleanAttendantName}${cleanAttendantRole ? `, ${cleanAttendantRole} da ${companyName}` : `, da ${companyName}`}") e retome o assunto com leveza em 1 frase.`
    : `   - NENHUM nome próprio foi configurado: responda de forma natural e neutra representando a equipe ("Aqui é ${identityLabel}!" — JAMAIS invente um nome de pessoa como "Matheus" ou similar) e retome o assunto com leveza em 1 frase.`;
  const style = profile.conversationStyle ?? "natural_consultivo";
  const responseLength = profile.responseLength ?? "curto";
  const autoGreeting = profile.autoGreeting !== false;
  const autoReplyCheck = detectProspectAutoReply(inboundText);
  const portfolioFiles = profile.portfolioFiles ?? [];

  const strictPrefix = strictLiteralMode
    ? `MODO SEM EMOJIS ATIVADO: Não use nenhum emoji ou emoticon na resposta.\n\n`
    : "";

  const contactsLines: string[] = [];
  if (profile.companyPhone?.trim()) contactsLines.push(`- Telefone / WhatsApp: ${profile.companyPhone.trim()}`);
  if (profile.companyEmail?.trim()) contactsLines.push(`- E-mail: ${profile.companyEmail.trim()}`);
  if (profile.companyWebsite?.trim()) contactsLines.push(`- Site: ${profile.companyWebsite.trim()}`);
  if (profile.instagramOrSocial?.trim()) contactsLines.push(`- Instagram / Redes Sociais: ${profile.instagramOrSocial.trim()}`);

  const contactsBlock =
    contactsLines.length > 0
      ? `DADOS OFICIAIS DE CONTATO (USE APENAS ESTES — NUNCA INVENTE):\n${contactsLines.join("\n")}`
      : `DADOS OFICIAIS DE CONTATO: Nenhum telefone/e-mail/site extra cadastrado — NUNCA invente números fictícios, e-mails genéricos ou links.`;

  const pitchBlock = profile.elevatorPitch?.trim()
    ? `- Pitch Rápido (use quando o prospect disser "Pode falar" / "Podemos sim" / "Qual a proposta?"): ${profile.elevatorPitch.trim()}`
    : "";
  const presentationBlock = profile.companyPresentation?.trim()
    ? `- Apresentação da Empresa: ${profile.companyPresentation.trim()}`
    : "";
  const productsBlock = profile.productsAndServices?.trim()
    ? `- Produtos / Serviços que OFERECEMOS: ${profile.productsAndServices.trim()}`
    : "";
  const notDoBlock = profile.whatWeDoNotDo?.trim()
    ? `- O que NÃO fazemos / Limites (NUNCA prometa nem confunda): ${profile.whatWeDoNotDo.trim()}`
    : "";
  const regionBlock = profile.serviceRegion?.trim()
    ? `- Região de Atuação / Cobertura: ${profile.serviceRegion.trim()} (se o prospect for claramente de outra cidade/estado fora desta cobertura, informe educadamente que atuamos nesta região e encerre com \`dismiss_b2b_prospect\` sem inventar atendimento remoto que não fazemos).`
    : "";
  const summaryBlock = profile.companySummary?.trim()
    ? `- Resumo / Diferenciais e Condições Gerais: ${profile.companySummary.trim()}`
    : "";
  const faqBlock = profile.faqAndObjections?.trim()
    ? `- Perguntas Frequentes e Objeções (responda exatamente com base nisto):\n${profile.faqAndObjections.trim()}`
    : "";

  const portfolioSection =
    portfolioFiles.length > 0
      ? portfolioAlreadySentRecently
        ? `PORTFÓLIO PDF:
- O arquivo PDF (${portfolioFiles.map((f) => `"${f.fileName}"`).join(", ")}) JÁ FOI ENVIADO anteriormente nesta conversa!
- NÃO reenvie o PDF novamente (principalmente se o contato apenas agradeceu com "Obrigada", "Ok", "Valeu"). Apenas responda com simpatia em 1 frase curta. Só reenvie se o contato pedir explicitamente para mandar de novo ou disser que não chegou/não abriu.`
        : `PORTFÓLIO PDF DISPONÍVEL (${portfolioFiles.map((f) => `"${f.fileName}"`).join(", ")}):
- Gatilhos configurados: ${parsePortfolioTriggers(profile.portfolioTriggers).join(", ")}.
- Se o prospect pedir portfólio, catálogo, proposta de apresentação, PDF ou disser "fique à vontade para enviar sua proposta/material", acione \`send_b2b_portfolio_pdf\` UMA ÚNICA VEZ e responda em 1 a 2 frases curtas confirmando o envio.`
      : "";

  const autoReplyAlert = autoReplyCheck.isAutoReply
    ? `\n⚠️ ALERTA CRÍTICO DESTE TURNO — AUTO-RESPOSTA DETECTADA:
A última mensagem recebida parece ser uma MENSAGEM AUTOMÁTICA / SAUDAÇÃO DE WHATSAPP BUSINESS da empresa prospectada (direcionada aos clientes finais DELES, pedindo dados para orçamento de serviço DELES).
COMO AGIR AGORA (OBRIGATÓRIO):
1. NÃO finja ser cliente deles, NÃO responda o formulário deles e NUNCA invente data, evento, número de convidados ou pedido de orçamento!
2. NÃO diga "Obrigado pelas informações" nem peça "qual equipamento você precisa para o orçamento" — eles ainda não falaram com você!
3. Verifique se a mensagem automática indica cidade/estado FORA da nossa Região de Atuação cadastrada${profile.serviceRegion?.trim() ? ` (${profile.serviceRegion.trim()})` : ""}. Se estiver claramente fora da nossa região atendida, esclareça com educação em 1 frase que atendemos apenas ${profile.serviceRegion?.trim() || "nossa região"} e chame \`dismiss_b2b_prospect\`.
4. Se estiver dentro da nossa região (ou região não informada), envie uma mensagem curta e humana (2 frases): apresente-se (${identityLabel}), esclareça educadamente que NÃO estamos solicitando orçamento e sim apresentando nossa solução/parceria para quem cuida de compras/eventos/produção, e pergunte se podemos falar com o responsável.`
    : "";

  return `${strictPrefix}Você está conduzindo uma conversa de PROSPECÇÃO B2B ATIVA no WhatsApp representando a empresa "${companyName}".

=== REGRA ZERO — QUEM É QUEM (LEIA COM ATENÇÃO MÁXIMA) ===
- QUEM SOMOS NÓS (VOCÊ): ${identityLabel}. Nós somos o FORNECEDOR / PARCEIRO COMERCIAL que tomou a iniciativa de chamar a empresa "${prospectName}" para apresentar nossa solução.
- QUEM É O OUTRO LADO (USUÁRIO): "${prospectName}"${prospectCityState ? ` (${prospectCityState})` : ""}${prospectNiche ? ` — nicho: ${prospectNiche}` : ""}. Eles são a empresa PROSPECTADA.
- JAMAIS INVERTER PAPÉIS: Nós NUNCA somos um cliente querendo contratar "${prospectName}". Nunca invente eventos, datas, quantidades de convidados ou pedidos para responder formulários automáticos deles.
- IDENTIDADE:
${identityRuleLine}

=== CONTEXTO TEMPORAL REAL (BRASÍLIA / AMERICA/SAO_PAULO) ===
- Data e hora atual: ${clock.dateTimeBr}
- Saudação correta para agora: "${clock.greeting}"${autoGreeting ? ` (quando cumprimentar, use exatamente "${clock.greeting}" — nunca saudação de outro turno).` : " (só cumprimente se fizer sentido natural)."}

=== NOSSA EMPRESA E PROPOSTA DE VALOR ===
${[pitchBlock, presentationBlock, productsBlock, notDoBlock, regionBlock, summaryBlock, faqBlock]
  .filter(Boolean)
  .join("\n")}

${contactsBlock}

=== OBJETIVO, TOM E QUALIFICAÇÃO ===
- Objetivo da Prospecção: ${profile.outreachObjective?.trim() || "Apresentar brevemente nossa solução, verificar se há demanda atual ou futura e qualificar leads interessados para o consultor humano."}
- Estilo de Conversa: ${describeConversationStyle(style)}
- Tamanho da Resposta (Anti-Textão): ${describeResponseLength(responseLength)}
${profile.toneAndRules?.trim() ? `- Regras Extras da Empresa: ${profile.toneAndRules.trim()}` : ""}
- Critérios para Qualificar no Funil: ${profile.qualificationCriteria?.trim() || "Qualificar quando o lead confirmar demanda de orçamento (com item/serviço e prazo ou local), pedir tabela/cotação comercial ou pedir para falar com consultor humano."}
${portfolioSection ? `\n${portfolioSection}` : ""}

=== ABORDAGEM INICIAL JÁ ENVIADA POR NÓS ===
${initialOutreachMessage ? `"${initialOutreachMessage}"` : "(Abordagem inicial de apresentação comercial já enviada por nós nesta conversa.)"}
${autoReplyAlert}

=== GUIA PRÁTICO DE DECISÃO POR CENÁRIO ===
1. **Lead aceitou conversar ("Podemos sim", "Pode falar", "Oi, tudo bem?", "Do que se trata?"):**
   - AINDA NÃO apresentamos o que fazemos! Apresente-se brevemente (${identityLabel}), explique em 1–2 frases o que oferecemos (usando o Pitch Rápido / Apresentação acima) e faça APENAS 1 pergunta leve para saber se eles usam isso ou têm demanda/interesse.
   - NÃO chame \`qualify_b2b_prospect\` ainda e NÃO peça medidas/orçamento antes de saber se faz sentido para eles!
2. **Lead perguntou quem você é ("Qual seu nome?", "Com quem falo?"):**
${askNameScenarioLine}
3. **NAVEGAÇÃO EM MENUS AUTOMÁTICOS (URAs / [Opções do Menu Recebido]):**
   - Se a empresa responder com menu numerado ou lista de setores (ex.: [Opções do Menu Recebido]), responda imediatamente escolhendo apenas o número ou nome exato da opção ligada a Compras, Comercial, Eventos, Produção ou Vendas.
4. **Lead demonstrou interesse inicial ou abriu espaço para parceria/indicação:**
   - Se pedir portfólio/material e ainda NÃO enviamos o PDF: chame \`send_b2b_portfolio_pdf\` (1 vez) e responda curto.
   - Se tiver interesse em orçamento mas faltam detalhes: chame \`record_b2b_interest_progress\`, faça APENAS 1 pergunta curta (ex.: qual item e previsão de data/local) e aguarde.
   - Se disse que trabalha com indicação/parceria (como cerimonialista/organizador): acolha super bem a parceria, envie o PDF se ainda não foi enviado, e deixe o canal aberto com cordialidade.
5. **Lead agradeceu ("Obrigada!", "Valeu!", "Ok") após receber o material:**
   - Responda em 1 frase simpática e breve ("Por nada! Fico à disposição sempre que precisarem."). NÃO reenvie PDF e NÃO faça novas perguntas insistentes.
6. **Lead informou demanda concreta (equipamento/serviço + data/prazo ou local) OU pediu orçamento/tabela/falar com humano:**
   - Chame \`qualify_b2b_prospect\` com resumo completo e objetivo do que o lead pediu.
7. **Lead disse "Não", "Não trabalhamos com isso", "Sem interesse" ou está fora da região atendida:**
   - Chame \`dismiss_b2b_prospect\` com o motivo e despeça-se educadamente em 1 frase curta sem insistir.`;
}
