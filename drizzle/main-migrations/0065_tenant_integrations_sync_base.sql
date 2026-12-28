-- Incremental migration 0065: Tenant Integrations persistence, sync queue and history (Passo 2)
-- Strictly isolated per tenant (client_id). Does not modify legacy migrations or wa_* / Evolution tables.

CREATE TABLE IF NOT EXISTS `megadesk_tenant_integrations` (
  `id` BIGINT AUTO_INCREMENT NOT NULL,
  `client_id` VARCHAR(80) NOT NULL,
  `provider` VARCHAR(48) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `status` ENUM('active','attention','disconnected') NOT NULL DEFAULT 'disconnected',
  `status_message` VARCHAR(320) NOT NULL DEFAULT 'Nenhuma conexão configurada.',
  `identifier` VARCHAR(255) NOT NULL DEFAULT '',
  `credential_encrypted` TEXT NULL,
  `credential_preview` VARCHAR(32) NOT NULL DEFAULT '',
  `config_json` JSON NULL,
  `last_checked_at` TIMESTAMP NULL,
  `last_synced_at` TIMESTAMP NULL,
  `updated_by` VARCHAR(120) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `pk_megadesk_tenant_integrations` PRIMARY KEY (`id`),
  CONSTRAINT `uq_mti_client_provider` UNIQUE (`client_id`, `provider`),
  INDEX `idx_mti_client_status` (`client_id`, `status`)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `megadesk_integration_sync_queue` (
  `id` BIGINT AUTO_INCREMENT NOT NULL,
  `job_id` VARCHAR(36) NOT NULL,
  `client_id` VARCHAR(80) NOT NULL,
  `provider` VARCHAR(48) NOT NULL,
  `action` ENUM('health_check','manual_sync','scheduled_sync') NOT NULL DEFAULT 'manual_sync',
  `status` ENUM('pending','running','completed','failed','cancelled') NOT NULL DEFAULT 'pending',
  `attempts` INT NOT NULL DEFAULT 0,
  `max_attempts` INT NOT NULL DEFAULT 3,
  `requested_by` VARCHAR(120) NULL,
  `result_status` ENUM('success','warning','error') NULL,
  `result_summary` VARCHAR(500) NULL,
  `scheduled_for` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `started_at` TIMESTAMP NULL,
  `finished_at` TIMESTAMP NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `pk_megadesk_integration_sync_queue` PRIMARY KEY (`id`),
  CONSTRAINT `uq_misq_job_id` UNIQUE (`job_id`),
  INDEX `idx_misq_client_provider` (`client_id`, `provider`, `created_at`),
  INDEX `idx_misq_status_sched` (`status`, `scheduled_for`)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `megadesk_integration_sync_history` (
  `id` BIGINT AUTO_INCREMENT NOT NULL,
  `event_id` VARCHAR(36) NOT NULL,
  `client_id` VARCHAR(80) NOT NULL,
  `provider` VARCHAR(48) NOT NULL,
  `job_id` VARCHAR(36) NULL,
  `action` ENUM('config_saved','status_toggle','health_check','manual_sync','scheduled_sync','cleared') NOT NULL,
  `status` ENUM('success','warning','error') NOT NULL,
  `summary` VARCHAR(500) NOT NULL,
  `triggered_by` VARCHAR(120) NULL,
  `duration_ms` INT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `pk_megadesk_integration_sync_history` PRIMARY KEY (`id`),
  CONSTRAINT `uq_mish_event_id` UNIQUE (`event_id`),
  INDEX `idx_mish_client_created` (`client_id`, `created_at`),
  INDEX `idx_mish_client_provider` (`client_id`, `provider`, `created_at`)
);

