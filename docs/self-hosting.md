# Self-hosting

This takes you from a fork to your own Counterfoil, without writing code. It runs in your Cloudflare account, and GitHub puts each change live.

A copy is for one person. Before you open it to others, read the first paragraph of [Deploying](deploying.md).

## What you need

- A GitHub account.
- A Cloudflare account. The free plan is enough ([what backups cost](deploying.md#what-it-costs)).
- A domain in that Cloudflare account, and a hostname on it that nothing uses yet, such as `films.example.com`. **Choose with care:** passkeys and connected apps belong to the hostname.
- A password manager.
- A terminal with `openssl`, to make one token. A Mac has both. On Windows, Git Bash has them.

A fork of a public repository is public. Its code, pull requests, issues and run logs can be read by anyone. The values that you enter as secrets are hidden.

## 1. Fork and turn things on

1. On [the repository's page](https://github.com/mooship/counterfoil), choose **Fork**. Everything below happens in **your** fork.
2. Open **Actions**, and allow the workflows to run.
3. In **Settings** → **General** → **Features**, turn on **Issues**. A failed run tells you with an issue.
4. In **Issues** → **Labels**, make the labels `bug` and `infra`, if they are not there. Without them the run cannot open its issue.
5. In **Settings** → **Advanced Security** (called **Code security** on some accounts), turn on **Dependency graph**. The `Dependencies` check needs it.

## 2. Make a setup token

It adds your first passkey, and gets you back in if you lose them all. Run this, and keep the result in your password manager:

```sh
openssl rand -base64 32
```

Never make one up.

## 3. Make the Cloudflare parts

In the [Cloudflare dashboard](https://dash.cloudflare.com):

1. **Storage & Databases** → **D1 SQL database** → **Create Database**, named `counterfoil`. Set the location hint nearest to you. It cannot be moved later.
2. **Storage & Databases** → **Workers KV**: make two namespaces, `counterfoil-oauth` and `counterfoil-backups`.
3. **Manage account** → **Settings** → **Access management** → **Account API tokens** → **Create token**, with a custom token for this account and your one domain, and an end date that you will remember, such as in two years:
   - Account: **Workers Scripts Edit**, **D1 Edit**, **Workers KV Storage Edit**
   - Domain: **Workers Routes Edit**
4. Note the token now, because Cloudflare shows it only once. Note the Account ID (**Workers & Pages** → **Account Details**), the database's ID, which is on its own page, and the ID of each namespace, which is beside its name under **Workers KV**.

Keep these out of issues, pull requests and chats.

## 4. Fill in the `production` environment

In your fork, open **Settings** → **Environments** → **New environment**, and name it `production`. Under **Deployment branches and tags**, choose **Selected branches and tags** and add `main`. **Do not skip this:** it keeps a pull request away from the values.

Add these as **environment secrets**:

| Secret                  | What to put in it                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `CLOUDFLARE_API_TOKEN`  | The token from step 3                                                                                              |
| `CLOUDFLARE_ACCOUNT_ID` | The Account ID                                                                                                     |
| `D1_DATABASE_ID`        | The database's ID                                                                                                  |
| `OAUTH_KV_ID`           | The ID of `counterfoil-oauth`                                                                                      |
| `BACKUPS_KV_ID`         | The ID of `counterfoil-backups`. It must not be the same as the one above                                          |
| `SETUP_TOKEN`           | The token from step 2                                                                                              |
| `PUBLIC_ORIGIN`         | `https://` and your hostname, with nothing after it, not even `/`                                                  |
| `INSTANCE_NAME`         | What your copy calls itself, up to 60 characters                                                                   |
| `CONTACT_URL`           | A real web page or `mailto:` address where you can be reached. It is sent to Wikidata and TVmaze with each request |
| `TIME_ZONE`             | Yours, such as `Europe/London`. It decides what day it is                                                          |
| `EXTRA_REDIRECT_URIS`   | Leave it out, unless [an assistant needs it](#connect-an-assistant)                                                |

And this as an **environment variable**:

| Variable        | What to put in it                                                                       |
| --------------- | --------------------------------------------------------------------------------------- |
| `WEB_ANALYTICS` | `off`, or `on` for [Cloudflare Web Analytics](data-sources.md#cloudflare-web-analytics) |

All are needed except `EXTRA_REDIRECT_URIS`, and `WEB_ANALYTICS` is `off` if left out.

Two repository variables exist that you can leave unset. `AGENT_PAUSED` set to `true` [stops deployments and backups](deploying.md#work-is-paused). `RELEASE_PLEASE` set to `on` prepares version numbers and a changelog, and also needs **Allow GitHub Actions to create and approve pull requests** under **Settings** → **Actions** → **General**.

## 5. Open your first pull request

A deployment starts when something is merged to `main`, and a new fork has had no merge. So make a small one:

1. On your fork's page, choose **Add file** → **Create new file**. Name it `my-copy.md`, and write a line in it.
2. Choose **Commit changes**, then **Create a new branch for this commit and start a pull request**.
3. **Check the base repository.** GitHub tends to offer `mooship/counterfoil`. Change it to your fork, with the base branch `main`.
4. Give the pull request the title `chore: first deployment`, and open it. **Do not merge it yet.**

Wait for the checks to finish.

## 6. Protect `main`

Every merge goes live, so nothing should reach `main` unchecked. In **Settings** → **Rules** → **Rulesets**, choose **New ruleset** → **New branch ruleset**:

1. Name it `main`, set **Enforcement status** to **Active**, and target the **default branch**.
2. Turn on **Restrict deletions** and **Block force pushes**.
3. Turn on **Require a pull request before merging**, with no approvals.
4. Turn on **Require status checks to pass**, and add `Check`, `Workflows`, `Secrets`, `Dependencies`, `Title` and `Guardrails`.
5. Leave **Require linear history** and **Require branches to be up to date before merging** off. With either on, you cannot [update](#update-your-copy) as below.

## 7. Deploy

1. Merge the pull request.
2. Open **Actions** → **CI**, and the run on `main`. Its **Deploy** job says in plain words what it did, and is green when your app is live. A new hostname needs a certificate, so the first checks can go on for 15 minutes.

If the job says that there is nowhere to deploy to, the environment is empty. Fill it in, then choose **Re-run all jobs**. For any other message, see [When a run fails](deploying.md#when-a-run-fails). If the first run fails after the app went live, there is no older version to go back to: put right what it names, then re-run it, or merge a fix. Either is put live without waiting for the failure's issue to be closed.

## 8. Add your passkey

Open `https://<your hostname>/setup`, enter the setup token and name your passkey. You are in.

## 9. Turn on the backups

GitHub does not run scheduled workflows in a fork until you say so. In **Actions** → **Weekly backup**, enable the workflow, then choose **Run workflow**. A green run means that you have a backup. Do this before you put anything in.

The **Catalogues** workflow can be enabled in the same way. It only tells you if Wikidata or TVmaze have changed.

## Connect an assistant

In the app, **Settings** → **Claude and other apps** shows the address and the steps. In short, for Claude: in claude.ai's settings, find **Connectors**, add a custom connector with the address `https://<your hostname>/mcp`, then choose on your app's page what Claude may do and confirm with your passkey. To see that it works, ask Claude to search your library. The app then lists Claude under **Claude and other apps**.

Claude, and programs on your own computer, need nothing else. Another service that returns to a web address of its own needs that exact `https://` address in the secret `EXTRA_REDIRECT_URIS`, with a space between two. Then re-run the latest run on `main`.

A connection ends after 30 days without use, and a year after you approved it. Connect again when it does.

## If you change the code

Counterfoil is under the [GNU Affero General Public License, version 3](../LICENSE). Its section 13 says that if you change it, everyone who uses your copy over a network must be offered the source of **your** version, at no charge. A copy of the unchanged code needs nothing from you.

Each copy links to its source from the sign-in page and from **Settings** → **About**, at `/source`. Where that leads is one setting, `SOURCE_URL`, which is not a secret of the `production` environment but a line of [`cloudflare.config.ts`](../cloudflare.config.ts), as it belongs to the code:

1. Make your changes public, such as in your fork on GitHub.
2. In `cloudflare.config.ts`, give `SOURCE_URL` the `https://` address of that repository: `SOURCE_URL: bindings.text('https://github.com/<your name>/counterfoil'),`.
3. Merge it, with your changes or before them.

For an address of the form `https://github.com/<name>/<repository>`, the licence link on the About page leads to `LICENSE` on its `main` branch, and otherwise to the licence on gnu.org. An address that is not `https://`, or that holds a name or password, stops the app from starting.

The notices of other people's code and fonts are at `/third-party-notices.txt`, which **Settings** → **About** links to. The build writes them from what it ships. If you add a package, the build stops when it has no licence file, or a licence that is not known to go with AGPL-3.0, and says which: see [`scripts/notices/`](../scripts/notices/).

## Update your copy

[CHANGELOG.md](../CHANGELOG.md) says what changed in each version, and whether an update needs something from you. [Looking after the project](maintaining.md) lists what to keep an eye on.

1. Open `https://github.com/<your name>/counterfoil/compare/main...mooship:counterfoil:main`, with your GitHub name in place of `<your name>`.
2. Choose **Create pull request**, with the title `chore: update from upstream`.
3. When the checks pass, choose **Create a merge commit**. Do not squash or rebase, or the next update will conflict.

The merge deploys by itself. If the update changes the database, it is backed up first. Do not use **Sync fork**, which your branch rule blocks once your `main` has commits of its own.

## Backups and going back

[The weekly backup](deploying.md#the-weekly-backup) runs on Sundays. GitHub [switches the schedule off](deploying.md#when-it-stops-without-failing) after 60 days without activity in your fork, so look now and then. **Settings** can also [export your library](export-format.md) to a file that you keep.

- [Restore a backup](deploying.md#restore-a-backup), or first [practise](deploying.md#practise-a-restore).
- [Bring back an older version](deploying.md#bring-back-an-older-version).
- [Change a setting](deploying.md#changing-a-setting).
- [Get back in](recovering-access.md) without a passkey.
