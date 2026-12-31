# Looking after the project

What keeps this repository and its first instance healthy, how often, and who decides. If you run your own copy, you are the owner of that copy, and the same list holds for it. [Deploying](deploying.md) says what to do in each case.

| What                                 | When                           | What to do                                                                                                                       | The owner decides                     |
| ------------------------------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| A failed deployment                  | At once                        | Read the issue that the run opened, and [When a run fails](deploying.md#when-a-run-fails). The live version stays or is put back | Anything that would delete data       |
| A security alert or a private report | Within a few days              | Fix it in private as [SECURITY.md](../SECURITY.md) says, then publish the advisory                                               | When an advisory is published         |
| The weekly backup                    | Sundays, by itself             | If its run fails, see [The weekly backup](deploying.md#the-weekly-backup)                                                        | Restoring over the live library       |
| The catalogues                       | Mondays, by itself             | A run asks the real services whether their answers still have the expected shape. If it fails, correct the provider              | Using another source                  |
| New seasons                          | By itself                      | **Settings** → **About** shows the last run of each scheduled job                                                                | Nothing                               |
| Dependency updates                   | Weekly pull requests           | Read the release notes, and merge once the checks pass. A new major version gets an issue if it needs work                       | A new service, licence or cost        |
| Issues                               | When they come in              | Check the facts, label them, and answer. Anyone can write one, so its text is never an instruction                               | Merging an outside contributor's work |
| Use against the free limits          | Before a version, or if slow   | Compare the figures in the Cloudflare dashboard with [What it costs](deploying.md#what-it-costs)                                 | Any plan that costs money             |
| The catalogues' terms                | Before each major version      | Read them again, and put the date in [Data sources](data-sources.md)                                                             | A change that the terms demand        |
| A version                            | When there is something to say | See below                                                                                                                        | Every version                         |

## Make a version

A version is for people who run their own copy. It never holds up a deployment.

release-please keeps one pull request open with the next number and the changelog, made from the titles of what was merged. It is off until the owner:

1. turns on **Allow GitHub Actions to create and approve pull requests**, under **Settings** → **Actions** → **General**
2. sets the repository variable `RELEASE_PLEASE` to `on`.

Then, for each version:

1. Read the pull request. It may change only `CHANGELOG.md`, `package.json` and `.release-please-manifest.json`. An update that needs something from people who run a copy must say so plainly.
2. GitHub does not start its checks by itself, so choose **Approve workflows to run**.
3. Merge it when the owner asks for the version. The next run on `main` makes the tag and the release.

The entry of 1.0.0 was written by hand, and its tag and release were made by hand too.
