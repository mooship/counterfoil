# 5. React Compiler through Babel

Status: accepted, 24 December 2026

## Context

React Compiler 1.0 removes most manual memoisation. It is available as a Babel plugin and as a faster Rust version.

## Decision

Use the stable Babel version, through `reactCompilerPreset`, on the whole client. A component that cannot be compiled stops the build.

Stay on Babel 7 until the compiler supports Babel 8. The compiler is built on Babel 7's types, and under Babel 8 it rejects every component that gives a prop a default value. `scripts/react-compiler.test.ts` fails if that returns.

## Consequences

- `useMemo`, `useCallback` and `memo` need a measurement to justify them.
- Builds are a little slower than they would be with the Rust version. Switch once it is no longer marked experimental.

## Rejected

- **The Rust version now.** Still marked experimental.
- **Skipping components that cannot be compiled.** The compiler's default. It hides broken rules of React until something misbehaves.
