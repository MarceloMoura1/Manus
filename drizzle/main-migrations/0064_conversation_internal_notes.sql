-- Incremental migration 0064: Internal-only team notes per conversation
-- Never sent to WhatsApp / Evolution API and isolated by client_id.
CREATE TABLE IF NOT EXISTS `megadesk_conversation_internal_notes` (
  `id` BIGINT AUTO_INCREMENT NOT NULL,
  `note_id` VARCHAR(80) NOT NULL,
  `client_id` VARCHAR(80) NOT NULL,
  `conversation_id` VARCHAR(80) NOT NULL,
  `author_user_id` VARCHAR(80) NULL,
  `author_name_snapshot` VARCHAR(180) NULL,
  `content` TEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `pk_megadesk_conversation_internal_notes` PRIMARY KEY (`id`),
  CONSTRAINT `uq_mcin_note_id` UNIQUE (`note_id`),
  INDEX `idx_mcin_client_conv` (`client_id`, `conversation_id`, `created_at`)
);

