import { z } from "zod";

export const CAMPAIGN_OBJECTIVES = ["reactivation", "quote_rescue", "custom_segment"] as const;
export type CampaignObjective = (typeof CAMPAIGN_OBJECTIVES)[number];

export const CAMPAIGN_SOURCES = ["clients", "sales", "funnel", "tickets"] as const;
export type CampaignSource = (typeof CAMPAIGN_SOURCES)[number];

export const CAMPAIGN_PERIODS = [
  "all",
  "yesterday",
  "7d",
  "15_30d",
  "30d_plus",
  "60d_plus",
  "custom",
] as const;
export type CampaignPeriod = (typeof CAMPAIGN_PERIODS)[number];

export const CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "running",
  "paused",
  "completed",
  "cancelled",
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_RECIPIENT_STATUSES = [
  "pending",
  "sending",
  "sent",
  "failed",
  "replied",
  "skipped",
  "cancelled",
] as const;
export type CampaignRecipientStatus = (typeof CAMPAIGN_RECIPIENT_STATUSES)[number];

export const CAMPAIGN_SCHEDULE_MODES = ["now", "scheduled"] as const;
export type CampaignScheduleMode = (typeof CAMPAIGN_SCHEDULE_MODES)[number];

const hhmmSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Horário deve estar no formato HH:MM");

export const campaignFilterSchema = z.object({
  source: z.enum(CAMPAIGN_SOURCES).default("clients"),
  period: z.enum(CAMPAIGN_PERIODS).default("all"),
  customStart: z.string().trim().max(32).optional().nullable(),
  customEnd: z.string().trim().max(32).optional().nullable(),
  search: z.string().trim().max(120).optional().nullable(),
  stageId: z.coerce.number().int().positive().optional().nullable(),
  status: z.string().trim().max(40).optional().nullable(),
  productId: z.coerce.number().int().positive().optional().nullable(),
  cooldownDays: z.coerce.number().int().min(0).max(365).default(15),
  excludeOptOut: z.boolean().default(true),
  selectedPhones: z.array(z.string().trim().min(8).max(32)).max(2000).optional().nullable(),
  allowWeekends: z.boolean().optional(),
  ignoreBusinessWindow: z.boolean().optional(),
});

export type CampaignFilterInput = z.infer<typeof campaignFilterSchema>;

export const campaignPreviewRequestSchema = campaignFilterSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(15),
});

export type CampaignPreviewRequest = z.infer<typeof campaignPreviewRequestSchema>;

export const campaignUpsertSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome para a campanha").max(180),
  objective: z.enum(CAMPAIGN_OBJECTIVES).default("reactivation"),
  filter: campaignFilterSchema,
  messageTemplate: z.string().trim().min(5, "Escreva o texto da mensagem da campanha").max(4000),
  mediaUrl: z.string().trim().max(4_500_000).optional().nullable(),
  mediaMimeType: z.string().trim().max(100).optional().nullable(),
  mediaFileName: z.string().trim().max(255).optional().nullable(),
  scheduleMode: z.enum(CAMPAIGN_SCHEDULE_MODES).default("scheduled"),
  scheduledFor: z.string().trim().max(40).optional().nullable(),
  windowStart: hhmmSchema.default("08:30"),
  windowEnd: hhmmSchema.default("18:30"),
  allowSaturday: z.boolean().default(true),
  allowWeekends: z.boolean().optional(),
  ignoreBusinessWindow: z.boolean().optional(),
  minIntervalSeconds: z.coerce.number().int().min(20).max(600).default(45),
  maxIntervalSeconds: z.coerce.number().int().min(25).max(900).default(90),
  dailyLimit: z.coerce.number().int().min(1).max(300).default(100),
  launch: z.boolean().optional().default(false),
});

export type CampaignUpsertInput = z.infer<typeof campaignUpsertSchema>;

export interface CampaignAudienceContact {
  crmClientId: string | null;
  sourceRecordId: string;
  name: string;
  phone: string;
  phoneNormalized: string;
  source: CampaignSource;
  lastService: string;
  lastPurchaseDate: string | null;
  valueCents: number;
  stageOrStatus: string;
}

export interface CampaignPreviewResponse {
  summary: {
    totalMatched: number;
    validCount: number;
    excludedOptOut: number;
    excludedNoPhone: number;
    excludedCooldown: number;
    excludedDuplicate: number;
  };
  page: number;
  pageSize: number;
  totalPages: number;
  items: CampaignAudienceContact[];
}

export interface CampaignSummaryItem {
  id: number;
  publicId: string;
  clientId: string;
  name: string;
  objective: CampaignObjective;
  status: CampaignStatus;
  source: CampaignSource;
  filter: CampaignFilterInput;
  messageTemplate: string;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  mediaFileName: string | null;
  scheduleMode: CampaignScheduleMode;
  scheduledFor: string | null;
  windowStart: string;
  windowEnd: string;
  allowSaturday: boolean;
  allowWeekends: boolean;
  ignoreBusinessWindow: boolean;
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  dailyLimit: number;
  metrics: {
    totalRecipients: number;
    sent: number;
    failed: number;
    replied: number;
    skipped: number;
    pending: number;
  };
  createdBy: string | null;
  startedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignRecipientItem {
  id: number;
  crmClientId: string | null;
  contactName: string;
  phoneNormalized: string;
  lastServiceLabel: string | null;
  lastPurchaseDate: string | null;
  renderedMessage: string;
  status: CampaignRecipientStatus;
  scheduledFor: string | null;
  sentAt: string | null;
  repliedAt: string | null;
  lastError: string | null;
}

export interface CampaignDetailResponse extends CampaignSummaryItem {
  recipients: CampaignRecipientItem[];
}

export interface CampaignFilterOptionsResponse {
  stages: Array<{ id: number; name: string; color: string }>;
  products: Array<{ id: number; name: string; category: string | null }>;
  ticketStatuses: Array<{ value: string; label: string }>;
  saleStatuses: Array<{ value: string; label: string }>;
  clientStatuses: Array<{ value: string; label: string }>;
}

