CREATE TABLE `megadesk_crm_prospecting_usage_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` varchar(64) NOT NULL,
	`user_id` varchar(64) NOT NULL,
	`user_name` varchar(191),
	`provider` varchar(32) NOT NULL,
	`niche` varchar(255) NOT NULL,
	`city` varchar(120) NOT NULL,
	`state` varchar(16) NOT NULL,
	`requested_limit` int NOT NULL,
	`results_count` int NOT NULL,
	`credits_used` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `megadesk_crm_prospecting_usage_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `megadesk_domain_clients` ADD `monthly_prospecting_limit` int DEFAULT 100 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_crm_prospecting_usage_client_created` ON `megadesk_crm_prospecting_usage_logs` (`client_id`,`created_at`);