# 1. One Cloudflare Worker for everything

Status: accepted, 24 December 2026

## Context

The app, its API and its MCP server share one library and one owner. They could be separate services, or one.

## Decision

One Worker serves the static assets, `/api` and `/mcp`. The MCP server is stateless, so it needs no Durable Object.

## Consequences

- One deployment, one origin and no CORS.
- The API and the MCP server call the same use cases in the same process.
- The free plan's limits on CPU time and queries apply to every request, so they shape the design.

## Rejected

- **Separate Workers for the app and MCP.** Two deployments that must agree on a schema, with nothing gained for one user.
- **A Durable Object for MCP sessions.** The protocol no longer needs sessions, and state would add cost and failure modes.
