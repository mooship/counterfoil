/*
 * Every word of the privacy page, for the owner to read and approve in one place. Each
 * sentence says what the code does today, so a change to what is stored, sent, logged or
 * kept changes this file too. docs/threat-model.md has the same facts for developers.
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
  paragraphs: isOn
    ? [
        'Cloudflare Web Analytics is turned on. Cloudflare may add a small script of its own to the pages of this app, this one among them, which measures how fast they load and counts visits to them.',
        'Cloudflare says that it uses no cookie and keeps nothing in your browser to do this, and that it does not try to work out who you are.',
        'The pages for first setting the app up and for connecting an assistant do not run that script.',
      ]
    : [
        'Cloudflare Web Analytics is turned off. The pages of this app tell your browser not to run an analytics script.',
      ],
});

export function privacyWording({ instanceName, webAnalytics }: Instance): PrivacyWording {
  return {
    title: `Privacy · ${instanceName}`,
    heading: 'Privacy',
    intro: [
      `${instanceName} is run by one person, to keep their own record of the films and series they have watched and what they thought of them.`,
      'It is a copy of Counterfoil, a free app that anyone can run for themselves. Here, only the person who runs it has a library, and only they can sign in.',
    ],
    contact: 'To reach the person who runs it:',
    sections: [
      {
        heading: 'If you are only visiting',
        paragraphs: [
          'There is nothing to sign up for, and the app keeps no record of you in its library.',
          'The app runs on the servers of a company called Cloudflare. Like any company that hosts a website, it sees your network address and what your browser asks for.',
          'To stop people guessing their way in, attempts to sign in or to connect an app are counted for each network address, a minute at a time. The app does not save the address.',
        ],
      },
      {
        heading: 'What is stored about the person who runs it',
        paragraphs: [
          'Their library: films and series, what they have watched or want to watch, when and where, their ratings, reactions and tags, suggestions made to them, and their rules about what they like.',
          'A record of every change, with what was there before it, so that a change can be undone. For a while, also a copy of the answer to each change, so that one sent twice is done once.',
          'For signing in: for each passkey, a public key, a name, when it was added and last used, and a few technical details. A fingerprint or face never leaves the device. For each signed-in browser, a scrambled copy of its sign-in key and when it ends. A scrambled copy of each setup code that has been used.',
          'For each connected app: its name, where it is reached, what it may do, when it was connected and last used, and what is needed to check its keys.',
          'All of this is kept in storage that Cloudflare provides, under the account of the person who runs this. This page cannot say in which country.',
        ],
      },
      {
        heading: 'In your browser',
        paragraphs: [
          'Signing in sets one cookie, which keeps you signed in. If you choose a light or dark look, your browser remembers it. Signing out removes both.',
        ],
      },
      {
        heading: 'Connected assistants',
        paragraphs: [
          'The person who runs this can connect an assistant, such as Claude. When the assistant searches the library, it is sent what it finds: names and years, kind, genres and language, whether each was watched, the rating, reaction, tags, where it was watched and when it was last watched.',
          'What the assistant receives goes to the company that provides the assistant, and is handled under that company’s own terms.',
          'Today an assistant can only look things up. It cannot change anything, even if it has been allowed to.',
        ],
      },
      {
        heading: 'Looking up films and series',
        paragraphs: [
          'Facts about films and series come from two public catalogues, Wikidata and TVmaze. The server of this app asks them, so your browser does not.',
          'When the person who runs this searches for something new, the words they typed are sent to Wikidata, and to TVmaze unless only films are wanted. When a title is added, its catalogue number is sent to get its details.',
          'When the page of a series is opened, the server may fetch its poster from TVmaze.',
          'Once a week, without being asked, the server asks TVmaze about new seasons of the series in the library, except those dropped or finished. TVmaze can so learn which series are followed here, but not what was watched or thought of them.',
          'These requests name the contact address of this copy, as the catalogues ask. The app puts nothing about your device in them.',
        ],
      },
      {
        heading: 'Logs',
        paragraphs: [
          'For about one request in ten, the app notes a random number for the request, which part of the app was asked, how it ended, how long it took and, if something failed, a short error code.',
          'It never writes down what was searched for, the name of a film or series, or what anyone thought of it. Cloudflare, which keeps these notes, may add details of its own.',
          'The addresses of pages in this app never hold what was searched for or the name of a film or series.',
        ],
      },
      analytics(webAnalytics),
      {
        heading: 'How long it is kept',
        paragraphs: [
          'The library and the record of changes are kept until the person who runs this removes them. The record of changes is never trimmed, so words that were changed or deleted in the app stay in it.',
          'The copies of answers to changes last 30 days, and are removed at the next change after that.',
          'A browser stays signed in until it is signed out, or for 30 days after it was last used, and never for more than 90 days. What is left of an ended sign-in is removed the next time someone signs in.',
          'A passkey is kept until it is removed. Scrambled setup codes are kept for good.',
          'An app stays connected until it is disconnected, or until it has not renewed its connection for 30 days. Some traces of its keys can remain for up to 30 days, and of its name and addresses for up to 90 days.',
          'Answers from the catalogues are kept for a day for searches and up to 30 days for details and posters, even if the title has been removed from the library.',
          'Cloudflare deletes the logs after seven days at most. It can also return the database to how it was at an earlier moment, for 7 days on its free plan and 30 days on its paid one, so what was deleted lasts that long there.',
        ],
      },
      // #26 replaces this section with how to export and delete everything.
      {
        heading: 'Taking a copy, or deleting',
        paragraphs: [
          'There is no button yet to take a copy of everything, or to delete everything.',
          'Today the person who runs this can read what is stored through their Cloudflare account, and can delete the whole database and key store there. Copies held elsewhere for a while then run out as described above.',
          'If you want something about you removed, ask them.',
        ],
      },
    ],
    back: 'Open the app',
  };
}
