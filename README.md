# Counterfoil

A counterfoil is the part of a ticket you keep. Counterfoil keeps yours: what you watched, what you thought of it, and why.

It is for one person, and you run your own copy. It has two ways in: an app for your phone or computer, and an MCP server, so that an AI assistant such as Claude can check and update your library during a conversation. The app makes no AI calls of its own.

<p>
  <img src="docs/screenshots/iphone-16-plus-stubs-light.png" width="260" alt="The library on a phone: films and series as ticket stubs, each with a rating">
  <img src="docs/screenshots/iphone-16-plus-title-series-light.png" width="260" alt="A series on a phone, with its rating, a note, and a viewing for each season">
</p>

The titles in the pictures are invented.

## What it does today

- Log films and series by season, by hand or by telling your assistant, with a rating out of ten, a note and reasons.
- Search and filter your library, and keep a list of what to watch next, with new seasons of what you follow.
- Keep suggestions and your taste rules, so that an assistant does not suggest what you have seen or turned down.
- Undo what an assistant wrote.
- Sign in with a passkey. There is no password.
- Export everything, import it into an empty copy, back it up every week and delete it all.
- Install it on a phone or computer, in a light or dark look.
- Read and search your library without a connection.

## What does not exist yet

- Adding to or changing your library without a connection.
- A setup command, or a way to run a copy without a domain of your own ([issue #83](https://github.com/mooship/counterfoil/issues/83)).
- Any language but English. [You can add one](docs/translating.md).

It is not meant to have several users, social features, episode-by-episode tracking, automatic tracking of what you play, notifications, or a list of where to stream.

The full set of checks on a real iPhone, and with a screen reader, is still to be done ([#31](https://github.com/mooship/counterfoil/issues/31)). See [Accessibility](ACCESSIBILITY.md) and [Browser support](docs/browser-support.md).

## Run your own copy

You need a GitHub account, a Cloudflare account (the free plan is enough), a domain that is in that account, and a device or password manager that can hold a passkey. You do not need to write code.

In short: fork this repository, make a database and storage in Cloudflare, put their IDs in your fork's `production` environment, merge a pull request, and open `/setup` to add your passkey. [Self-hosting](docs/self-hosting.md) has every step.

## Try it on your computer

You need Git, [Node.js](https://nodejs.org) 24 or 26, and [pnpm](https://pnpm.io/installation) 12. You need no Cloudflare account and no key.

```sh
git clone https://github.com/mooship/counterfoil.git
cd counterfoil
pnpm install
pnpm test:install   # downloads the test browser
pnpm check          # runs the tests and every other check
cp .dev.vars.example .dev.vars
openssl rand -base64 32
```

Put what the last command prints in `.dev.vars`, in place of `replace-me`. That is your `SETUP_TOKEN`. Then start the app:

```sh
pnpm dev            # http://localhost:5173
```

1. Open <http://localhost:5173/setup>, enter the token and add a passkey. Then go to sign in, and use it.
2. To fill it with invented sample data, open **Settings**, then **Import**, and choose [`docs/sample-library.json`](docs/sample-library.json). Then choose **Import library** and confirm with your passkey. Import works only while the library is empty.

The database and everything else is simulated on your computer. Searching the online catalogues needs a real `CONTACT_URL` in `.dev.vars`, because Wikidata refuses the example one.

`pnpm preview` runs the built app instead, with the headers it has when deployed. [CONTRIBUTING.md](CONTRIBUTING.md) says more about working on the code.

## More

|                                                                                          |                                                                                  |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Self-hosting](docs/self-hosting.md)                                                     | From a fork to your first passkey, connecting an assistant, updating and backups |
| [Deploying](docs/deploying.md)                                                           | What a deployment does, failed runs and restoring a backup                       |
| [Recovering access](docs/recovering-access.md)                                           | Lost devices and lost passkeys                                                   |
| [Export format](docs/export-format.md)                                                   | What your data looks like outside the app                                        |
| [Specification](SPEC.md) and [decisions](docs/adr/README.md)                             | What it is meant to be, and why                                                  |
| [Support](SUPPORT.md), [security](SECURITY.md) and [code of conduct](CODE_OF_CONDUCT.md) | Asking for help and reporting problems                                           |

## Licence

The code is under [AGPL-3.0-only](LICENSE). Data from film and television catalogues has its own licences, and AGPL-3.0-only does not cover it: [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing)'s is under CC0 1.0, and [TVmaze](https://www.tvmaze.com/api)'s is under CC BY-SA 4.0. See [NOTICE](NOTICE) and [data sources](docs/data-sources.md).
