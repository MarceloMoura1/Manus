CREATE TABLE `megadesk_crm_prospecting_ai_profiles` (
	`id` varchar(80) NOT NULL,
	`client_id` varchar(64) NOT NULL,
	`company_presentation` text NOT NULL,
	`outreach_objective` text NOT NULL,
	`tone_and_rules` text NOT NULL,
	`qualification_criteria` text NOT NULL,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `megadesk_crm_prospecting_ai_profiles_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_crm_prospecting_ai_profile_client` UNIQUE(`client_id`)
);
