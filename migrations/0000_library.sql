-- WITHOUT ROWID is added by hand, because Drizzle cannot express it. With a row number,
-- a change could be replaced through that number, past the triggers that protect it.
CREATE TABLE `changes` (
	`id` text PRIMARY KEY NOT NULL,
	`actor` text NOT NULL,
	`client_name` text,
	`operation` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`before` text,
	`after` text,
	`undone_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT "changes_actor" CHECK("changes"."actor" in ('owner', 'assistant')),
	CONSTRAINT "changes_before" CHECK(json_valid("changes"."before")),
	CONSTRAINT "changes_after" CHECK(json_valid("changes"."after"))
) WITHOUT ROWID;

CREATE INDEX `changes_entity_id_id` ON `changes` (`entity_id`,`id`);
CREATE TABLE `genres` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

CREATE UNIQUE INDEX `genres_name` ON `genres` (`name`);
CREATE TABLE `idempotency_keys` (
	`key` text PRIMARY KEY NOT NULL,
	`request_hash` text NOT NULL,
	`response` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "idempotency_keys_response" CHECK(json_valid("idempotency_keys"."response"))
);

CREATE INDEX `idempotency_keys_expires_at` ON `idempotency_keys` (`expires_at`);
CREATE TABLE `seasons` (
	`id` text PRIMARY KEY NOT NULL,
	`title_id` text NOT NULL,
	`number` integer NOT NULL,
	`name` text,
	`episode_count` integer,
	`premiered_on` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "seasons_number" CHECK("seasons"."number" is null or (typeof("seasons"."number") = 'integer' and "seasons"."number" >= 0)),
	CONSTRAINT "seasons_premiered_on" CHECK("seasons"."premiered_on" is date("seasons"."premiered_on"))
);

CREATE UNIQUE INDEX `seasons_title_id_number` ON `seasons` (`title_id`,`number`);
CREATE TABLE `stub_tags` (
	`stub_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`stub_id`, `tag_id`),
	FOREIGN KEY (`stub_id`) REFERENCES `stubs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX `stub_tags_tag_id` ON `stub_tags` (`tag_id`);
CREATE TABLE `stubs` (
	`id` text PRIMARY KEY NOT NULL,
	`title_id` text NOT NULL,
	`status` text NOT NULL,
	`rating` integer,
	`reaction` text,
	`where_watched` text,
	`colour` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stubs_status" CHECK("stubs"."status" in ('want', 'watching', 'watched', 'paused', 'dropped')),
	CONSTRAINT "stubs_rating" CHECK("stubs"."rating" is null or (typeof("stubs"."rating") = 'integer' and "stubs"."rating" between 1 and 10)),
	CONSTRAINT "stubs_colour" CHECK("stubs"."colour" in (1, 2, 3, 4, 5, 6)),
	CONSTRAINT "stubs_version" CHECK("stubs"."version" is null or (typeof("stubs"."version") = 'integer' and "stubs"."version" >= 1))
);

CREATE UNIQUE INDEX `stubs_title_id` ON `stubs` (`title_id`);
CREATE INDEX `stubs_status_updated_at` ON `stubs` (`status`,`updated_at`);
CREATE INDEX `stubs_updated_at` ON `stubs` (`updated_at`);
CREATE TABLE `suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`title_id` text NOT NULL,
	`reason` text NOT NULL,
	`outcome` text DEFAULT 'open' NOT NULL,
	`outcome_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "suggestions_outcome" CHECK("suggestions"."outcome" in ('open', 'accepted', 'dismissed', 'already_seen'))
);

CREATE INDEX `suggestions_title_id` ON `suggestions` (`title_id`);
CREATE INDEX `suggestions_outcome_updated_at` ON `suggestions` (`outcome`,`updated_at`);
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

CREATE UNIQUE INDEX `tags_name` ON `tags` (`name`);
CREATE TABLE `taste_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "taste_rules_kind" CHECK("taste_rules"."kind" in ('avoid', 'prefer')),
	CONSTRAINT "taste_rules_active" CHECK("taste_rules"."active" in (0, 1))
);

CREATE INDEX `taste_rules_active_created_at` ON `taste_rules` (`active`,`created_at`);
CREATE TABLE `title_external_ids` (
	`title_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`provider`, `external_id`),
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX `title_external_ids_title_id` ON `title_external_ids` (`title_id`);
CREATE TABLE `title_genres` (
	`title_id` text NOT NULL,
	`genre_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`title_id`, `genre_id`),
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`genre_id`) REFERENCES `genres`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX `title_genres_genre_id` ON `title_genres` (`genre_id`);
CREATE TABLE `title_search_rows` (
	`row_number` integer PRIMARY KEY NOT NULL,
	`title_id` text NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX `title_search_rows_title_id` ON `title_search_rows` (`title_id`);
CREATE TABLE `titles` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`original_name` text,
	`alternative_names` text DEFAULT '[]' NOT NULL,
	`year` integer,
	`end_year` integer,
	`runtime_minutes` integer,
	`original_language` text,
	`overview` text,
	`image_ref` text,
	`source` text NOT NULL,
	`source_licence` text,
	`refreshed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "titles_kind" CHECK("titles"."kind" in ('film', 'series')),
	CONSTRAINT "titles_alternative_names" CHECK(json_valid("titles"."alternative_names") and json_type("titles"."alternative_names") = 'array')
);

CREATE TABLE `viewings` (
	`id` text PRIMARY KEY NOT NULL,
	`stub_id` text NOT NULL,
	`season_number` integer,
	`watched_on` text,
	`date_precision` text NOT NULL,
	`completed` integer NOT NULL,
	`rating` integer,
	`reaction` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`stub_id`) REFERENCES `stubs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "viewings_season_number" CHECK("viewings"."season_number" is null or (typeof("viewings"."season_number") = 'integer' and "viewings"."season_number" >= 0)),
	CONSTRAINT "viewings_watched_on" CHECK("viewings"."watched_on" is date("viewings"."watched_on")),
	CONSTRAINT "viewings_date_precision" CHECK("viewings"."date_precision" in ('day', 'month', 'year', 'unknown')),
	CONSTRAINT "viewings_unknown_date" CHECK(("viewings"."watched_on" is null) = ("viewings"."date_precision" = 'unknown')),
	CONSTRAINT "viewings_completed" CHECK("viewings"."completed" in (0, 1)),
	CONSTRAINT "viewings_rating" CHECK("viewings"."rating" is null or (typeof("viewings"."rating") = 'integer' and "viewings"."rating" between 1 and 10))
);

CREATE INDEX `viewings_stub_id_watched_on` ON `viewings` (`stub_id`,`watched_on`);
CREATE INDEX `viewings_watched_on` ON `viewings` (`watched_on`);