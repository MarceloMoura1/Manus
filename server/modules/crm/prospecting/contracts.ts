import { z } from "zod";

export const websiteFilterValues = ["all", "with_website", "without_website"] as const;
export type WebsiteFilter = (typeof websiteFilterValues)[number];

export const conversationHistoryFilterValues = [
  "all",
  "without_history",
  "with_history",
] as const;
export type ConversationHistoryFilter =
  (typeof conversationHistoryFilterValues)[number];

export const prospectingSearchInputSchema = z.object({
  niche: z.string().trim().min(2, "Informe o nicho ou tipo de empresa.").max(160),
  extraTerms: z.array(z.string().trim().min(2).max(100)).max(6).optional().default([]),
  state: z.string().trim().max(2).optional().default(""),
  city: z.string().trim().max(120).optional().default(""),
  limit: z.number().int().min(1).max(200).default(40),
  maxCreditsPerSearch: z.number().int().min(1).max(60).optional(),
  websiteFilter: z.enum(websiteFilterValues).default("all"),
  onlyWithPhone: z.boolean().default(false),
  excludeWithConversationHistory: z.boolean().optional().default(false),
  conversationHistoryFilter: z
    .enum(conversationHistoryFilterValues)
    .optional()
    .default("all"),
});

export type ProspectingSearchInput = z.infer<typeof prospectingSearchInputSchema>;

export const suggestSynonymsInputSchema = z.object({
  niche: z.string().trim().min(2, "Informe um nicho para sugerir sinônimos.").max(160),
  city: z.string().trim().max(120).optional(),
});

export type SuggestSynonymsInput = z.infer<typeof suggestSynonymsInputSchema>;

export const prospectingImportItemSchema = z.object({
  placeId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(255),
  phone: z.string().trim().max(40).optional().default(""),
  website: z.string().trim().max(500).optional().default(""),
  address: z.string().trim().max(500).optional().default(""),
  city: z.string().trim().max(120).optional().default(""),
  state: z.string().trim().max(16).optional().default(""),
  category: z.string().trim().max(160).optional().default(""),
  rating: z.number().nullable().optional(),
  userRatingCount: z.number().int().nullable().optional(),
  googleMapsUri: z.string().trim().max(500).optional().default(""),
});

export type ProspectingImportItem = z.infer<typeof prospectingImportItemSchema>;

export const prospectingImportInputSchema = z.object({
  niche: z.string().trim().min(1).max(160),
  city: z.string().trim().max(120).optional().default(""),
  state: z.string().trim().max(16).optional().default(""),
  items: z.array(prospectingImportItemSchema).min(1).max(200),
});

export type ProspectingImportInput = z.infer<typeof prospectingImportInputSchema>;

export const validateWhatsappInputSchema = z.object({
  phones: z.array(z.string().trim().min(8).max(40)).min(1).max(200),
  leadIds: z.array(z.string().trim().min(1).max(80)).max(200).optional(),
  searchId: z.string().trim().min(1).max(80).optional(),
});

export type ValidateWhatsappInput = z.infer<typeof validateWhatsappInputSchema>;

export const cadenceModeValues = [
  "distribute_window",
  "moderate",
  "conservative",
] as const;
export type OutreachCadenceMode = (typeof cadenceModeValues)[number];

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export const enqueueOutreachInputSchema = z
  .object({
    leadIds: z.array(z.string().trim().min(1).max(80)).min(1).max(200),
    messageTemplate: z
      .string()
      .trim()
      .min(5, "Informe a mensagem de abordagem (mínimo 5 caracteres).")
      .max(2000),
    minDelaySeconds: z.number().int().min(45).max(3600).optional().default(60),
    maxDelaySeconds: z.number().int().min(60).max(7200).optional().default(150),
    dailyLimit: z.number().int().min(1).max(100).default(40),
    allowSaturdayMorning: z.boolean().optional().default(false),
    windowStart: z
      .string()
      .regex(HH_MM_REGEX, "Horário inicial inválido (use HH:mm).")
      .optional()
      .default("08:30"),
    windowEnd: z
      .string()
      .regex(HH_MM_REGEX, "Horário final inválido (use HH:mm).")
      .optional()
      .default("18:30"),
    cadenceMode: z.enum(cadenceModeValues).optional().default("distribute_window"),
    customMessagesByLeadId: z
      .record(
        z.string(),
        z.string().trim().min(5, "A mensagem personalizada deve ter ao menos 5 caracteres.").max(2000)
      )
      .optional()
      .default({}),
  })
  .refine((v) => v.maxDelaySeconds >= v.minDelaySeconds, {
    message: "O intervalo máximo deve ser maior ou igual ao mínimo.",
    path: ["maxDelaySeconds"],
  })
  .refine((v) => hhmmToMinutes(v.windowEnd) > hhmmToMinutes(v.windowStart), {
    message: "O horário final da janela deve ser maior que o horário inicial.",
    path: ["windowEnd"],
  });

