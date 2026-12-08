CREATE TABLE `megadesk_crm_prospecting_queue` (
	`id` varchar(80) NOT NULL,
	`client_id` varchar(80) NOT NULL,
	`user_id` varchar(80) NOT NULL,
	`lead_id` varchar(80) NOT NULL,
	`company_name` varchar(255) NOT NULL,
	`phone` varchar(32) NOT NULL,
	`message_text` text NOT NULL,
	`status` enum('pending','sent','failed','cancelled','skipped') NOT NULL DEFAULT 'pending',
	`daily_limit` int NOT NULL DEFAULT 40,
	`scheduled_for` timestamp NOT NULL,
	`sent_at` timestamp,
	`error_message` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `megadesk_crm_prospecting_queue_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_crm_prospecting_queue_tenant_status` ON `megadesk_crm_prospecting_queue` (`client_id`,`status`,`scheduled_for`);--> statement-breakpoint
CREATE INDEX `idx_crm_prospecting_queue_phone` ON `megadesk_crm_prospecting_queue` (`client_id`,`phone`,`sent_at`);--> statement-breakpoint
CREATE INDEX `idx_crm_prospecting_queue_lead` ON `megadesk_crm_prospecting_queue` (`client_id`,`lead_id`);