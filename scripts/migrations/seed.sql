-- Invented rows that fit the schema of the migrations beside them, with some in
-- every table and a value somewhere in every column. Once on main, they are what
-- the next migration must not lose.

INSERT INTO titles (id, kind, name, original_name, alternative_names, year, end_year, runtime_minutes, original_language, overview, image_ref, source, source_licence, refreshed_at, created_at, updated_at) VALUES
	('title-film', 'film', 'The Paper Lighthouse', 'Kōri no Tōdai', '["Lantern Bay"]', 2019, NULL, 104, 'ja', 'A keeper folds a light out of paper.', 'example/1', 'example', 'CC0', 5, 1, 1),
	('title-series', 'series', 'Orchard Street', NULL, '[]', 2021, 2023, NULL, NULL, NULL, NULL, 'manual', NULL, NULL, 2, 2),
	('title-unseen', 'film', 'Nine Quiet Rivers', NULL, '[]', NULL, NULL, NULL, NULL, NULL, NULL, 'manual', NULL, NULL, 3, 3);
INSERT INTO title_external_ids (title_id, provider, external_id, created_at) VALUES ('title-film', 'example', 'x-1', 1);
INSERT INTO genres (id, name, created_at, updated_at) VALUES ('genre-1', 'Mystery', 1, 1);
INSERT INTO title_genres (title_id, genre_id, created_at) VALUES ('title-film', 'genre-1', 1);
INSERT INTO seasons (id, title_id, number, name, episode_count, premiered_on, created_at, updated_at) VALUES
	('season-0', 'title-series', 0, 'Specials', NULL, NULL, 1, 1),
	('season-1', 'title-series', 1, NULL, 8, '2021-03-04', 1, 1);
INSERT INTO season_refreshes (title_id, provider, external_id, end_year, answered_at, created_at, updated_at) VALUES ('title-series', 'example', 'x-2', 2023, 1, 1, 1);
INSERT INTO stubs (id, title_id, status, rating, reaction, reasons, where_watched, colour, rated_after_season, local_season_dates, version, created_at, updated_at, watchlist_position) VALUES
	('stub-film', 'title-film', 'watched', 9, 'Slow, and all the better for it', '["great_setting","too_slow"]', 'Cinema', 3, NULL, '[]', 2, 1, 1, NULL),
	('stub-series', 'title-series', 'watching', NULL, NULL, '[]', NULL, NULL, 1, '[{"season":2,"date":"2027-03-01"}]', 1, 2, 2, 1000000);
INSERT INTO viewings (id, stub_id, season_number, watched_on, date_precision, completed, rating, reaction, reasons, created_at, updated_at) VALUES
	('viewing-film', 'stub-film', NULL, '2024-05-06', 'day', 1, 8, 'The foghorn scene', '["gripping"]', 1, 1),
	('viewing-series', 'stub-series', 1, NULL, 'unknown', 0, NULL, 'Warm neighbours', '[]', 2, 2);
INSERT INTO tags (id, name, created_at, updated_at) VALUES ('tag-1', 'cosy', 1, 1);
INSERT INTO stub_tags (stub_id, tag_id, created_at) VALUES ('stub-film', 'tag-1', 1), ('stub-series', 'tag-1', 1);
INSERT INTO suggestions (id, title_id, reason, outcome, outcome_reason, created_at, updated_at) VALUES
	('suggestion-1', 'title-unseen', 'You liked slow films', 'dismissed', 'Not this month', 1, 1);
INSERT INTO taste_rules (id, kind, text, active, created_at, updated_at) VALUES
	('rule-1', 'avoid', 'no talking animals', 1, 1, 1),
	('rule-2', 'prefer', 'anything with a lighthouse', 0, 1, 1);
INSERT INTO changes (id, actor, client_name, operation, entity, entity_id, before, after, undone_at, created_at, write_id, client_id) VALUES
	('change-1', 'assistant', 'Example', 'create', 'stub', 'stub-film', NULL, '{"rating":9}', NULL, 1, 'write-1', 'client-1'),
	('change-2', 'owner', NULL, 'update', 'stub', 'stub-film', '{"rating":9}', '{"rating":8}', 3, 2, NULL, NULL);
INSERT INTO idempotency_keys (key, request_hash, response, expires_at, created_at) VALUES ('key-1', 'hash', '{}', 10, 1);
INSERT INTO passkeys (id, name, credential_id, public_key, counter, transports, last_used_at, created_at, updated_at) VALUES
	('passkey-1', 'Example phone', 'credential-1', 'key-1', 4, '["internal"]', 6, 1, 6),
	('passkey-2', 'Example laptop', 'credential-2', 'key-2', 0, '[]', NULL, 2, 2);
INSERT INTO sessions (id, token_hash, passkey_id, expires_at, created_at, updated_at) VALUES ('session-1', 'token-hash-1', 'passkey-1', 20, 6, 7);
INSERT INTO used_challenges (challenge, expires_at, created_at) VALUES ('challenge-1', 9, 8);
INSERT INTO used_setup_tokens (token_hash, created_at) VALUES ('setup-hash-1', 1);
INSERT INTO setup_reopenings (id, created_at) VALUES ('reopened', 5);
INSERT INTO connected_apps (id, client_id, client_name, redirect_host, scopes, refresh_token_hash, connected_at, last_used_at, expires_at, created_at, updated_at) VALUES
	('app-1', 'client-1', 'Example assistant', 'app.example', '["library:read","library:write"]', 'hash-1', 2, 5, 30, 1, 5),
	('app-2', 'client-2', 'Example tool', 'localhost:3118', '["library:read"]', NULL, NULL, NULL, 12, 2, 2);
INSERT INTO recent_registrations (id, count, created_at, updated_at) VALUES ('recent', 2, 3, 4);
INSERT INTO scheduled_jobs (name, step_id, started_at, finished_at, position, steps_begun, done, failed, error_code, created_at, updated_at) VALUES
	('season_refresh', 'step-1', 1, 4, 'title-series', 1, 2, 1, 'internal', 1, 4);
INSERT INTO preferences (id, time_zone, created_at, updated_at) VALUES ('owner', 'Europe/Helsinki', 1, 2);
INSERT INTO backup_records (id, taken_at, created_at, updated_at) VALUES ('weekly', 1, 1, 2);
INSERT INTO deletions (id, deleted_at) VALUES ('deletion-1', 1);
INSERT INTO import_parts (import_id, number, kind, bytes, created_at, content) VALUES ('import-1', 0, 'open', 2, 3, '{}'), ('import-1', 1, 'tasteRules', 2, 4, '[]');