export type EnqueueOutreachInput = z.infer<typeof enqueueOutreachInputSchema>;

export const getSavedSearchInputSchema = z
  .object({
    searchId: z.string().trim().min(1).max(80).optional(),
    conversationHistoryFilter: z
      .enum(conversationHistoryFilterValues)
      .optional()
      .default("all"),
  })
  .optional();

export const deleteSavedSearchInputSchema = z.object({
  searchId: z.string().trim().min(1).max(80),
});

export const prepareDirectOutreachInputSchema = z.object({
  niche: z.string().trim().min(1).max(160),
  city: z.string().trim().max(120).optional().default(""),
  state: z.string().trim().max(16).optional().default(""),
  searchId: z.string().trim().min(1).max(80).optional(),
  items: z.array(prospectingImportItemSchema).min(1).max(200),
});

export type PrepareDirectOutreachInput = z.infer<typeof prepareDirectOutreachInputSchema>;

export const conversationStyleValues = [
  "natural_consultivo",
  "direto_objetivo",
  "cordial_proximo",
] as const;
export type ProspectingConversationStyle = (typeof conversationStyleValues)[number];

export const responseLengthValues = [
  "curto",
  "equilibrado",
  "detalhado",
] as const;
export type ProspectingResponseLength = (typeof responseLengthValues)[number];

export interface ProspectingPortfolioFileView {
  id: string;
  fileName: string;
  mimeType: "application/pdf";
  byteSize: number;
  uploadedAt: string;
  downloadUrl: string;
}

export const prospectingUserIdentitySchema = z.object({
  userId: z.string().trim().min(1).max(120),
  displayName: z.string().trim().max(120).optional().default(""),
  roleTitle: z.string().trim().max(120).optional().default(""),
});

export type ProspectingUserIdentityInput = z.infer<typeof prospectingUserIdentitySchema>;

export interface ProspectingTeamMemberOption {
  userId: string;
  name: string;
  email: string;
  role: string;
}

export const prospectingAiProfileSchema = z.object({
  companyPresentation: z.string().trim().max(3000).default(""),
  outreachObjective: z.string().trim().max(2000).default(""),
  toneAndRules: z.string().trim().max(2000).default(""),
  qualificationCriteria: z.string().trim().max(2000).default(""),
  handoffMessage: z.string().trim().max(2000).optional().default(""),
  conversationStyle: z
    .enum(conversationStyleValues)
    .optional()
    .default("natural_consultivo"),
  responseLength: z.enum(responseLengthValues).optional().default("curto"),
  autoGreeting: z.boolean().optional().default(true),
  companyPhone: z.string().trim().max(40).optional().default(""),
  companyEmail: z
    .string()
    .trim()
    .max(191)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Informe um e-mail comercial válido.",
    })
    .optional()
    .default(""),
  companyWebsite: z.string().trim().max(500).optional().default(""),
  companySummary: z.string().trim().max(3000).optional().default(""),
  attendantName: z.string().trim().max(120).optional().default(""),
  attendantRole: z.string().trim().max(120).optional().default(""),
  elevatorPitch: z.string().trim().max(1500).optional().default(""),
  productsAndServices: z.string().trim().max(3000).optional().default(""),
  whatWeDoNotDo: z.string().trim().max(2000).optional().default(""),
  serviceRegion: z.string().trim().max(255).optional().default(""),
  faqAndObjections: z.string().trim().max(3000).optional().default(""),
  instagramOrSocial: z.string().trim().max(255).optional().default(""),
  portfolioTriggers: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .default("portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais"),
  userIdentities: z.array(prospectingUserIdentitySchema).max(200).optional().default([]),
});

export type ProspectingAiProfileInput = z.infer<typeof prospectingAiProfileSchema>;

export const simulateB2bReplyInputSchema = z.object({
  profileDraft: prospectingAiProfileSchema.partial().optional(),
  prospectName: z.string().trim().min(1).max(160).default("Empresa Exemplo Eventos"),
  prospectCityState: z.string().trim().max(120).optional().default("Curitiba/PR"),
  prospectNiche: z.string().trim().max(120).optional().default("Organizadores de Eventos"),
  initialOutreachMessage: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .default(
      "Boa tarde! Tudo bem? Vi sua empresa em Curitiba e gostaria de apresentar uma solução para ajudar na operação de eventos. Podemos conversar rapidamente?"
    ),
  history: z
    .array(
      z.object({
        role: z.enum(["prospect", "bot"]),
        text: z.string().trim().min(1).max(4000),
        sentPortfolioPdf: z.boolean().optional(),
      })
    )
    .max(20)
    .optional()
    .default([]),
  prospectMessage: z.string().trim().min(1, "Digite uma mensagem do lead para testar.").max(2000),
  simulatedHourBrasilia: z.number().int().min(0).max(23).optional(),
  simulatedUserId: z.string().trim().max(120).nullable().optional(),
});

