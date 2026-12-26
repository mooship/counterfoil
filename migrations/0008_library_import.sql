CREATE TABLE `import_parts` (
	`import_id` text NOT NULL,
	`number` integer NOT NULL,
	`kind` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	`content` text NOT NULL,
	PRIMARY KEY(`import_id`, `number`),
	CONSTRAINT "import_parts_number" CHECK("import_parts"."number" is null or (typeof("import_parts"."number") = 'integer' and "import_parts"."number" >= 0)),
	CONSTRAINT "import_parts_bytes" CHECK("import_parts"."bytes" is null or (typeof("import_parts"."bytes") = 'integer' and "import_parts"."bytes" >= 0)),
	CONSTRAINT "import_parts_content" CHECK(json_valid("import_parts"."content"))
);
