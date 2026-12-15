ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `conversation_style` varchar(40) DEFAULT 'natural_consultivo' NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `response_length` varchar(32) DEFAULT 'curto' NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `auto_greeting` tinyint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `company_phone` varchar(40);--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `company_email` varchar(191);--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `company_website` varchar(500);--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `company_summary` text;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `portfolio_triggers` text;--> statement-breakpoint
ALTER TABLE `megadesk_crm_prospecting_ai_profiles` ADD `portfolio_files_json` longtext;