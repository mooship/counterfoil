---

name: add-migration
description: Change Counterfoil's database schema with a new migration. Use when a table, column, index, constraint, trigger or view must be added, changed or removed, or when stored data must be rewritten.
---

# Add a migration

Merging applies it to the owner's library with nobody watching. A rollback restores the code, never the database. SPEC.md 4.5 and 17.2 hold the rules.

## Plan

1. Check that no other open branch adds a migration. Only one may at a time.
2. The deployed version must still work on the new schema. So a column or table is removed over two merges: first the code stops using it, then, once that is live, a second pull request drops it. Rename a column by adding, copying and dropping it, over the same two merges.
3. Prefer adding to rewriting. A new column is nullable or has a default.

## Write

1. Write a failing test for what the change must allow or refuse.
2. Change `src/infrastructure/d1/schema.ts`, then run `pnpm exec drizzle-kit generate --name <what_changes>`. Add `--custom` for an empty file, for what Drizzle cannot express: triggers, views, search and `WITHOUT ROWID`.
3. Read the SQL. Never edit, rename or delete a migration that is on `main`.
4. Give a new table a row in `scripts/migrations/seed.sql`, and a new column a value in some row.
5. Name a new table in `backedUp` or `leftOut` in `scripts/deploy/backup.ts`, or no deployment can pass. Leave out only what must not be in a backup, such as who may sign in, or what the app makes again by itself.
6. Foreign keys never cascade. Index each one.

**Rebuilding a table:** do not use what Drizzle generates, which fails on a table with children. Copy the method of `rebuild` in `scripts/migrations/check.test.ts`: defer foreign keys, hold the rows, drop, create under the same name, refill, then create its indexes and triggers again.

**Search:** new text to search needs the view `title_search_text`, the index and every trigger that feeds them to change together.

## Check

1. Run `pnpm check:migrations`. It applies everything from empty and to a library on `main`'s schema, compares the schema with the SQL, and lists destructive SQL.
2. Explain each destructive statement on the pull request: what is lost, and why that is right. CI adds the `destructive-sql` label.
3. Run `EXPLAIN QUERY PLAN` for each query that the change affects, on local D1. A list uses an index and a limit.
4. Run `pnpm dev`, which applies the migration to the local database by itself. Never run one by hand against production.
5. Ask for both `code-reviewer` and `security-reviewer`.
