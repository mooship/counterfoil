# Deploying

Every change that is merged to `main` goes live by itself, changes to the database included. Nobody has to approve anything. If something is wrong, the run stops, and the version that was live goes on working.

You can see each run under **Actions** → **CI** in GitHub. Its **Deploy** job says in plain words what it did.

Three words come up below:

- The **Worker** is the running app, in your Cloudflare account.
- A **migration** is a change to how the database is laid out.
- A **bookmark** is a moment that Cloudflare can take the database back to, for 7 days on the free plan.

## The first deployment

1. Do everything in the [setup issue](https://github.com/mooship/counterfoil/issues/62). It fills in the `production` environment in GitHub. Until then, every run says that there is nowhere to deploy to, and is green.
2. Set `TIME_ZONE` to yours, such as `Europe/London`. It decides what day it is. With `UTC`, an owner further east would have today's date refused for part of the day.
3. Look at your hostname once more. It must be one that nothing uses yet. The run refuses a hostname that already answers to something else.
4. In **Actions** → **CI**, open the latest run on `main` and choose **Re-run all jobs**.
5. Wait. A new hostname needs a certificate, so the first checks go on for up to 15 minutes.
6. Open `https://<your hostname>/setup`, and enter the setup token from your password manager. That adds your first passkey.

If the first run fails after the app went live, there is no older version to go back to. Fix what it names, then re-run it.

To change a setting later, change it in GitHub and re-run the latest run on `main`. The setup token is different: change it in Cloudflare, as [Recovering access](recovering-access.md#changing-the-setup-token) says.

## What a run does

1. It stops if work is paused, or if the environment is half filled in.
2. It asks Cloudflare which commit is live, and compares it with this one. If nothing that matters has changed, it ends here.
3. If there are migrations, it runs the live version's own tests on the new layout, because that version may have to come back.
4. It copies your library to your private `counterfoil-backups` storage, reads it back from there, loads it into an empty database and compares every row. It tries the migrations on that copy.
5. It applies the migrations, and then puts the new version live.
6. It looks at the site from outside. If something is wrong, it brings the old version back and opens an issue.

## When a run fails

Read the end of the **Deploy** job, and find the words here. Nothing up to step 4 above can have changed your app or your data. A run that failed can always be run again: **Re-run failed jobs**.

### Work is paused

"AGENT_PAUSED is true." Set that variable to `false` when you are ready, then re-run the latest run.

### The environment is incomplete or invalid

The run names each secret or variable to look at, and never its value. Correct it in **Settings** → **Environments** → **production**.

### The hostname is already used by something else

A DNS record or another Worker has the hostname. Remove that, or choose another hostname. The run stops here because it would otherwise take the hostname over without asking.

### Nothing says which commit is live

Somebody put a Worker called `counterfoil` there by hand, or changed it many times since the last deployment. If it holds nothing that you need, delete it in the Cloudflare dashboard, then re-run. Your database and storage are not part of it. The setup token is set again from GitHub, so [change it](recovering-access.md#changing-the-setup-token) if you had changed it before.

### The live version does not work on the new schema

The change drops something that the live version still uses. This also happens when two merges came close together and the first was passed over. Find the run of the merge that stopped using it, and re-run that one. When it is live, re-run the latest.

### The backup failed

Your data was only read. If Cloudflare was busy or a daily limit was reached, wait and re-run. The free plan allows 1,000 writes to storage a day. If the run says that the rows are not the same, that is a mistake in the code: open an issue, and merge nothing with a migration until it is fixed.

### A migration failed

The old version goes on working. The run says which migrations were applied, which one failed and was undone, and which were not tried. Those that were applied stay. The next merge has to put the failed one right. You need to do nothing to your data.

### The new version could not be put live

"The old version goes on serving." The end of the job has Cloudflare's reason. If it is about permissions, compare the API token with the setup issue. The migrations may have been applied already, and the old version was tested on them.

### The checks failed after going live

The old version is back, and an issue says which checks failed. The database is not changed back, because the old version was tested on it as it is now.

While that issue is open, no commit that holds the one that failed goes live, and each run says so. Merge a fix whose description says `Closes #` and the number of the issue, which lets that merge through. If the fault was not in the code, close the issue and re-run the latest run.

If the issue says that the version is **still live**, bring the old one back yourself, [as below](#bring-back-an-older-version).

### The run was cut off

GitHub can stop a run for reasons of its own. Re-run it. It asks Cloudflare what is live, and carries on from there.

## Doing it by hand

You need this only if a run says so, or if your data is wrong. Only you do this: an agent never does.

In a terminal, in a copy of this repository:

```sh
pnpm install
pnpm exec wrangler login
```

Set the repository variable `AGENT_PAUSED` to `true` first, so that no deployment comes in between.

### Bring back an older version

```sh
pnpm exec wrangler deployments list --name counterfoil
pnpm exec wrangler rollback <version ID> --name counterfoil
```

This changes the code and not the database. The next run opens an issue about the version you left, and waits for you to close it.

### Take the database back to a bookmark

Each run with a migration prints the bookmark of the moment before it. This works for 7 days. **It takes back everything since then**, so anything you logged after that moment is lost.

Use the ID of your database, which is on its page in the dashboard. In this folder, the name `counterfoil` stands for a placeholder.

```sh
pnpm exec wrangler d1 time-travel restore <database ID> --bookmark=<bookmark>
```

It prints another bookmark, which undoes this. Keep it.

The database is then without that migration, and the next deployment would apply it again. If the migration was the problem, leave `AGENT_PAUSED` on until it has been corrected. If the app now shows errors, bring back the version from before the migration too.

### Restore a backup

Backups last longer than bookmarks. The latest five are kept, one from each deployment with a migration. They hold your library, but no passkeys and no connected apps.

A backup goes into a new database, so nothing is overwritten.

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

4. In GitHub, set `D1_DATABASE_ID` to the new ID and `AGENT_PAUSED` to `false`. Re-run the latest run on `main`. It brings the database up to date, and points the app at it.
5. Open `/setup` and enter the setup token, because the new database knows no passkey. Then connect your apps again.

Keep the old database until you are sure.
