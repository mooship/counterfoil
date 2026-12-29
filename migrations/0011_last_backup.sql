CREATE TABLE `backup_records` (
	`id` text PRIMARY KEY NOT NULL,
	`taken_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "backup_records_id" CHECK("backup_records"."id" in ('weekly'))
);
