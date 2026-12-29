# Browser support

Counterfoil works in a tab or installed, on Android, iPhone, iPad and computers.

## Oldest versions

| Browser                              | From |
| ------------------------------------ | ---- |
| Chrome and Edge, and Vivaldi on such | 111  |
| Firefox, on a computer or Android    | 121  |
| Safari, on iPhone, iPad or Mac       | 17.4 |

Every browser on an iPhone or iPad runs on Safari's engine, so there the version of iOS or iPadOS counts.

These are read from the code, and checked against [MDN's compatibility data](https://github.com/mdn/browser-compat-data). **No browser this old has been run.**

- The build is made for Vite's default target: Chrome and Edge 111, Firefox 114 and Safari 16.4.
- Firefox needs 121 for `:has()`, which shows what is chosen.
- Safari needs 17.4 for `Element.checkVisibility()`, without which going back to a list fails.

A passkey also needs a device, password manager or security key that the browser can use.

Some things are only for newer browsers, and nothing is lost without them, such as the ticket that moves from a list to its page.

Settings says how to install, where the browser can. Where it cannot, as in Firefox on macOS and Linux, everything works in the tab. Firefox for Android asking for desktop sites is also told that the app cannot be installed, as it then describes itself as Firefox on Linux.

## What was tested

The unit and component tests run in Chromium only. The end-to-end journeys (`pnpm e2e`) run against the production build in Playwright's builds of three engines: Chromium and Firefox at a computer's size, and WebKit with an iPhone's size and touch. This too is emulation, not testing on a phone. Those that use a passkey (setup, signing in, connecting an app, export and import) run in Chromium alone, as only it can be given a virtual authenticator.

In December 2026 the main screens were also looked at by hand, in both themes, with invented data, in the built app on a Mac. The browsers were Playwright 1.66.1's builds and the sizes were set in them, so **this is emulation, not testing on a phone or tablet**.

| Build        | Sizes                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Firefox 162  | A computer (1440 by 900) and a narrow window with touch (412 by 839)                                                                 |
| WebKit 27.2  | An iPad upright (820 by 1180), on its side (1180 by 820) and at about a third, half and two thirds of that, an iPhone and a computer |
| Chromium 161 | An Android phone upright (412 by 839) and on its side (915 by 412), with touch                                                       |

- Passkeys were set up and used with Chromium's virtual authenticator. In Firefox and WebKit the code was only read.
- Safe areas were set through Chromium's developer tools. WebKit and Firefox had none.
- The browser's offer to install was made up, as the test browser makes none.
- The maskable icon was measured: its drawing is within the circle that any cut leaves.
- The ticket's move, focus, the date field and going back with a sheet open were looked at in these builds, without a fault found.

## Not tested

- A real phone or tablet, Edge, Vivaldi, or Safari itself.
- The app as installed on a device, its on-screen keyboard and the system's back gesture.
- A real passkey in Firefox or Safari.

Checks on a real iPhone, and with VoiceOver, are in [issue #31](https://github.com/mooship/counterfoil/issues/31).
