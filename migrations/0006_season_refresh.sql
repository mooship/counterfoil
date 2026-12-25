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

-- This index has nothing to do with seasons. The taste profile counts the best and the worst
-- rated stubs and lists the first of them, by rating and then ID. With this it reads only
-- those, and without it every stub, each time that an assistant asks for the profile.
CREATE INDEX `stubs_rating_id` ON `stubs` (`rating`,`id`);
-- What a catalogue says of a title goes with it. The version of the app that ran before this
-- migration knows nothing of these rows, and could not delete a title that has any if it were
-- put back. A foreign key that cascades would do the same, but would also empty both tables
-- when `titles` is rebuilt, as DROP TABLE deletes every row first. It fires no trigger.
CREATE TRIGGER titles_seasons_delete BEFORE DELETE ON titles BEGIN
	DELETE FROM seasons WHERE title_id = OLD.id;
	DELETE FROM season_refreshes WHERE title_id = OLD.id;
END;

-- All the reactions of a title went into one value of the search index, and a title with
-- enough of them could take no more writes, because D1 has a limit of 2,000,000 bytes for a
-- value. Now only the 100 viewings with a reaction that were logged last count, which is at
-- most 1,200,000 bytes. No row is lost or rewritten: a view holds none, the triggers find it
-- by its name, and what a title has in the index stays until its next write.
DROP VIEW title_search_text;
CREATE VIEW title_search_text AS
SELECT
	title_search_rows.row_number,
	titles.name || char(10) || coalesce(titles.original_name, '') AS names,
	(SELECT group_concat(value, char(10)) FROM json_each(titles.alternative_names)) AS alternative_names,
	(
		SELECT group_concat(reaction, char(10)) FROM (
			SELECT stubs.reaction FROM stubs WHERE stubs.title_id = titles.id
			UNION ALL
			SELECT reaction FROM (
				SELECT viewings.reaction FROM viewings
				JOIN stubs ON stubs.id = viewings.stub_id
				WHERE stubs.title_id = titles.id AND viewings.reaction IS NOT NULL
				ORDER BY viewings.id DESC LIMIT 100
			)
		)
	) AS reactions,
	(
		SELECT group_concat(tags.name, char(10)) FROM stubs
		JOIN stub_tags ON stub_tags.stub_id = stubs.id
		JOIN tags ON tags.id = stub_tags.tag_id
		WHERE stubs.title_id = titles.id
	) AS tags
FROM titles
JOIN title_search_rows ON title_search_rows.title_id = titles.id;
