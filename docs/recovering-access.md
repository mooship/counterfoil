# Recovering access

Counterfoil has no password and no reset email. Whoever controls the Cloudflare account that runs an instance can always get back in, so protect that account well.

Everything here is done in the [Cloudflare dashboard](https://dash.cloudflare.com), signed in as yourself, and an agent never does it for you:

- **Statements** go in your D1 database's **Console**, one at a time.
- **`SETUP_TOKEN`** is in your Worker's **Settings**, under **Variables and Secrets**.

Choose what happened:

- [Every device is lost](#every-device-is-lost), and you cannot sign in.
- [One device is lost](#one-device-is-lost), and you can still sign in with another.
- [Someone else got in](#someone-else-got-in), or might have.

## Every device is lost

1. [Change the setup token](#changing-the-setup-token). A token never works twice.
2. Reopen setup for 15 minutes. Running this again starts the 15 minutes again.

   ```sql
   INSERT OR REPLACE INTO setup_reopenings (id, created_at) VALUES ('reopened', unixepoch() * 1000);
   ```

3. Open `/setup` on your instance, and enter the new token and a name for the passkey. Setup closes as soon as the passkey is added.
4. Remove each lost device and its apps as [below](#one-device-is-lost), all the steps. Until you do, a lost device that can still be unlocked can still sign in, and the apps on it can still reach your library.

## One device is lost

In the app, under **Settings**:

1. In **Passkeys and sessions**, remove the passkey of the lost device, and any that you do not know: whoever holds the device may have added one. That signs them out too.
2. Then look at **Claude and other apps**, and disconnect every app that ran on that device, that you do not know, or whose own account was open on it, as Claude's may be. Removing a passkey does not touch them. One that was approved and has not connected yet is listed as well.

The same can be done in the dashboard, which is the only way if the lost device had your only passkey:

1. List your passkeys, and copy the `id` of the one on the lost device. Take the steps below for any passkey that you do not know as well.

   ```sql
   SELECT id, name, datetime(created_at / 1000, 'unixepoch') AS added, datetime(last_used_at / 1000, 'unixepoch') AS last_used FROM passkeys ORDER BY id;
   ```

2. Sign that device out, with the `id` in place of `PASTE-THE-ID`.

   ```sql
   DELETE FROM sessions WHERE passkey_id = 'PASTE-THE-ID';
   ```

3. Delete its passkey. If this fails, the device has just signed in again: repeat step 2, then this.

   ```sql
   DELETE FROM passkeys WHERE id = 'PASTE-THE-ID';
   ```

4. Disconnect the apps that ran on a computer or phone of yours. They keep their own way in, which the steps above do not touch, and it lasts for as long as they use it. This cannot tell your devices apart, so connect again those that you still have.

   ```sql
   DELETE FROM connected_apps WHERE redirect_host LIKE 'localhost%' OR redirect_host LIKE '127.0.0.1%';
   ```

5. List the other apps. Look for any that you do not know, that you connected from the lost device, or whose own account was open on it, as Claude's may be.

   ```sql
   SELECT id, client_name, redirect_host, datetime(created_at / 1000, 'unixepoch') AS connected, datetime(last_used_at / 1000, 'unixepoch') AS last_used FROM connected_apps ORDER BY id;
   ```

6. Disconnect each of those, with its `id` in place of `PASTE-THE-ID`.

   ```sql
   DELETE FROM connected_apps WHERE id = 'PASTE-THE-ID';
   ```

## Someone else got in

This signs everyone out, you included, removes every passkey and disconnects every app, such as Claude. Your library is not touched, but an app that was allowed to change it may have.

1. [Change the setup token](#changing-the-setup-token) first. With no passkeys left, setup is open to whoever holds a token that has not been used.
2. End every session.

   ```sql
   DELETE FROM sessions;
   ```

3. Delete every passkey. If this fails, someone has just signed in again: repeat step 2, then this.

   ```sql
   DELETE FROM passkeys;
   ```

4. Disconnect every app. Someone who got in may have connected one of their own, which needs neither a session nor a passkey. Do this last, because nobody can connect another once the sessions and passkeys are gone.

   ```sql
   DELETE FROM connected_apps;
   ```

5. Open `/setup` straight away, and enter the new token and a name for your passkey. Then connect your own apps again.

If they could have reached your Cloudflare account, secure that first: change its password, and end its other sessions.

## Changing the setup token

Make a new token with this command, and never make one up. Counterfoil checks only that a token has the right form, and cannot tell a random one from one that can be guessed:

```sh
openssl rand -base64 32
```

Put it in `SETUP_TOKEN` in the dashboard, and keep it out of chats and tickets. Deployments leave it as it is: the copy in GitHub is used only when the Worker is first made. You stay signed in where you are. A sign-in that is under way has to be started again.

If setup says that it is closed or the token is not right, either the token is not the new one or the 15 minutes are over.

## With `cf` instead

The same can be done from a terminal. It needs more: a copy of this repository, Node and pnpm, `pnpm install`, and `pnpm exec cf auth login` with your own account. Type `pnpm exec cf` in full: `pnpm cf` is for local work, and never reaches your account.

- For the token: `pnpm exec cf workers secrets update SETUP_TOKEN --worker <your Worker>`. It asks for the type, which is `secret_text`, and then for the value, so that it stays out of your shell's history.
- For a statement: `pnpm exec cf d1 query <your database's ID> --sql "<the statement>"`. Use the ID and not the name, because in this folder the name `counterfoil` stands for a placeholder.
