# Deploying

Every change that is merged to `main` goes live by itself, changes to the database included. Runs take turns. If several merges come close together, the newest is always run, and it brings the ones between with it. Nobody has to approve anything. If something is wrong, the run stops, and the version that was live goes on working.

You can see each run under **Actions** → **CI** in GitHub. Its **Deploy** job says in plain words what it did.

Three words come up below:

- The **Worker** is the running app, in your Cloudflare account.
- A **migration** is a change to how the database is laid out.
- A **bookmark** is a moment that Cloudflare can take the database back to, for 7 days on the free plan.

## The first deployment

1. Do everything in the [setup issue](https://github.com/mooship/counterfoil/issues/62). It fills in the `production` environment in GitHub. Until then, every run says that there is nowhere to deploy to, and is green. Two things in it must be in place before the first run:
   - The `production` environment allows only the `main` branch. This keeps a pull request away from its values.
   - The branch rules of `main` require the checks to pass before anything is merged, because every merge goes live.
2. Set `TIME_ZONE` to yours, such as `Europe/London`. It decides what day it is. With `UTC`, an owner further east would have today's date refused for part of the day.
3. Look at your hostname once more. It must be one that nothing uses yet. The run refuses a hostname that already answers to something else.
4. In **Actions** → **CI**, open the latest run on `main` and choose **Re-run all jobs**.
5. Wait. A new hostname needs a certificate, so the first checks go on for up to 15 minutes.
6. Open `https://<your hostname>/setup`, and enter the setup token from your password manager. That adds your first passkey.

If the first run fails after the app went live, there is no older version to go back to. Put right what it names, then re-run it, or merge a fix. Either is put live without waiting for the issue to be closed.

To change a setting later, change it in GitHub and re-run the latest run on `main`. Do not change it in Cloudflare: the next deployment [stops](#the-settings-in-cloudflare-differ) at that. `WEB_ANALYTICS` is off unless you set it to `on`. If an app that you connect returns to an address of its own, add the secret `EXTRA_REDIRECT_URIS` with that address, and a space between two. Claude and programs on your computer need none. The setup token is different: change it in Cloudflare, as [Recovering access](recovering-access.md#changing-the-setup-token) says.

## What a run does

1. It stops if work is paused, or if the environment is half filled in.
2. It asks Cloudflare which commit is live, and compares it with this one. If nothing that matters has changed, it ends here.
3. If there are migrations, it runs the live version's own tests on the new layout, because that version may have to come back.
4. It copies your library to your private `counterfoil-backups` storage, reads it back from there, loads it into an empty database and compares every row. It tries the migrations on that copy.
5. It applies the migrations, and then puts the new version live.
6. It looks at the site from outside, and whether the app reaches its database. If something is wrong, it brings back the last version that passed these checks, and opens an issue. If all is well, it notes that this version passed.

The values in the `production` environment are given to one step only. That step gives them to no other program but `cf`, Cloudflare's own, except that the build is told whether `WEB_ANALYTICS` is on. It is not a wall, though: the build, the packages it uses and the live version's tests run on the same machine as the same user, so harmful code among them could read the values. What stands before that is what may be merged to `main`.

## When a run fails

Read the end of the **Deploy** job, and find the words here. An issue tells you as well. If the site was rolled back, it is about that commit. Otherwise it is called "main is not deployed". There is only one of those at a time, and it closes by itself when a later run works. Nothing up to step 4 above can have changed your app or your data. A run that failed can always be run again: **Re-run failed jobs**. Re-run the latest one, unless this page says otherwise. An older one takes the place of a newer one that is waiting.

### Work is paused

"AGENT_PAUSED is set." Anything in that variable except `false` pauses the work. It is under **Settings** → **Secrets and variables** → **Actions** → **Variables**. Set it to `false` when you are ready, then re-run the latest run.

### The environment is incomplete or invalid

The run names each secret or variable to look at, and never its value. Correct it in **Settings** → **Environments** → **production**.

### D1_DATABASE_ID points at the wrong database

The app is live, but the database that the environment names was never used by it. Correct `D1_DATABASE_ID`. If you wanted a new and empty database, restore a backup into it first, [as below](#restore-a-backup).

### There is too little time left

The steps before the change took so long that GitHub might have ended the run in the middle of it. Nothing was changed. Re-run it.

### The hostname is already used by something else

A DNS record or another Worker has the hostname. Remove that, or choose another hostname. The run stops here because it would otherwise take the hostname over without asking.

### Nothing says which commit is live

Somebody put a Worker called `counterfoil` there by hand, or changed it many times since the last deployment. If it holds nothing that you need, delete it in the Cloudflare dashboard, then re-run. Your database and storage are not part of it. The setup token is set again from GitHub, so [change it](recovering-access.md#changing-the-setup-token) if you had changed it before.

### Two versions share the traffic

Somebody split the traffic in Cloudflare. In the dashboard, open **Workers & Pages** → **counterfoil** → **Deployments**, and give one version all of it. Then re-run.

### The database has migrations that this commit lacks

A newer commit has changed the database already, or a merge took a migration away. Re-run the latest run on `main`. If that one says so too, the next merge has to put the missing files back. Do not change the database.

### The app could not be built

Nothing was changed. If the reason at the end of the job is about the network, re-run it. Otherwise the code needs a fix.

### The live version does not work on the new schema

The change drops something that the live version still uses. This also happens when two merges came close together and the first was passed over. Find the run of the merge that stopped using it, and re-run that one. When it is live, re-run the latest.

### The backup failed

Your data was only read. If Cloudflare was busy or a daily limit was reached, wait and re-run. The free plan allows 1,000 writes to storage a day. If the run says that the rows are not the same, that is a mistake in the code: open an issue, and merge nothing with a migration until it is fixed.

### The migrations do harm to a copy of the library

Your data was not touched. The run tried the migration on a copy, and says what was lost or changed there. Re-running does not help: the next merge has to correct the migration.

### A migration failed

The old version goes on working. The run says which migrations were applied, which one failed and was undone, and which were not tried. Those that were applied stay. The next merge has to put the failed one right. You need to do nothing to your data.

### The new version could not be put live

"The old version goes on serving." The end of the job has Cloudflare's reason. If it is about permissions, compare the API token with the setup issue. The migrations may have been applied already, and the old version was tested on them.

### The settings in Cloudflare differ

"The local configuration being used … differs from the remote configuration". Somebody changed the Worker in the Cloudflare dashboard, and the deployment would undo it. The old version goes on working. The run names what differs, after "Different:", and never shows a value.

`cf` looks for this only if the dashboard made the last change to the Worker, and changing the setup token there counts. So it also happens if you change the setup token, and then a setting in GitHub or something in `cloudflare.config.ts` before the next deployment.

In the dashboard, open **Workers & Pages** → **counterfoil** → **Settings**, and give what was named the value that it should have from now on. Then re-run. Do not follow the advice to use `--force`.

If the run says instead that the Worker "was last updated via the script API", another program changed it. Look at what that was. Then change the setup token in the dashboard, which makes the dashboard the last to change the Worker, and re-run.

### The checks failed after going live

The old version is back, and an issue says which checks failed. The database is not changed back, because the old version was tested on it as it is now.

A version comes back with the setup token that it had. If that is not the one of today, the issue says so: [change it again](recovering-access.md#changing-the-setup-token) if you had changed it.

While that issue is open, no commit that holds the one that failed goes live, and each run says so. Merge a fix whose description says `Closes #` and the number of the issue, which lets that merge through. There is one exception: if only a setting had changed, and not the commit, the next run tries it again even while the issue is open. If the fault was not in the code, close the issue and re-run the latest run.

Going back changes only the code. The hostname, the schedule and what is logged stay as the new version set them.

So if you changed `PUBLIC_ORIGIN` and the new hostname did not answer in time, the old code is now at the new hostname, and nothing is at the old one. Your data is safe. Do one of these:

- **Keep the new hostname.** Wait until `https://<new hostname>/healthz` opens without a warning about the certificate. Then close the issue and re-run the latest run.
- **Go back to the old one.** Set `PUBLIC_ORIGIN` to it again, close the issue, and re-run the latest run. It may need a new certificate, so allow 15 minutes.

If the issue says that the version is **still live**, bring the old one back yourself, [as below](#bring-back-an-older-version).

### cf warned about something

The deployment worked. "Could not apply service and environment tags" can also mean that the settings for logging were not updated. In the dashboard, compare **Workers & Pages** → **counterfoil** → **Settings** → **Observability** with `observability` in `cloudflare.config.ts`. The next deployment sets them again.

### The run was cut off

GitHub can stop a run for reasons of its own, even just after the new version went live and before it was checked. Re-run it. Nothing says yet that this version passed, so the run checks it first. If it works, the run deploys it again, because the schedule for updates may not have been set. If a newer commit is waiting, that one goes live instead. If it does not, the run brings back the last version that passed, and opens an issue. The next merge does the same, whatever it changes.

## Watching it

An uptime monitor can ask `https://<hostname>/health` once a minute, with `GET` or `HEAD` and no sign-in.

| Answer                               | Means                                                     |
| ------------------------------------ | --------------------------------------------------------- |
| 200 `{"status":"ok"}`                | The Worker runs, and its database answers                 |
| 503 `{"status":"unavailable"}`       | The database failed, or did not answer within 1.5 seconds |
| 503 with `misconfigured` as its code | A setting of the Worker is missing or not valid           |

Let it look for `"status":"ok"` in the answer, and not only for a 200: a mistyped address, such as `/health/`, is answered with the app's own page.

A 200 writes no log line. A 503 writes one, with `database_unavailable` or `misconfigured`.

## Doing it by hand

You need this only if a run says so, or if your data is wrong. Only you do this: an agent never does.

**Pause first.** On this repository's page in GitHub, open **Settings** → **Secrets and variables** → **Actions** → **Variables**, and set `AGENT_PAUSED` to `true`. If it is not there, choose **New repository variable**. No new deployment starts while it is on. **A run reads it only once, at its start.** Look under **Actions** → **CI**, and wait until no run on `main` is in progress before you change anything.

**Then get the tools**, once for each computer:

1. Install [Node.js](https://nodejs.org), version 24 or 26.
2. Install [pnpm](https://pnpm.io/installation), which fetches the other tools.
3. On this repository's page, choose **Code** → **Download ZIP**, and unpack it.
4. Open a terminal. On a Mac that is the Terminal app. Type `cd` and a space, drag the unpacked folder onto the window, and press Enter.
5. Enter these lines, one at a time. The first is needed only for a download, because the tools expect a folder that Git knows. The last opens Cloudflare in your browser, where you sign in and allow it.

   ```sh
   git init
   pnpm install
   pnpm exec cf auth login
   ```

Every command below goes in that terminal. Type `pnpm exec cf` in full: `pnpm cf` is for local work, and never reaches your account. Put your own value in place of each `<...>`, without the brackets.

### Bring back an older version

```sh
pnpm exec cf workers deployments list --worker counterfoil
pnpm exec cf workers deployments create --worker counterfoil --strategy percentage --versions '[{"version_id":"<version ID>","percentage":100}]'
```

The first command lists what was live, the latest first, with the time and a `version_id` like `0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9` for each. The message names the commit. Choose the last one before it that you know worked, and use its `version_id` in the second command. If Cloudflare refuses because a secret has changed, add `--bypass-deployment-checks` to the end.

This changes the code and not the database. A version also brings back the secrets that it had, so an older one can bring back a setup token that you have changed since. If so, [change it again](recovering-access.md#changing-the-setup-token). The next run opens an issue about the version you left, and waits for you to close it. If the one you went back to fails the checks too, the issue says so.

### Take the database back to a bookmark

Each run with a migration prints the bookmark of the moment before it. This works for 7 days. **It takes back everything since then**, so anything you logged after that moment is lost.

Use the ID of your database, which is on its page in the Cloudflare dashboard.

```sh
pnpm exec cf d1 time-travel restore <database ID> --bookmark <bookmark>
```

It prints another bookmark, which undoes this. Keep it.

The database is then without that migration, and the next deployment would apply it again. If the migration was the problem, leave `AGENT_PAUSED` on until it has been corrected. If the app now shows errors, bring back the version from before the migration too.

### Restore a backup

Backups last longer than bookmarks. Every run that has a migration to apply makes one, also if it fails later. The latest five from before a real change to the database are kept, and apart from those the latest five of runs that changed nothing. So failed runs cannot push out the ones you may need. They hold your library, but no passkeys and no connected apps.

A backup goes into a new database, so nothing is overwritten.

If an issue about a rollback is open, deal with it first. While it is open the last step here is held back, and the app would stay on the old database.

1. In Cloudflare, make a D1 database with a new name, and note its ID.
2. Give the terminal what it needs. The first line waits for the API token, and does not show it. If you no longer have the token, make one with **D1 Edit** and **Workers KV Storage Edit**, and delete it afterwards.

   ```sh
   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
   export CLOUDFLARE_ACCOUNT_ID=<account ID>
   export BACKUPS_KV_ID=<ID of counterfoil-backups>
   export NEW_DATABASE_ID=<ID of the new database>
   ```

3. List the backups, then restore the one you want. The names begin with the date and time, in UTC.

   ```sh
   pnpm backup:restore
   pnpm backup:restore <name of the backup>
   ```

   It ends by comparing every row. If it stops before that, delete the new database and start again.

4. **If you are restoring because a migration did harm, stop here until a merge has corrected or removed it.** The new database does not have that migration yet, so a run would apply it again and do the same harm. Leave `AGENT_PAUSED` on meanwhile.
5. In GitHub, set `D1_DATABASE_ID` to the new ID and `AGENT_PAUSED` to `false`. Re-run the latest run on `main`. It brings the database up to date, and points the app at it.
6. Open `/setup` and enter the setup token, because the new database knows no passkey. Then connect your apps again.

Keep the old database until you are sure.
