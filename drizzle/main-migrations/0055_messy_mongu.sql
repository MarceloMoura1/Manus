ALTER TABLE `erp_products` ADD `technical_specs` text;--> statement-breakpoint
ALTER TABLE `erp_products` ADD `dimensions` varchar(120);--> statement-breakpoint
ALTER TABLE `erp_purchase_order_items` ADD `technical_specs` text;--> statement-breakpoint
ALTER TABLE `erp_purchase_order_items` ADD `dimensions` varchar(120);--> statement-breakpoint
ALTER TABLE `erp_sale_order_items` ADD `technical_specs` text;--> statement-breakpoint
ALTER TABLE `erp_sale_order_items` ADD `dimensions` varchar(120);--> statement-breakpoint
ALTER TABLE `erp_sale_orders` ADD `rental_start_date` varchar(32);--> statement-breakpoint
ALTER TABLE `erp_sale_orders` ADD `rental_end_date` varchar(32);