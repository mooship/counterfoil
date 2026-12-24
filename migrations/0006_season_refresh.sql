CREATE TABLE `scheduled_jobs` (
	`name` text PRIMARY KEY NOT NULL,
	`step_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`position` text,
	`steps_begun` integer NOT NULL,
	`done` integer NOT NULL,
	`failed` integer NOT NULL,
	`error_code` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "scheduled_jobs_steps_begun" CHECK("scheduled_jobs"."steps_begun" is null or (typeof("scheduled_jobs"."steps_begun") = 'integer' and "scheduled_jobs"."steps_begun" >= 0)),
	CONSTRAINT "scheduled_jobs_done" CHECK("scheduled_jobs"."done" is null or (typeof("scheduled_jobs"."done") = 'integer' and "scheduled_jobs"."done" >= 0)),
	CONSTRAINT "scheduled_jobs_failed" CHECK("scheduled_jobs"."failed" is null or (typeof("scheduled_jobs"."failed") = 'integer' and "scheduled_jobs"."failed" >= 0))
);

CREATE TABLE `season_refreshes` (
	`title_id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`end_year` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "season_refreshes_end_year" CHECK("season_refreshes"."end_year" is null or (typeof("season_refreshes"."end_year") = 'integer' and "season_refreshes"."end_year" >= 0))
);

CREATE INDEX `stubs_rating_id` ON `stubs` (`rating`,`id`);