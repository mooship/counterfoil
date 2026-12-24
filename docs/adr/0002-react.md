# 2. React for the client

Status: accepted, 24 December 2026

## Context

The client must feel like a phone app, and coding agents will write much of it.

## Decision

React 19.3 or later.

## Consequences

- Agents and contributors know it best, and its routing, data, accessibility and testing libraries are mature.
- The bundle is larger than the alternatives. The service worker precaches it, so the cost is mostly paid once.
- Reopen this only if the budgets in SPEC.md section 12 cannot be met, and bring measurements.

## Rejected

- **Solid 2.** Smaller, but stable only since November 2026. Parts of its ecosystem still target Solid 1, and agents confuse the two.
- **Vue, Svelte and Astro.** Biome's support for their file types is still experimental.
