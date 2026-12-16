import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatHumanizedWhatsappReply,
  getBrasiliaClock,
  matchesPortfolioTrigger,
  refreshMessageGreetingForNow,
  resolveBrasiliaGreeting,
} from "./brasilia-greeting";
import {
  buildB2bSystemInstruction,
  detectProspectAutoReply,
  isExplicitPdfResendRequest,
  isSimpleAcknowledgement,
} from "./b2b-prompt-builder";
import {
  decodeAndValidatePortfolioPdf,
  deletePortfolioPdfFromDisk,
  readPortfolioPdfFromDisk,
  savePortfolioPdfToDisk,
} from "./portfolio-storage";
import {
  __resetBotDebounceQueues,
  enqueueDebouncedBotMessage,
} from "../../bot/bot-debounce";
import { DEFAULT_BOT_SETTINGS } from "../../bot/bot-settings.service";

const mockGenerateText = vi.hoisted(() => vi.fn());
const mockDeliverBotMessage = vi.hoisted(() => vi.fn());
const mockCheckBotEligibility = vi.hoisted(() => vi.fn());
const mockTransferToHuman = vi.hoisted(() => vi.fn());
const mockGetPool = vi.hoisted(() => vi.fn());
const mockGetClientGeminiToken = vi.hoisted(() => vi.fn());

vi.mock("ai", async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    generateText: (...args: any[]) => mockGenerateText(...args),
  };
});

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: () => (model: string) => ({ model }),
}));

vi.mock("../../bot/bot-runtime", () => ({
  checkBotEligibility: (...args: any[]) => mockCheckBotEligibility(...args),
  deliverBotMessage: (...args: any[]) => mockDeliverBotMessage(...args),
  transferConversationToHuman: (...args: any[]) => mockTransferToHuman(...args),
}));

vi.mock("../../../db", () => ({
  getPool: () => mockGetPool(),
}));

vi.mock("../../../gemini-client", () => ({
  getClientGeminiToken: (...args: any[]) => mockGetClientGeminiToken(...args),
}));

vi.mock("../../ai-usage/ai-usage.service", () => ({
  recordGeminiUsage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../ai-memory/tenant-ai-memory", () => ({
  getTenantCompanyName: vi.fn().mockResolvedValue("JC BoxTruss"),
  getTenantAiMemory: vi.fn().mockResolvedValue(null),
  formatTenantMemoryForPrompt: vi.fn().mockReturnValue(""),
}));

vi.mock("../../niche-guard", () => ({
  getTenantNicheContext: vi.fn().mockResolvedValue(null),
  hasTenantDeliveryAccess: vi.fn().mockReturnValue(false),
}));

vi.mock("../../bot/bot-settings.service", async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    getBotSettings: vi.fn().mockResolvedValue({
      ...actual.DEFAULT_BOT_SETTINGS,
      botResponseDelaySeconds: 0,
    }),
  };
});

describe("Saudação determinística em Brasília (America/Sao_Paulo)", () => {
  it("calcula Bom dia, Boa tarde e Boa noite corretamente independente do fuso UTC", () => {
    // 05:00 Brasília = 08:00 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T08:00:00Z"))).toBe("Bom dia");
    // 11:59 Brasília = 14:59 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T14:59:00Z"))).toBe("Bom dia");
    // 12:00 Brasília = 15:00 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T15:00:00Z"))).toBe("Boa tarde");
    // 17:59 Brasília = 20:59 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T20:59:00Z"))).toBe("Boa tarde");
    // 18:00 Brasília = 21:00 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T21:00:00Z"))).toBe("Boa noite");
    // 04:59 Brasília = 07:59 UTC
    expect(resolveBrasiliaGreeting(new Date("2026-12-15T07:59:00Z"))).toBe("Boa noite");

    const clock = getBrasiliaClock(new Date("2026-12-15T16:30:00Z"));
    expect(clock.dateBr).toBe("15/12/2026");
    expect(clock.timeBr).toBe("13:30");
    expect(clock.greeting).toBe("Boa tarde");
  });

  it("corrige saudação defasada no instante real do envio e respeita autoGreeting=false", () => {
    const afternoon = new Date("2026-12-15T17:00:00Z"); // 14:00 Brasília
    expect(refreshMessageGreetingForNow("Bom dia! Tudo bem?", afternoon, true)).toBe(
      "Boa tarde! Tudo bem?"
    );
    expect(refreshMessageGreetingForNow("Olá, boa noite! Segue o material.", afternoon, true)).toBe(
      "Olá, boa tarde! Segue o material."
    );
    expect(refreshMessageGreetingForNow("{saudacao}, tudo bem?", afternoon, false)).toBe(
      "Boa tarde, tudo bem?"
    );
    expect(refreshMessageGreetingForNow("Bom dia! Tudo bem?", afternoon, false)).toBe(
      "Bom dia! Tudo bem?"
    );
  });
});

