# Contributing

Thank you for helping. Counterfoil is maintained by one person in their own time, so answers may take a while. For anything larger than a small fix, open an issue first.

## Run it

[The README](README.md#try-it-on-your-computer) takes you from a clone to the app with sample data. No account or key is needed. To translate the app, you need none of this: see [Translating](docs/translating.md).

## Before a pull request

```sh
pnpm check          # lint, types, unused code, migrations, tests and coverage
pnpm e2e:install    # once: downloads three browsers
pnpm e2e            # the journeys on the built app
pnpm visual         # pictures of /design, which needs Docker (DESIGN.md)
```

`pnpm test <path> --run` runs the tests of one file once. `pnpm fix` formats the code. CI runs `pnpm check` on two versions of Node, and `pnpm e2e`. It also checks the workflows, looks for secrets and reviews new dependencies.

- Write the test first. Tests use no real network, no shared data, no fixed waits and no retries.
- Handle accessibility, translation, security and documentation in the same pull request.
- [AGENTS.md](AGENTS.md) has the layer rules and code style, for people as much as for coding agents.

## Titles

Issues and pull requests are titled like [conventional commits](https://www.conventionalcommits.org), such as `fix: keep the page when the width changes`, in at most 100 characters. A check holds pull requests to this, because the title becomes the commit on `main`. The types are `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` and `test` ([`scripts/commit-message.ts`](scripts/commit-message.ts)). Commit messages follow the same form.

You don't need to edit `CHANGELOG.md`. release-please writes it from these titles when a version is prepared, so a title should make sense to someone who runs a copy. If they have to do something when they update, mark the change as breaking, with `!` after the type, and say what in the description.

## What will not be accepted

- TMDB, directly or through another source ([SPEC.md 6.1](SPEC.md#61-constraint-do-not-use-tmdb)).
- AI model calls from the app.
- Several users, social features, episode tracking and the rest of [what is out of scope](SPEC.md#15-out-of-scope-for-v1).
- A weaker test, coverage floor or performance budget to get a change through, a coverage-ignore comment, or a way to sign in that exists only for tests.
- Secrets, account IDs, anyone's viewing history, exports or catalogue data. Test data is invented.
- A change that reopens a [recorded decision](docs/adr/README.md), unless an issue has agreed it first.

Changes to workflows, deployment and migration scripts and the other files in [`CODEOWNERS`](.github/CODEOWNERS) get a second review.

## Your contribution

Contributions are accepted under [AGPL-3.0-only](LICENSE). There is no contributor agreement. You may use AI tools, and you are responsible for understanding and testing what you send.

A security problem is never an issue or a pull request: see [SECURITY.md](SECURITY.md).
