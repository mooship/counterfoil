CREATE TABLE `connected_apps` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`client_name` text NOT NULL,
	`redirect_host` text NOT NULL,
	`scopes` text NOT NULL,
	`refresh_token_hash` text,
	`connected_at` integer,
	`last_used_at` integer,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "connected_apps_scopes" CHECK(json_valid("connected_apps"."scopes") and json_type("connected_apps"."scopes") = 'array'),
	CONSTRAINT "connected_apps_expires_at" CHECK("connected_apps"."expires_at" is null or (typeof("connected_apps"."expires_at") = 'integer' and "connected_apps"."expires_at" >= 0))
);

CREATE TABLE `recent_registrations` (
	`id` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "recent_registrations_id" CHECK("recent_registrations"."id" in ('recent'))
);

ALTER TABLE `changes` ADD `client_id` text;
-- The trigger lists the columns it protects, so it is replaced to protect the new one too.
DROP TRIGGER changes_no_update;
CREATE TRIGGER changes_no_update
BEFORE UPDATE OF id, actor, client_id, client_name, operation, entity, entity_id, before, after, created_at, write_id ON changes
BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END;
