ALTER TABLE `stubs` ADD `watchlist_position` integer;--> statement-breakpoint
-- What is waiting keeps the order that it was listed in until now: by newest dated viewing,
-- and then those with none, the newest stub first. The numbers are far apart, to leave room.
UPDATE `stubs` SET `watchlist_position` = `placed`.`place`
FROM (
	SELECT `id`, row_number() OVER (
		ORDER BY (SELECT max(`watched_on`) FROM `viewings` WHERE `viewings`.`stub_id` = `stubs`.`id`) DESC, `id` DESC
	) * 1000000 AS `place`
	FROM `stubs` WHERE `status` = 'want'
) AS `placed`
WHERE `stubs`.`id` = `placed`.`id`;
