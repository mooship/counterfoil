# 3. pnpm and Node for tooling

Status: accepted, 24 December 2026

## Context

Production runs on workerd. Tooling still needs a package manager and a runtime.

## Decision

pnpm on the current Node LTS.

## Consequences

- Contributors learn one toolchain.
- The strict dependency layout catches undeclared imports.
- New versions wait three days and install scripts are blocked, both enforced in `pnpm-workspace.yaml`.

## Rejected

- **Bun.** Its runtime would never ship, and its test runner cannot run tests inside workerd, so Node would be needed anyway.
