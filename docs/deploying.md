# Deploying

This app is made for one person. If you open it to others, you're responsible for their data and any privacy notice they need. [SPEC.md 15](../SPEC.md#15-privacy) says what is kept, where, and who receives it.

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
7. In **Actions** → **Weekly backup**, choose **Run workflow**. It makes the first [weekly backup](#the-weekly-backup), and shows that they work before you put anything in.

If the first run fails after the app went live, there is no older version to go back to. Put right what it names, then re-run it, or merge a fix. Either is put live without waiting for the issue to be closed.

The app tells browsers to use HTTPS for its own hostname only (HSTS), as the rest of your domain may not be ready for it. If it is, turn HSTS on for subdomains in Cloudflare, under **SSL/TLS** → **Edge Certificates**.

To change a setting later, change it in GitHub and re-run the latest run on `main`. Do not change it in Cloudflare: the next deployment [stops](#the-settings-in-cloudflare-differ) at that. `WEB_ANALYTICS` is off unless you set it to `on`. If an app that you connect returns to an address of its own, add the secret `EXTRA_REDIRECT_URIS` with that address, and a space between two. Claude and programs on your computer need none. The setup token is different: change it in Cloudflare, as [Recovering access](recovering-access.md#changing-the-setup-token) says.

## What a run does

1. It stops if work is paused, or if the environment is half filled in. It says how old the newest [weekly backup](#the-weekly-backup) is, and warns if that is 8 days or more.
2. It asks Cloudflare which commit is live, and compares it with this one. If nothing that matters has changed, it ends here.
3. If there are migrations, it runs the live version's own tests on the new layout, because that version may have to come back.
4. It copies your library to your private `counterfoil-backups` storage, reads it back from there, loads it into an empty database and compares every row. It tries the migrations on that copy.
5. It applies the migrations, and then puts the new version live.
6. It looks at the site from outside, and whether the app reaches its database. If something is wrong, it brings back the last version that passed these checks, and opens an issue. If all is well, it notes that this version passed.

The values in the `production` environment are given to one step only. That step gives them to no other program but `cf`, Cloudflare's own, except that the build is told whether `WEB_ANALYTICS` is on. It is not a wall, though: the build, the packages it uses and the live version's tests run on the same machine as the same user, so harmful code among them could read the values. What stands before that is what may be merged to `main`. The weekly backup is given four of these values, also in one step.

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

Your data was only read. If Cloudflare was busy or a daily limit was reached, wait and re-run. [What it costs](#what-it-costs) lists the limits. If the run says that the rows are not the same, that is a mistake in the code: open an issue, and merge nothing with a migration until it is fixed.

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

- **Keep the new hostname.** Wait until `https://<new hostname>/health` opens without a warning about the certificate. Then close the issue and re-run the latest run.
- **Go back to the old one.** Set `PUBLIC_ORIGIN` to it again, close the issue, and re-run the latest run. It may need a new certificate, so allow 15 minutes.

If the issue says that the version is **still live**, bring the old one back yourself, [as below](#bring-back-an-older-version).

### cf warned about something

The deployment worked. "Could not apply service and environment tags" can also mean that the settings for logging were not updated. In the dashboard, compare **Workers & Pages** → **counterfoil** → **Settings** → **Observability** with `observability` in `cloudflare.config.ts`. The next deployment sets them again.

### The run was cut off

GitHub can stop a run for reasons of its own, even just after the new version went live and before it was checked. Re-run it. Nothing says yet that this version passed, so the run checks it first. If it works, the run deploys it again, because the schedule for updates may not have been set. If a newer commit is waiting, that one goes live instead. If it does not, the run brings back the last version that passed, and opens an issue. The next merge does the same, whatever it changes.

## The weekly backup

Every Sunday night a run copies your library to `counterfoil-backups`, without anybody doing anything. It reads the copy back, loads it into an empty database and compares every row. Only then does it remove the oldest, so that the last 12 good ones are kept. It only reads your library, and after you have [deleted everything](#deleting-everything) it also removes the copies from before that. The one thing it writes to your database is when the good copy was taken, which Settings shows under **Backups**. Settings warns there if that is 14 days ago or more, or if none is recorded, as after a restore until the next run.

- **To see them**, open **Actions** → **Weekly backup**. A green run means that there is a new backup. If it warns that the time could not be recorded, the backup is still good, and only Settings does not show it. The next run tries again. The first run after the update that adds **Backups** fills it in.
- **If the oldest cannot be removed**, the run is still green, as its backup is good. It opens an issue called "Old weekly backups could not be removed", adds a comment to it for each further such run, and closes it once a run removes them. The next run tries again. If it keeps failing, compare the API token with the setup issue, and see [What it costs](#what-it-costs), as they take up storage.
- **To make one now**, choose **Run workflow** there. It counts as one of the 12, so 12 in a day would push out all the earlier ones.
- **To use one**, see [Restore a backup](#restore-a-backup).

A backup holds your library and its history of changes, but no passkeys, sessions or connected apps. What you delete in the app, one record at a time, stays in the backups from before that, for about 12 weeks.

A run and a deployment never work at the same time: whichever comes second waits. A backup that fails does not hold deployments back.

### Deleting everything

**Settings** → **Delete everything** empties the app: the library, its history, connected apps and every session. Passkeys stay. It does not touch the backups, which the app cannot reach. The first weekly run at least 7 days later removes every backup from before that, of both kinds, so until then you can still [restore one](#restore-a-backup). D1's own recovery copies go after 7 days on the free plan, and after 30 on a paid one.

A deletion writes more than a dozen rows for each title, and the free plan lets an account write 100,000 rows a day. So a very large library may have to wait for the next day, or may use up the day's writes, after which this app and others on the same account may save nothing until midnight UTC. It is done as a whole or not at all, so one that is refused has deleted nothing.

**If the weekly workflow does not run, the backups stay for good**: it is [switched off](#when-it-stops-without-failing), [paused](#work-is-paused) or failing. A run that could not remove them, could not find out whether any are due, or left copies whose names say no time, warns and is still green, as its backup is good. It opens an issue called "Copies from before a deletion may still be kept", adds a comment to it for each further such run, and closes it once a run leaves nothing that is due and could be removed. The next run tries again. If it keeps failing, read the warning at the end of the **Back up** job. To remove them by hand, open the Cloudflare dashboard, go to **Storage & Databases** → **Workers KV** → `counterfoil-backups`, and delete every key that begins with `weekly/` or `backup/` and has a date before the deletion in its name. Leave the key `passed`, and any other. A key with no date in its name says nothing of when it is from, so no run removes it: delete it if it may be from before the deletion. A later run closes the issue.

A restore puts back a library as it was, and with it no record of a deletion. So no run removes copies for a deletion that was made in the database before it.

### When it fails

An issue called "The weekly backup does not work" is opened. Copies of deleted data that could not be removed have [an issue of their own](#deleting-everything). Each further failure adds a comment to it, and it closes by itself when a later run works. The earlier backups are still there. Read the end of the **Back up** job, then start another run.

- **"AGENT_PAUSED is set."** Nothing is backed up while work is [paused](#work-is-paused), either.
- **The environment is not filled in, incomplete or invalid.** It needs `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID` and `BACKUPS_KV_ID`.
- **"No migration was ever applied to this database"**, or **"D1_DATABASE_ID is not the database that the live version uses."** Correct `D1_DATABASE_ID`. If you have just changed it, re-run the latest run on `main` first, which points the app at it.
- **"Nothing is live."** The app is not deployed. Deploy it first.
- **"Cloudflare refused to …"** Cloudflare's own reason follows. If it is about permissions, compare the API token with the setup issue. If it is about a limit, try again the next day, and see [What it costs](#what-it-costs).
- **The library kept changing, or Cloudflare could not be reached.** Try again later.
- **"A part of the backup is not there"**, or **"has changed."** What was read back is not what was written. Try again. If it happens twice, open an issue.
- **"The backup does not give back the same rows."** That is a mistake in the code, and running it again does not help. Open an issue, and merge nothing with a migration until it is fixed.
- **"scripts/deploy/backup.ts does not say whether to back up"** a table. That is a mistake in the code too. Open an issue. No weekly backup is made until a merge has named the table there.
- **The database has migrations that this commit lacks.** This is [the same as for a deployment](#the-database-has-migrations-that-this-commit-lacks).

### When it stops without failing

GitHub switches off the schedule of a public repository after 60 days without activity in it. No run means no failure, so no issue is opened either. You can see it in two ways:

- **Actions** → **Weekly backup** says at the top that the workflow is disabled, and its latest run is old.
- The next deployment warns: "Days since the newest weekly backup", with the number. The warning is on the page of the run, also if the run is green. This helps only once something is merged again.

To turn it on, choose **Enable workflow** there, then **Run workflow** for a backup now. If you leave the repository alone for months but go on using the app, look there every month or so.

### What it costs

Nothing on the free plan. A library of 5,000 titles, with their viewings and all the changes to them, is some 100,000 rows and 45 to 65 MB as text. That was worked out with invented rows. Compressed, it is about 14 to 23 MB.

| Limit of the free plan                            | What is needed                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1 GB of KV storage, for everything in the account | 0.3 to 0.55 GB, for 12 weekly backups, 10 from deployments and one being made |
| 1,000 writes a day                                | Fewer than 10 for each backup                                                 |
| 1,000 removals a day                              | Fewer than 10 for each backup                                                 |
| 5,000,000 database rows read a day                | About 200,000, or 500,000 if the library keeps changing                       |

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

**Pause first**, unless you only [practise a restore](#practise-a-restore). On this repository's page in GitHub, open **Settings** → **Secrets and variables** → **Actions** → **Variables**, and set `AGENT_PAUSED` to `true`. If it is not there, choose **New repository variable**. No new deployment or weekly backup starts its work while it is on. **A run reads it only once, at its start.** Look under **Actions** → **CI** and **Actions** → **Weekly backup**, and wait until no run on `main` is in progress in either before you change anything.

**Then get the tools**, once for each computer:

1. Install [Node.js](https://nodejs.org), version 24 or 26.
2. Install [pnpm](https://pnpm.io/installation), which fetches the other tools.
3. On this repository's page, choose **Code** → **Download ZIP**, and unpack it.
4. Open a terminal. On a Mac that is the Terminal app. Type `cd` and a space, drag the unpacked folder onto the window, and press Enter.
5. Enter these lines, one at a time. The first is needed only for a download, because the tools expect a folder that Git knows. The last opens Cloudflare in your browser, where you sign in and allow it. To [restore a backup](#restore-a-backup), leave the last out: that uses a token of its own.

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

If that version is from before refresh tokens carried a MAC, every app connected since then loses its connection the next time it refreshes, within about an hour of use, and has to be connected again. Apps connected before go on.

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

Backups last longer than bookmarks. There are two kinds, and neither removes the other's. The [weekly](#the-weekly-backup) ones have names that begin with `weekly/`, and the last 12 are kept. Those of deployments begin with `backup/`. Every deployment that has a migration to apply makes one, also if it fails later. The latest five from before a real change to the database are kept, and apart from those the latest five of runs that changed nothing. So failed runs cannot push out the ones you may need. They hold your library, but no passkeys and no connected apps.

You need the tools from [Doing it by hand](#doing-it-by-hand), and an up-to-date copy of the code, but no sign-in with `cf`.

A backup goes into a new database, so nothing is overwritten. The command refuses a database that has tables, so it does not write into the one that the app uses. Before it writes, it prints the name of the database and how many tables it has, and asks you to type that name. Anything else stops it with nothing written. So it runs only in a terminal where you can answer.

If an issue about a rollback is open, deal with it first. While it is open step 7 is held back, and the app would stay on the old database.

**Limits.** A restore writes every row, and several more for the indexes. The free plan lets an account write 100,000 rows a day, so a library of a few thousand titles may not fit in one day. Once that is used up, this app and others in the account may save nothing until midnight UTC. A free account can have 10 databases.

1. In the Cloudflare dashboard, open **Storage & Databases** → **D1 SQL database** → **Create Database**. Give it a new name, not `counterfoil`. For a database that the app will use, set the location hint nearest to you, as it cannot be moved later. Open it and note its **Database ID**.
2. Note two more IDs. The **Account ID** is under **Workers & Pages** → **Account Details**. The ID of `counterfoil-backups` is under **Storage & Databases** → **Workers KV**.
3. Make a token for this alone: **Manage account** → **Settings** → **Access management** → **Account API tokens** → **Create token**, with a custom token for this account, ending the next day. It needs two permissions of the account and no others: **D1** **Edit** and **Workers KV Storage** **Read**. D1 **Edit** for the account reaches every database in it, the live one too, so keep the token to yourself and delete it when you are done.
4. Give the terminal what it needs. Enter these lines one at a time. The first waits for you to paste the token and press Enter, and shows neither a question nor the token.

   ```sh
   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
   export CLOUDFLARE_ACCOUNT_ID=<account ID>
   export BACKUPS_KV_ID=<ID of counterfoil-backups>
   export NEW_DATABASE_ID=<ID of the new database>
   ```

5. List the backups, then restore the one you want.

   ```sh
   pnpm backup:restore
   pnpm backup:restore <name of the backup>
   ```

   The second command prints `The target database is <name>, with 0 tables.` Check that this is the name you gave the database in step 1. Then type it, exactly, and press Enter.

   The weekly ones come first and then those of deployments, each with the oldest first. After `weekly/` or `backup/`, each name has the date and time in UTC. Take the newest from before what went wrong, and copy the whole name. A weekly one that did not pass its checks is not in the list. A deployment's may be, so choose a weekly one if both would do.

   It worked if the last line is `Restored <number> rows from <name>, and compared every one.` Each row in the new database is then the same as in the backup. It says nothing of what was added to the library after the backup was taken. If it stops before that line, see [If a restore stops](#if-a-restore-stops).

6. **If you are restoring because a migration did harm, stop here until a merge has corrected or removed it.** The new database does not have that migration yet, so a run would apply it again and do the same harm. Leave `AGENT_PAUSED` on meanwhile.
7. In GitHub, under **Settings** → **Environments** → **production**, set the secret `D1_DATABASE_ID` to the new ID. Set the variable `AGENT_PAUSED` to `false`. Re-run the latest run on `main`. It brings the database up to date, and points the app at it.
8. Open `/setup` and enter the setup token, because the new database knows no passkey. Then connect your apps again.
9. Delete the token in Cloudflare, and close the terminal.

Keep the old database until you are sure.

#### Practise a restore

This shows that a backup can be restored, without touching the app. There is nothing to pause. Follow steps 1 to 5 above with a database named `counterfoil-practice`, and take the newest `weekly/` backup, which is the last line that begins so. **Stop there.** Do not change `D1_DATABASE_ID` or anything else in GitHub.

Then clear up, as the practice database holds a copy of your library:

1. In the dashboard, open `counterfoil-practice`, and check the name and the ID before you delete it under **Settings**. Never delete `counterfoil`.
2. Delete the token.
3. Close the terminal. If you downloaded the code for this, delete the folder.

#### If a restore stops

The command says why in one line. Unless the table says otherwise, delete the new database, make another, give its ID in `NEW_DATABASE_ID` and run it again.

| It says                                                       | What to do                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `Set … first.`                                                | Enter the lines of step 4 that are missing. All four are needed, also to list the backups. Keep the database |
| `There are no backups.`                                       | `BACKUPS_KV_ID` is probably of other storage                                                                 |
| `Cloudflare refused to …` with 401 or 403                     | The token, its permissions or the account ID is wrong. Correct it, and run again                             |
| `Cloudflare refused to …` with 404                            | One of the IDs is wrong. Correct it, and run again                                                           |
| `A part of the backup is not there.`                          | The name is probably mistyped. It takes two minutes to say so. Run it again with the whole name              |
| `That database is not empty. …`                               | It is in use, or an earlier try got part of the way. Check the ID                                            |
| `That is not the name of the database, …`                     | Nothing was written. Keep the database, check the ID, and run again                                          |
| `Run this in a terminal, …`                                   | Run it yourself in a terminal, without piping anything into it or out of it. Keep the database               |
| `Update this copy of the repository. …`                       | Download the code again. Keep the database                                                                   |
| `The tables could not be made. …`                             | Read the reason below it                                                                                     |
| `Cloudflare refused to read the database` with another number | It says this also when writing fails. If the reason is a daily limit, wait until after midnight UTC          |
| `Not the same as the backup: …`                               | That is a mistake in the code. Keep `D1_DATABASE_ID` as it is, and open an issue                             |
