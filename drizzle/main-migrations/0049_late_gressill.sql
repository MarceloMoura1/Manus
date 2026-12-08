ALTER TABLE `megadesk_domain_conversations_messages` ADD `edited_at` timestamp;--> statement-breakpoint
ALTER TABLE `megadesk_domain_clients` ADD `niche_profile` varchar(32) DEFAULT 'personalizado' NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_domain_clients` ADD `enabled_modules` json;