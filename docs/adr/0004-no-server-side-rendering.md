# 4. No server-side rendering

Status: accepted, 24 December 2026

## Context

Server rendering can speed up a first visit and help search engines.

## Decision

The client is a static shell that fetches data from the API. React Server Components and Server Functions are not used.

## Consequences

- Everything useful is behind sign-in, so search engines have nothing to index.
- After the first visit the shell comes from the service worker.
- The first visit has to meet its budget through a small bundle.

## Rejected

- **Server rendering on the Worker.** It would spend scarce CPU time and add complexity to improve one cold load.
