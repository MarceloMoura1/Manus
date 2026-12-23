import {
  type AnyMySqlColumn,
  type MySqlTableExtraConfigValue,
  mysqlTable,
  index,
  uniqueIndex,
  foreignKey,
  check,
  varchar,
  char,
  timestamp,
  int,
  mysqlEnum,
  text,
  longtext,
  date,
  bigint,
  tinyint,
  boolean,
  decimal,
  json,
} from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

export const evolutionFailedMessages = mysqlTable(
  "evolution_failed_messages",
  {
    failedMessageId: varchar("failed_message_id", { length: 255 })
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 255 }).notNull(),
    conversationId: varchar("conversation_id", { length: 255 }).notNull(),
    messageId: varchar("message_id", { length: 255 }),
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),
    messageText: text("message_text").notNull(),
    agentName: varchar("agent_name", { length: 255 }),
    status: mysqlEnum(["pending", "retrying", "sent", "failed_permanent"])
      .default("pending")
      .notNull(),
    retryCount: int("retry_count").default(0).notNull(),
    maxRetries: int("max_retries").default(3).notNull(),
    lastError: text("last_error"),
    errorCode: varchar("error_code", { length: 50 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
    nextRetryAt: timestamp("next_retry_at"),
    sentAt: timestamp("sent_at"),
  },
  table => [
    index("evolution_failed_messages_client_id_idx").on(table.clientId),
    index("evolution_failed_messages_status_idx").on(table.status),
    index("evolution_failed_messages_next_retry_idx").on(table.nextRetryAt),
    index("evolution_failed_messages_client_status_idx").on(
      table.clientId,
      table.status
    ),
  ]
);

export const evolutionQueueConfig = mysqlTable(
  "evolution_queue_config",
  {
    configId: varchar("config_id", { length: 255 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 255 }).notNull(),
    maxRetries: int("max_retries").default(3).notNull(),
    retryDelayMs: int("retry_delay_ms").default(1000).notNull(),
    backoffMultiplier: int("backoff_multiplier").default(2).notNull(),
    maxBackoffMs: int("max_backoff_ms").default(60000).notNull(),
    autoRetryEnabled: int("auto_retry_enabled").default(1).notNull(),
    cleanupAfterDaysSuccess: int("cleanup_after_days_success")
      .default(7)
      .notNull(),
    cleanupAfterDaysFailed: int("cleanup_after_days_failed")
      .default(30)
      .notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("evolution_queue_config_client_id_unique").on(table.clientId),
    index("evolution_queue_config_client_id_idx").on(table.clientId),
  ]
);

export const evolutionQueueMetrics = mysqlTable(
  "evolution_queue_metrics",
  {
    metricsId: varchar("metrics_id", { length: 255 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 255 }).notNull(),
    date: timestamp().notNull(),
    totalFailed: int("total_failed").default(0).notNull(),
    totalRetried: int("total_retried").default(0).notNull(),
    totalSucceeded: int("total_succeeded").default(0).notNull(),
    totalPermanentFailed: int("total_permanent_failed").default(0).notNull(),
    avgRetryCount: int("avg_retry_count").default(0).notNull(),
    avgResponseTimeMs: int("avg_response_time_ms").default(0).notNull(),
    successRate: int("success_rate").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("evolution_queue_metrics_client_id_idx").on(table.clientId),
    index("evolution_queue_metrics_date_idx").on(table.date),
    index("evolution_queue_metrics_client_date_idx").on(
      table.clientId,
      table.date
    ),
  ]
);

export const evolutionRetryHistory = mysqlTable(
  "evolution_retry_history",
  {
    retryHistoryId: varchar("retry_history_id", { length: 255 })
      .primaryKey()
      .notNull(),
    failedMessageId: varchar("failed_message_id", { length: 255 }).notNull(),
    clientId: varchar("client_id", { length: 255 }).notNull(),
    retryNumber: int("retry_number").notNull(),
    status: mysqlEnum(["success", "failed"]).default("failed").notNull(),
    error: text(),
    errorCode: varchar("error_code", { length: 50 }),
    attemptedAt: timestamp("attempted_at").defaultNow().notNull(),
    responseTime: int("response_time"),
  },
  table => [
    index("evolution_retry_history_failed_message_id_idx").on(
      table.failedMessageId
    ),
    index("evolution_retry_history_client_id_idx").on(table.clientId),
    index("evolution_retry_history_status_idx").on(table.status),
  ]
);

