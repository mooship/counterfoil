-- Drizzle knows nothing about what is in this file. A migration that rebuilds a
-- table must create that table's triggers again. The tests of the migration
-- check show the one way to rebuild a table that works on D1.

CREATE VIRTUAL TABLE title_search USING fts5(
	names,
	alternative_names,
	reactions,
	tags,
	tokenize = "unicode61 remove_diacritics 2"
);

-- What the index should hold for each title. The triggers below copy it across.
CREATE VIEW title_search_text AS
SELECT
	title_search_rows.row_number,
	titles.name || char(10) || coalesce(titles.original_name, '') AS names,
	(SELECT group_concat(value, char(10)) FROM json_each(titles.alternative_names)) AS alternative_names,
	(
		SELECT group_concat(reaction, char(10)) FROM (
			SELECT stubs.reaction FROM stubs WHERE stubs.title_id = titles.id
			UNION ALL
			SELECT viewings.reaction FROM viewings
			JOIN stubs ON stubs.id = viewings.stub_id
			WHERE stubs.title_id = titles.id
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

-- INSERT OR REPLACE removes the old row without running any delete trigger, so the
-- insert triggers must also clear what the old row left in the index.
CREATE TRIGGER titles_search_insert AFTER INSERT ON titles BEGIN
	DELETE FROM title_search WHERE rowid = (SELECT row_number FROM title_search_rows WHERE title_id = NEW.id);
	DELETE FROM title_search_rows WHERE title_id = NEW.id;
	INSERT INTO title_search_rows (title_id) VALUES (NEW.id);
	INSERT INTO title_search (rowid, names, alternative_names, reactions, tags)
	SELECT row_number, names, alternative_names, reactions, tags FROM title_search_text
	WHERE row_number = (SELECT row_number FROM title_search_rows WHERE title_id = NEW.id);
END;

CREATE TRIGGER titles_search_update AFTER UPDATE OF name, original_name, alternative_names ON titles BEGIN
	UPDATE title_search SET (names, alternative_names) = (
		SELECT names, alternative_names FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (SELECT row_number FROM title_search_rows WHERE title_id = NEW.id);
END;

CREATE TRIGGER titles_search_delete AFTER DELETE ON titles BEGIN
	DELETE FROM title_search WHERE rowid = (SELECT row_number FROM title_search_rows WHERE title_id = OLD.id);
	DELETE FROM title_search_rows WHERE title_id = OLD.id;
END;

-- With foreign keys deferred, a stub's viewings and tags may be there before it is.
CREATE TRIGGER stubs_search_insert AFTER INSERT ON stubs BEGIN
	UPDATE title_search SET (reactions, tags) = (
		SELECT reactions, tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (SELECT row_number FROM title_search_rows WHERE title_id = NEW.title_id);
END;

CREATE TRIGGER stubs_search_update AFTER UPDATE OF title_id, reaction ON stubs BEGIN
	UPDATE title_search SET (reactions, tags) = (
		SELECT reactions, tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid IN (SELECT row_number FROM title_search_rows WHERE title_id IN (OLD.title_id, NEW.title_id));
END;

CREATE TRIGGER stubs_search_delete AFTER DELETE ON stubs WHEN OLD.reaction IS NOT NULL BEGIN
	UPDATE title_search SET reactions = (
		SELECT reactions FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (SELECT row_number FROM title_search_rows WHERE title_id = OLD.title_id);
END;

CREATE TRIGGER viewings_search_insert AFTER INSERT ON viewings BEGIN
	UPDATE title_search SET reactions = (
		SELECT reactions FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (
		SELECT row_number FROM title_search_rows
		WHERE title_id = (SELECT title_id FROM stubs WHERE id = NEW.stub_id)
	);
END;

CREATE TRIGGER viewings_search_update AFTER UPDATE OF stub_id, reaction ON viewings BEGIN
	UPDATE title_search SET reactions = (
		SELECT reactions FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid IN (
		SELECT row_number FROM title_search_rows
		WHERE title_id IN (SELECT title_id FROM stubs WHERE id IN (OLD.stub_id, NEW.stub_id))
	);
END;

CREATE TRIGGER viewings_search_delete AFTER DELETE ON viewings WHEN OLD.reaction IS NOT NULL BEGIN
	UPDATE title_search SET reactions = (
		SELECT reactions FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (
		SELECT row_number FROM title_search_rows
		WHERE title_id = (SELECT title_id FROM stubs WHERE id = OLD.stub_id)
	);
END;

CREATE TRIGGER stub_tags_search_insert AFTER INSERT ON stub_tags BEGIN
	UPDATE title_search SET tags = (
		SELECT tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (
		SELECT row_number FROM title_search_rows
		WHERE title_id = (SELECT title_id FROM stubs WHERE id = NEW.stub_id)
	);
END;

CREATE TRIGGER stub_tags_search_update AFTER UPDATE ON stub_tags BEGIN
	UPDATE title_search SET tags = (
		SELECT tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid IN (
		SELECT row_number FROM title_search_rows
		WHERE title_id IN (SELECT title_id FROM stubs WHERE id IN (OLD.stub_id, NEW.stub_id))
	);
END;

CREATE TRIGGER stub_tags_search_delete AFTER DELETE ON stub_tags BEGIN
	UPDATE title_search SET tags = (
		SELECT tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid = (
		SELECT row_number FROM title_search_rows
		WHERE title_id = (SELECT title_id FROM stubs WHERE id = OLD.stub_id)
	);
END;

-- Tags need no delete trigger, because a tag in use cannot be deleted.
CREATE TRIGGER tags_search_update AFTER UPDATE OF name ON tags BEGIN
	UPDATE title_search SET tags = (
		SELECT tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid IN (
		SELECT title_search_rows.row_number FROM stub_tags
		JOIN stubs ON stubs.id = stub_tags.stub_id
		JOIN title_search_rows ON title_search_rows.title_id = stubs.title_id
		WHERE stub_tags.tag_id = NEW.id
	);
END;

CREATE TRIGGER tags_search_insert AFTER INSERT ON tags BEGIN
	UPDATE title_search SET tags = (
		SELECT tags FROM title_search_text WHERE row_number = title_search.rowid
	)
	WHERE rowid IN (
		SELECT title_search_rows.row_number FROM stub_tags
		JOIN stubs ON stubs.id = stub_tags.stub_id
		JOIN title_search_rows ON title_search_rows.title_id = stubs.title_id
		WHERE stub_tags.tag_id = NEW.id
	);
END;

-- A replaced row that moved would leave its words with the title it came from.
CREATE TRIGGER stubs_no_move_by_replace BEFORE INSERT ON stubs
WHEN EXISTS (SELECT 1 FROM stubs WHERE id = NEW.id AND title_id <> NEW.title_id)
BEGIN
	SELECT RAISE(ABORT, 'a stub cannot move by being replaced: update its title_id');
END;

CREATE TRIGGER viewings_no_move_by_replace BEFORE INSERT ON viewings
WHEN EXISTS (SELECT 1 FROM viewings WHERE id = NEW.id AND stub_id <> NEW.stub_id)
BEGIN
	SELECT RAISE(ABORT, 'a viewing cannot move by being replaced: update its stub_id');
END;

CREATE TRIGGER viewings_season_insert BEFORE INSERT ON viewings
WHEN (NEW.season_number IS NULL) <> (
	SELECT titles.kind = 'film' FROM stubs JOIN titles ON titles.id = stubs.title_id WHERE stubs.id = NEW.stub_id
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER viewings_season_update BEFORE UPDATE OF stub_id, season_number ON viewings
WHEN (NEW.season_number IS NULL) <> (
	SELECT titles.kind = 'film' FROM stubs JOIN titles ON titles.id = stubs.title_id WHERE stubs.id = NEW.stub_id
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER titles_season_insert AFTER INSERT ON titles
WHEN EXISTS (
	SELECT 1 FROM viewings JOIN stubs ON stubs.id = viewings.stub_id
	WHERE stubs.title_id = NEW.id AND (viewings.season_number IS NULL) <> (NEW.kind = 'film')
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER titles_season_update AFTER UPDATE OF kind ON titles
WHEN EXISTS (
	SELECT 1 FROM viewings JOIN stubs ON stubs.id = viewings.stub_id
	WHERE stubs.title_id = NEW.id AND (viewings.season_number IS NULL) <> (NEW.kind = 'film')
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER stubs_season_insert AFTER INSERT ON stubs
WHEN EXISTS (
	SELECT 1 FROM viewings JOIN titles ON titles.id = NEW.title_id
	WHERE viewings.stub_id = NEW.id AND (viewings.season_number IS NULL) <> (titles.kind = 'film')
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER stubs_season_update AFTER UPDATE OF title_id ON stubs
WHEN EXISTS (
	SELECT 1 FROM viewings JOIN titles ON titles.id = NEW.title_id
	WHERE viewings.stub_id = NEW.id AND (viewings.season_number IS NULL) <> (titles.kind = 'film')
)
BEGIN
	SELECT RAISE(ABORT, 'a series viewing needs a season number, and a film viewing has none');
END;

CREATE TRIGGER changes_no_update
BEFORE UPDATE OF id, actor, client_name, operation, entity, entity_id, before, after, created_at ON changes
BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END;

CREATE TRIGGER changes_no_delete BEFORE DELETE ON changes BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END;

-- INSERT OR REPLACE removes the old row without running the delete trigger.
CREATE TRIGGER changes_no_replace BEFORE INSERT ON changes
WHEN EXISTS (SELECT 1 FROM changes WHERE id = NEW.id)
BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END;