describe("Anti-duplicidade e consolidação de rajadas no bot-debounce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetBotDebounceQueues();
  });

  afterEach(() => {
    __resetBotDebounceQueues();
    vi.useRealTimers();
  });

  it("impede 2 execuções concorrentes quando nova mensagem chega durante turno em voo", async () => {
    let releaseFirstTurn!: () => void;
    const firstTurnDone = new Promise<void>((resolve) => {
      releaseFirstTurn = resolve;
    });
    const dispatchedTexts: string[] = [];

    const dispatch = vi.fn(async (payload: any) => {
      dispatchedTexts.push(payload.text);
      if (dispatchedTexts.length === 1) {
        await firstTurnDone;
      }
    });

    const getSettings = vi.fn().mockResolvedValue({
      ...DEFAULT_BOT_SETTINGS,
      botResponseDelaySeconds: 0,
    });

    // Inicia turno 1 (delay 0 -> dispara imediato e fica em voo)
    const p1 = enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-a",
        conversationId: "conv-1",
        phone: "5541999990001",
        text: "Oi",
      },
      { getSettings, dispatch }
    );

    await Promise.resolve();
    expect(dispatch).toHaveBeenCalledTimes(1);

    // Mensagem 2 chega enquanto turno 1 ainda está rodando -> absorvida (não roda em paralelo!)
    await enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-a",
        conversationId: "conv-1",
        phone: "5541999990001",
        text: "Quero orçamento de Q15",
        isB2bProspecting: true,
      },
      { getSettings, dispatch }
    );
    expect(dispatch).toHaveBeenCalledTimes(1);

    // Duplicata idêntica da primeira mensagem em voo -> descartada
    await enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-a",
        conversationId: "conv-1",
        phone: "5541999990001",
        text: "Oi",
      },
      { getSettings, dispatch }
    );

    releaseFirstTurn();
    await p1;

    // Aguarda janela B2B (4s) para o turno consolidado
    await vi.advanceTimersByTimeAsync(4100);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatchedTexts).toEqual(["Oi", "Quero orçamento de Q15"]);
  });

  it("suprime reentrega idêntica de webhook dentro da janela de 8s", async () => {
    const dispatch = vi.fn().mockResolvedValue(undefined);
    const getSettings = vi.fn().mockResolvedValue({
      ...DEFAULT_BOT_SETTINGS,
      botResponseDelaySeconds: 0,
    });

    await enqueueDebouncedBotMessage(
      { tenantId: "tenant-a", conversationId: "conv-dup", phone: "5541999990002", text: "Tenho interesse" },
      { getSettings, dispatch }
    );
    await enqueueDebouncedBotMessage(
      { tenantId: "tenant-a", conversationId: "conv-dup", phone: "5541999990002", text: "  tenho   interesse " },
      { getSettings, dispatch }
    );

    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe("Controle anti-textão e gatilhos de portfólio PDF", () => {
  it("compacta respostas longas em modo curto e corrige saudação de Brasília", () => {
    const longReply = [
      "### Olá!",
      "Bom dia! Muito obrigado pelo seu contato conosco.",
      "",
      "",
      "Trabalhamos com locação de BoxTruss Q15 metálica para eventos corporativos, feiras, congressos e formaturas em toda Curitiba e Região Metropolitana.",
      "",
      "Também fornecemos unifilas, backdrops, montagem e desmontagem completa com equipe própria especializada há mais de dez anos.",
      "",
      "Caso deseje um orçamento completo personalizado com prazos e condições especiais de pagamento, por favor nos informe a data, local, dimensões da estrutura e quantidade de equipamentos necessários para o seu evento corporativo.",
    ].join("\n");

    const formatted = formatHumanizedWhatsappReply(longReply, {
      responseLength: "curto",
      autoGreeting: true,
      now: new Date("2026-12-15T18:00:00Z"), // 15:00 Brasília -> Boa tarde
    });

    expect(formatted).not.toContain("###");
    expect(formatted.length).toBeLessThanOrEqual(460);
    expect(formatted).not.toMatch(/\n{3,}/);
  });

  it("identifica gatilhos de portfólio sem falso positivo em recusas", () => {
    expect(matchesPortfolioTrigger("Pode me mandar o portfólio em PDF?", null)).toEqual({
      matched: true,
      matchedTrigger: "portfolio",
    });
    expect(matchesPortfolioTrigger("Me envia o catalogo por favor", "portfólio, catálogo")).toEqual({
      matched: true,
      matchedTrigger: "catálogo",
    });
    expect(matchesPortfolioTrigger("Não quero catálogo agora, obrigado", "portfólio, catálogo")).toEqual({
      matched: false,
      matchedTrigger: null,
    });
  });

  it("valida assinatura %PDF-, rejeita arquivos inválidos e isola PDFs por tenant em disco", async () => {
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), "megadesk-portfolio-test-"));
    const prevEnv = process.env.MEGADESK_PORTFOLIO_STORAGE_DIR;
    process.env.MEGADESK_PORTFOLIO_STORAGE_DIR = tempRoot;

    try {
      expect(() =>
        decodeAndValidatePortfolioPdf({
          fileName: "catalogo.exe",
          mimeType: "application/pdf",
          base64Data: Buffer.from("%PDF-1.4\n...").toString("base64"),
        })
      ).toThrow(/\.pdf/i);

      expect(() =>
        decodeAndValidatePortfolioPdf({
          fileName: "falso.pdf",
          mimeType: "application/pdf",
          base64Data: Buffer.from("<html>nao e pdf</html>").toString("base64"),
        })
      ).toThrow(/assinatura válida/i);

      const validBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", "ascii");
      const meta = await savePortfolioPdfToDisk("tenant-jc", {
        fileName: "Portfolio JC BoxTruss.pdf",
        mimeType: "application/pdf",
        base64Data: validBytes.toString("base64"),
      });

      const readOwn = await readPortfolioPdfFromDisk("tenant-jc", meta.id);
      const readOther = await readPortfolioPdfFromDisk("tenant-outro", meta.id);
      expect(readOwn?.equals(validBytes)).toBe(true);
      expect(readOther).toBeNull();

      await deletePortfolioPdfFromDisk("tenant-jc", meta.id);
      expect(await readPortfolioPdfFromDisk("tenant-jc", meta.id)).toBeNull();
    } finally {
      if (prevEnv === undefined) delete process.env.MEGADESK_PORTFOLIO_STORAGE_DIR;
      else process.env.MEGADESK_PORTFOLIO_STORAGE_DIR = prevEnv;
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("Motor cognitivo B2B — dados oficiais, saudação Brasília e envio de portfólio PDF", () => {
  let tempRoot: string;
  let prevStorageEnv: string | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    tempRoot = mkdtempSync(path.join(os.tmpdir(), "megadesk-b2b-engine-"));
    prevStorageEnv = process.env.MEGADESK_PORTFOLIO_STORAGE_DIR;
    process.env.MEGADESK_PORTFOLIO_STORAGE_DIR = tempRoot;
    mockCheckBotEligibility.mockResolvedValue({ eligible: true });
    mockDeliverBotMessage.mockResolvedValue(undefined);
    mockTransferToHuman.mockResolvedValue(undefined);
    mockGetClientGeminiToken.mockResolvedValue("AIza-valid-tenant-key");
  });

  afterEach(() => {
    if (prevStorageEnv === undefined) delete process.env.MEGADESK_PORTFOLIO_STORAGE_DIR;
    else process.env.MEGADESK_PORTFOLIO_STORAGE_DIR = prevStorageEnv;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it("injeta dados oficiais + horário Brasília no prompt e envia o PDF do portfólio em 1 única mensagem ao bater gatilho", async () => {
    const validPdf = Buffer.from("%PDF-1.4\n%JC Portfolio\n%%EOF", "ascii");
    const savedMeta = await savePortfolioPdfToDisk("tenant-jc", {
      fileName: "Portfolio-JC-BoxTruss.pdf",
      mimeType: "application/pdf",
      base64Data: validPdf.toString("base64"),
    });

    const mockPool = {
      execute: vi.fn(async (sql: string) => {
        if (/FROM megadesk_domain_conversations\s+c/i.test(sql)) {
          return [[{ origin: "prospeccao_b2b", crmClientId: "lead-1", phone: "5541999991111", company: "Eventos Sul", customerName: "Ana" }], []];
        }
        if (/FROM megadesk_crm_clients/i.test(sql)) {
          return [[{ crmClientId: "lead-1", companyName: "Eventos Sul", city: "Curitiba", state: "PR", tags: "prospeccao:eventos", origin: "prospeccao_b2b" }], []];
        }
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) {
          return [[{ leadId: "lead-1", companyName: "Eventos Sul", messageText: "Boa tarde! Vi a Eventos Sul..." }], []];
        }
        if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
          return [[{
            companyPresentation: "Somos a JC BoxTruss, especialistas em BoxTruss Q15 metálica.",
            outreachObjective: "Qualificar empresas de eventos.",
            toneAndRules: "Conversa natural e objetiva.",
            qualificationCriteria: "Pediu orçamento ou catálogo.",
            handoffMessage: "",
            conversationStyle: "natural_consultivo",
            responseLength: "curto",
            autoGreeting: 1,
            companyPhone: "(41) 9756-5985",
            companyEmail: "comercial@jcboxtruss.online",
            companyWebsite: "https://jcboxtruss.online",
            companySummary: "Locação com entrega e montagem em Curitiba e região.",
            portfolioTriggers: "portfolio, portfólio, catálogo, pdf",
            portfolioFilesJson: JSON.stringify([savedMeta]),
          }], []];
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) return [[], []];
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) return [[], []];
        return [[], []];
      }),
    };
    mockGetPool.mockReturnValue(mockPool);

    let capturedSystem = "";
    mockGenerateText.mockImplementation(async (opts: any) => {
      capturedSystem = String(opts.system || "");
      return {
        text: "Bom dia! Claro, estou te enviando nosso portfólio em PDF agora mesmo. Se quiser, já montamos um orçamento para o seu próximo evento.",
        usage: { inputTokens: 100, outputTokens: 30 },
        toolResults: [],
      };
    });

    const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
    const outcome = await processCognitiveBotMessage({
      tenantId: "tenant-jc",
      conversationId: "conv-b2b-pdf",
      phone: "5541999991111",
      text: "Oi, pode me enviar o portfólio em PDF?",
      customerName: "Ana",
      isB2bProspecting: true,
      now: new Date("2026-12-15T18:15:00Z"), // 15:15 Brasília -> Boa tarde
    });

    // Prompt contém horário de Brasília, dados oficiais e trava anti-placeholder
    expect(capturedSystem).toContain("15/12/2026 às 15:15");
    expect(capturedSystem).toContain('Saudação correta para agora: "Boa tarde"');
    expect(capturedSystem).toContain("(41) 9756-5985");
    expect(capturedSystem).toContain("comercial@jcboxtruss.online");
    expect(capturedSystem).toContain("https://jcboxtruss.online");
    expect(capturedSystem).toContain("USE APENAS ESTES — NUNCA INVENTE");
    expect(capturedSystem).not.toContain("Você é o assistente virtual");

    // Envia APENAS 1 mensagem (PDF com legenda curta e saudação corrigida para "Boa tarde!") — sem 2 mensagens seguidas
    expect(outcome.replied).toBe(true);
    expect(outcome.portfolioSent).toBe(true);
    expect(mockDeliverBotMessage).toHaveBeenCalledTimes(1);
    const call = mockDeliverBotMessage.mock.calls[0][0];
    expect(call.media.type).toBe("document");
    expect(call.media.fileName).toBe("Portfolio-JC-BoxTruss.pdf");
    expect(call.media.mimeType).toBe("application/pdf");
    expect(call.media.bytesBase64).toBe(validPdf.toString("base64"));
    expect(call.media.caption).toMatch(/^Boa tarde!/);
  });

  it("detecta auto-respostas de WhatsApp Business (Prints 3 e 5) e instrui o bot a NÃO inverter papéis", () => {
    const print3 =
      "Olá! É um prazer receber seu contato.\n\nPara prepararmos seu orçamento, poderia nos informar:\n\n• Tipo de evento\n• Data\n• Número de convidados\n\nRetornaremos assim que receber as informações.\n\n📍 Cariacica - ES | Curitiba Eventos";
    const print5 =
      "Seja bem-vindo(a) a *Top Line Eventos*! Agradecemos por sua mensagem.\n\nPara facilitar o orçamento, peço que nos envie as seguintes informações:\n*TIPO DE EVENTO (15 anos/ casamento / bodas)*\n*DATA*\n*LOCAL*\n\n*Horário de atendimento*:\n- Terça à Sexta - 10h ás 20h";

    expect(detectProspectAutoReply(print3).isAutoReply).toBe(true);
    expect(detectProspectAutoReply(print5).isAutoReply).toBe(true);
    expect(detectProspectAutoReply("Boa tarde, bem e vc? Podemos sim").isAutoReply).toBe(false);
    expect(detectProspectAutoReply("Qual é seu nome por gentileza?").isAutoReply).toBe(false);

    const prompt = buildB2bSystemInstruction({
      profile: {
        companyName: "JC BoxTruss",
        attendantName: "Marcelo",
        attendantRole: "Gerente Comercial",
        elevatorPitch: "Trabalhamos com locação de BoxTruss Q15 e Unifilas em Curitiba.",
        serviceRegion: "Curitiba e Região Metropolitana (PR)",
        whatWeDoNotDo: "Não organizamos eventos nem vendemos equipamentos.",
      },
      prospectName: "Top Line Eventos",
      prospectCityState: "Curitiba/PR",
      inboundText: print5,
      portfolioAlreadySentRecently: false,
      now: new Date("2026-12-16T17:34:00Z"),
    });

    expect(prompt).toContain("ALERTA CRÍTICO DESTE TURNO — AUTO-RESPOSTA DETECTADA");
    expect(prompt).toContain("NÃO finja ser cliente deles");
    expect(prompt).toContain("Marcelo, Gerente Comercial da JC BoxTruss");
    expect(prompt).toContain("TERMINANTEMENTE PROIBIDO dizer \"Meu nome é assistente virtual\"");
    expect(prompt).toContain("Curitiba e Região Metropolitana (PR)");
  });

  it("bloqueia reenvio duplicado de PDF no 'Obrigada!' (Prints 1 e 4) e libera somente se pedir reenvio explícito", async () => {
    expect(isSimpleAcknowledgement("Obrigada!")).toBe(true);
    expect(isExplicitPdfResendRequest("Obrigada!")).toBe(false);
    expect(isExplicitPdfResendRequest("Não abriu, pode reenviar o PDF?")).toBe(true);

    const validPdf = Buffer.from("%PDF-1.4\n%JC Portfolio\n%%EOF", "ascii");
    const savedMeta = await savePortfolioPdfToDisk("tenant-jc", {
      fileName: "Portfolio-JC-BoxTruss.pdf",
      mimeType: "application/pdf",
      base64Data: validPdf.toString("base64"),
    });

    const mockPool = {
      execute: vi.fn(async (sql: string) => {
        if (/FROM megadesk_domain_conversations\s+c/i.test(sql)) {
          return [[{ origin: "prospeccao_b2b", crmClientId: "lead-1", phone: "5541999991111", company: "Cerimonial Luz", customerName: "Maria" }], []];
        }
        if (/FROM megadesk_crm_clients/i.test(sql)) {
          return [[{ crmClientId: "lead-1", companyName: "Cerimonial Luz", city: "Curitiba", state: "PR", tags: "prospeccao:eventos", origin: "prospeccao_b2b" }], []];
        }
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) return [[], []];
        if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
          return [[{
            companyPresentation: "JC BoxTruss",
            outreachObjective: "Parcerias",
            toneAndRules: "Curto",
            qualificationCriteria: "Orçamento",
            portfolioFilesJson: JSON.stringify([savedMeta]),
          }], []];
        }
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) return [[], []];
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) {
          return [[{ sender: "bot", direction: "outbound", message_type: "document", messageType: "document", message: "Segue nosso portfólio!" }], []];
        }
        return [[], []];
      }),
    };
    mockGetPool.mockReturnValue(mockPool);

    let capturedTools: Record<string, any> = {};
    mockGenerateText.mockImplementation(async (opts: any) => {
      capturedTools = opts.tools || {};
      return {
        text: "Por nada! Fico à disposição sempre que precisarem.",
        usage: { inputTokens: 80, outputTokens: 15 },
        toolResults: [],
      };
    });

    const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
    const outcome = await processCognitiveBotMessage({
      tenantId: "tenant-jc",
      conversationId: "conv-b2b-thanks",
      phone: "5541999991111",
      text: "Obrigada!",
      customerName: "Maria",
      isB2bProspecting: true,
    });

    // Não expõe send_b2b_portfolio_pdf nem ferramentas receptivas (ERP/tickets)
    expect(capturedTools.send_b2b_portfolio_pdf).toBeUndefined();
    expect(capturedTools.get_erp_products).toBeUndefined();
    expect(capturedTools.get_open_tickets).toBeUndefined();
    expect(outcome.portfolioSent).toBe(false);
    expect(mockDeliverBotMessage).toHaveBeenCalledTimes(1);
    expect(mockDeliverBotMessage.mock.calls[0][0].media).toBeUndefined();
    expect(mockDeliverBotMessage.mock.calls[0][0].text).toContain("Por nada");
  });

  it("nunca envia ELEGANT_TRANSFER_MESSAGE em modo B2B quando ocorre falha técnica no Gemini (Print 2 — Grupo Samba Trio)", async () => {
    const mockPool = {
      execute: vi.fn(async (sql: string) => {
        if (/FROM megadesk_domain_conversations\s+c/i.test(sql)) {
          return [[{ origin: "prospeccao_b2b", crmClientId: "lead-samba", phone: "5541996913302", company: "Grupo Samba Trio", customerName: "Grupo Samba Trio" }], []];
        }
        if (/FROM megadesk_crm_clients/i.test(sql)) return [[], []];
        if (/FROM megadesk_crm_prospecting_queue/i.test(sql)) return [[], []];
        if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) return [[], []];
        if (/FROM megadesk_domain_bot_scripts/i.test(sql)) return [[], []];
        if (/FROM megadesk_domain_conversations_messages/i.test(sql)) return [[], []];
        return [[], []];
      }),
    };
    mockGetPool.mockReturnValue(mockPool);
    mockGenerateText.mockRejectedValueOnce(new Error("Gemini timeout"));

    const { processCognitiveBotMessage } = await import("../../bot/bot-gemini-engine");
    const outcome = await processCognitiveBotMessage({
      tenantId: "tenant-jc",
      conversationId: "conv-samba-err",
      phone: "5541996913302",
      text: "Podemos sim",
      customerName: "Grupo Samba Trio",
      isB2bProspecting: true,
    });

    expect(outcome.replied).toBe(false);
    expect(outcome.transferredToHuman).toBe(true);
    expect(mockTransferToHuman).toHaveBeenCalledTimes(1);
    // ZERO mensagem robótica "Compreendi perfeitamente o seu pedido!" enviada ao lead!
    expect(mockDeliverBotMessage).not.toHaveBeenCalled();
  });
});
