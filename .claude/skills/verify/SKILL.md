---

name: verify
description: Prove that a change works in the running app, with evidence. Use before marking a pull request ready, after a production deployment, or when asked whether something really works.
---

# Verify a change

Passing tests show that the code does what its author expected. This shows that the feature works.

## Prepare

1. Run `pnpm install` and `pnpm test:install`. In a copy made with `git archive`, run `git init` first, or the install fails.
2. Run `pnpm check` and read its exit code.
3. Turn each acceptance criterion into something you can observe.
4. Copy `.dev.vars.example` to `.dev.vars` if it is missing, and set `SETUP_TOKEN` as the file explains.
5. Run `pnpm build`, then `pnpm dev` in the background. Wait until its own output says it is ready on `http://localhost:8787`. If it fails to start, another session may be using the port: do not test or stop what is there. Keep the process ID, and stop only that process when you finish.

`http://localhost:8787` serves the built app and the Worker, with the production headers. `http://localhost:5173` is the development client, which has `/design` but not those headers.

## Exercise

Do what the change calls for:

- **API:** send real requests, including one that is invalid and one that is unauthenticated. Check the status, body, security headers and `Cache-Control`.
- **Routing:** request new Worker paths as a browser opening a page would, with `curl -H 'Sec-Fetch-Mode: navigate'`. They must never return the app's HTML.
- **Logs:** send private-looking values in the path, query, headers and body. None may appear in what the Worker logs. Wrangler's own local request lines do show the path.
- **Interface:** drive a browser with a Playwright script, kept out of the repository, at 430 by 932 and 1440 by 900, in both themes. Open every screenshot and look at it. The console must be free of errors on port 8787, where the content policy applies.
- **Accessibility:** use the keyboard alone, then try 200% text at 320 pixels wide, reduced motion, and forced colours in an installed Chrome. The headless test browser does not draw forced colours correctly.

Then try to break it in at least one likely way, such as a repeated request, a stale version or an oversized body.

## Report

Make a table for the pull request: criterion, what was done, what was seen, and pass, fail or not checked.

- Never report a pass for something not observed in this run. "Not checked", with a reason, is always acceptable.
- A failure sends the work back. Do not weaken the criterion or the test.
- Every bug found gets a regression test that fails first.
- What only the owner can check goes to a `needs-owner` issue.

On production, only read: `/healthz`, the page and its headers. Never write to the owner's library.