export const megadeskCompanySettings = mysqlTable(
  "megadesk_company_settings",
  {
    settingId: varchar("setting_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    companyName: varchar("company_name", { length: 255 }),
    logoUrl: text("logo_url"),
    email: varchar({ length: 255 }),
    phone: varchar({ length: 20 }),
    whatsapp: varchar({ length: 20 }),
    address: text(),
    businessHours: text("business_hours"),
    showContactAvatars: tinyint("show_contact_avatars").default(1).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [uniqueIndex("uq_client_settings").on(table.clientId)]
);

export const megadeskDomainAuditLogs = mysqlTable(
  "megadesk_domain_audit_logs",
  {
    auditId: varchar("audit_id", { length: 100 }).primaryKey().notNull(),
    platform: mysqlEnum(["MegaAdmin", "MegaDesk"]).notNull(),
    action: varchar({ length: 255 }).notNull(),
    clientId: varchar("client_id", { length: 80 }),
    success: tinyint().default(1),
    operationId: varchar("operation_id", { length: 36 }),
    operatorUserId: varchar("operator_user_id", { length: 80 }),
    operatorRole: varchar("operator_role", { length: 20 }),
    instanceName: varchar("instance_name", { length: 120 }),
    origin: varchar({ length: 80 }),
    eventPhase: mysqlEnum("event_phase", ["intent", "success", "failure"]),
    errorCode: varchar("error_code", { length: 80 }),
    sourceIp: varchar("source_ip", { length: 45 }),
    metadataJson: json("metadata_json"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mdal_client").on(table.clientId),
    index("idx_mdal_operation").on(table.operationId),
  ]
);

export const megadeskDomainBackups = mysqlTable(
  "megadesk_domain_backups",
  {
    backupId: varchar("backup_id", { length: 80 }).primaryKey().notNull(),
    // you can use { mode: 'date' }, if you want to have Date as type for this column
    backupDate: date("backup_date", { mode: "string" }).notNull(),
    backupTimestamp: timestamp("backup_timestamp", { mode: "string" })
      .defaultNow()
      .notNull(),
    clientsJson: longtext("clients_json").notNull(),
    conversationsJson: longtext("conversations_json").notNull(),
    ticketsJson: longtext("tickets_json").notNull(),
    botScriptsJson: longtext("bot_scripts_json").notNull(),
    operationalRecordsJson: longtext("operational_records_json").notNull(),
    auditLogsJson: longtext("audit_logs_json").notNull(),
    totalClients: int("total_clients").default(0).notNull(),
    totalConversations: int("total_conversations").default(0).notNull(),
    totalTickets: int("total_tickets").default(0).notNull(),
    status: mysqlEnum(["success", "failed", "partial"])
      .default("success")
      .notNull(),
    errorMessage: text("error_message"),
    retentionDays: int("retention_days").default(30).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mdb_date").on(table.backupDate),
    index("idx_mdb_timestamp").on(table.backupTimestamp),
  ]
);

export const megadeskDomainBotScripts = mysqlTable(
  "megadesk_domain_bot_scripts",
  {
    scriptId: varchar("script_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 180 }).notNull(),
    description: text().notNull(),
    systemPrompt: text("system_prompt").notNull(),
    initialMessage: text("initial_message").notNull(),
    active: tinyint().default(0).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [index("idx_mdbs_client").on(table.clientId)]
);

export const megadeskDomainChamadoSequence = mysqlTable(
  "megadesk_domain_chamado_sequence",
  {
    clientId: varchar({ length: 80 }).primaryKey().notNull(),
    nextChamadoNumber: int().default(1).notNull(),
    createdAt: timestamp({ mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp({ mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  }
);

export const megadeskDomainChamados = mysqlTable(
  "megadesk_domain_chamados",
  {
    chamadoId: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar({ length: 80 }).notNull(),
    chamadoNumber: int().notNull(),
    customerId: varchar({ length: 80 }),
    customerName: varchar({ length: 255 }),
    customerPhone: varchar("customer_phone", { length: 40 }),
    customerEmail: varchar("customer_email", { length: 255 }),
    customerCNPJ: varchar("customer_cnpj", { length: 20 }),
    company: varchar({ length: 255 }),
    title: varchar({ length: 255 }),
    observations: text(),
    status: mysqlEnum(["open", "in_progress", "waiting", "closed"]).default(
      "open"
    ),
    priority: mysqlEnum(["baixa", "media", "alta", "critica"]).default("media"),
    ticketMode: varchar("ticket_mode", { length: 24 }).default("standard").notNull(),
    assignedTo: varchar({ length: 80 }),
    // Snapshot de exibição do responsável. A identidade canônica fica no ID
    // para que escopos e permissões nunca dependam do nome apresentado.
    assignedToUserId: varchar("assigned_to_user_id", { length: 80 }),
    createdAt: timestamp({ mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp({ mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdc_client").on(table.clientId),
    index("idx_mdc_status").on(table.status),
    index("idx_mdc_client_mode").on(table.clientId, table.ticketMode),
    index("idx_mdc_client_assigned_user").on(table.clientId, table.assignedToUserId),
    uniqueIndex("uq_chamado_number").on(table.clientId, table.chamadoNumber),
    // Although chamadoId is globally unique, this composite key is the parent
    // constraint for tenant-scoped child FKs. It prevents a child row from
    // pairing a valid ticket ID with a different tenant.
    uniqueIndex("uq_mdc_client_chamado").on(table.clientId, table.chamadoId),
  ]
);

export const megadeskDomainChamadoActivities = mysqlTable(
  "megadesk_domain_chamado_activities",
  {
    activityId: varchar("activity_id", { length: 80 }).primaryKey().notNull(),
    chamadoId: varchar("chamado_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    description: text().notNull(),
    attendant: varchar({ length: 180 }).notNull(),
    // Canonical operational identity for new events. Nullable preserves legacy
    // timeline rows whose author cannot be reconstructed safely.
    actorUserId: varchar("actor_user_id", { length: 80 }),
    actionType: mysqlEnum("action_type", [
      "register",
      "edit",
      "close",
      "forward",
      "note",
      "attachment",
      "ticket_created",
      "manual_activity",
      "status_changed",
      "collaborator_added",
      "collaborator_removed",
      "ticket_edited",
      "ticket_forwarded",
      "attachment_added",
      "attachment_removed",
    ])
      .default("note")
      .notNull(),
    // The rendered sentence is a safe snapshot; this payload is the source of
    // truth for structured events and remains null for legacy entries.
    metadataJson: json("metadata_json"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdca_chamado").on(table.chamadoId),
    index("idx_mdca_client").on(table.clientId),
    index("idx_mdca_client_chamado_created").on(
      table.clientId,
      table.chamadoId,
      table.createdAt,
      table.activityId
    ),
    foreignKey({
      name: "fk_mdca_tenant_chamado",
      columns: [table.clientId, table.chamadoId],
      foreignColumns: [
        megadeskDomainChamados.clientId as AnyMySqlColumn,
        megadeskDomainChamados.chamadoId as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const megadeskDomainChamadoCollaborators = mysqlTable(
  "megadesk_domain_chamado_collaborators",
  {
    collaboratorId: varchar("collaborator_id", { length: 80 })
      .primaryKey()
      .notNull(),
    chamadoId: varchar("chamado_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    userName: varchar("user_name", { length: 180 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mdcc_chamado").on(table.chamadoId),
    index("idx_mdcc_client").on(table.clientId),
  ]
);

export const megadeskDomainClientUsers = mysqlTable(
  "megadesk_domain_client_users",
  {
    userId: varchar("user_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 180 }).notNull(),
    email: varchar({ length: 255 }).notNull(),
    role: mysqlEnum(["admin", "manager", "agent", "viewer"])
      .default("viewer")
      .notNull(),
    status: mysqlEnum(["active", "blocked"]).default("blocked").notNull(),
    permissionsJson: longtext("permissions_json").notNull(),
    passwordHash: varchar("password_hash", { length: 255 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdu_client").on(table.clientId),
    uniqueIndex("uq_mdu_client_email").on(table.clientId, table.email),
  ]
);

export const megadeskDomainClients = mysqlTable(
  "megadesk_domain_clients",
  {
    clientId: varchar("client_id", { length: 80 }).primaryKey().notNull(),
    internalId: varchar("internal_id", { length: 80 }).notNull(),
    tenantDatabaseName: varchar("tenant_database_name", {
      length: 120,
    }).notNull(),
    company: varchar({ length: 255 }).notNull(),
    contact: varchar({ length: 180 }).notNull(),
    email: varchar({ length: 255 }),
    phone: varchar({ length: 40 }).notNull(),
    cnpj: varchar({ length: 20 }),
    plan: varchar({ length: 120 }).notNull(),
    maxUsers: int("max_users").default(5).notNull(),
    status: mysqlEnum(["provisioning", "active", "setup", "failed", "paused"])
      .default("provisioning")
      .notNull(),
    statusType: mysqlEnum("status_type", ["active", "test"])
      .default("test")
      .notNull(),
    accessReleased: tinyint("access_released").default(0).notNull(),
    apiToken: varchar("api_token", { length: 255 }).notNull(),
    modulesJson: longtext("modules_json").notNull(),
    integrationsJson: longtext("integrations_json").notNull(),
    nicheProfile: varchar("niche_profile", { length: 32 }).default("personalizado").notNull(),
    enabledModules: json("enabled_modules").$type<string[]>(),
    aiMonthlyTokenLimit: int("ai_monthly_token_limit").default(1000000).notNull(),
    aiCycleRenewalDate: timestamp("ai_cycle_renewal_date", { mode: "string" }),
    monthlyProspectingLimit: int("monthly_prospecting_limit").default(100).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("tenant_database_name").on(table.tenantDatabaseName),
    uniqueIndex("uq_mdc_company_email").on(table.email),
    uniqueIndex("uq_mdc_company_document").on(table.cnpj),
  ]
);

export const megadeskDomainConversations = mysqlTable(
  "megadesk_domain_conversations",
  {
    conversationId: varchar("conversation_id", { length: 80 })
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    publicCode: varchar("public_code", { length: 24 }),
    contactId: varchar("contact_id", { length: 80 }),
    origin: varchar("origin", { length: 64 }),
    channel: varchar({ length: 40 }),
    provider: varchar({ length: 40 }),
    integrationId: varchar("integration_id", { length: 120 }),
    activeKey: varchar("active_key", { length: 255 }),
    customerName: varchar("customer_name", { length: 180 }).notNull(),
    phone: varchar({ length: 40 }).notNull(),
    company: varchar({ length: 255 }).notNull(),
    status: mysqlEnum(["open", "bot", "closed"]).default("open").notNull(),
    lastMessage: text("last_message").notNull(),
    lastMessageFrom: mysqlEnum("last_message_from", [
      "customer",
      "agent",
      "bot",
    ]),
    timeLabel: varchar("time_label", { length: 80 }).notNull(),
    messagesJson: longtext("messages_json").notNull(),
    unreadCount: int("unread_count").default(0),
    iaActive: tinyint("ia_active").default(0),
    assignedUserId: varchar("assigned_user_id", { length: 80 }),
    assignedUserName: varchar("assigned_user_name", { length: 180 }),
    openedAt: timestamp("opened_at", { mode: "string" }),
    closedAt: timestamp("closed_at", { mode: "string" }),
    closedByUserId: varchar("closed_by_user_id", { length: 80 }),
    reopenedAt: timestamp("reopened_at", { mode: "string" }),
    reopenedByUserId: varchar("reopened_by_user_id", { length: 80 }),
    botSuspendedAt: timestamp("bot_suspended_at", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdc_client").on(table.clientId),
    index("idx_mdc_status").on(table.status),
    uniqueIndex("uq_mdc_public_code").on(table.publicCode),
    uniqueIndex("uq_mdc_active_key").on(table.activeKey),
    index("idx_mdc_tenant_contact").on(table.clientId, table.contactId),
    index("idx_mdc_tenant_activity").on(
      table.clientId,
      table.status,
      table.updatedAt
    ),
  ]
);

export const megadeskConversationContacts = mysqlTable(
  "megadesk_conversation_contacts",
  {
    contactId: varchar("contact_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    displayName: varchar("display_name", { length: 180 }).notNull(),
    companyText: varchar("company_text", { length: 255 }),
    canonicalPhone: varchar("canonical_phone", { length: 40 }),
    channel: varchar({ length: 40 }).notNull(),
    provider: varchar({ length: 40 }).notNull(),
    externalIdentity: varchar("external_identity", { length: 180 }).notNull(),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    avatarUrl: text("avatar_url"),
    avatarFetchedAt: timestamp("avatar_fetched_at", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcc_identity").on(
      table.clientId,
      table.channel,
      table.provider,
      table.externalIdentity
    ),
    index("idx_mcc_tenant_phone").on(table.clientId, table.canonicalPhone),
    index("idx_mcc_tenant_crm").on(table.clientId, table.crmClientId),
  ]
);

export const megadeskConversationEvents = mysqlTable(
  "megadesk_conversation_events",
  {
    eventId: varchar("event_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    conversationId: varchar("conversation_id", { length: 80 }).notNull(),
    eventType: varchar("event_type", { length: 40 }).notNull(),
    operatorUserId: varchar("operator_user_id", { length: 80 }),
    anchorMessageId: varchar("anchor_message_id", { length: 100 }),
    timelineAnchorKind: mysqlEnum("timeline_anchor_kind", [
      "message",
      "before_first",
    ]),
    metadataJson: text("metadata_json").default("{}").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mce_tenant_conversation").on(
      table.clientId,
      table.conversationId,
      table.createdAt
    ),
    index("idx_mce_tenant_conversation_anchor").on(
      table.clientId,
      table.conversationId,
      table.anchorMessageId
    ),
  ]
);

export const megadeskConversationTickets = mysqlTable(
  "megadesk_conversation_tickets",
  {
    linkId: varchar("link_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    conversationId: varchar("conversation_id", { length: 80 }).notNull(),
    chamadoId: varchar("chamado_id", { length: 80 }).notNull(),
    contactId: varchar("contact_id", { length: 80 }),
    linkedByUserId: varchar("linked_by_user_id", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mct_tenant_link").on(
      table.clientId,
      table.conversationId,
      table.chamadoId
    ),
    index("idx_mct_tenant_chamado").on(table.clientId, table.chamadoId),
  ]
);

export const megadeskDomainCustomers = mysqlTable(
  "megadesk_domain_customers",
  {
    customerId: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar({ length: 80 }).notNull(),
    name: varchar({ length: 255 }).notNull(),
    phone: varchar({ length: 20 }),
    email: varchar({ length: 255 }),
    company: varchar({ length: 255 }),
    createdAt: timestamp({ mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp({ mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdc_client").on(table.clientId),
    index("idx_mdc_phone").on(table.phone),
    uniqueIndex("uq_mdc_tenant_phone").on(table.clientId, table.phone),
    uniqueIndex("uq_mdc_tenant_email").on(table.clientId, table.email),
  ]
);

export const megadeskDomainMetrics = mysqlTable(
  "megadesk_domain_metrics",
  {
    metricId: bigint("metric_id", { mode: "number" })
      .autoincrement()
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    metricType: varchar("metric_type", { length: 80 }).notNull(),
    amount: int().default(1).notNull(),
    source: varchar({ length: 80 }).default("system").notNull(),
    metadataJson: longtext("metadata_json").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [index("idx_mdm_client").on(table.clientId)]
);

export const megadeskDomainOperationalRecords = mysqlTable(
  "megadesk_domain_operational_records",
  {
    recordId: varchar("record_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    tenantDatabaseName: varchar("tenant_database_name", {
      length: 120,
    }).notNull(),
    recordType: mysqlEnum("record_type", [
      "conversation",
      "ticket",
      "tracking",
      "erp",
    ]).notNull(),
    ownerPhone: varchar("owner_phone", { length: 40 }).notNull(),
    title: varchar({ length: 255 }).notNull(),
    status: varchar({ length: 80 }).notNull(),
    payloadJson: longtext("payload_json").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mdor_client").on(table.clientId),
    index("idx_mdor_tenant").on(table.tenantDatabaseName),
  ]
);

export const megadeskDomainTickets = mysqlTable(
  "megadesk_domain_tickets",
  {
    ticketId: varchar("ticket_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    company: varchar({ length: 255 }).notNull(),
    customer: varchar({ length: 180 }).notNull(),
    problem: varchar({ length: 255 }).notNull(),
    category: varchar({ length: 120 }).notNull(),
    status: mysqlEnum(["open", "in_progress", "waiting", "closed"])
      .default("open")
      .notNull(),
    createdLabel: varchar("created_label", { length: 80 }).notNull(),
    description: text().notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [index("idx_mdt_client").on(table.clientId)]
);

export const megadeskWhatsappConfig = mysqlTable(
  "megadesk_whatsapp_config",
  {
    configId: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar({ length: 80 }).notNull(),
    phoneNumberId: varchar({ length: 255 }),
    businessAccountId: varchar({ length: 255 }),
    accessToken: varchar({ length: 500 }),
    webhookVerifyToken: varchar({ length: 255 }),
    phoneNumber: varchar({ length: 20 }),
    webhookUrl: varchar({ length: 500 }),
    connectionStatus: tinyint().default(0),
    createdAt: timestamp({ mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp({ mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [uniqueIndex("uq_client_whatsapp").on(table.clientId)]
);

export const users = mysqlTable(
  "users",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    openId: varchar("open_id", { length: 255 }).notNull(),
    name: varchar({ length: 255 }).default("Usuário MegaDesk").notNull(),
    email: varchar({ length: 255 }),
    loginMethod: varchar("login_method", { length: 64 }),
    role: mysqlEnum(["admin", "user"]).default("user").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
    lastSignedIn: timestamp("last_signed_in", { mode: "string" }),
  },
  table => [
    uniqueIndex("users_open_id_unique").on(table.openId),
    index("users_email").on(table.email),
  ]
);

export const waAccounts = mysqlTable(
  "wa_accounts",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    displayName: varchar("display_name", { length: 180 }).default("").notNull(),
    phoneNumberId: varchar("phone_number_id", { length: 80 }).notNull(),
    businessAccountId: varchar("business_account_id", { length: 80 }).notNull(),
    accessToken: text("access_token").notNull(),
    webhookVerifyToken: varchar("webhook_verify_token", {
      length: 120,
    }).notNull(),
    status: mysqlEnum(["active", "inactive", "error"])
      .default("inactive")
      .notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_wa_accounts_client").on(table.clientId),
    index("idx_wa_accounts_phone").on(table.phoneNumberId),
  ]
);

export const megadeskOperationalSessions = mysqlTable(
  "megadesk_operational_sessions",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    sessionVersion: int("session_version").default(1).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { mode: "string" }).notNull(),
    lastUsedAt: timestamp("last_used_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { mode: "string" }),
  },
  table => [
    uniqueIndex("uq_mos_token_hash").on(table.tokenHash),
    index("idx_mos_user").on(table.userId),
    index("idx_mos_client").on(table.clientId),
    index("idx_mos_expires").on(table.expiresAt),
  ]
);

export const megadeskTenantProvisioningRequests = mysqlTable(
  "megadesk_tenant_provisioning_requests",
  {
    idempotencyKey: varchar("idempotency_key", { length: 120 })
      .primaryKey()
      .notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [index("idx_mtpr_client").on(table.clientId)]
);

export const megadeskTicketStatuses = mysqlTable(
  "megadesk_ticket_statuses",
  {
    statusId: varchar("status_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    color: varchar({ length: 7 }).default("#3b82f6").notNull(),
    order: int().default(0).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mts_client").on(table.clientId),
    uniqueIndex("uq_mts_client_name").on(table.clientId, table.name),
  ]
);

export const megadeskCrmTimeline = mysqlTable(
  "megadesk_crm_timeline",
  {
    timelineId: varchar("timeline_id", { length: 80 }).primaryKey().notNull(),
    crmClientId: varchar("crm_client_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    entryType: varchar("entry_type", { length: 80 }).notNull(),
    description: text().notNull(),
    author: varchar({ length: 180 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mct_tenant_client").on(table.clientId, table.crmClientId),
  ]
);

export const megadeskConversationMessages = mysqlTable(
  "megadesk_domain_conversations_messages",
  {
    messageId: varchar("message_id", { length: 100 }).primaryKey().notNull(),
    conversationId: varchar("conversation_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }),
    externalMessageId: varchar("external_message_id", { length: 180 }),
    provider: varchar({ length: 40 }),
    integrationId: varchar("integration_id", { length: 120 }),
    clientAttemptId: varchar("client_attempt_id", { length: 80 }),
    replyToMessageId: varchar("reply_to_message_id", { length: 100 }),
    providerMessageReference: longtext("provider_message_reference"),
    direction: mysqlEnum(["inbound", "outbound", "system"]),
    messageType: varchar("message_type", { length: 40 }),
    senderUserId: varchar("sender_user_id", { length: 80 }),
    senderNameSnapshot: varchar("sender_name_snapshot", { length: 180 }),
    mediaReference: longtext("media_reference"),
    sender: varchar({ length: 180 }).notNull(),
    message: text().notNull(),
    timestamp: timestamp({ mode: "string" }).defaultNow().notNull(),
    status: varchar({ length: 40 }).notNull(),
    editedAt: timestamp("edited_at", { mode: "string" }),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdcm_conversation").on(table.conversationId),
    index("idx_mdcm_tenant_conversation").on(
      table.clientId,
      table.conversationId,
      table.timestamp
    ),
    uniqueIndex("uq_mdcm_external").on(
      table.clientId,
      table.provider,
      table.integrationId,
      table.externalMessageId
    ),
    uniqueIndex("uq_mdcm_client_attempt").on(
      table.clientId,
      table.clientAttemptId
    ),
  ]
);

export const megadeskConversationPendingReceipts = mysqlTable(
  "megadesk_conversation_pending_receipts",
  {
    receiptId: char("receipt_id", { length: 36 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    provider: varchar({ length: 40 }).notNull(),
    integrationId: varchar("integration_id", { length: 120 }).notNull(),
    externalMessageId: varchar("external_message_id", { length: 180 }).notNull(),
    status: varchar({ length: 40 }).notNull(),
    statusRank: int("status_rank").notNull(),
    providerEventAt: timestamp("provider_event_at", { mode: "date" }),
    receivedAt: timestamp("received_at", { mode: "date" }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    replayState: mysqlEnum("replay_state", ["pending", "replayed"])
      .default("pending")
      .notNull(),
    messageId: varchar("message_id", { length: 100 }),
    replayedAt: timestamp("replayed_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mdpr_external_scope").on(
      table.clientId,
      table.provider,
      table.integrationId,
      table.externalMessageId
    ),
    index("idx_mdpr_expiry").on(table.expiresAt, table.replayState),
    index("idx_mdpr_tenant_state").on(table.clientId, table.replayState, table.updatedAt),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId],
      name: "fk_mdpr_client",
    }).onDelete("restrict").onUpdate("restrict"),
  ]
);

export const megadeskEvolutionSessions = mysqlTable(
  "megadesk_evolution_sessions",
  {
    clientId: varchar("client_id", { length: 80 }).primaryKey().notNull(),
    instanceName: varchar("instance_name", { length: 120 }).notNull(),
    status: mysqlEnum(["disconnected", "connecting", "connected"])
      .default("disconnected")
      .notNull(),
    phoneNumber: varchar("phone_number", { length: 30 }),
    connectedAt: timestamp("connected_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [uniqueIndex("uq_evo_instance").on(table.instanceName)]
);

export const megadeskIaConversationHistory = mysqlTable(
  "megadesk_domain_ia_conversation_history",
  {
    historyId: varchar("history_id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    messagesJson: text("messages_json").notNull(),
    contextJson: text("context_json").default("{}").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mdich_client").on(table.clientId),
    index("idx_mdich_user").on(table.userId),
    uniqueIndex("uq_mdich_user_client").on(table.userId, table.clientId),
  ]
);

export const megadeskIaConversations = mysqlTable(
  "megadesk_domain_ia_conversations",
  {
    conversationId: varchar("conversation_id", { length: 80 })
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    userMessage: text("user_message").notNull(),
    iaResponse: text("ia_response").notNull(),
    tokensUsed: int("tokens_used").default(0).notNull(),
    tipo: mysqlEnum(["consulta", "relatorio", "acao", "analise"])
      .default("consulta")
      .notNull(),
    status: mysqlEnum(["sucesso", "erro", "pendente"])
      .default("sucesso")
      .notNull(),
    errorMessage: text("error_message"),
    metadataJson: text("metadata_json").default("{}").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_mdic_client").on(table.clientId),
    index("idx_mdic_user").on(table.userId),
    index("idx_mdic_created_at").on(table.createdAt),
  ]
);

export const megadeskIaTokenUsage = mysqlTable(
  "megadesk_ia_token_usage",
  {
    id: varchar({ length: 100 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userEmail: varchar("user_email", { length: 255 }).notNull(),
    conversationId: varchar("conversation_id", { length: 100 }).notNull(),
    promptTokens: int("prompt_tokens").default(0).notNull(),
    completionTokens: int("completion_tokens").default(0).notNull(),
    totalTokens: int("total_tokens").default(0).notNull(),
    model: varchar({ length: 120 }).notNull(),
    functionCallsCount: int("function_calls_count").default(0).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  table => [
    index("idx_mitu_client_created").on(table.clientId, table.createdAt),
    index("idx_mitu_client_user").on(table.clientId, table.userEmail),
  ]
);

export const waConversations = mysqlTable(
  "wa_conversations",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    accountId: varchar("account_id", { length: 80 }).notNull(),
    customerName: varchar("customer_name", { length: 180 })
      .default("")
      .notNull(),
    customerPhone: varchar("customer_phone", { length: 40 }).notNull(),
    lastMessage: text("last_message").default("").notNull(),
    lastMessageAt: timestamp("last_message_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    unreadCount: int("unread_count").default(0).notNull(),
    status: mysqlEnum(["open", "pending", "closed"]).default("open").notNull(),
    assignedUserId: varchar("assigned_user_id", { length: 80 }),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    metadataJson: text("metadata_json").default("{}").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_wa_conv_client").on(table.clientId),
    index("idx_wa_conv_account").on(table.accountId),
    index("idx_wa_conv_phone").on(table.customerPhone),
    index("idx_wa_conv_status").on(table.status),
    index("idx_wa_conv_last_msg").on(table.lastMessageAt),
  ]
);

export const waMessages = mysqlTable(
  "wa_messages",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    conversationId: varchar("conversation_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    waMessageId: varchar("wa_message_id", { length: 120 }),
    senderType: mysqlEnum(["customer", "agent", "bot"]).notNull(),
    messageType: mysqlEnum([
      "text",
      "image",
      "audio",
      "video",
      "document",
      "template",
      "sticker",
      "location",
      "reaction",
    ])
      .default("text")
      .notNull(),
    content: text().default("").notNull(),
    mediaUrl: text("media_url"),
    mediaId: varchar("media_id", { length: 120 }),
    caption: text(),
    status: mysqlEnum(["pending", "sent", "delivered", "read", "failed"])
      .default("pending")
      .notNull(),
    errorMessage: text("error_message"),
    metadataJson: text("metadata_json").default("{}").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_wa_msg_conv").on(table.conversationId),
    index("idx_wa_msg_client").on(table.clientId),
    index("idx_wa_msg_wa_id").on(table.waMessageId),
    index("idx_wa_msg_created").on(table.createdAt),
    uniqueIndex("uq_wa_msg_client_external").on(
      table.clientId,
      table.waMessageId
    ),
  ]
);

export const megadeskNotifications = mysqlTable(
  "megadesk_notifications",
  {
    notificationId: varchar("notification_id", { length: 80 })
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    title: varchar({ length: 255 }).notNull(),
    message: text().notNull(),
    type: mysqlEnum(["info", "success", "warning", "error", "system"])
      .default("info")
      .notNull(),
    isRead: boolean("is_read").default(false).notNull(),
    actionUrl: varchar("action_url", { length: 500 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    readAt: timestamp("read_at", { mode: "string" }),
  },
  table => [
    index("idx_mn_client").on(table.clientId),
    index("idx_mn_user").on(table.userId),
    index("idx_mn_client_user").on(table.clientId, table.userId),
    index("idx_mn_is_read").on(table.isRead),
    index("idx_mn_created_at").on(table.createdAt),
  ]
);

export const adminCredentials = mysqlTable(
  "admin_credentials",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    email: varchar({ length: 255 }).notNull(),
    name: varchar({ length: 255 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_admin_client").on(table.clientId),
    index("idx_admin_email").on(table.email),
    uniqueIndex("uq_admin_client_email").on(table.clientId, table.email),
  ]
);

// ─── Tabelas adicionais (Chamados, CRM) ──────────────────────────────────────

export const megadeskDomainChamadoAttachments = mysqlTable(
  "megadesk_domain_chamado_attachments",
  {
    attachmentId: varchar("attachment_id", { length: 80 })
      .primaryKey()
      .notNull(),
    chamadoId: varchar("chamado_id", { length: 80 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    // fileUrl remains readable for legacy rows only. New uploads persist an
    // opaque, server-generated storage key and are served through an
    // authenticated route.
    fileUrl: text("file_url"),
    storageKey: varchar("storage_key", { length: 255 }),
    fileSize: int("file_size"),
    mimeType: varchar("mime_type", { length: 100 }),
    uploadedBy: varchar("uploaded_by", { length: 180 }).notNull(),
    uploadedByUserId: varchar("uploaded_by_user_id", { length: 80 }),
    sha256: char({ length: 64 }),
    clientAttemptId: varchar("client_attempt_id", { length: 36 }),
    state: mysqlEnum("attachment_state", [
      "legacy",
      "staged",
      "active",
      "pending_delete",
      "deleted",
    ])
      .default("legacy")
      .notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    pendingDeleteAt: timestamp("pending_delete_at", { mode: "string" }),
    // Null marks rows that predate the guarded physical-cleanup lifecycle.
    // Any collector must exclude null markers.
    physicalCleanupEligibleAt: timestamp("physical_cleanup_eligible_at", { mode: "string" }),
    // Written only by a reservation created after migration 0033. Existing
    // rows remain null and can never acquire this provenance by reconciliation.
    cleanupLifecycleVersion: tinyint("cleanup_lifecycle_version"),
  },
  table => [
    index("idx_mdca_att_chamado").on(table.chamadoId),
    index("idx_mdca_att_client").on(table.clientId),
    index("idx_mdca_att_client_chamado_created").on(
      table.clientId,
      table.chamadoId,
      table.createdAt,
      table.attachmentId
    ),
    uniqueIndex("uq_mdca_att_storage_key").on(table.storageKey),
    uniqueIndex("uq_mdca_att_client_attempt").on(
      table.clientId,
      table.clientAttemptId
    ),
    index("idx_mdca_att_state_created").on(table.state, table.createdAt),
    index("idx_mdca_att_physical_cleanup").on(
      table.state,
      table.cleanupLifecycleVersion,
      table.physicalCleanupEligibleAt
    ),
    foreignKey({
      name: "fk_mdca_att_tenant_chamado",
      columns: [table.clientId, table.chamadoId],
      foreignColumns: [
        megadeskDomainChamados.clientId as AnyMySqlColumn,
        megadeskDomainChamados.chamadoId as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmClients = mysqlTable(
  "megadesk_crm_clients",
  {
    crmClientId: varchar("crm_client_id", { length: 80 })
      .primaryKey()
      .notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    customerType: mysqlEnum("customer_type", ["person", "company"]),
    companyName: varchar("company_name", { length: 255 }).notNull(),
    responsibleName: varchar("responsible_name", { length: 180 })
      .default("")
      .notNull(),
    cpfCnpj: varchar("cpf_cnpj", { length: 20 }),
    phone: varchar({ length: 40 }),
    whatsapp: varchar({ length: 40 }).default("").notNull(),
    email: varchar({ length: 255 }),
    address: varchar({ length: 255 }).default("").notNull(),
    city: varchar({ length: 120 }).default("").notNull(),
    state: varchar({ length: 2 }).default("").notNull(),
    cep: varchar({ length: 10 }).default("").notNull(),
    status: mysqlEnum(["lead", "ativo", "inativo", "cancelado", "inadimplente"])
      .default("lead")
      .notNull(),
    lifecycleState: mysqlEnum("lifecycle_state", [
      "active",
      "inactive",
      "archived",
    ])
      .default("active")
      .notNull(),
    preArchiveState: mysqlEnum("pre_archive_state", ["active", "inactive"]),
    lifecycleChangedAt: timestamp("lifecycle_changed_at", { mode: "string" }),
    archivedAt: timestamp("archived_at", { mode: "string" }),
    lifecycleVersion: int("lifecycle_version").default(1).notNull(),
    origin: mysqlEnum([
      "whatsapp",
      "instagram",
      "facebook",
      "site",
      "indicacao",
      "outro",
    ])
      .default("outro")
      .notNull(),
    internalResponsible: varchar("internal_responsible", { length: 180 })
      .default("")
      .notNull(),
    tags: text().default("").notNull(),
    observations: text().default("").notNull(),
    contactsJson: text("contacts_json"),
    lastInteractionAt: timestamp("last_interaction_at", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mcc_client").on(table.clientId),
    index("idx_mcc_status").on(table.status),
    index("idx_mcc_tenant_lifecycle").on(table.clientId, table.lifecycleState),
    index("idx_mcc_company").on(table.companyName),
    index("idx_mcc_phone").on(table.phone),
    uniqueIndex("uq_mcc_tenant_crm").on(table.clientId, table.crmClientId),
    uniqueIndex("uq_mcc_tenant_document").on(table.clientId, table.cpfCnpj),
    uniqueIndex("uq_mcc_tenant_phone").on(table.clientId, table.phone),
    uniqueIndex("uq_mcc_tenant_email").on(table.clientId, table.email),
  ]
);

export const megadeskCrmClientFiles = mysqlTable(
  "megadesk_crm_client_files",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    crmClientId: varchar("crm_client_id", { length: 80 }).notNull(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    category: varchar({ length: 64 }).notNull(),
    description: text(),
    mimeType: varchar("mime_type", { length: 128 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: varchar({ length: 64 }).notNull(),
    storageKey: varchar("storage_key", { length: 255 }).notNull(),
    state: mysqlEnum("state", ["active", "pending_delete", "deleted", "pending_upload"]).default("active").notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    deletedBy: varchar("deleted_by", { length: 80 }),
    deletedAt: timestamp("deleted_at", { mode: "string" }),
    pendingDeleteAt: timestamp("pending_delete_at", { mode: "string" }),
  },
  (table): MySqlTableExtraConfigValue[] => [
    uniqueIndex("uq_mccf_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mccf_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_mccf_storage_key").on(table.storageKey),
    index("idx_mccf_lookup").on(table.clientId, table.crmClientId, table.state, table.createdAt),
    index("idx_mccf_pending_delete").on(table.state, table.pendingDeleteAt),
    foreignKey({
      name: "fk_mccf_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mccf_crm_client",
      columns: [table.clientId, table.crmClientId],
      foreignColumns: [
        megadeskCrmClients.clientId as AnyMySqlColumn,
        megadeskCrmClients.crmClientId as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmPipelines = mysqlTable(
  "megadesk_crm_pipelines",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    defaultMarker: tinyint("default_marker")
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("is_default")} = 1 THEN 1 ELSE NULL END`
      ),
    displayOrder: int("display_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcp_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mcp_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_mcp_tenant_default").on(table.clientId, table.defaultMarker),
    index("idx_mcp_tenant_order").on(table.clientId, table.displayOrder),
    index("idx_mcp_tenant_active").on(table.clientId, table.isActive),
    foreignKey({
      name: "fk_mcp_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmStages = mysqlTable(
  "megadesk_crm_stages",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    pipelineId: bigint("pipeline_id", { mode: "number" }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    displayOrder: int("display_order").default(0).notNull(),
    probabilityPct: int("probability_pct").default(0).notNull(),
    color: varchar({ length: 20 }).default("#6366F1").notNull(),
    slaDays: int("sla_days"),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcs_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mcs_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_mcs_tenant_pipeline_stage").on(
      table.clientId,
      table.pipelineId,
      table.id
    ),
    index("idx_mcs_tenant_pipeline_order").on(
      table.clientId,
      table.pipelineId,
      table.displayOrder
    ),
    check(
      "ck_mcs_probability_pct",
      sql`${table.probabilityPct} >= 0 AND ${table.probabilityPct} <= 100`
    ),
    foreignKey({
      name: "fk_mcs_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mcs_pipeline",
      columns: [table.clientId, table.pipelineId],
      foreignColumns: [megadeskCrmPipelines.clientId, megadeskCrmPipelines.id],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmOpportunities = mysqlTable(
  "megadesk_crm_opportunities",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    pipelineId: bigint("pipeline_id", { mode: "number" }).notNull(),
    stageId: bigint("stage_id", { mode: "number" }).notNull(),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    title: varchar({ length: 255 }).notNull(),
    valueCents: bigint("value_cents", { mode: "number" }).default(0).notNull(),
    currency: varchar({ length: 3 }).default("BRL").notNull(),
    expectedCloseDate: date("expected_close_date", { mode: "string" }),
    status: mysqlEnum(["open", "won", "lost"]).default("open").notNull(),
    lossReason: varchar("loss_reason", { length: 255 }),
    internalResponsible: varchar("internal_responsible", { length: 180 })
      .default("")
      .notNull(),
    observations: text(),
    wonAt: timestamp("won_at", { mode: "string" }),
    lostAt: timestamp("lost_at", { mode: "string" }),
    closedAt: timestamp("closed_at", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mco_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mco_tenant_id").on(table.clientId, table.id),
    index("idx_mco_tenant_pipeline_stage").on(
      table.clientId,
      table.pipelineId,
      table.stageId
    ),
    index("idx_mco_tenant_status").on(
      table.clientId,
      table.status,
      table.createdAt
    ),
    index("idx_mco_tenant_customer").on(table.clientId, table.crmClientId),
    index("idx_mco_tenant_responsible").on(
      table.clientId,
      table.internalResponsible
    ),
    check("ck_mco_value_cents", sql`${table.valueCents} >= 0`),
    foreignKey({
      name: "fk_mco_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mco_pipeline",
      columns: [table.clientId, table.pipelineId],
      foreignColumns: [megadeskCrmPipelines.clientId, megadeskCrmPipelines.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mco_stage",
      columns: [table.clientId, table.pipelineId, table.stageId],
      foreignColumns: [
        megadeskCrmStages.clientId,
        megadeskCrmStages.pipelineId,
        megadeskCrmStages.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mco_crm_client",
      columns: [table.clientId, table.crmClientId],
      foreignColumns: [
        megadeskCrmClients.clientId as AnyMySqlColumn,
        megadeskCrmClients.crmClientId as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmActivities = mysqlTable(
  "megadesk_crm_activities",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    opportunityId: bigint("opportunity_id", { mode: "number" }),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    type: mysqlEnum("type", [
      "task",
      "call",
      "meeting",
      "followup",
      "note",
    ]).notNull(),
    title: varchar({ length: 255 }).notNull(),
    description: text(),
    dueAt: timestamp("due_at", { mode: "string" }),
    completedAt: timestamp("completed_at", { mode: "string" }),
    status: mysqlEnum("status", [
      "pending",
      "completed",
      "cancelled",
    ])
      .default("pending")
      .notNull(),
    assignedTo: varchar("assigned_to", { length: 180 }).default("").notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mca_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mca_tenant_id").on(table.clientId, table.id),
    index("idx_mca_tenant_opportunity").on(table.clientId, table.opportunityId),
    index("idx_mca_tenant_crm_client").on(table.clientId, table.crmClientId),
    index("idx_mca_tenant_status_due").on(
      table.clientId,
      table.status,
      table.dueAt
    ),
    index("idx_mca_tenant_assigned").on(table.clientId, table.assignedTo),
    check(
      "ck_mca_entity_link",
      sql`${table.opportunityId} IS NOT NULL OR ${table.crmClientId} IS NOT NULL`
    ),
    foreignKey({
      name: "fk_mca_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mca_opportunity",
      columns: [table.clientId, table.opportunityId],
      foreignColumns: [
        megadeskCrmOpportunities.clientId,
        megadeskCrmOpportunities.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mca_crm_client",
      columns: [table.clientId, table.crmClientId],
      foreignColumns: [
        megadeskCrmClients.clientId as AnyMySqlColumn,
        megadeskCrmClients.crmClientId as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmOpportunityHistory = mysqlTable(
  "megadesk_crm_opportunity_history",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    opportunityId: bigint("opportunity_id", { mode: "number" }).notNull(),
    fromStageId: bigint("from_stage_id", { mode: "number" }),
    toStageId: bigint("to_stage_id", { mode: "number" }).notNull(),
    fromValueCents: bigint("from_value_cents", { mode: "number" }),
    toValueCents: bigint("to_value_cents", { mode: "number" }).notNull(),
    author: varchar({ length: 180 }).notNull(),
    notes: text(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_mcoh_tenant_public").on(table.clientId, table.publicId),
    index("idx_mcoh_tenant_opp_date").on(
      table.clientId,
      table.opportunityId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_mcoh_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mcoh_opportunity",
      columns: [table.clientId, table.opportunityId],
      foreignColumns: [
        megadeskCrmOpportunities.clientId,
        megadeskCrmOpportunities.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mcoh_from_stage",
      columns: [table.clientId, table.fromStageId],
      foreignColumns: [megadeskCrmStages.clientId, megadeskCrmStages.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_mcoh_to_stage",
      columns: [table.clientId, table.toStageId],
      foreignColumns: [megadeskCrmStages.clientId, megadeskCrmStages.id],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmAutomationRules = mysqlTable(
  "megadesk_crm_automation_rules",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 150 }).notNull(),
    description: text(),
    triggerType: varchar("trigger_type", { length: 50 }).notNull(),
    conditions: json().notNull(),
    actions: json().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    executionCount: int("execution_count").default(0).notNull(),
    lastExecutedAt: timestamp("last_executed_at", { mode: "string" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcar_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mcar_tenant_id").on(table.clientId, table.id),
    index("idx_mcar_tenant_trigger").on(table.clientId, table.triggerType, table.isActive),
    foreignKey({
      name: "fk_mcar_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmAutomationRuns = mysqlTable(
  "megadesk_crm_automation_runs",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    ruleId: bigint("rule_id", { mode: "number" }),
    ruleName: varchar("rule_name", { length: 150 }).default("").notNull(),
    eventType: varchar("event_type", { length: 50 }).notNull(),
    status: mysqlEnum("status", ["success", "failed", "partial", "skipped"]).notNull(),
    triggerPayload: json("trigger_payload"),
    results: json().notNull(),
    errorMessage: text("error_message"),
    durationMs: int("duration_ms").default(0).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_mcarun_tenant_public").on(table.clientId, table.publicId),
    index("idx_mcarun_tenant_rule").on(table.clientId, table.ruleId, table.createdAt),
    index("idx_mcarun_tenant_status").on(table.clientId, table.status, table.createdAt),
    foreignKey({
      name: "fk_mcarun_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmWebhookSources = mysqlTable(
  "megadesk_crm_webhook_sources",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    token: varchar({ length: 64 }).notNull(),
    defaultStageId: bigint("default_stage_id", { mode: "number" }),
    fieldMappings: json("field_mappings"),
    isActive: boolean("is_active").default(true).notNull(),
    totalReceived: int("total_received").default(0).notNull(),
    lastReceivedAt: timestamp("last_received_at", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcws_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_mcws_tenant_token").on(table.clientId, table.token),
    foreignKey({
      name: "fk_mcws_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
  ]
);

export const megadeskCrmAiSettings = mysqlTable(
  "megadesk_crm_ai_settings",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    systemPrompt: text("system_prompt"),
    qualificationCriteria: text("qualification_criteria"),
    autoSuggestNextAction: boolean("auto_suggest_next_action").default(true).notNull(),
    modelName: varchar("model_name", { length: 50 }).default("gemini-1.5-flash").notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_mcai_tenant").on(table.clientId),
    uniqueIndex("uq_mcai_tenant_public").on(table.clientId, table.publicId),
    foreignKey({
      name: "fk_mcai_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
  ]
);

export const megaadminCredentials = mysqlTable(
  "megaadmin_credentials",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    email: varchar({ length: 255 }).notNull(),
    name: varchar({ length: 255 }).default("Administrador").notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [uniqueIndex("megaadmin_email").on(table.email)]
);

// ─── User Settings e Shortcuts ───────────────────────────────────────────────

export const megadeskUserSettings = mysqlTable(
  "megadesk_user_settings",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    notificationsEnabled: tinyint("notifications_enabled").default(1).notNull(),
    soundEnabled: tinyint("sound_enabled").default(1).notNull(),
    soundVolume: int("sound_volume").default(70).notNull(),
    muteUntil: timestamp("mute_until", { mode: "string" }),
    desktopNotificationsEnabled: tinyint("desktop_notifications_enabled")
      .default(1)
      .notNull(),
    whatsappNotificationsEnabled: tinyint("whatsapp_notifications_enabled")
      .default(1)
      .notNull(),
    ticketsNotificationsEnabled: tinyint("tickets_notifications_enabled")
      .default(1)
      .notNull(),
    iaNotificationsEnabled: tinyint("ia_notifications_enabled")
      .default(1)
      .notNull(),
    showMessagePreview: tinyint("show_message_preview").default(1).notNull(),
    autoResponseEnabled: tinyint("auto_response_enabled").default(0).notNull(),
    autoResponseMessage: text("auto_response_message"),
    // Visual preferences remain scoped to the authenticated tenant + user pair.
    // The custom image is an opaque private storage key, never a user-controlled URL.
    conversationBackgroundType: varchar("conversation_background_type", {
      length: 16,
    })
      .default("default")
      .notNull(),
    conversationBackgroundPresetId: varchar(
      "conversation_background_preset_id",
      { length: 64 }
    ),
    conversationBackgroundImageKey: varchar(
      "conversation_background_image_key",
      { length: 128 }
    ),
    // Null preserves the approved legacy bubble styling for existing users.
    conversationIncomingBubbleColor: varchar(
      "conversation_incoming_bubble_color",
      { length: 7 }
    ),
    conversationOutgoingBubbleColor: varchar(
      "conversation_outgoing_bubble_color",
      { length: 7 }
    ),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [uniqueIndex("idx_mus_client_user").on(table.clientId, table.userId)]
);

export const megadeskUserShortcuts = mysqlTable(
  "megadesk_user_shortcuts",
  {
    id: varchar({ length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    shortcutKey: varchar("shortcut_key", { length: 50 }).notNull(),
    shortcutMessage: text("shortcut_message").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_mush_client_user").on(table.clientId, table.userId),
    uniqueIndex("uq_mush_client_user_key").on(
      table.clientId,
      table.userId,
      table.shortcutKey
    ),
  ]
);

export const erpProductCategories = mysqlTable(
  "erp_product_categories",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    parentId: bigint("parent_id", { mode: "number" }),
    depth: tinyint().default(0).notNull(),
    name: varchar({ length: 120 }).notNull(),
    slug: varchar({ length: 120 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epc_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_epc_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_epc_tenant_slug").on(table.clientId, table.slug),
    uniqueIndex("uq_epc_tenant_name_parent").on(
      table.clientId,
      table.parentId,
      table.name
    ),
    index("idx_epc_tenant_active").on(table.clientId, table.active),
    index("idx_epc_tenant_parent").on(table.clientId, table.parentId),
    foreignKey({
      name: "fk_epc_parent",
      columns: [table.clientId, table.parentId],
      foreignColumns: [
        table.clientId as AnyMySqlColumn,
        table.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpProductBrands = mysqlTable(
  "erp_product_brands",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    slug: varchar({ length: 120 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epb_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_epb_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_epb_tenant_name").on(table.clientId, table.name),
    uniqueIndex("uq_epb_tenant_slug").on(table.clientId, table.slug),
    index("idx_epb_tenant_active").on(table.clientId, table.active),
  ]
);

export const erpProducts = mysqlTable(
  "erp_products",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 180 }).notNull(),
    sku: varchar({ length: 80 }).notNull(),
    barcode: varchar({ length: 80 }),
    description: text(),
    technicalSpecs: text("technical_specs"),
    dimensions: varchar("dimensions", { length: 120 }),
    category: varchar({ length: 120 }),
    categoryId: bigint("category_id", { mode: "number" }),
    brandId: bigint("brand_id", { mode: "number" }),
    unit: mysqlEnum(["unit", "kg", "liter", "meter"]).notNull(),
    costPriceCents: bigint("cost_price_cents", { mode: "number" })
      .default(0)
      .notNull(),
    salePriceCents: bigint("sale_price_cents", { mode: "number" })
      .default(0)
      .notNull(),
    minimumStock: decimal("minimum_stock", { precision: 18, scale: 3 })
      .default("0.000")
      .notNull(),
    active: tinyint().default(1).notNull(),
    primaryMediaId: bigint("primary_media_id", { mode: "number" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_products_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_products_tenant_sku").on(table.clientId, table.sku),
    uniqueIndex("uq_erp_products_tenant_barcode").on(
      table.clientId,
      table.barcode
    ),
    uniqueIndex("uq_erp_products_tenant_id").on(table.clientId, table.id),
    index("idx_erp_products_tenant_name").on(table.clientId, table.name),
    index("idx_erp_products_tenant_active").on(table.clientId, table.active),
    index("idx_erp_products_primary_media").on(
      table.clientId,
      table.primaryMediaId
    ),
    index("idx_erp_products_category").on(table.clientId, table.categoryId),
    index("idx_erp_products_brand").on(table.clientId, table.brandId),
    foreignKey({
      name: "fk_erp_products_primary_media",
      columns: [table.clientId, table.id, table.primaryMediaId],
      foreignColumns: [
        erpProductMedia.clientId as AnyMySqlColumn,
        erpProductMedia.productId as AnyMySqlColumn,
        erpProductMedia.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_products_category",
      columns: [table.clientId, table.categoryId],
      foreignColumns: [
        erpProductCategories.clientId as AnyMySqlColumn,
        erpProductCategories.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_products_brand",
      columns: [table.clientId, table.brandId],
      foreignColumns: [
        erpProductBrands.clientId as AnyMySqlColumn,
        erpProductBrands.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpProductAttributeTypes = mysqlTable(
  "erp_product_attribute_types",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    slug: varchar({ length: 120 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epat_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_epat_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_epat_tenant_name").on(table.clientId, table.name),
    uniqueIndex("uq_epat_tenant_slug").on(table.clientId, table.slug),
    index("idx_epat_tenant_active").on(table.clientId, table.active),
  ]
);

export const erpProductAttributeValues = mysqlTable(
  "erp_product_attribute_values",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    attributeTypeId: bigint("attribute_type_id", { mode: "number" }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    slug: varchar({ length: 120 }).notNull(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epav_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_epav_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_epav_tenant_type_name").on(
      table.clientId,
      table.attributeTypeId,
      table.name
    ),
    uniqueIndex("uq_epav_tenant_type_slug").on(
      table.clientId,
      table.attributeTypeId,
      table.slug
    ),
    index("idx_epav_tenant_type").on(table.clientId, table.attributeTypeId),
    index("idx_epav_tenant_active").on(table.clientId, table.active),
    foreignKey({
      name: "fk_epav_attribute_type",
      columns: [table.clientId, table.attributeTypeId],
      foreignColumns: [
        erpProductAttributeTypes.clientId as AnyMySqlColumn,
        erpProductAttributeTypes.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpProductVariants = mysqlTable(
  "erp_product_variants",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    sku: varchar({ length: 80 }).notNull(),
    barcode: varchar({ length: 80 }),
    name: varchar({ length: 180 }),
    costPriceCents: bigint("cost_price_cents", { mode: "number" })
      .default(0)
      .notNull(),
    salePriceCents: bigint("sale_price_cents", { mode: "number" }),
    combinationHash: varchar("combination_hash", { length: 64 }),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epv_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_epv_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_epv_tenant_product_id").on(
      table.clientId,
      table.productId,
      table.id
    ),
    uniqueIndex("uq_epv_tenant_sku").on(table.clientId, table.sku),
    uniqueIndex("uq_epv_tenant_barcode").on(table.clientId, table.barcode),
    uniqueIndex("uq_epv_product_combination").on(
      table.clientId,
      table.productId,
      table.combinationHash
    ),
    index("idx_epv_tenant_product").on(table.clientId, table.productId),
    index("idx_epv_tenant_active").on(table.clientId, table.active),
    foreignKey({
      name: "fk_epv_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [
        erpProducts.clientId as AnyMySqlColumn,
        erpProducts.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpInventoryItems = mysqlTable(
  "erp_inventory_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    variantId: bigint("variant_id", { mode: "number" }),
    kind: mysqlEnum(["simple", "variant", "legacy_unallocated"]).notNull(),
    active: tinyint().default(1).notNull(),
    minimumStock: decimal("minimum_stock", { precision: 18, scale: 3 }),
    legacyReason: varchar("legacy_reason", { length: 120 }),
    legacyCostSnapshotCents: bigint("legacy_cost_snapshot_cents", {
      mode: "number",
    }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
    simpleProductId: bigint("simple_product_id", { mode: "number" })
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("kind")} = 'simple' THEN ${sql.identifier("product_id")} ELSE NULL END`
      ),
    variantItemId: bigint("variant_item_id", { mode: "number" })
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("kind")} = 'variant' THEN ${sql.identifier("variant_id")} ELSE NULL END`
      ),
    legacyProductId: bigint("legacy_product_id", { mode: "number" })
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("kind")} = 'legacy_unallocated' THEN ${sql.identifier("product_id")} ELSE NULL END`
      ),
  },
  table => [
    uniqueIndex("uq_eii_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_eii_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_eii_simple_product").on(
      table.clientId,
      table.simpleProductId
    ),
    uniqueIndex("uq_eii_variant").on(table.clientId, table.variantItemId),
    uniqueIndex("uq_eii_legacy_product").on(
      table.clientId,
      table.legacyProductId
    ),
    index("idx_eii_tenant_product").on(table.clientId, table.productId),
    index("idx_eii_tenant_active").on(table.clientId, table.active),
    foreignKey({
      name: "fk_eii_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [erpProducts.clientId, erpProducts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_eii_variant_product",
      columns: [table.clientId, table.productId, table.variantId],
      foreignColumns: [
        erpProductVariants.clientId,
        erpProductVariants.productId,
        erpProductVariants.id,
      ],
    }).onDelete("restrict"),
    check(
      "ck_eii_kind_variant",
      sql`((${table.kind} = 'variant' AND ${table.variantId} IS NOT NULL) OR (${table.kind} IN ('simple', 'legacy_unallocated') AND ${table.variantId} IS NULL))`
    ),
    check(
      "ck_eii_legacy_metadata",
      sql`((${table.kind} = 'legacy_unallocated' AND ${table.legacyReason} IS NOT NULL) OR (${table.kind} <> 'legacy_unallocated' AND ${table.legacyReason} IS NULL AND ${table.legacyCostSnapshotCents} IS NULL))`
    ),
  ]
);

export const erpInventoryItemBalances = mysqlTable(
  "erp_inventory_item_balances",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }).notNull(),
    quantity: decimal({ precision: 18, scale: 3 }).default("0.000").notNull(),
    version: int().default(0).notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_eiib_tenant_item").on(
      table.clientId,
      table.inventoryItemId
    ),
    index("idx_eiib_tenant").on(table.clientId),
    foreignKey({
      name: "fk_eiib_inventory_item",
      columns: [table.clientId, table.inventoryItemId],
      foreignColumns: [erpInventoryItems.clientId, erpInventoryItems.id],
    }).onDelete("restrict"),
  ]
);

export const erpProductVariantAttributeValues = mysqlTable(
  "erp_product_variant_attribute_values",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    variantId: bigint("variant_id", { mode: "number" }).notNull(),
    attributeTypeId: bigint("attribute_type_id", { mode: "number" }).notNull(),
    attributeValueId: bigint("attribute_value_id", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epvav_variant_type").on(
      table.clientId,
      table.variantId,
      table.attributeTypeId
    ),
    uniqueIndex("uq_epvav_variant_value").on(
      table.clientId,
      table.variantId,
      table.attributeValueId
    ),
    index("idx_epvav_tenant_value").on(table.clientId, table.attributeValueId),
    foreignKey({
      name: "fk_epvav_variant",
      columns: [table.clientId, table.variantId],
      foreignColumns: [
        erpProductVariants.clientId as AnyMySqlColumn,
        erpProductVariants.id as AnyMySqlColumn,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_epvav_attribute_type",
      columns: [table.clientId, table.attributeTypeId],
      foreignColumns: [
        erpProductAttributeTypes.clientId as AnyMySqlColumn,
        erpProductAttributeTypes.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_epvav_attribute_value",
      columns: [table.clientId, table.attributeValueId],
      foreignColumns: [
        erpProductAttributeValues.clientId as AnyMySqlColumn,
        erpProductAttributeValues.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpProductMedia = mysqlTable(
  "erp_product_media",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    mediaId: varchar("media_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    category: mysqlEnum(["product_image"]).default("product_image").notNull(),
    storageKey: varchar("storage_key", { length: 180 }).notNull(),
    thumbnailStorageKey: varchar("thumbnail_storage_key", {
      length: 180,
    }).notNull(),
    mimeType: mysqlEnum("mime_type", [
      "image/jpeg",
      "image/png",
      "image/webp",
    ]).notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    sha256: varchar({ length: 64 }).notNull(),
    width: int().notNull(),
    height: int().notNull(),
    displayOrder: int("display_order").default(0).notNull(),
    state: mysqlEnum(["staged", "active", "pending_delete", "deleted"])
      .default("staged")
      .notNull(),
    activeProductId: bigint("active_product_id", {
      mode: "number",
    }).generatedAlwaysAs(
      sql`CASE WHEN ${sql.identifier("state")} = 'active' THEN ${sql.identifier("product_id")} ELSE NULL END`
    ),
    clientAttemptId: varchar("client_attempt_id", { length: 36 }).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    activatedAt: timestamp("activated_at", { mode: "string" }),
    pendingDeleteAt: timestamp("pending_delete_at", { mode: "string" }),
    deletedAt: timestamp("deleted_at", { mode: "string" }),
  },
  (table): MySqlTableExtraConfigValue[] => [
    uniqueIndex("uq_epm_tenant_media").on(table.clientId, table.mediaId),
    uniqueIndex("uq_epm_tenant_attempt").on(
      table.clientId,
      table.clientAttemptId
    ),
    uniqueIndex("uq_epm_storage_key").on(table.storageKey),
    uniqueIndex("uq_epm_thumbnail_key").on(table.thumbnailStorageKey),
    uniqueIndex("uq_epm_tenant_product_id").on(
      table.clientId,
      table.productId,
      table.id
    ),
    index("idx_epm_tenant_product_order").on(
      table.clientId,
      table.productId,
      table.displayOrder,
      table.id
    ),
    index("idx_epm_tenant_product_state").on(
      table.clientId,
      table.productId,
      table.state
    ),
    index("idx_epm_reconcile").on(
      table.state,
      table.createdAt,
      table.pendingDeleteAt
    ),
    foreignKey({
      name: "fk_epm_tenant_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [
        erpProducts.clientId as AnyMySqlColumn,
        erpProducts.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpStockBalances = mysqlTable(
  "erp_stock_balances",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    quantity: decimal({ precision: 18, scale: 3 }).default("0.000").notNull(),
    version: int().default(0).notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table): MySqlTableExtraConfigValue[] => [
    uniqueIndex("uq_erp_stock_balance_tenant_product").on(
      table.clientId,
      table.productId
    ),
    index("idx_erp_stock_balance_tenant").on(table.clientId),
  ]
);

export const erpStockMovements = mysqlTable(
  "erp_stock_movements",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    type: mysqlEnum([
      "initial",
      "manual_in",
      "manual_out",
      "adjustment_in",
      "adjustment_out",
      "purchase_in",
      "sale_out",
      "reversal",
    ]).notNull(),
    direction: mysqlEnum(["in", "out"]).notNull(),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    previousBalance: decimal("previous_balance", {
      precision: 18,
      scale: 3,
    }).notNull(),
    resultingBalance: decimal("resulting_balance", {
      precision: 18,
      scale: 3,
    }).notNull(),
    inventoryPreviousBalance: decimal("inventory_previous_balance", {
      precision: 18,
      scale: 3,
    }),
    inventoryResultingBalance: decimal("inventory_resulting_balance", {
      precision: 18,
      scale: 3,
    }),
    reason: varchar({ length: 500 }).notNull(),
    referenceType: mysqlEnum("reference_type", [
      "manual",
      "purchase",
      "sale",
      "purchase_reversal",
      "sale_reversal",
      "movement",
    ]),
    referenceId: varchar("reference_id", { length: 80 }),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    reversalOf: bigint("reversal_of", { mode: "number" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_stock_movement_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_stock_movement_tenant_idempotency").on(
      table.clientId,
      table.idempotencyKey
    ),
    uniqueIndex("uq_erp_stock_movement_tenant_reversal").on(
      table.clientId,
      table.reversalOf
    ),
    index("idx_erp_stock_movement_tenant_product_date").on(
      table.clientId,
      table.productId,
      table.createdAt
    ),
    index("idx_erp_stock_movement_tenant_date").on(
      table.clientId,
      table.createdAt
    ),
    index("idx_erp_stock_movement_tenant_item_date").on(
      table.clientId,
      table.inventoryItemId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_erp_stock_movement_inventory_item",
      columns: [table.clientId, table.inventoryItemId],
      foreignColumns: [erpInventoryItems.clientId, erpInventoryItems.id],
    }).onDelete("restrict"),
  ]
);

export const erpSuppliers = mysqlTable(
  "erp_suppliers",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    legalName: varchar("legal_name", { length: 180 }).notNull(),
    tradeName: varchar("trade_name", { length: 180 }),
    personType: mysqlEnum("person_type", ["legal", "individual"]).notNull(),
    taxId: varchar("tax_id", { length: 14 }),
    stateRegistration: varchar("state_registration", { length: 40 }),
    email: varchar({ length: 254 }),
    phone: varchar({ length: 30 }),
    contactName: varchar("contact_name", { length: 120 }),
    postalCode: varchar("postal_code", { length: 8 }),
    street: varchar({ length: 180 }),
    addressNumber: varchar("address_number", { length: 30 }),
    addressComplement: varchar("address_complement", { length: 120 }),
    district: varchar({ length: 120 }),
    city: varchar({ length: 120 }),
    state: varchar({ length: 2 }),
    notes: text(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_suppliers_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_suppliers_tenant_tax_id").on(
      table.clientId,
      table.taxId
    ),
    uniqueIndex("uq_erp_suppliers_tenant_id").on(table.clientId, table.id),
    index("idx_erp_suppliers_tenant_legal_name").on(
      table.clientId,
      table.legalName
    ),
    index("idx_erp_suppliers_tenant_active").on(table.clientId, table.active),
    index("idx_erp_suppliers_tenant_city_state").on(
      table.clientId,
      table.city,
      table.state
    ),
  ]
);

export const erpProductSuppliers = mysqlTable(
  "erp_product_suppliers",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    supplierId: bigint("supplier_id", { mode: "number" }).notNull(),
    supplierProductCode: varchar("supplier_product_code", { length: 80 }),
    costPriceCents: bigint("cost_price_cents", { mode: "number" }),
    isPreferred: tinyint("is_preferred").default(0).notNull(),
    active: tinyint().default(1).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_eps_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_eps_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_eps_tenant_product_supplier").on(
      table.clientId,
      table.productId,
      table.supplierId
    ),
    index("idx_eps_tenant_product").on(table.clientId, table.productId),
    index("idx_eps_tenant_supplier").on(table.clientId, table.supplierId),
    index("idx_eps_tenant_preferred").on(
      table.clientId,
      table.productId,
      table.isPreferred
    ),
    index("idx_eps_tenant_active").on(table.clientId, table.active),
    foreignKey({
      name: "fk_eps_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [
        erpProducts.clientId as AnyMySqlColumn,
        erpProducts.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_eps_supplier",
      columns: [table.clientId, table.supplierId],
      foreignColumns: [
        erpSuppliers.clientId as AnyMySqlColumn,
        erpSuppliers.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpSupplierFiles = mysqlTable(
  "erp_supplier_files",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    supplierId: bigint("supplier_id", { mode: "number" }).notNull(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    category: varchar({ length: 64 }).notNull(),
    description: text(),
    mimeType: varchar("mime_type", { length: 128 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: varchar({ length: 64 }).notNull(),
    storageKey: varchar("storage_key", { length: 255 }).notNull(),
    state: mysqlEnum("state", ["active", "pending_delete", "deleted"]).default("active").notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    deletedBy: varchar("deleted_by", { length: 80 }),
    deletedAt: timestamp("deleted_at", { mode: "string" }),
    pendingDeleteAt: timestamp("pending_delete_at", { mode: "string" }),
  },
  (table): MySqlTableExtraConfigValue[] => [
    uniqueIndex("uq_esf_tenant_public").on(table.clientId, table.publicId),
    uniqueIndex("uq_esf_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_esf_storage_key").on(table.storageKey),
    index("idx_esf_lookup").on(
      table.clientId,
      table.supplierId,
      table.state,
      table.createdAt
    ),
    index("idx_esf_pending_delete").on(table.state, table.pendingDeleteAt),
    foreignKey({
      name: "fk_esf_tenant",
      columns: [table.clientId],
      foreignColumns: [megadeskDomainClients.clientId as AnyMySqlColumn],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_esf_supplier",
      columns: [table.clientId, table.supplierId],
      foreignColumns: [
        erpSuppliers.clientId as AnyMySqlColumn,
        erpSuppliers.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpProductAuditLogs = mysqlTable(
  "erp_product_audit_logs",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    entityType: mysqlEnum("entity_type", [
      "product",
      "variant",
      "supplier_association",
    ]).notNull(),
    entityPublicId: varchar("entity_public_id", { length: 36 }).notNull(),
    action: varchar({ length: 60 }).notNull(),
    actorUserId: varchar("actor_user_id", { length: 80 }).notNull(),
    actorNameSnapshot: varchar("actor_name_snapshot", { length: 180 }).notNull(),
    actorRole: varchar("actor_role", { length: 20 }).notNull(),
    summary: varchar({ length: 255 }).notNull(),
    changesJson: json("changes_json"),
    metadataJson: json("metadata_json"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_epal_tenant_public").on(table.clientId, table.publicId),
    index("idx_epal_tenant_product_created").on(
      table.clientId,
      table.productId,
      table.createdAt
    ),
    index("idx_epal_tenant_entity").on(
      table.clientId,
      table.entityType,
      table.entityPublicId
    ),
    index("idx_epal_tenant_created").on(table.clientId, table.createdAt),
    index("idx_epal_tenant_actor").on(table.clientId, table.actorUserId),
    foreignKey({
      name: "fk_epal_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [
        erpProducts.clientId as AnyMySqlColumn,
        erpProducts.id as AnyMySqlColumn,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseOrderSequences = mysqlTable(
  "erp_purchase_order_sequences",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    year: int().notNull(),
    nextNumber: int("next_number").default(1).notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_sequence_tenant_year").on(
      table.clientId,
      table.year
    ),
  ]
);

export const erpPurchaseWorkflowSequences = mysqlTable(
  "erp_purchase_workflow_sequences",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    entityType: mysqlEnum("entity_type", ["request", "quote"]).notNull(),
    year: int().notNull(),
    nextNumber: int("next_number").default(1).notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_workflow_sequence").on(
      table.clientId,
      table.entityType,
      table.year
    ),
  ]
);

export const erpPurchaseRequests = mysqlTable(
  "erp_purchase_requests",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    requestNumber: varchar("request_number", { length: 32 }).notNull(),
    requesterUserId: varchar("requester_user_id", { length: 80 }).notNull(),
    responsibleUserId: varchar("responsible_user_id", { length: 80 }),
    department: varchar({ length: 120 }),
    priority: mysqlEnum(["low", "normal", "high", "urgent"])
      .default("normal")
      .notNull(),
    reason: text().notNull(),
    status: mysqlEnum([
      "draft",
      "pending_approval",
      "approved",
      "rejected",
      "cancelled",
    ])
      .default("draft")
      .notNull(),
    approvalRequestedBy: varchar("approval_requested_by", { length: 80 }),
    approvalRequestedAt: timestamp("approval_requested_at", { mode: "string" }),
    decidedBy: varchar("decided_by", { length: 80 }),
    decidedAt: timestamp("decided_at", { mode: "string" }),
    decisionReason: varchar("decision_reason", { length: 500 }),
    cancelledBy: varchar("cancelled_by", { length: 80 }),
    cancelledAt: timestamp("cancelled_at", { mode: "string" }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_requests_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_requests_tenant_number").on(
      table.clientId,
      table.requestNumber
    ),
    uniqueIndex("uq_erp_purchase_requests_tenant_id").on(
      table.clientId,
      table.id
    ),
    index("idx_erp_purchase_requests_tenant_status_date").on(
      table.clientId,
      table.status,
      table.createdAt
    ),
  ]
);

export const erpPurchaseRequestItems = mysqlTable(
  "erp_purchase_request_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }).notNull(),
    productId: bigint("product_id", { mode: "number" }),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    descriptionSnapshot: varchar("description_snapshot", { length: 180 }).notNull(),
    skuSnapshot: varchar("sku_snapshot", { length: 80 }),
    unitSnapshot: varchar("unit_snapshot", { length: 20 }),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    estimatedUnitCostCents: bigint("estimated_unit_cost_cents", {
      mode: "number",
    }).default(0).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_request_items_public").on(
      table.purchaseRequestId,
      table.publicId
    ),
    index("idx_erp_purchase_request_items_tenant_request").on(
      table.clientId,
      table.purchaseRequestId
    ),
    foreignKey({
      name: "fk_erp_purchase_request_item_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_request_item_product",
      columns: [table.clientId, table.productId],
      foreignColumns: [erpProducts.clientId, erpProducts.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseQuotes = mysqlTable(
  "erp_purchase_quotes",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    quoteNumber: varchar("quote_number", { length: 32 }).notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }).notNull(),
    status: mysqlEnum(["draft", "collecting", "selected", "cancelled"])
      .default("draft")
      .notNull(),
    selectedProposalId: bigint("selected_proposal_id", { mode: "number" }),
    selectedBy: varchar("selected_by", { length: 80 }),
    selectedAt: timestamp("selected_at", { mode: "string" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_quotes_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_quotes_tenant_number").on(
      table.clientId,
      table.quoteNumber
    ),
    uniqueIndex("uq_erp_purchase_quotes_request").on(table.purchaseRequestId),
    uniqueIndex("uq_erp_purchase_quotes_tenant_id").on(table.clientId, table.id),
    foreignKey({
      name: "fk_erp_purchase_quote_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseQuoteProposals = mysqlTable(
  "erp_purchase_quote_proposals",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    quoteId: bigint("quote_id", { mode: "number" }).notNull(),
    supplierId: bigint("supplier_id", { mode: "number" }).notNull(),
    supplierNameSnapshot: varchar("supplier_name_snapshot", { length: 180 }).notNull(),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    freightCents: bigint("freight_cents", { mode: "number" }).default(0).notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    leadTimeDays: int("lead_time_days"),
    paymentTerms: varchar("payment_terms", { length: 500 }),
    notes: text(),
    supplierFileId: bigint("supplier_file_id", { mode: "number" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_quote_proposals_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_quote_proposals_supplier").on(
      table.quoteId,
      table.supplierId
    ),
    foreignKey({
      name: "fk_erp_purchase_quote_proposal_quote",
      columns: [table.clientId, table.quoteId],
      foreignColumns: [erpPurchaseQuotes.clientId, erpPurchaseQuotes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_quote_proposal_supplier",
      columns: [table.clientId, table.supplierId],
      foreignColumns: [erpSuppliers.clientId, erpSuppliers.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_quote_proposal_file",
      columns: [table.clientId, table.supplierFileId],
      foreignColumns: [erpSupplierFiles.clientId, erpSupplierFiles.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseQuoteProposalItems = mysqlTable(
  "erp_purchase_quote_proposal_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    proposalId: bigint("proposal_id", { mode: "number" }).notNull(),
    requestItemId: bigint("request_item_id", { mode: "number" }).notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" }).default(0).notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_quote_proposal_item").on(
      table.proposalId,
      table.requestItemId
    ),
    foreignKey({
      name: "fk_erp_purchase_quote_proposal_item_proposal",
      columns: [table.proposalId],
      foreignColumns: [erpPurchaseQuoteProposals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_quote_proposal_item_request_item",
      columns: [table.requestItemId],
      foreignColumns: [erpPurchaseRequestItems.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseOrders = mysqlTable(
  "erp_purchase_orders",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    orderNumber: varchar("order_number", { length: 32 }).notNull(),
    creationIdempotencyKey: varchar("creation_idempotency_key", { length: 100 }),
    supplierId: bigint("supplier_id", { mode: "number" }).notNull(),
    supplierNameSnapshot: varchar("supplier_name_snapshot", {
      length: 180,
    }).notNull(),
    sourceType: mysqlEnum("source_type", ["direct", "request", "quote"])
      .default("direct")
      .notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }),
    purchaseQuoteId: bigint("purchase_quote_id", { mode: "number" }),
    responsibleUserId: varchar("responsible_user_id", { length: 80 }),
    status: mysqlEnum(["draft", "approved", "received", "cancelled"])
      .default("draft")
      .notNull(),
    notes: text(),
    expectedDate: date("expected_date", { mode: "string" }),
    subtotalCents: bigint("subtotal_cents", { mode: "number" })
      .default(0)
      .notNull(),
    discountCents: bigint("discount_cents", { mode: "number" })
      .default(0)
      .notNull(),
    freightCents: bigint("freight_cents", { mode: "number" })
      .default(0)
      .notNull(),
    otherExpensesCents: bigint("other_expenses_cents", { mode: "number" })
      .default(0)
      .notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).default(0).notNull(),
    paymentTerms: varchar("payment_terms", { length: 500 }),
    approvedBy: varchar("approved_by", { length: 80 }),
    approvedAt: timestamp("approved_at", { mode: "string" }),
    receivedBy: varchar("received_by", { length: 80 }),
    receivedAt: timestamp("received_at", { mode: "string" }),
    cancelledBy: varchar("cancelled_by", { length: 80 }),
    cancelledAt: timestamp("cancelled_at", { mode: "string" }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_orders_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_orders_tenant_number").on(
      table.clientId,
      table.orderNumber
    ),
    uniqueIndex("uq_erp_purchase_orders_tenant_id").on(
      table.clientId,
      table.id
    ),
    uniqueIndex("uq_erp_purchase_orders_tenant_creation_key").on(
      table.clientId,
      table.creationIdempotencyKey
    ),
    index("idx_erp_purchase_orders_tenant_status_date").on(
      table.clientId,
      table.status,
      table.createdAt
    ),
    index("idx_erp_purchase_orders_tenant_supplier").on(
      table.clientId,
      table.supplierId
    ),
    uniqueIndex("uq_erp_purchase_orders_request").on(table.purchaseRequestId),
    uniqueIndex("uq_erp_purchase_orders_quote").on(table.purchaseQuoteId),
    foreignKey({
      name: "fk_erp_po_supplier",
      columns: [table.supplierId],
      foreignColumns: [erpSuppliers.id],
    }),
    foreignKey({
      name: "fk_erp_po_supplier_tenant",
      columns: [table.clientId, table.supplierId],
      foreignColumns: [erpSuppliers.clientId, erpSuppliers.id],
    }),
    foreignKey({
      name: "fk_erp_po_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_po_quote",
      columns: [table.clientId, table.purchaseQuoteId],
      foreignColumns: [erpPurchaseQuotes.clientId, erpPurchaseQuotes.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseOrderItems = mysqlTable(
  "erp_purchase_order_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    orderItemIdentity: varchar("order_item_identity", { length: 96 })
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("inventory_item_id")} IS NULL THEN CONCAT('product:', ${sql.identifier("product_id")}) ELSE CONCAT('inventory:', ${sql.identifier("inventory_item_id")}) END`
      ),
    productNameSnapshot: varchar("product_name_snapshot", {
      length: 180,
    }).notNull(),
    skuSnapshot: varchar("sku_snapshot", { length: 80 }).notNull(),
    technicalSpecs: text("technical_specs"),
    dimensions: varchar("dimensions", { length: 120 }),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" })
      .default(0)
      .notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_items_order_public").on(
      table.purchaseOrderId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_items_order_identity").on(
      table.purchaseOrderId,
      table.orderItemIdentity
    ),
    index("idx_erp_purchase_items_inventory_item").on(table.inventoryItemId),
    foreignKey({
      name: "fk_erp_poi_order",
      columns: [table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.id],
    }),
    foreignKey({
      name: "fk_erp_poi_product",
      columns: [table.productId],
      foreignColumns: [erpProducts.id],
    }),
  ]
);

export const erpPurchaseOrderHistory = mysqlTable(
  "erp_purchase_order_history",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }).notNull(),
    fromStatus: mysqlEnum("from_status", [
      "draft",
      "approved",
      "received",
      "cancelled",
    ]),
    toStatus: mysqlEnum("to_status", [
      "draft",
      "approved",
      "received",
      "cancelled",
    ]).notNull(),
    reason: varchar({ length: 500 }),
    changedBy: varchar("changed_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_erp_purchase_history_order_date").on(
      table.purchaseOrderId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_erp_poh_order",
      columns: [table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.id],
    }),
  ]
);

export const erpPurchaseApprovals = mysqlTable(
  "erp_purchase_approvals",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }),
    status: mysqlEnum(["pending", "approved", "rejected"])
      .default("pending")
      .notNull(),
    requestedBy: varchar("requested_by", { length: 80 }).notNull(),
    requestedAt: timestamp("requested_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    decidedBy: varchar("decided_by", { length: 80 }),
    decidedAt: timestamp("decided_at", { mode: "string" }),
    justification: varchar({ length: 500 }),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_approvals_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    index("idx_erp_purchase_approvals_request_date").on(
      table.purchaseRequestId,
      table.createdAt
    ),
    index("idx_erp_purchase_approvals_order_date").on(
      table.purchaseOrderId,
      table.createdAt
    ),
    check(
      "ck_erp_purchase_approval_entity",
      sql`(${table.purchaseRequestId} IS NOT NULL AND ${table.purchaseOrderId} IS NULL) OR (${table.purchaseRequestId} IS NULL AND ${table.purchaseOrderId} IS NOT NULL)`
    ),
    foreignKey({
      name: "fk_erp_purchase_approval_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_approval_order",
      columns: [table.clientId, table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.clientId, erpPurchaseOrders.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseEvents = mysqlTable(
  "erp_purchase_events",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }),
    purchaseQuoteId: bigint("purchase_quote_id", { mode: "number" }),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }),
    entityType: mysqlEnum("entity_type", [
      "request",
      "quote",
      "order",
      "receipt",
      "financial",
      "stock",
      "document",
    ]).notNull(),
    entityPublicId: varchar("entity_public_id", { length: 36 }).notNull(),
    action: varchar({ length: 80 }).notNull(),
    actorType: mysqlEnum("actor_type", ["human", "system"]).notNull(),
    actorUserId: varchar("actor_user_id", { length: 80 }),
    actorNameSnapshot: varchar("actor_name_snapshot", { length: 180 }),
    actorRole: varchar("actor_role", { length: 20 }),
    summary: varchar({ length: 500 }).notNull(),
    beforeJson: json("before_json"),
    afterJson: json("after_json"),
    metadataJson: json("metadata_json"),
    correlationId: varchar("correlation_id", { length: 100 }),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_events_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    index("idx_erp_purchase_events_request_date").on(
      table.clientId,
      table.purchaseRequestId,
      table.createdAt
    ),
    index("idx_erp_purchase_events_order_date").on(
      table.clientId,
      table.purchaseOrderId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_erp_purchase_event_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_event_quote",
      columns: [table.clientId, table.purchaseQuoteId],
      foreignColumns: [erpPurchaseQuotes.clientId, erpPurchaseQuotes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_event_order",
      columns: [table.clientId, table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.clientId, erpPurchaseOrders.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseDocumentLinks = mysqlTable(
  "erp_purchase_document_links",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseRequestId: bigint("purchase_request_id", { mode: "number" }),
    purchaseQuoteId: bigint("purchase_quote_id", { mode: "number" }),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }),
    supplierFileId: bigint("supplier_file_id", { mode: "number" }).notNull(),
    documentType: mysqlEnum("document_type", [
      "proposal",
      "budget",
      "purchase_order",
      "invoice",
      "receipt",
      "payment_proof",
      "other",
    ]).notNull(),
    linkedBy: varchar("linked_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_documents_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_documents_file_entity").on(
      table.supplierFileId,
      table.purchaseRequestId,
      table.purchaseQuoteId,
      table.purchaseOrderId
    ),
    check(
      "ck_erp_purchase_document_entity",
      sql`((${table.purchaseRequestId} IS NOT NULL) + (${table.purchaseQuoteId} IS NOT NULL) + (${table.purchaseOrderId} IS NOT NULL)) = 1`
    ),
    foreignKey({
      name: "fk_erp_purchase_document_request",
      columns: [table.clientId, table.purchaseRequestId],
      foreignColumns: [erpPurchaseRequests.clientId, erpPurchaseRequests.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_document_quote",
      columns: [table.clientId, table.purchaseQuoteId],
      foreignColumns: [erpPurchaseQuotes.clientId, erpPurchaseQuotes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_document_order",
      columns: [table.clientId, table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.clientId, erpPurchaseOrders.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_document_file",
      columns: [table.clientId, table.supplierFileId],
      foreignColumns: [erpSupplierFiles.clientId, erpSupplierFiles.id],
    }).onDelete("restrict"),
  ]
);

export const erpPurchaseOrderReceipts = mysqlTable(
  "erp_purchase_order_receipts",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }).notNull(),
    receiptNumber: int("receipt_number").default(1).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    notes: text(),
    documentNumber: varchar("document_number", { length: 120 }),
    receivedBy: varchar("received_by", { length: 80 }).notNull(),
    receivedAt: timestamp("received_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_receipts_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_receipts_tenant_idempotency").on(
      table.clientId,
      table.idempotencyKey
    ),
    uniqueIndex("uq_erp_purchase_receipts_order_number").on(
      table.purchaseOrderId,
      table.receiptNumber
    ),
    foreignKey({
      name: "fk_erp_por_order",
      columns: [table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.id],
    }),
    foreignKey({
      name: "fk_erp_por_order_tenant",
      columns: [table.clientId, table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.clientId, erpPurchaseOrders.id],
    }),
  ]
);

export const erpPurchaseOrderReceiptItems = mysqlTable(
  "erp_purchase_order_receipt_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    receiptId: bigint("receipt_id", { mode: "number" }).notNull(),
    purchaseOrderItemId: bigint("purchase_order_item_id", {
      mode: "number",
    }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    stockMovementId: bigint("stock_movement_id", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_receipt_items_receipt_order_item").on(
      table.receiptId,
      table.purchaseOrderItemId
    ),
    uniqueIndex("uq_erp_purchase_receipt_items_stock_movement").on(
      table.stockMovementId
    ),
    index("idx_erp_purchase_receipt_items_inventory_item").on(
      table.inventoryItemId
    ),
    foreignKey({
      name: "fk_erp_pori_receipt",
      columns: [table.receiptId],
      foreignColumns: [erpPurchaseOrderReceipts.id],
    }),
    foreignKey({
      name: "fk_erp_pori_order_item",
      columns: [table.purchaseOrderItemId],
      foreignColumns: [erpPurchaseOrderItems.id],
    }),
    foreignKey({
      name: "fk_erp_pori_product",
      columns: [table.productId],
      foreignColumns: [erpProducts.id],
    }),
    foreignKey({
      name: "fk_erp_pori_movement",
      columns: [table.stockMovementId],
      foreignColumns: [erpStockMovements.id],
    }),
  ]
);

export const erpSaleOrderSequences = mysqlTable(
  "erp_sale_order_sequences",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    year: int().notNull(),
    nextNumber: int("next_number").default(1).notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_sequence_tenant_year").on(
      table.clientId,
      table.year
    ),
  ]
);

export const erpSaleDocumentSequences = mysqlTable(
  "erp_sale_document_sequences",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    documentType: mysqlEnum("document_type", ["quote", "sale"]).notNull(),
    nextNumber: int("next_number").default(1).notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_document_sequence").on(
      table.clientId,
      table.documentType
    ),
  ]
);

export const erpSaleOrders = mysqlTable(
  "erp_sale_orders",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    orderNumber: varchar("order_number", { length: 32 }).notNull(),
    documentType: mysqlEnum("document_type", ["quote", "sale"])
      .default("sale")
      .notNull(),
    commercialStatus: mysqlEnum("commercial_status", [
      "draft",
      "negotiation",
      "approved",
      "converted",
      "active",
      "completed",
      "lost",
      "cancelled",
    ])
      .default("active")
      .notNull(),
    commercialDate: date("commercial_date", { mode: "string" }),
    crmClientId: varchar("crm_client_id", { length: 80 }).notNull(),
    customerNameSnapshot: varchar("customer_name_snapshot", {
      length: 255,
    }).notNull(),
    status: mysqlEnum(["draft", "confirmed", "fulfilled", "cancelled"])
      .default("draft")
      .notNull(),
    currentStage: mysqlEnum("current_stage", [
      "created",
      "confirmed",
      "separation",
      "shipped",
      "received",
      "completed",
    ]),
    sellerNameSnapshot: varchar("seller_name_snapshot", { length: 180 }),
    sellerUserId: varchar("seller_user_id", { length: 80 }),
    shippingAddressSnapshot: text("shipping_address_snapshot"),
    billingAddressSnapshot: text("billing_address_snapshot"),
    discountCents: bigint("discount_cents", { mode: "number" })
      .default(0)
      .notNull(),
    freightCents: bigint("freight_cents", { mode: "number" })
      .default(0)
      .notNull(),
    chargesCents: bigint("charges_cents", { mode: "number" })
      .default(0)
      .notNull(),
    paymentMethodSnapshot: varchar("payment_method_snapshot", { length: 80 }),
    paymentTermsSnapshot: varchar("payment_terms_snapshot", { length: 500 }),
    confirmationIdempotencyKey: varchar("confirmation_idempotency_key", {
      length: 100,
    }),
    confirmationPayloadHash: varchar("confirmation_payload_hash", {
      length: 64,
    }),
    sourceQuoteId: bigint("source_quote_id", { mode: "number" }),
    conversionIdempotencyKey: varchar("conversion_idempotency_key", {
      length: 100,
    }),
    duplicateSourceId: bigint("duplicate_source_id", { mode: "number" }),
    duplicationIdempotencyKey: varchar("duplication_idempotency_key", {
      length: 100,
    }),
    notes: text(),
    expectedDate: date("expected_date", { mode: "string" }),
    rentalStartDate: varchar("rental_start_date", { length: 32 }),
    rentalEndDate: varchar("rental_end_date", { length: 32 }),
    documentCustomName: varchar("document_custom_name", { length: 255 }),
    serviceMetadata: json("service_metadata"),
    subtotalCents: bigint("subtotal_cents", { mode: "number" })
      .default(0)
      .notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).default(0).notNull(),
    confirmedBy: varchar("confirmed_by", { length: 80 }),
    confirmedAt: timestamp("confirmed_at", { mode: "string" }),
    fulfilledBy: varchar("fulfilled_by", { length: 80 }),
    fulfilledAt: timestamp("fulfilled_at", { mode: "string" }),
    cancelledBy: varchar("cancelled_by", { length: 80 }),
    cancelledAt: timestamp("cancelled_at", { mode: "string" }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    archivedBy: varchar("archived_by", { length: 80 }),
    archivedAt: timestamp("archived_at", { mode: "string" }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_orders_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_sale_orders_tenant_number").on(
      table.clientId,
      table.orderNumber
    ),
    uniqueIndex("uq_erp_sale_orders_tenant_id").on(table.clientId, table.id),
    uniqueIndex("uq_erp_sale_orders_tenant_confirmation_key").on(
      table.clientId,
      table.confirmationIdempotencyKey
    ),
    uniqueIndex("uq_erp_sale_orders_tenant_source_quote").on(
      table.clientId,
      table.sourceQuoteId
    ),
    uniqueIndex("uq_erp_sale_orders_tenant_conversion_key").on(
      table.clientId,
      table.conversionIdempotencyKey
    ),
    uniqueIndex("uq_erp_sale_orders_tenant_duplication_key").on(
      table.clientId,
      table.duplicationIdempotencyKey
    ),
    index("idx_erp_sale_orders_tenant_status_date").on(
      table.clientId,
      table.status,
      table.createdAt
    ),
    index("idx_erp_sale_orders_tenant_customer").on(
      table.clientId,
      table.crmClientId
    ),
    index("idx_erp_sale_orders_tenant_stage_date").on(
      table.clientId,
      table.currentStage,
      table.createdAt
    ),
    index("idx_erp_sale_orders_tenant_document_status").on(
      table.clientId,
      table.documentType,
      table.commercialStatus,
      table.commercialDate
    ),
    foreignKey({
      name: "fk_erp_so_customer",
      columns: [table.crmClientId],
      foreignColumns: [megadeskCrmClients.crmClientId],
    }),
  ]
);

export const erpSaleOrderItems = mysqlTable(
  "erp_sale_order_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    saleOrderId: bigint("sale_order_id", { mode: "number" }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    orderItemIdentity: varchar("order_item_identity", { length: 96 })
      .generatedAlwaysAs(
        sql`CASE WHEN ${sql.identifier("inventory_item_id")} IS NULL THEN CONCAT('product:', ${sql.identifier("product_id")}) ELSE CONCAT('inventory:', ${sql.identifier("inventory_item_id")}) END`
      ),
    productNameSnapshot: varchar("product_name_snapshot", {
      length: 180,
    }).notNull(),
    skuSnapshot: varchar("sku_snapshot", { length: 80 }).notNull(),
    technicalSpecs: text("technical_specs"),
    dimensions: varchar("dimensions", { length: 120 }),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" })
      .default(0)
      .notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_items_order_public").on(
      table.saleOrderId,
      table.publicId
    ),
    uniqueIndex("uq_erp_sale_items_order_identity").on(
      table.saleOrderId,
      table.orderItemIdentity
    ),
    index("idx_erp_sale_items_inventory_item").on(table.inventoryItemId),
    foreignKey({
      name: "fk_erp_soi_order",
      columns: [table.saleOrderId],
      foreignColumns: [erpSaleOrders.id],
    }),
    foreignKey({
      name: "fk_erp_soi_product",
      columns: [table.productId],
      foreignColumns: [erpProducts.id],
    }),
  ]
);

export const erpSaleOrderHistory = mysqlTable(
  "erp_sale_order_history",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    saleOrderId: bigint("sale_order_id", { mode: "number" }).notNull(),
    fromStatus: mysqlEnum("from_status", [
      "draft",
      "confirmed",
      "fulfilled",
      "cancelled",
    ]),
    toStatus: mysqlEnum("to_status", [
      "draft",
      "confirmed",
      "fulfilled",
      "cancelled",
    ]).notNull(),
    reason: varchar({ length: 500 }),
    changedBy: varchar("changed_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_erp_sale_history_order_date").on(
      table.saleOrderId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_erp_soh_order",
      columns: [table.saleOrderId],
      foreignColumns: [erpSaleOrders.id],
    }),
  ]
);

export const erpSaleOrderEvents = mysqlTable(
  "erp_sale_order_events",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    saleOrderId: bigint("sale_order_id", { mode: "number" }).notNull(),
    eventType: mysqlEnum("event_type", [
      "created",
      "updated",
      "confirmed",
      "stage_transition",
      "cancelled",
      "address_corrected",
      "payment_registered",
      "document_added",
      "document_removed",
      "duplicated",
      "quote_status_changed",
      "quote_converted",
      "archived",
      "financial_adjusted",
    ]).notNull(),
    fromStage: mysqlEnum("from_stage", [
      "created",
      "confirmed",
      "separation",
      "shipped",
      "received",
      "completed",
    ]),
    toStage: mysqlEnum("to_stage", [
      "created",
      "confirmed",
      "separation",
      "shipped",
      "received",
      "completed",
    ]),
    reason: varchar({ length: 500 }),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    idempotencyKey: varchar("idempotency_key", { length: 100 }),
    payloadHash: varchar("payload_hash", { length: 64 }),
    changedBy: varchar("changed_by", { length: 80 }).notNull(),
    changedByNameSnapshot: varchar("changed_by_name_snapshot", { length: 180 }),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_events_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_sale_events_tenant_key").on(
      table.clientId,
      table.idempotencyKey
    ),
    index("idx_erp_sale_events_order_date").on(
      table.clientId,
      table.saleOrderId,
      table.createdAt
    ),
    foreignKey({
      name: "fk_erp_sale_events_order",
      columns: [table.clientId, table.saleOrderId],
      foreignColumns: [erpSaleOrders.clientId, erpSaleOrders.id],
    }).onDelete("restrict"),
  ]
);

export const erpSaleDocuments = mysqlTable(
  "erp_sale_documents",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    saleOrderId: bigint("sale_order_id", { mode: "number" }).notNull(),
    clientFileId: bigint("client_file_id", { mode: "number" }).notNull(),
    documentType: mysqlEnum("document_type", [
      "invoice",
      "content_declaration",
      "quote_pdf",
      "other",
    ]).notNull(),
    uploadIdempotencyKey: varchar("upload_idempotency_key", { length: 36 }).notNull(),
    uploadPayloadHash: varchar("upload_payload_hash", { length: 64 }).notNull(),
    state: mysqlEnum("state", ["active", "pending_delete", "deleted", "pending_upload"])
      .default("active")
      .notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    deletedBy: varchar("deleted_by", { length: 80 }),
    pendingDeleteAt: timestamp("pending_delete_at", { mode: "string" }),
    deletedAt: timestamp("deleted_at", { mode: "string" }),
  },
  table => [
    uniqueIndex("uq_erp_sale_documents_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_sale_documents_file").on(table.clientFileId),
    uniqueIndex("uq_erp_sale_documents_tenant_upload_key").on(
      table.clientId,
      table.uploadIdempotencyKey
    ),
    index("idx_erp_sale_documents_order_state_date").on(
      table.clientId,
      table.saleOrderId,
      table.state,
      table.createdAt
    ),
    index("idx_erp_sale_documents_pending_delete").on(
      table.state,
      table.pendingDeleteAt
    ),
    foreignKey({
      name: "fk_erp_sale_document_order",
      columns: [table.clientId, table.saleOrderId],
      foreignColumns: [erpSaleOrders.clientId, erpSaleOrders.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_sale_document_client_file",
      columns: [table.clientId, table.clientFileId],
      foreignColumns: [
        megadeskCrmClientFiles.clientId,
        megadeskCrmClientFiles.id,
      ],
    }).onDelete("restrict"),
  ]
);

export const erpSaleOrderFulfillments = mysqlTable(
  "erp_sale_order_fulfillments",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    saleOrderId: bigint("sale_order_id", { mode: "number" }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    fulfilledBy: varchar("fulfilled_by", { length: 80 }).notNull(),
    fulfilledAt: timestamp("fulfilled_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_fulfillments_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_sale_fulfillments_tenant_idempotency").on(
      table.clientId,
      table.idempotencyKey
    ),
    uniqueIndex("uq_erp_sale_fulfillments_order").on(table.saleOrderId),
    foreignKey({
      name: "fk_erp_sof_order",
      columns: [table.saleOrderId],
      foreignColumns: [erpSaleOrders.id],
    }),
  ]
);

export const erpSaleOrderFulfillmentItems = mysqlTable(
  "erp_sale_order_fulfillment_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    fulfillmentId: bigint("fulfillment_id", { mode: "number" }).notNull(),
    saleOrderItemId: bigint("sale_order_item_id", { mode: "number" }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    inventoryItemId: bigint("inventory_item_id", { mode: "number" }),
    quantity: decimal({ precision: 18, scale: 3 }).notNull(),
    stockMovementId: bigint("stock_movement_id", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_sale_fulfillment_item_order_item").on(
      table.fulfillmentId,
      table.saleOrderItemId
    ),
    uniqueIndex("uq_erp_sale_fulfillment_item_movement").on(
      table.stockMovementId
    ),
    index("idx_erp_sale_fulfillment_item_inventory_item").on(
      table.inventoryItemId
    ),
    foreignKey({
      name: "fk_erp_sofi_fulfillment",
      columns: [table.fulfillmentId],
      foreignColumns: [erpSaleOrderFulfillments.id],
    }),
    foreignKey({
      name: "fk_erp_sofi_order_item",
      columns: [table.saleOrderItemId],
      foreignColumns: [erpSaleOrderItems.id],
    }),
    foreignKey({
      name: "fk_erp_sofi_product",
      columns: [table.productId],
      foreignColumns: [erpProducts.id],
    }),
    foreignKey({
      name: "fk_erp_sofi_movement",
      columns: [table.stockMovementId],
      foreignColumns: [erpStockMovements.id],
    }),
  ]
);

export const erpFinancialAccounts = mysqlTable(
  "erp_financial_accounts",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 180 }).notNull(),
    type: mysqlEnum(["cash", "bank"]).notNull(),
    initialBalanceCents: bigint("initial_balance_cents", {
      mode: "number",
    }).notNull(),
    currentBalanceCents: bigint("current_balance_cents", {
      mode: "number",
    }).notNull(),
    allowNegative: boolean("allow_negative").default(false).notNull(),
    active: boolean().default(true).notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fin_accounts_tenant_public").on(t.clientId, t.publicId),
    uniqueIndex("uq_erp_fin_accounts_tenant_name").on(t.clientId, t.name),
    index("idx_erp_fin_accounts_tenant_active").on(t.clientId, t.active),
  ]
);

export const erpFinancialCategories = mysqlTable(
  "erp_financial_categories",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar({ length: 180 }).notNull(),
    direction: mysqlEnum(["payable", "receivable", "both"]).notNull(),
    active: boolean().default(true).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fin_categories_tenant_public").on(
      t.clientId,
      t.publicId
    ),
    uniqueIndex("uq_erp_fin_categories_tenant_name").on(t.clientId, t.name),
    index("idx_erp_fin_categories_tenant_active").on(t.clientId, t.active),
  ]
);

export const erpFinancialEntries = mysqlTable(
  "erp_financial_entries",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    documentNumber: varchar("document_number", { length: 80 }).notNull(),
    direction: mysqlEnum(["payable", "receivable"]).notNull(),
    status: mysqlEnum(["open", "settled", "cancelled"])
      .default("open")
      .notNull(),
    description: varchar({ length: 500 }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    categoryId: bigint("category_id", { mode: "number" }).notNull(),
    financialAccountId: bigint("financial_account_id", { mode: "number" }),
    supplierId: bigint("supplier_id", { mode: "number" }),
    crmClientId: varchar("crm_client_id", { length: 80 }),
    sourceType: mysqlEnum("source_type", [
      "manual",
      "purchase_order",
      "sales_order",
    ]).notNull(),
    sourcePublicId: varchar("source_public_id", { length: 36 }),
    sourceInstallment: int("source_installment").default(1).notNull(),
    partyNameSnapshot: varchar("party_name_snapshot", { length: 255 }),
    notes: text(),
    settledAt: timestamp("settled_at", { mode: "string" }),
    settledBy: varchar("settled_by", { length: 80 }),
    cancelledAt: timestamp("cancelled_at", { mode: "string" }),
    cancelledBy: varchar("cancelled_by", { length: 80 }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fin_entries_tenant_public").on(t.clientId, t.publicId),
    uniqueIndex("uq_erp_fin_entries_tenant_id").on(t.clientId, t.id),
    uniqueIndex("uq_erp_fin_entries_tenant_source_installment").on(
      t.clientId,
      t.sourceType,
      t.sourcePublicId,
      t.sourceInstallment
    ),
    index("idx_erp_fin_entries_tenant_status_due").on(
      t.clientId,
      t.status,
      t.dueDate
    ),
    index("idx_erp_fin_entries_tenant_direction_issue").on(
      t.clientId,
      t.direction,
      t.issueDate
    ),
    foreignKey({
      name: "fk_erp_fin_entry_category",
      columns: [t.categoryId],
      foreignColumns: [erpFinancialCategories.id],
    }),
    foreignKey({
      name: "fk_erp_fin_entry_account",
      columns: [t.financialAccountId],
      foreignColumns: [erpFinancialAccounts.id],
    }),
    foreignKey({
      name: "fk_erp_fin_entry_supplier",
      columns: [t.supplierId],
      foreignColumns: [erpSuppliers.id],
    }),
  ]
);

export const erpFinancialSettlements = mysqlTable(
  "erp_financial_settlements",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    financialEntryId: bigint("financial_entry_id", {
      mode: "number",
    }).notNull(),
    financialAccountId: bigint("financial_account_id", {
      mode: "number",
    }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    settledBy: varchar("settled_by", { length: 80 }).notNull(),
    settledAt: timestamp("settled_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fin_settlements_tenant_public").on(
      t.clientId,
      t.publicId
    ),
    index("idx_erp_fin_settlements_tenant_entry").on(
      t.clientId,
      t.financialEntryId
    ),
    uniqueIndex("uq_erp_fin_settlements_tenant_key").on(
      t.clientId,
      t.idempotencyKey
    ),
    foreignKey({
      name: "fk_erp_fin_settlement_entry",
      columns: [t.financialEntryId],
      foreignColumns: [erpFinancialEntries.id],
    }),
    foreignKey({
      name: "fk_erp_fin_settlement_account",
      columns: [t.financialAccountId],
      foreignColumns: [erpFinancialAccounts.id],
    }),
  ]
);

export const erpFinancialLedger = mysqlTable(
  "erp_financial_ledger",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    financialAccountId: bigint("financial_account_id", {
      mode: "number",
    }).notNull(),
    financialEntryId: bigint("financial_entry_id", { mode: "number" }),
    settlementId: bigint("settlement_id", { mode: "number" }),
    type: mysqlEnum([
      "opening_balance",
      "payable_settlement",
      "receivable_settlement",
    ]).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    previousBalanceCents: bigint("previous_balance_cents", {
      mode: "number",
    }).notNull(),
    resultingBalanceCents: bigint("resulting_balance_cents", {
      mode: "number",
    }).notNull(),
    occurredAt: timestamp("occurred_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    metadata: text(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fin_ledger_tenant_public").on(t.clientId, t.publicId),
    uniqueIndex("uq_erp_fin_ledger_settlement").on(t.settlementId),
    index("idx_erp_fin_ledger_tenant_account_date").on(
      t.clientId,
      t.financialAccountId,
      t.occurredAt
    ),
    foreignKey({
      name: "fk_erp_fin_ledger_account",
      columns: [t.financialAccountId],
      foreignColumns: [erpFinancialAccounts.id],
    }),
    foreignKey({
      name: "fk_erp_fin_ledger_entry",
      columns: [t.financialEntryId],
      foreignColumns: [erpFinancialEntries.id],
    }),
    foreignKey({
      name: "fk_erp_fin_ledger_settlement",
      columns: [t.settlementId],
      foreignColumns: [erpFinancialSettlements.id],
    }),
  ]
);

export const erpPurchaseOrderInstallments = mysqlTable(
  "erp_purchase_order_installments",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    purchaseOrderId: bigint("purchase_order_id", { mode: "number" }).notNull(),
    installmentNumber: int("installment_number").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    financialEntryId: bigint("financial_entry_id", { mode: "number" }),
    createdAt: timestamp("created_at", { mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_erp_purchase_installments_tenant_public").on(
      table.clientId,
      table.publicId
    ),
    uniqueIndex("uq_erp_purchase_installments_order_number").on(
      table.purchaseOrderId,
      table.installmentNumber
    ),
    uniqueIndex("uq_erp_purchase_installments_financial_entry").on(
      table.financialEntryId
    ),
    foreignKey({
      name: "fk_erp_purchase_installment_order",
      columns: [table.clientId, table.purchaseOrderId],
      foreignColumns: [erpPurchaseOrders.clientId, erpPurchaseOrders.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_erp_purchase_installment_financial_entry",
      columns: [table.clientId, table.financialEntryId],
      foreignColumns: [erpFinancialEntries.clientId, erpFinancialEntries.id],
    }).onDelete("restrict"),
  ]
);

export const erpFiscalSettings = mysqlTable(
  "erp_fiscal_settings",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    taxRegime: mysqlEnum("tax_regime", [
      "mei",
      "simples_nacional",
      "lucro_presumido",
      "lucro_real",
      "other",
    ]).notNull(),
    taxpayerIndicator: mysqlEnum("taxpayer_indicator", [
      "taxpayer",
      "exempt",
      "non_taxpayer",
    ]).notNull(),
    stateRegistration: varchar("state_registration", { length: 30 }),
    municipalRegistration: varchar("municipal_registration", { length: 30 }),
    mainCnae: varchar("main_cnae", { length: 10 }),
    ibgeCityCode: varchar("ibge_city_code", { length: 7 }),
    environment: mysqlEnum(["homologation", "production"])
      .default("homologation")
      .notNull(),
    provider: mysqlEnum(["none"]).default("none").notNull(),
    status: mysqlEnum(["incomplete", "ready_for_integration"])
      .default("incomplete")
      .notNull(),
    updatedBy: varchar("updated_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fiscal_settings_tenant").on(t.clientId),
    uniqueIndex("uq_erp_fiscal_settings_public").on(t.clientId, t.publicId),
  ]
);

export const erpFiscalSettingsHistory = mysqlTable(
  "erp_fiscal_settings_history",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    settingsId: bigint("settings_id", { mode: "number" }).notNull(),
    operation: mysqlEnum(["created", "updated"]).notNull(),
    status: mysqlEnum(["incomplete", "ready_for_integration"]).notNull(),
    changedFields: text("changed_fields").notNull(),
    changedBy: varchar("changed_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  t => [
    index("idx_erp_fiscal_settings_history_tenant_date").on(
      t.clientId,
      t.createdAt
    ),
    foreignKey({
      name: "fk_erp_fiscal_settings_history_settings",
      columns: [t.settingsId],
      foreignColumns: [erpFiscalSettings.id],
    }),
  ]
);

export const erpProductFiscalProfiles = mysqlTable(
  "erp_product_fiscal_profiles",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    productId: bigint("product_id", { mode: "number" }).notNull(),
    ncm: varchar({ length: 8 }),
    cest: varchar({ length: 7 }),
    defaultOutboundCfop: varchar("default_outbound_cfop", { length: 4 }),
    defaultInboundCfop: varchar("default_inbound_cfop", { length: 4 }),
    goodsOrigin: varchar("goods_origin", { length: 2 }),
    fiscalUnit: varchar("fiscal_unit", { length: 12 }).notNull(),
    gtin: varchar({ length: 14 }),
    serviceCode: varchar("service_code", { length: 20 }),
    operationNature: varchar("operation_nature", { length: 120 }),
    internalNotes: text("internal_notes"),
    completeness: mysqlEnum(["incomplete", "complete"])
      .default("incomplete")
      .notNull(),
    updatedBy: varchar("updated_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_product_fiscal_tenant_public").on(
      t.clientId,
      t.publicId
    ),
    uniqueIndex("uq_erp_product_fiscal_product").on(t.productId),
    index("idx_erp_product_fiscal_tenant_complete").on(
      t.clientId,
      t.completeness
    ),
    foreignKey({
      name: "fk_erp_product_fiscal_product",
      columns: [t.productId],
      foreignColumns: [erpProducts.id],
    }),
  ]
);

export const erpFiscalDocumentSequences = mysqlTable(
  "erp_fiscal_document_sequences",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    year: int().notNull(),
    nextNumber: int("next_number").default(1).notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fiscal_sequence_tenant_year").on(t.clientId, t.year),
  ]
);

export const erpFiscalDocuments = mysqlTable(
  "erp_fiscal_documents",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    internalNumber: varchar("internal_number", { length: 32 }).notNull(),
    type: mysqlEnum(["sale", "purchase", "manual"]).notNull(),
    status: mysqlEnum(["draft", "ready_for_integration", "cancelled"])
      .default("draft")
      .notNull(),
    internalIssueDate: date("internal_issue_date", {
      mode: "string",
    }).notNull(),
    sourcePublicId: varchar("source_public_id", { length: 36 }),
    partyNameSnapshot: varchar("party_name_snapshot", {
      length: 255,
    }).notNull(),
    partyDocumentSnapshot: varchar("party_document_snapshot", { length: 30 }),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    internalNotes: text("internal_notes"),
    cancelledAt: timestamp("cancelled_at", { mode: "string" }),
    cancelledBy: varchar("cancelled_by", { length: 80 }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    createdBy: varchar("created_by", { length: 80 }).notNull(),
    updatedBy: varchar("updated_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fiscal_documents_tenant_public").on(
      t.clientId,
      t.publicId
    ),
    uniqueIndex("uq_erp_fiscal_documents_tenant_number").on(
      t.clientId,
      t.internalNumber
    ),
    uniqueIndex("uq_erp_fiscal_documents_tenant_source").on(
      t.clientId,
      t.type,
      t.sourcePublicId
    ),
    index("idx_erp_fiscal_documents_tenant_status_date").on(
      t.clientId,
      t.status,
      t.internalIssueDate
    ),
  ]
);

export const erpFiscalDocumentItems = mysqlTable(
  "erp_fiscal_document_items",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    fiscalDocumentId: bigint("fiscal_document_id", {
      mode: "number",
    }).notNull(),
    productPublicId: varchar("product_public_id", { length: 36 }),
    productNameSnapshot: varchar("product_name_snapshot", {
      length: 180,
    }).notNull(),
    skuSnapshot: varchar("sku_snapshot", { length: 80 }),
    quantityMillis: bigint("quantity_millis", { mode: "number" }).notNull(),
    unitAmountCents: bigint("unit_amount_cents", { mode: "number" }).notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
    fiscalProfileSnapshot: text("fiscal_profile_snapshot"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fiscal_items_document_public").on(
      t.fiscalDocumentId,
      t.publicId
    ),
    index("idx_erp_fiscal_items_tenant_document").on(
      t.clientId,
      t.fiscalDocumentId
    ),
    foreignKey({
      name: "fk_erp_fiscal_items_document",
      columns: [t.fiscalDocumentId],
      foreignColumns: [erpFiscalDocuments.id],
    }),
  ]
);

export const erpFiscalDocumentHistory = mysqlTable(
  "erp_fiscal_document_history",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    fiscalDocumentId: bigint("fiscal_document_id", {
      mode: "number",
    }).notNull(),
    fromStatus: mysqlEnum("from_status", [
      "draft",
      "ready_for_integration",
      "cancelled",
    ]),
    toStatus: mysqlEnum("to_status", [
      "draft",
      "ready_for_integration",
      "cancelled",
    ]).notNull(),
    reason: varchar({ length: 500 }),
    changedBy: varchar("changed_by", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  t => [
    index("idx_erp_fiscal_history_tenant_document_date").on(
      t.clientId,
      t.fiscalDocumentId,
      t.createdAt
    ),
    foreignKey({
      name: "fk_erp_fiscal_history_document",
      columns: [t.fiscalDocumentId],
      foreignColumns: [erpFiscalDocuments.id],
    }),
  ]
);

export const erpFiscalOperations = mysqlTable(
  "erp_fiscal_operations",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    operation: mysqlEnum(["create_source", "create_manual", "ready"]).notNull(),
    fiscalDocumentId: bigint("fiscal_document_id", {
      mode: "number",
    }).notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  t => [
    uniqueIndex("uq_erp_fiscal_operations_tenant_key").on(
      t.clientId,
      t.idempotencyKey
    ),
    foreignKey({
      name: "fk_erp_fiscal_operations_document",
      columns: [t.fiscalDocumentId],
      foreignColumns: [erpFiscalDocuments.id],
    }),
  ]
);

export const megadeskCrmQuoteTemplates = mysqlTable(
  "megadesk_crm_quote_templates",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    publicId: varchar("public_id", { length: 36 }).notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    niche: varchar("niche", { length: 50 }).default("automotive"),
    backgroundImageUrl: text("background_image_url"),
    layoutConfig: json("layout_config"),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_crm_quote_templates_tenant_public").on(
      table.clientId,
      table.publicId
    ),
  ]
);

export type MegadeskCrmQuoteTemplate = typeof megadeskCrmQuoteTemplates.$inferSelect;
export type MegadeskCrmQuoteTemplateInsert = typeof megadeskCrmQuoteTemplates.$inferInsert;

export const megadeskErpServices = mysqlTable(
  "megadesk_erp_services",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    code: varchar("code", { length: 50 }),
    category: varchar("category", { length: 100 }),
    price: decimal("price", { precision: 12, scale: 2 }).notNull(),
    estimatedCost: decimal("estimated_cost", { precision: 12, scale: 2 })
      .default("0.00")
      .notNull(),
    estimatedMinutes: int("estimated_minutes"),
    description: text("description"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_megadesk_erp_services_tenant").on(table.clientId),
    index("idx_megadesk_erp_services_tenant_name").on(table.clientId, table.name),
    index("idx_megadesk_erp_services_tenant_category").on(table.clientId, table.category),
    index("idx_megadesk_erp_services_tenant_active").on(table.clientId, table.isActive),
    index("idx_megadesk_erp_services_tenant_code").on(table.clientId, table.code),
  ]
);

export type MegadeskErpService = typeof megadeskErpServices.$inferSelect;
export type MegadeskErpServiceInsert = typeof megadeskErpServices.$inferInsert;

export const megadeskAdminHermesMessages = mysqlTable(
  "megadesk_admin_hermes_messages",
  {
    id: bigint({ mode: "number" }).autoincrement().primaryKey().notNull(),
    adminUserId: varchar("admin_user_id", { length: 100 }).notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    content: text("content").notNull(),
    metadataJson: json("metadata_json"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_admin_hermes_messages_user_created").on(
      table.adminUserId,
      table.createdAt
    ),
  ]
);

export type MegadeskAdminHermesMessage = typeof megadeskAdminHermesMessages.$inferSelect;
export type MegadeskAdminHermesMessageInsert = typeof megadeskAdminHermesMessages.$inferInsert;

export const megadeskDomainIaUserPreferences = mysqlTable(
  "megadesk_domain_ia_user_preferences",
  {
    id: varchar("id", { length: 255 }).primaryKey().notNull(),
    tenantId: varchar("tenant_id", { length: 191 }).notNull(),
    userId: varchar("user_id", { length: 191 }).notNull(),
    preferredName: varchar("preferred_name", { length: 100 }),
    honorific: varchar("honorific", { length: 50 }),
    communicationStyle: varchar("communication_style", { length: 100 }),
    customRulesJson: text("custom_rules_json"),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_ia_user_preferences_tenant_user").on(table.tenantId, table.userId),
  ]
);

export type MegadeskDomainIaUserPreference = typeof megadeskDomainIaUserPreferences.$inferSelect;
export type MegadeskDomainIaUserPreferenceInsert = typeof megadeskDomainIaUserPreferences.$inferInsert;

export const megadeskAiThreads = mysqlTable(
  "megadesk_ai_threads",
  {
    id: varchar("id", { length: 255 }).primaryKey().notNull(),
    tenantId: varchar("tenant_id", { length: 255 }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    title: text("title").default("Nova Conversa").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("idx_ai_threads_tenant_user_updated").on(table.tenantId, table.userId, table.updatedAt),
  ]
);

export type MegadeskAiThread = typeof megadeskAiThreads.$inferSelect;
export type MegadeskAiThreadInsert = typeof megadeskAiThreads.$inferInsert;

export const megadeskAiMessages = mysqlTable(
  "megadesk_ai_messages",
  {
    id: varchar("id", { length: 255 }).primaryKey().notNull(),
    threadId: varchar("thread_id", { length: 255 })
      .notNull()
      .references(() => megadeskAiThreads.id, { onDelete: "cascade" }),
    role: mysqlEnum("role", ["user", "assistant", "system"]).notNull(),
    content: text("content").notNull(),
    toolInvocations: json("tool_invocations"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  table => [
    index("idx_ai_messages_thread_created").on(table.threadId, table.createdAt),
  ]
);

export type MegadeskAiMessage = typeof megadeskAiMessages.$inferSelect;
export type MegadeskAiMessageInsert = typeof megadeskAiMessages.$inferInsert;

export const megadeskAiRoutines = mysqlTable(
  "megadesk_ai_routines",
  {
    id: varchar("id", { length: 255 }).primaryKey().notNull(),
    tenantId: varchar("tenant_id", { length: 255 }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    scheduleTime: varchar("schedule_time", { length: 10 }).notNull(),
    scheduleDays: json("schedule_days").$type<string[]>().notNull(),
    triggerType: varchar("trigger_type", { length: 50 }).notNull(),
    promptInstruction: text("prompt_instruction").notNull(),
    actionTarget: varchar("action_target", { length: 50 }).default("chat_thread").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    lastRunAt: timestamp("last_run_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("idx_ai_routines_tenant_active").on(table.tenantId, table.isActive),
  ]
);

export type MegadeskAiRoutine = typeof megadeskAiRoutines.$inferSelect;
export type MegadeskAiRoutineInsert = typeof megadeskAiRoutines.$inferInsert;

export const megadeskAiRoutineLogs = mysqlTable(
  "megadesk_ai_routine_logs",
  {
    id: varchar("id", { length: 255 }).primaryKey().notNull(),
    routineId: varchar("routine_id", { length: 255 })
      .notNull()
      .references(() => megadeskAiRoutines.id, { onDelete: "cascade" }),
    tenantId: varchar("tenant_id", { length: 255 }).notNull(),
    status: mysqlEnum("status", ["success", "warning", "error"]).notNull(),
    outputSummary: text("output_summary"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  table => [
    index("idx_ai_routine_logs_routine_created").on(table.routineId, table.createdAt),
  ]
);

export type MegadeskAiRoutineLog = typeof megadeskAiRoutineLogs.$inferSelect;
export type MegadeskAiRoutineLogInsert = typeof megadeskAiRoutineLogs.$inferInsert;

export const megadeskAiUsageLogs = mysqlTable(
  "megadesk_ai_usage_logs",
  {
    id: varchar("id", { length: 36 }).primaryKey().notNull(),
    tenantId: varchar("tenant_id", { length: 36 }).notNull(),
    userId: varchar("user_id", { length: 36 }),
    featureSource: varchar("feature_source", { length: 32 }).notNull(),
    conversationId: varchar("conversation_id", { length: 36 }),
    promptTokens: int("prompt_tokens").notNull(),
    completionTokens: int("completion_tokens").notNull(),
    totalTokens: int("total_tokens").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  table => [
    index("idx_ai_usage_tenant_created").on(table.tenantId, table.createdAt),
    index("idx_ai_usage_tenant_user").on(table.tenantId, table.userId),
  ]
);

export type MegadeskAiUsageLog = typeof megadeskAiUsageLogs.$inferSelect;
export type MegadeskAiUsageLogInsert = typeof megadeskAiUsageLogs.$inferInsert;

export const megadeskCrmProspectingQueue = mysqlTable(
  "megadesk_crm_prospecting_queue",
  {
    id: varchar("id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 80 }).notNull(),
    userId: varchar("user_id", { length: 80 }).notNull(),
    leadId: varchar("lead_id", { length: 80 }).notNull(),
    companyName: varchar("company_name", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 32 }).notNull(),
    messageText: text("message_text").notNull(),
    status: mysqlEnum("status", [
      "pending",
      "sent",
      "failed",
      "cancelled",
      "skipped",
    ])
      .default("pending")
      .notNull(),
    dailyLimit: int("daily_limit").default(40).notNull(),
    windowStart: varchar("window_start", { length: 5 }).default("08:30").notNull(),
    windowEnd: varchar("window_end", { length: 5 }).default("18:30").notNull(),
    allowSaturdayMorning: tinyint("allow_saturday_morning").default(0).notNull(),
    scheduledFor: timestamp("scheduled_for", { mode: "string" }).notNull(),
    sentAt: timestamp("sent_at", { mode: "string" }),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_crm_prospecting_queue_tenant_status").on(
      table.clientId,
      table.status,
      table.scheduledFor
    ),
    index("idx_crm_prospecting_queue_phone").on(
      table.clientId,
      table.phone,
      table.sentAt
    ),
    index("idx_crm_prospecting_queue_lead").on(table.clientId, table.leadId),
  ]
);

export type MegadeskCrmProspectingQueue =
  typeof megadeskCrmProspectingQueue.$inferSelect;
export type MegadeskCrmProspectingQueueInsert =
  typeof megadeskCrmProspectingQueue.$inferInsert;

export const megadeskCrmProspectingUsageLogs = mysqlTable(
  "megadesk_crm_prospecting_usage_logs",
  {
    id: int("id").autoincrement().primaryKey().notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }).notNull(),
    userName: varchar("user_name", { length: 191 }),
    provider: varchar("provider", { length: 32 }).notNull(),
    niche: varchar("niche", { length: 255 }).notNull(),
    city: varchar("city", { length: 120 }).notNull(),
    state: varchar("state", { length: 16 }).notNull(),
    requestedLimit: int("requested_limit").notNull(),
    resultsCount: int("results_count").notNull(),
    creditsUsed: int("credits_used").notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
  },
  table => [
    index("idx_crm_prospecting_usage_client_created").on(
      table.clientId,
      table.createdAt
    ),
  ]
);

export type MegadeskCrmProspectingUsageLog =
  typeof megadeskCrmProspectingUsageLogs.$inferSelect;
export type MegadeskCrmProspectingUsageLogInsert =
  typeof megadeskCrmProspectingUsageLogs.$inferInsert;

export const megadeskCrmProspectingSearches = mysqlTable(
  "megadesk_crm_prospecting_searches",
  {
    id: varchar("id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }).notNull(),
    niche: varchar("niche", { length: 255 }).notNull(),
    searchedTermsJson: text("searched_terms_json").notNull(),
    city: varchar("city", { length: 120 }).notNull(),
    state: varchar("state", { length: 16 }).notNull(),
    resultsJson: longtext("results_json").notNull(),
    resultsCount: int("results_count").default(0).notNull(),
    creditsUsed: int("credits_used").default(0).notNull(),
    createdAt: timestamp("created_at", { mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    index("idx_crm_prospecting_searches_client_created").on(
      table.clientId,
      table.createdAt
    ),
  ]
);

export type MegadeskCrmProspectingSearch =
  typeof megadeskCrmProspectingSearches.$inferSelect;
export type MegadeskCrmProspectingSearchInsert =
  typeof megadeskCrmProspectingSearches.$inferInsert;

export const megadeskCrmProspectingAiProfiles = mysqlTable(
  "megadesk_crm_prospecting_ai_profiles",
  {
    id: varchar("id", { length: 80 }).primaryKey().notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    companyPresentation: text("company_presentation").notNull(),
    outreachObjective: text("outreach_objective").notNull(),
    toneAndRules: text("tone_and_rules").notNull(),
    qualificationCriteria: text("qualification_criteria").notNull(),
    handoffMessage: text("handoff_message"),
    conversationStyle: varchar("conversation_style", { length: 40 })
      .default("natural_consultivo")
      .notNull(),
    responseLength: varchar("response_length", { length: 32 })
      .default("curto")
      .notNull(),
    autoGreeting: tinyint("auto_greeting").default(1).notNull(),
    companyPhone: varchar("company_phone", { length: 40 }),
    companyEmail: varchar("company_email", { length: 191 }),
    companyWebsite: varchar("company_website", { length: 500 }),
    companySummary: text("company_summary"),
    attendantName: varchar("attendant_name", { length: 120 }),
    attendantRole: varchar("attendant_role", { length: 120 }),
    elevatorPitch: text("elevator_pitch"),
    productsAndServices: text("products_and_services"),
    whatWeDoNotDo: text("what_we_do_not_do"),
    serviceRegion: varchar("service_region", { length: 255 }),
    faqAndObjections: text("faq_and_objections"),
    instagramOrSocial: varchar("instagram_or_social", { length: 255 }),
    portfolioTriggers: text("portfolio_triggers"),
    portfolioFilesJson: longtext("portfolio_files_json"),
    userIdentitiesJson: longtext("user_identities_json"),
    updatedAt: timestamp("updated_at", { mode: "string" })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  table => [
    uniqueIndex("uq_crm_prospecting_ai_profile_client").on(table.clientId),
  ]
);

export type MegadeskCrmProspectingAiProfile =
  typeof megadeskCrmProspectingAiProfiles.$inferSelect;
export type MegadeskCrmProspectingAiProfileInsert =
  typeof megadeskCrmProspectingAiProfiles.$inferInsert;
