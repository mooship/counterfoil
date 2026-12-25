---

name: release
description: Follow a merge into production and see that it works there, deal with a deployment that failed, or cut a version. Use after merging anything that deploys, when a Deploy job is red, or when asked for a release.
---

# Follow a deployment

Merging deploys. Never deploy, migrate, roll back or change a secret yourself: only the workflow and the owner do. `docs/deploying.md` explains each failure, and is written for the owner.

## After a merge

1. Find the run: `gh run list -R mooship/counterfoil --workflow ci.yml --branch main --limit 3`. Wait with `gh run watch <id> -R mooship/counterfoil --exit-status`.
2. Read what the deployment said, even when it is green: `gh run view <id> -R mooship/counterfoil --log --job <Deploy job id>`. Green can also mean that there was nothing to deploy.
3. If a private value is in the log, tell the owner at once, in private. Do not repeat the value anywhere.
4. Do the production part of the `verify` skill.
5. A column or table is dropped only after the commit that stopped using it is live. Look for that commit in the log of its own run, not only on `main`.

## When it is red

An issue called "main is not deployed" says so too, and closes by itself when a later run works.

1. Stop merging anything that deploys. A broken `main` comes before other work.
2. Find the message in `docs/deploying.md`, and do what it says if it is yours to do.
3. **Nothing went live, or the run was cut off:** re-run it only if the cause was outside the code. Otherwise merge a fix.
4. **It was rolled back:** the workflow has opened an issue. Find the cause, and reproduce it in a test that fails. Put `Closes #<n>` in the fix, because the issue holds back every later deployment. Never close it only to get past it.
5. **It says "still live":** the rollback failed. Tell the owner at once, with the section of `docs/deploying.md` to follow.
6. After two rollbacks in a day, stop until the owner replies.

## Cut a version

A version is for people who run their own copy. It never gates a deployment.

1. release-please keeps one pull request open. It is off until the repository variable `RELEASE_PLEASE` is `on`.
2. GitHub does not start the checks of that pull request by itself. Read its diff, which may change only `CHANGELOG.md`, `package.json` and `.release-please-manifest.json`. Then choose **Approve workflows to run** on it.
3. Merge it as `work-issue` says, when the owner asks for a version. The next run on `main` makes the tag and the release.
