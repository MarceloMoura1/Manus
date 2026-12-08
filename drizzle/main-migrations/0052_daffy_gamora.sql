CREATE TABLE `megadesk_crm_prospecting_searches` (
	`id` varchar(80) NOT NULL,
	`client_id` varchar(64) NOT NULL,
	`user_id` varchar(64) NOT NULL,
	`niche` varchar(255) NOT NULL,
	`searched_terms_json` text NOT NULL,
	`city` varchar(120) NOT NULL,
	`state` varchar(16) NOT NULL,
	`results_json` longtext NOT NULL,
	`results_count` int NOT NULL DEFAULT 0,
	`credits_used` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `megadesk_crm_prospecting_searches_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_queue` ADD `window_start` varchar(5) DEFAULT '08:30' NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_queue` ADD `window_end` varchar(5) DEFAULT '18:30' NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_queue` ADD `allow_saturday_morning` tinyint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_crm_prospecting_searches_client_created` ON `megadesk_crm_prospecting_searches` (`client_id`,`created_at`);