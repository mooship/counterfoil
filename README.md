# Counterfoil

A counterfoil is the part of a ticket you keep. Counterfoil keeps yours: what you watched, what you thought of it, and why.

It is a single-user service with two ways in: an MCP server, so that an AI assistant can check and update your library during a conversation, and an app for your phone.

**It is at an early stage and there is nothing to use yet.** [SPEC.md](SPEC.md) describes what is being built, and the [issues](https://github.com/mooship/counterfoil/issues) show progress.

[Browser support](docs/browser-support.md) says which browsers it works in, and what has been tested.

## Development

You need Node 24 or 26, and pnpm 12. Both are tested. No Cloudflare account is needed.

```sh
pnpm install
pnpm test:install   # downloads the test browser
pnpm check          # runs every check
```

To run it locally, in the browser and in the same runtime as production:

```sh
cp .dev.vars.example .dev.vars   # then replace SETUP_TOKEN, as the file explains
pnpm dev            # the app and the Worker on http://localhost:5173
pnpm preview        # instead of it: the built app, with the headers it has when deployed
```

The database and everything else is simulated on your computer. To use Cloudflare's tool for more of that, run it as `pnpm cf`, such as `pnpm cf d1 raw <the ID in cloudflare.config.ts> --local --sql "SELECT 1"`. Run in that way it has no login and cannot reach an account.

Open `/setup` first, and enter your `SETUP_TOKEN` to add a passkey. [Recovering access](docs/recovering-access.md) says how to get back in without one.

## Deployment

Every merge to `main` deploys by itself, once the owner has filled in the `production` environment. [Deploying](docs/deploying.md) says how, and what to do when a run fails.

## Accessibility

[Accessibility](ACCESSIBILITY.md) says what Counterfoil aims for, what has been checked, what is known to fall short and how to report a problem.

## Licence

[Apache-2.0](LICENSE). Data from film and television catalogues has its own licences and is not covered by it.