export type SimulateB2bReplyInput = z.infer<typeof simulateB2bReplyInputSchema>;

export interface SimulateB2bReplyResult {
  replyText: string;
  actionTaken:
    | "continue_conversation"
    | "record_progress"
    | "send_portfolio_pdf"
    | "qualify_to_pipeline"
    | "dismiss_prospect";
  actionSummary: string;
  wouldSendPortfolioPdf: boolean;
  portfolioFileName: string | null;
  detectedAutoReply: boolean;
  blockedDuplicatePdf: boolean;
  brasiliaClockLabel: string;
  brasiliaGreeting: string;
  charCount: number;
  usedFallbackReason: string | null;
  resolvedSpeakerName?: string;
  resolvedSpeakerRole?: string;
}

export const uploadPortfolioPdfInputSchema = z.object({
  fileName: z.string().trim().min(5).max(255),
  mimeType: z.string().trim().max(100).default("application/pdf"),
  base64Data: z.string().min(10).max(15_000_000),
});

export const deletePortfolioPdfInputSchema = z.object({
  fileId: z.string().trim().min(10).max(80),
});

export interface ProspectingAiProfileView extends ProspectingAiProfileInput {
  clientId: string;
  currentUserId?: string | null;
  configured: boolean;
  updatedAt: string | null;
  portfolioFiles: ProspectingPortfolioFileView[];
  teamMembers?: ProspectingTeamMemberOption[];
}

export type ProspectingStopReason =
  | "completed"
  | "credit_cap_reached"
  | "monthly_quota_reached"
  | "exhausted";

export interface ProspectedPlaceView {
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
  alreadyInCrm: boolean;
  alreadyImported?: boolean;
  existingLeadId?: string | null;
  alreadyQueued?: boolean;
  queuedStatus?: string | null;
  hasConversationHistory?: boolean;
  lastConversationAt?: string | null;
  matchedTerm: string;
  leadScore: number;
  whatsappStatus?: "unknown" | "active" | "inactive";
  whatsappJid?: string | null;
}

export type ProspectingPlaceItem = ProspectedPlaceView;

export interface SavedProspectingSearchSummary {
  id: string;
  niche: string;
  searchedTerms: string[];
  city: string;
  state: string;
  resultsCount: number;
  creditsUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavedProspectingSearchDetail extends SavedProspectingSearchSummary {
  items: ProspectedPlaceView[];
}

export interface ProspectingSearchMeta {
  creditsUsed: number;
  searchedTerms: string[];
  expandedTerms?: string[];
  searchedRegions?: string[];
  stopReason: ProspectingStopReason;
  uniqueFound: number;
}

export interface ProspectingSearchResult {
  configured: boolean;
  provider: "google_places" | "serper" | "none";
  configurationMessage?: string;
  searchId?: string;
  query: string;
  items: ProspectedPlaceView[];
  total: number;
  meta?: ProspectingSearchMeta;
}

export const queueTabValues = [
  "scheduled",
  "sent",
  "completed",
  "failed",
  "all",
] as const;
export type ProspectingQueueTab = (typeof queueTabValues)[number];

export const listQueueInputSchema = z
  .object({
    tab: z.enum(queueTabValues).optional(),
    search: z.string().trim().max(120).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(25),
  })
  .optional();

export type ListQueueInput = z.infer<typeof listQueueInputSchema>;

export const queueItemIdInputSchema = z.object({
  queueId: z.string().trim().min(1).max(80),
});

export const updateQueueItemInputSchema = z.object({
  id: z.string().trim().min(1).max(80),
  scheduledFor: z.string().trim().min(1).max(64),
  message: z.string().trim().min(1, "A mensagem não pode ficar vazia.").max(4000).optional(),
});

export type UpdateQueueItemInput = z.infer<typeof updateQueueItemInputSchema>;

export const clearFinishedQueueInputSchema = z.object({
  scope: z.enum(["failed_and_cancelled", "all_finished"]),
});

export interface ProspectingQueueItemView {
  id: string;
  leadId: string;
  companyName: string;
  phone: string;
  messageText: string;
  status: string;
  effectiveStatus:
    | "pending"
    | "sent"
    | "replied"
    | "qualified"
    | "dismissed"
    | "failed"
    | "cancelled"
    | "skipped";
  scheduledFor: string;
  sentAt: string | null;
  repliedAt: string | null;
  windowStart: string;
  windowEnd: string;
  errorMessage: string | null;
  conversationId: string | null;
  opportunityId: string | null;
}

export interface ProspectingQueueCounts {
  scheduled: number;
  sent: number;
  completed: number;
  failed: number;
  all: number;
}

export interface ProspectingQueueListResult {
  items: ProspectingQueueItemView[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  activeTab: ProspectingQueueTab;
  counts: ProspectingQueueCounts;
}

