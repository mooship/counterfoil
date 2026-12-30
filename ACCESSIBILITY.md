# Accessibility

Counterfoil aims to meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) at level AA. That is the aim, not a certificate: nobody outside the project has audited it.

**No person has yet tested it with VoiceOver on a real iPhone**, or with any other screen reader. Those checks are listed in [issue #31](https://github.com/mooship/counterfoil/issues/31).

## What was checked

On 30 December 2026, on the built app with invented data, in Playwright's Chromium and WebKit on a Mac:

| Check                                                                          | How                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules that a program can test, in light and dark                               | [axe-core](https://github.com/dequelabs/axe-core) on the screens, sheets, dialogs, empty, loading, error and offline states, sign-in, setup and the request of an app to connect |
| 320 pixels wide, text at 200%, and 320 by 256 pixels (400% zoom)               | A script for sideways scrolling, cut words and small targets, and screenshots read by eye. Text was made larger by the page's own root size, not by the browser's setting        |
| Keyboard: order, visible focus, focus that is covered, staying inside a dialog | A script that pressed Tab through those states                                                                                                                                   |
| Where focus goes, and what is announced, after an action                       | A script for the common actions, read from the page. No screen reader was used                                                                                                   |
| Forced colours, light and dark                                                 | Screenshots of the main screens, in Chromium only                                                                                                                                |
| Reduced motion                                                                 | Automated tests                                                                                                                                                                  |

On every change, automated tests run part of this again: `e2e/accessibility.test.ts` in Chromium, Firefox and WebKit, and the tests of the components in Chromium only.

Not checked: a real phone, Windows high contrast on Windows, TalkBack, NVDA, JAWS, voice control, switch control, and the text spacing of WCAG 1.4.12.

## Known limits

The gaps still to be closed are in [issue #164](https://github.com/mooship/counterfoil/issues/164).

- With large text on a narrow screen, the words “Search your library” in the search field are cut off. A screen reader is given all of them.
- A title in another language is not marked with that language, so a screen reader may read it in the voice of the page.
- A very long word in a title or a note is broken where the line ends.
- The message that says a change was saved, with its Undo button, goes after 15 seconds unless the pointer or the focus is on it. Settings, then Activity, can undo the same change later.
- In Safari and other WebKit browsers on Apple devices, dialogs have two unnamed buttons at their ends, which keep a screen reader's cursor inside. They come from the Base UI library, and whether VoiceOver reads them out is not yet known.

## Reporting a problem

[Open an issue](https://github.com/mooship/counterfoil/issues/new) and say what you tried to do, what happened, and the device, browser and assistive technology you used. Do not include anything from your library that you would not want to be public. A problem that is also a security risk goes to [SECURITY.md](SECURITY.md) instead.
