# Recovering access

For when every device with a passkey for your instance is lost. You need your Cloudflare account, and nothing else: whoever controls that account can always get back in, so protect it well.

An agent never does this. No command here is run for you, and none needs a login other than yours.

1. **Change the setup token.** A token that has enrolled a passkey never works again while that passkey exists. Make a new one, and keep it out of chats and tickets:

   ```sh
   openssl rand -base64 32
   ```

   In the Cloudflare dashboard, open your Worker, then Settings, then Variables and Secrets, and replace `SETUP_TOKEN`. With Wrangler instead: `pnpm exec wrangler secret put SETUP_TOKEN --name <your Worker>`, which asks for the value so that it does not end up in your shell's history.

2. **Reopen setup for 15 minutes.** In the dashboard, open your D1 database, then Console, and run:

   ```sql
   INSERT OR REPLACE INTO setup_reopenings (id, created_at) VALUES ('reopened', unixepoch() * 1000);
   ```

   With Wrangler instead: `pnpm exec wrangler d1 execute <your database> --remote --command "<the statement above>"`.

   Running it again starts the 15 minutes again.

3. **Add a passkey.** Open `/setup` on your instance, and enter the new token and a name for the passkey. Setup closes as soon as the passkey is added.

4. **Sign in, then delete the passkeys of the lost devices.** That also signs those devices out. Until then a lost device that can still be unlocked can still sign in.

If setup says that it is closed or the token is not right, the 15 minutes are over or the token is not the new one. Start again from step 1.
