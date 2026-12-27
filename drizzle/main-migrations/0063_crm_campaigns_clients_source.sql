ALTER TABLE `megadesk_crm_campaigns` MODIFY COLUMN `source` enum('clients','sales','funnel','tickets') NOT NULL DEFAULT 'clients';

