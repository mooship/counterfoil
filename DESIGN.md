# Design

The living style guide. SPEC.md section 8 says why; this says how. Run `pnpm dev` and open `/design` to see every component in every state and theme.

## Idea

A book of ticket stubs. The stub is the only loud thing on a screen: coloured stock, a perforated edge, and the title set large, condensed and heavy. Everything around it stays quiet.

Avoid poster grids, film-reel and clapperboard clichés, gradients, glass effects, paper texture and decorative icons.

| Light                                                                                                                         | Dark                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| ![The library on a phone in the light theme: ticket stubs above the tab bar](docs/screenshots/iphone-16-plus-stubs-light.png) | ![The same library in the dark theme](docs/screenshots/iphone-16-plus-stubs-dark.png) |

`docs/screenshots/` also has a search, the filters, their chips, the dense list, the empty library, Up next, Settings, the sheet, a title's page and the desktop. The titles and the poster are invented.

## Tokens

Components use `tokens` from `src/client/design/tokens.css.ts`, never a raw colour, size or duration. `scripts/raw-values.test.ts` rejects those outside theme files.

| Group    | Use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `color`  | `accent` for actions, focus and selection. `line` for control borders and for the dashes where paper tears. `divider` for the quiet line that parts one thing from the next. `category1` to `category6` only for stock                                                                                                                                                                                                                                                                                                                                                                    |
| `text`   | `md` is the base, and the smallest size allowed in a form field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `space`  | Gaps and padding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `size`   | `target` is the smallest a control may be. `mark` is what shows that an option is chosen. `stroke` is a drawn line heavier than a border: dashes, an arrow, the line under a title that is pointed at. `measure` is as wide as a column of content reads well, and `measureNarrow` suits what stands alone. `word` is the least room for a short word, and its multiples say when things share a line. `side` is what stands at the side of a wide screen, `raisedHeight` the most that what is raised over the page takes of it, and `results` the height held for a list that is coming |
| `radius` | `control` is the only rounding. Stubs are square                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `shadow` | `raised` is for sheets only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `motion` | `fast` for controls, `slow` for the tear and for a sheet that rises, `patience` before saying that something is loading                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Name a token for its role. The test: could a completely different theme fill in this name without it becoming a lie?

Only these pairings are allowed, and `contrast.test.ts` measures each one in every theme:

- `ink`, `muted`, `accent` or `danger` on `bg` or `surface`
- `bg` on `ink`, for the current tab
- `onAccent` on `accent`, `onDanger` on `danger`, `onCategory` on any category
- `line` on `bg` or `surface`, for borders and never for text
- `divider` on `bg` or `surface`, only where nothing is lost if it is not seen

## Themes

Light and dark follow the system, unless `data-theme` on the root element chooses one. A theme is one file in `src/client/design/themes/` that satisfies `Theme`. `plain` is never shipped: it shares nothing with the real themes, and proves that components rely only on the contract.

## Components

