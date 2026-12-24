---

name: create-issues
description: Turn rows of the work table in SPEC.md 18.5 into GitHub issues. Use when a row has no issue yet, or when an issue is too large for one pull request and needs sub-issues. Not for bugs or ideas found along the way, which are ordinary issues.
---

# Create issues from the specification

Every `gh` command names the repository with `-R mooship/counterfoil`.

1. Read the row, and every spec section it lists.
2. Search open and closed issues for the W number. Never create a duplicate: `gh issue list -R mooship/counterfoil --state all --search "W05 in:title"`.
3. Create issues in table order, so that blockers already have real numbers.
4. Title: the W number and a short form of the row, such as `W05: D1 schema, migrations and repositories`.
5. Body, with these headings in this order:
   - **Goal**: one sentence on what is better afterwards.
   - **Spec sections**: links to the headings in `SPEC.md` on `main`.
   - **Acceptance criteria**: a checklist drawn from those sections. Each item can be observed, so that someone could say whether it is true.
   - **Tests**: the cases most likely to be missed, not a list of layers.
   - **Likely files**
   - **Out of scope**: what a reader might expect here, and the issue that covers it.
   - **Blocked by**: real issue numbers, or "Nothing".
6. End with `Written by Claude`.
7. Label it with one area (`domain`, `mcp`, `auth`, `catalogue`, `ui`, `pwa`, `infra`, `docs`) and either `agent-ready` or `needs-owner`. Rows marked "Owner check" are `needs-owner`.
8. Read the list back. Compare the titles, labels and blockers with the table.

To split an issue, create sub-issues that each leave `main` working, link them from the parent, and move its criteria into them so that none is lost or repeated.

If an issue and the specification disagree, fix the specification in the pull request that closes the issue. Sections 14 and 18 are guardrails (see `AGENTS.md`).
