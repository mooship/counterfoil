CREATE TABLE `preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`time_zone` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "preferences_id" CHECK("preferences"."id" in ('owner'))
);
