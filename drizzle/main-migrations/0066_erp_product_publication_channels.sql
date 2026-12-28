CREATE TABLE IF NOT EXISTS `erp_product_publication_channels` (
  `id` BIGINT AUTO_INCREMENT NOT NULL,
  `client_id` VARCHAR(80) NOT NULL,
  `product_id` BIGINT NOT NULL,
  `channel` VARCHAR(48) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `erp_product_publication_channels_pk` PRIMARY KEY (`id`),
  UNIQUE KEY `uq_eppc_client_product_channel` (`client_id`, `product_id`, `channel`),
  INDEX `idx_eppc_client_channel` (`client_id`, `channel`),
  INDEX `idx_eppc_client_product` (`client_id`, `product_id`)
);