| Component     | Use                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Stub`        | A title. Its status is always in words, because the colour means nothing                                                                                                                                                                                                             |
| `BlankStub`   | What a page with nothing on it has to say. Upright, torn across, for one that stands alone, such as sign-in                                                                                                                                                                          |
| `Button`      | `primary` once per screen, `quiet` for the rest, `plain` (words, underlined) on each of many rows, `danger` for deletion. Name the action: "Log viewing", not "Submit". One that cannot be pressed just now, such as "Move up" on the first row, has a dashed border and keeps focus |
| `TextField`   | An error says what is wrong and how to fix it                                                                                                                                                                                                                                        |
| `RatingInput` | One to ten, as a radio group                                                                                                                                                                                                                                                         |
| `Choice`      | One of a few, each with words that say what it means. Nothing is chosen beforehand if the choice gives something away                                                                                                                                                                |
| `Segmented`   | One of two or three short choices, side by side                                                                                                                                                                                                                                      |
| `SelectField` | One of many, in the device's own list                                                                                                                                                                                                                                                |
| `Rows`, `Row` | A quiet list of things that are not titles, each with what can be done about it                                                                                                                                                                                                      |
| `Sheet`       | A short task over the current screen. Bottom of a phone, middle of a wide screen                                                                                                                                                                                                     |
| `TextArea`    | Words of any length, such as a reaction. It grows with them                                                                                                                                                                                                                          |
| `StubRow`     | A stub seen edge on, for a long list: its colour down the side, and its words on a line or two                                                                                                                                                                                       |
| `CheckGroup`  | Any number of a few short choices                                                                                                                                                                                                                                                    |
| `Pills`       | Any number of short words, tapped on and off, filled once tapped                                                                                                                                                                                                                     |
| `Chips`       | What is narrowing a list, each part of which can be taken away                                                                                                                                                                                                                       |

- Dialogs, menus, comboboxes and sheets get their behaviour from Base UI. Do not hand-build them. Buttons, fields, check boxes and radio buttons are the browser's own, restyled: they cost nothing to fetch, and the first load has a budget.
- Text comes in as props, already translated.
- `stubColourFor` in the domain picks a title's stock. It never changes between visits.

## Headings and gaps

There are three headings, all in the condensed face, in `src/client/design/headings.ts`: `masthead` for a page that stands alone, `pageHeading` for the name of a screen and `sectionHeading` for everything under it. A new screen takes these and makes none of its own.

What belongs together is closer than what does not: `sm` from a heading to what it names, `md` between things alike, `xl` between sections, `lg` under the name of a screen. A link whose target is taller than its words gives back the difference with a negative margin, so that the gaps look even.

No word is left alone on the last line of a paragraph, where the browser knows how to avoid it.

## Pressing

Everything that can be pressed fades a little while it is, by one rule in `global.css.ts`, and iOS's own grey box is off. A stub fades as a whole, though what is pressed is the link over it. What is busy does not answer. A long press on a control selects no words. A mouse underlines the title that it rests on, and darkens the border of a quiet button.

## Tickets

A torn stub keeps a pale trace of its own colour where its end was, so that a column of stubs stays straight and still reads as torn. It has no words, and forced colours leave it out.

A stub that opens its title is one link, laid over both halves and named by the title. It cannot sit inside a half: the perforation's mask cuts off presses as well as paint. The title that is open beside a list is ringed in `ink`.

A blank stub is notched where it tears, with a dashed line between its halves, which shows in both themes.

Headings stop growing at `size.masthead`, and those on a ticket at `size.headline`, so that large text on a narrow screen does not cut a word in two, even where the app's condensed face has not arrived.

## Finding

Typing searches what is on the device at once, and the server completes the list. What was there stays while there is nothing new to show. The number that fit is read out once typing pauses, not at every letter. When nothing fits, a blank stub says so and offers to clear the search and filters.

Filters open in a sheet, apply as they are chosen, and stay on the screen as chips, which are drawn smaller than the area that can be pressed. The sheet is fetched when Filters is about to be used, and a failure to fetch it is said beside the button. On a wide screen the search, Filters, the number and the layout switch share one row. The search words never go into the address or into storage.

A long list is shown as a grid of stubs or as a list of rows, and the choice is remembered on the device. `content-visibility: auto` spares what is far off the screen, and the next page loads as the end comes near, with a button that does the same.

## Sheets

A sheet has its title and its way out above a divider, and a form that scrolls has its button under another, both from side to side on a phone held either way, so that what scrolls is cut off at an edge that can be seen. The way out stays beside a title of two lines. A sheet takes `slow` to come up, having all of its height to cover, and `fast` to leave. A blank ticket in one is drawn in `bg`.

## The frame

Every screen goes into `src/client/frame/`, which gives it its heading, its place among the four tabs and its states. A screen does not draw its own `h1`, unless its page asks to, as a title's does, where the name is printed on the ticket.

- The tabs are a bar at the bottom of a phone and a rail at the side from 900px. The current one is filled with `ink` and lettered in `bg`, so that it cannot be taken for the focus ring, which is drawn clear of the fill. On a phone the first tab's fill starts where the page does, and a divider parts the bar from what scrolls under it. The bar gives back part of an iPhone's bottom inset, which would look like a hole under the tabs. Content stops growing at `size.content`.
- The code of a tab is fetched when it is reached for, by pointer or focus on its link, or opened. Nothing is fetched ahead by the clock, so that the first screen carries only its own.
- A tab that has been opened stays alive while hidden, and keeps its place. Hidden, it stops polling and listening.
- A new page takes focus on its heading, which is also how its name is read out.
- A page that belongs to a tab has a link back to it above its heading, because an installed app shows no Back button. The tab stays the current one.
- A sheet opened with `useSheet` is closed by the browser's Back.
- A page that belongs beside a list, as a title's does, is named in `routes.tsx` with `beside`. It goes beside the tab it was opened from, or the named one after a direct visit, and that tab stays marked. From 56.25em, which is 900px at the usual text size, it stands there, scrolls by itself, and can be skipped to from the list. Otherwise it is a page of its own.
- Leaving it returns focus to the link that opened it, without moving the list.
- No focus ring is drawn after a press, until a key other than a modifier is used, save on what is typed in or chosen from a list. Focus that arriving moves is always ringable (`onArrival`). A button takes the focus when pressed, in Safari too, so that what it opens can give it back.
- The ring of focus is drawn outside what has it. A field's is drawn over its border, in place of it, so that there is one line and not two. Where that is joined to its neighbours, as the rows of a list of pages or a suggested ticket and its counterfoil, it is drawn inside, with `ringInside`.

## The installed app

Built for an iPhone first. The icon is a stub with its perforation: two bars for a title, stock of the fourth category on the light theme's `ink`, which stands out on a light and a dark home screen. There are two drawings, of the same shapes and colours, and `pnpm icons` makes the other files from them. `scripts/pwa/stub.svg` is the full one, for the home screen. `public/icon.svg` is for a browser's tab, with notches and fewer, larger marks on a grid of 16, so that its edges fall on whole pixels at 16, 32 and 48. It has a dark form, and `favicon.ico` is made from it.

The bar above the app takes the theme's `bg`, also when a theme is chosen over the system's. A sheet stands on the on-screen keyboard. The page does not bounce past its ends.

"Update ready" is said at the foot of a phone, above the tabs, and under the name in the rail. It is a line in the bar and no box of its own. It takes nothing over, and nothing is reloaded until it is pressed. With words typed and not saved, pressing it asks first. Settings has one Install button where the browser offers to install, and otherwise says in one line how this browser does it. Once the offer is accepted the heading stays for that visit, with one line: that the browser is installing it, then "Installed." when the browser says so. The installed app says nothing of installing.

| Home screen icon                                                            | Update ready                                                                     | Installing                                                                                     |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ![The icon at every size, from 16 to 512 pixels](docs/screenshots/icon.png) | ![Update ready above the tabs](docs/screenshots/iphone-16-plus-update-light.png) | ![How to install, in Settings on an iPhone](docs/screenshots/iphone-16-plus-install-light.png) |

## Up next

New seasons as rows, then the watchlist as tickets, then what Claude suggested. Each keeps its heading while it is asked for, and says on a blank stub when it has nothing. The watchlist shows six tickets in the owner's order and offers the rest. Its tickets carry no status, but the first says “Next up” where one would be. “Change order” opens a sheet with every title as a compact row, its place and name, of which one is chosen with a radio button, so that the choice does not rest on colour. “Move to top”, “Move up” and “Move down” stand at the foot of the sheet and never move, so repeated presses move the same title, and there is no dragging. The list scrolls only as far as keeps that title in view. With nothing chosen a line says to choose one, and the buttons are unavailable, as each is at the end where it cannot act. Moves are made one at a time. Presses made meanwhile add up, and the next move takes the title all of the way; closing the sheet drops them. Where the title went is announced, and a failure is said above the buttons. A move that is slow to answer says “Moving…” where the line was, and one that takes about a second shows the buttons as unavailable. A suggestion is a stacked row with its counterfoil under it: the reason, and two answers of equal weight. Each list waits and fails on its own, but the two below new seasons are not drawn until those have answered, or for a moment at most, so that nothing is pushed down. An answered card leaves at once, comes back if saving fails, and passes the focus to the next one.

## Saved, with Undo

A change made in the app is sent with `useWrite`, which gives it a key and reads the library again, and is said with `useSaved`: a strip torn along its top, at the foot of the screen, with Undo. It is announced without taking the focus, stays for 15 seconds, and longer while it holds the focus or the pointer.

## The log form

One form adds a title, logs a viewing and corrects one, in a sheet. The title comes first: what the library has at once, then what the catalogues answer under their own heading, then adding it by hand. Once chosen it is a stub, or a blank ticket if the library does not have it yet, and only then do the other fields show, so that the choice and Save are close together. Save stays at the bottom of the sheet, under a thumb. With something typed, closing or Back asks once, in place of Save. The rating step is the rating, the reasons that it offers as pills, and a note behind “Add a note”; a title's verdict is given with the same step. What a new rating no longer offers is named, not just taken away.

The Add tab opens the form, and keeps what was just saved on its page, where its stub tears. From a title's page the form is filled in, and the stub tears when the sheet has gone.

## The title page

The ticket first, at its larger size, then what is the owner's: the poster to know it by, the reaction marked in the ticket's colour, and the tags. Then the viewings, seasons, suggestions and what the catalogue says, parted by dashed rules. Sources come last, each with its licence. A season's date from the catalogue reads as its first airing anywhere. The owner's own date for it comes first, said to be theirs, and is set and cleared in a sheet from the season's row. A title typed by hand has a quiet “Find in catalogues” above its viewings. Its sheet has the name in a field and the matches as the blank tickets of the form that adds a title, and says above them why one could not be taken.

A date says no more than is known. A poster's place keeps the catalogue's proportion before it arrives and if it never does, and a title without one has no gap where it would be.

## States

`src/client/states/` has them. Loading says nothing for a moment, so that a quick answer does not flash. Then a page draws two blank tickets, as high as stubs and quite still. The library draws its search instead of the first, and keeps the room for what is under it, so that its stubs come where a blank was. A part of a page draws one, as high as a blank ticket with three lines on it. A drawing that takes the place of another goes on from it, and does not go away to come back. The watchlist takes the height of the screen while it waits, so that what is under it does not jump down. A screen reader is told "Loading.", as it is where a sheet or a line of a page waits and the word is shown. An error offers one way out and leaves the tabs. Offline is said at the top of the screen, however far down the page is. What could not be refreshed stays, marked as out of date in the same place. A server that cannot be reached is not the same as being signed out, and has a ticket of its own, as does a check of the session that has had no answer for ten seconds. An empty screen says what will be there.

## Settings

The first page is short: what is chosen in one press, and a list of pages. Each of those has one subject.

- What cannot be undone is asked first, in a sheet that says what will happen and when. What can be undone is done at once.
- Once a row has gone, focus goes to the heading of the page, and what was done is said there. After more rows have come, it goes to the first of them.
- A sheet belongs to the page, not to a row that what it does can take away.
- What an app calls itself is in quotation marks, is never the only thing said of it, and is kept apart from the words around it, so that it cannot reorder them.

## Motion

The tear is the one flourish. It plays once, when `torn` becomes true, and never on arrival. With reduced motion it is instant. Give nothing else a flourish. A page takes the place of another at once. The one thing carried from page to page is the ticket that was opened, which moves from the list to the head of its page, and back. With reduced motion it does not.

A ticket that moves is painted over everything that is not named to the browser. What lies over the page, such as the tab bar, the strip behind the clock, a notice that sticks and the saved message, takes `aboveTickets`, which keeps it on top and still. A sheet that opens ends the move.

## Pictures of /design

`visual/snapshots/` holds a picture of each part of `/design`, and of its two sheets when open, in the light and dark themes, 390 pixels wide. `pnpm visual` takes them again and compares: not one pixel may differ. The test theme has none, as it is never shipped.

They are taken in one container, the official Playwright image named in `visual/image.ts`, always as `linux/amd64`, so it needs Docker (OrbStack or Docker Desktop). `pnpm check` does not run it, as not every computer has that: without Docker, `pnpm visual` says so and CI is where the comparison happens. A first run downloads the image, of about 1 GB to fetch, and the dependencies; after that it takes under a minute.

To change how something looks:

1. Run `pnpm visual`. It fails, and `visual/results/report/index.html` shows each picture as it was, as it is and what differs. In CI the log of the job names each picture that differs, the same report is kept for a week as `pictures` at the foot of the run's page, and `pnpm visual` here makes the report.
2. Look at every difference. One that the change did not mean is a bug, save one: a part whose height changes moves those below it by a fraction of a pixel, and they may then differ by a row. A new part at the end of the gallery moves nothing.
3. Run `pnpm visual --update` and commit the pictures with the change. A part that was added gets its pictures, and one that was removed loses them.
4. In the pull request, look at each changed picture with GitHub's side-by-side or swipe view, on a phone's width, in both themes.

A new version of Playwright needs the image's tag and digest changed together, which a test asks for, and then the pictures taken again. `docker buildx imagetools inspect mcr.microsoft.com/playwright:v<version>-noble` gives the digest. A new version of the fonts or of React may change what is drawn too, and then the pictures are taken again in the same pull request.

The job in CI runs on pull requests and no deployment waits for it, so a change can be merged with pictures that no longer match, and `main` can drift from them. A pull request that finds a difference it did not make says so, and renews them.

What pnpm downloads in the container is kept in the Docker volume `counterfoil-visual-pnpm`, which only saves time: `docker volume rm counterfoil-visual-pnpm` removes it.

## Adding a component

Follow the `add-component` skill in `.claude/skills/`.
