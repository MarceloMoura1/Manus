import { z } from "zod";

export const websiteFilterValues = ["all", "with_website", "without_website"] as const;
export type WebsiteFilter = (typeof websiteFilterValues)[number];

export const prospectingSearchInputSchema = z.object({
  niche: z.string().trim().min(2, "Informe o nicho ou tipo de empresa.").max(160),
  extraTerms: z.array(z.string().trim().min(2).max(100)).max(6).optional().default([]),
  state: z.string().trim().max(2).optional().default(""),
  city: z.string().trim().max(120).optional().default(""),
  limit: z.number().int().min(1).max(200).default(40),
  maxCreditsPerSearch: z.number().int().min(1).max(60).optional(),
  websiteFilter: z.enum(websiteFilterValues).default("all"),
  onlyWithPhone: z.boolean().default(false),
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
  category: z.string().trim().max(160).optional().default(""),
  rating: z.number().nullable().optional(),
  userRatingCount: z.number().int().nullable().optional(),
  googleMapsUri: z.string().trim().max(500).optional().default(""),
});

export type ProspectingImportItem = z.infer<typeof prospectingImportItemSchema>;

export const prospectingImportInputSchema = z.object({
  niche: z.string().trim().min(1).max(160),
  items: z.array(prospectingImportItemSchema).min(1).max(200),
});

export type ProspectingImportInput = z.infer<typeof prospectingImportInputSchema>;

export const validateWhatsappInputSchema = z.object({
  phones: z.array(z.string().trim().min(8).max(40)).min(1).max(200),
  leadIds: z.array(z.string().trim().min(1).max(80)).max(200).optional(),
});

export type ValidateWhatsappInput = z.infer<typeof validateWhatsappInputSchema>;

export const enqueueOutreachInputSchema = z
  .object({
    leadIds: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
    messageTemplate: z
      .string()
      .trim()
      .min(5, "Informe a mensagem de abordagem (mínimo 5 caracteres).")
      .max(2000),
    minDelaySeconds: z.number().int().min(45).max(600).default(60),
    maxDelaySeconds: z.number().int().min(60).max(900).default(150),
    dailyLimit: z.number().int().min(1).max(100).default(40),
    allowSaturdayMorning: z.boolean().optional().default(false),
  })
  .refine((v) => v.maxDelaySeconds >= v.minDelaySeconds, {
    message: "O intervalo máximo deve ser maior ou igual ao mínimo.",
    path: ["maxDelaySeconds"],
  });

export type EnqueueOutreachInput = z.infer<typeof enqueueOutreachInputSchema>;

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
  matchedTerm: string;
  leadScore: number;
  whatsappStatus?: "unknown" | "active" | "inactive";
  whatsappJid?: string | null;
}

export type ProspectingPlaceItem = ProspectedPlaceView;

export interface ProspectingSearchMeta {
  creditsUsed: number;
  searchedTerms: string[];
  stopReason: ProspectingStopReason;
  uniqueFound: number;
}

export interface ProspectingSearchResult {
  configured: boolean;
  provider: "google_places" | "serper" | "none";
  configurationMessage?: string;
  query: string;
  items: ProspectedPlaceView[];
  total: number;
  meta?: ProspectingSearchMeta;
}

