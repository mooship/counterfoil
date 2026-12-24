CREATE TABLE `auth_challenges` (
	`challenge` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`session_id` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);

CREATE INDEX `auth_challenges_expires_at` ON `auth_challenges` (`expires_at`);
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`credential_id` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer NOT NULL,
	`transports` text NOT NULL,
	`setup_token_hash` text,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "passkeys_counter" CHECK("passkeys"."counter" is null or (typeof("passkeys"."counter") = 'integer' and "passkeys"."counter" >= 0)),
	CONSTRAINT "passkeys_transports" CHECK(json_valid("passkeys"."transports"))
);

CREATE UNIQUE INDEX `passkeys_credential_id` ON `passkeys` (`credential_id`);
CREATE UNIQUE INDEX `passkeys_setup_token_hash` ON `passkeys` (`setup_token_hash`);
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`passkey_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`passkey_id`) REFERENCES `passkeys`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX `sessions_token_hash` ON `sessions` (`token_hash`);
CREATE INDEX `sessions_passkey_id` ON `sessions` (`passkey_id`);
CREATE TABLE `setup_reopenings` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "setup_reopenings_id" CHECK("setup_reopenings"."id" in ('reopened')),
	CONSTRAINT "setup_reopenings_created_at" CHECK("setup_reopenings"."created_at" is null or (typeof("setup_reopenings"."created_at") = 'integer' and "setup_reopenings"."created_at" >= 0))
);
