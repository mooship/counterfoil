/*
 * Every word of the privacy page, for the owner to read and approve in one place. Each
 * sentence says what the code does today, so a change to what is stored, sent, logged or
 * kept changes this file too. docs/threat-model.md has the same facts for developers.
 *
 * Not in messages/, because those are compiled for the app in the browser, which the Worker
 * may not import, and this page is written whole by the Worker.
 */

type PrivacySection = { heading: string; paragraphs: readonly string[] };

export type PrivacyWording = {
  title: string;
  heading: string;
  /** Who runs this, and what it is. */
  intro: readonly string[];
  /** Before the contact address. */
  contact: string;
  sections: readonly PrivacySection[];
  back: string;
};

type Instance = { instanceName: string; webAnalytics: boolean };

const analytics = (isOn: boolean): PrivacySection => ({
  heading: 'Counting visits',
  paragraphs: [
    isOn
      ? 'Cloudflare Web Analytics is on. Cloudflare may add its script to the pages of this app, except those for setting it up and connecting an assistant, to count visits and measure speed. Cloudflare says it uses no cookies and does not try to identify you. It says it collects the page’s path, where you came from, your country, browser, system and kind of device.'
      : 'Cloudflare Web Analytics is off. These pages tell your browser not to run its script.',
  ],
});

export function privacyWording({ instanceName, webAnalytics }: Instance): PrivacyWording {
  // An instance under the app's own name would otherwise be said to run on itself.
  const runsOn =
    instanceName === 'Counterfoil'
      ? 'It is a free app that anyone can host for themselves.'
      : 'It runs on Counterfoil, a free app.';
  return {
    title: `Privacy · ${instanceName}`,
    heading: 'Privacy',
    intro: [
      `${instanceName} is one person’s private record of the films and series they watch. Only they, the owner, can sign in. ${runsOn}`,
    ],
    contact: 'To reach the owner:',
    sections: [
      {
        heading: 'If you are visiting',
        paragraphs: [
          'You cannot sign up, and your visit adds nothing to the library. Cloudflare, which hosts the app, sees your network address and what your browser asks for. Attempts to sign in or connect are counted by address, a minute at a time. The app does not save the address.',
        ],
      },
      {
        heading: 'What is stored',
        paragraphs: [
          'The library, and a history of every change, with which app made it, so it can be undone. Passkey names and public keys, never a fingerprint or face. Scrambled sign-in and setup codes. Details of connected apps. Cloudflare stores this in the owner’s account. This page cannot say in which country.',
        ],
      },
      {
        heading: 'In your browser',
        paragraphs: [
          'Signing in sets one cookie, which keeps you signed in. If you choose a light or dark look, your browser remembers it. While an app is being connected, the browser also holds that request, until the tab is closed or you sign out.',
          "While the owner is signed in, the browser also keeps a copy of what was loaded from the library, which passkey and sign-in were used and when that sign-in ends, any changes not sent yet, and the ID numbers of recent changes, so that the app works without a connection. Signing out removes the cookie, the chosen look, that copy and those changes. If the browser does not remove them, the app says so. If a sign-in runs out or is ended from another device, they stay on this device until someone signs out or clears it there, or another library's copy replaces them. Until the app next reaches the server or, by the device's clock, that sign-in would have run out, 30 days after its last use and 90 at most, anyone who can unlock the device can open the app and read that copy.",
        ],
      },
      {
        heading: 'Assistants',
        paragraphs: [
          'The owner can connect an assistant, such as Claude. It can search the library. It can change it only if the owner allows that when connecting it. What it finds, including ratings, reactions and where and when things were watched, goes to the assistant’s company, under its terms. When an app asks to connect, the server may read what that app publishes about itself.',
        ],
      },
      {
        heading: 'Looking up films and series',
        paragraphs: [
          'The server, not your browser, asks Wikidata and TVmaze about films and series. They receive search words, catalogue numbers, requests for posters and the owner’s contact address. TVmaze is also asked about new seasons weekly, less often or not at all for a series that has ended, and including series already watched, but not dropped ones. So it can tell which series are followed.',
        ],
      },
      {
        heading: 'Logs',
        paragraphs: [
          'Each request is logged: which part of the app, the result and the time taken. Never searches, titles or opinions. Cloudflare may add its own details.',
        ],
      },
      analytics(webAnalytics),
      {
        heading: 'How long it is kept',
        paragraphs: [
          'The library and its history stay until the owner removes them, including words since edited or deleted. Sign-ins end after 30 unused days, or 90 days at most. Passkeys stay until removed, and used setup codes for good.',
          'An app’s connection ends after 30 unused days. Its details are cleared at the next sign-in, and other traces last up to 90 days. Catalogue answers and posters last up to 30 days, logs up to 7. Cloudflare can restore deleted data for up to 30 days. Weekly backups keep what was deleted for about 12 weeks. The history keeps the name and ID of an app that changed something.',
        ],
      },
      {
        heading: 'Copy or delete',
        paragraphs: [
          'The owner can save a copy of the library, or of the viewings, from Settings, after using a passkey. The copy of the library also holds the history of changes, including words since edited or deleted, and the names and IDs of apps that made them. Neither copy holds passkeys, sign-ins or anything that lets an app connect. Neither is encrypted. A saved copy is outside this instance, so what happens to it is up to the owner, and deleting something here does not remove it from the copy. There is no button to delete everything yet. The owner can do that through their Cloudflare account. To have something about you removed, ask them.',
        ],
      },
    ],
    back: 'Open the app',
  };
}
