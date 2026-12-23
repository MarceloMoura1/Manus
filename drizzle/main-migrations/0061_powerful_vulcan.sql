ALTER TABLE `megadesk_company_settings` ADD `show_contact_avatars` tinyint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `megadesk_conversation_contacts` ADD `avatar_url` text;--> statement-breakpoint
ALTER TABLE `megadesk_conversation_contacts` ADD `avatar_fetched_at` timestamp;