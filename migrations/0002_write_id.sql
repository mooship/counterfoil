ALTER TABLE `changes` ADD `write_id` text;
CREATE INDEX `changes_write_id` ON `changes` (`write_id`);

-- The trigger lists the columns it protects, so it is replaced to protect the new one too.
DROP TRIGGER changes_no_update;
CREATE TRIGGER changes_no_update
BEFORE UPDATE OF id, actor, client_name, operation, entity, entity_id, before, after, created_at, write_id ON changes
BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END;
