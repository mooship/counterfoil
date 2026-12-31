# What an export holds

Settings makes two files, each after a passkey check of its own. Their names have the day in your time zone, such as `counterfoil-library-2026-12-24.json`. Neither is encrypted.

## Everything, as JSON

One object, in UTF-8. The schema is `libraryExportSchema` in [`src/domain/library-export.ts`](../src/domain/library-export.ts), and its records follow the same rules as those in the library.

| Field         | What it holds                                                                                                                                                                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`      | Always `counterfoil-library`                                                                                                                                                                                                                                                                                                              |
| `version`     | `4`. It goes up with every change to the shape of the file, even one new field                                                                                                                                                                                                                                                            |
| `exportedAt`  | When it was made                                                                                                                                                                                                                                                                                                                          |
| `preferences` | `timeZone`, or `null` if none was chosen in Settings                                                                                                                                                                                                                                                                                      |
| `titles`      | Films and series, with their `genres`, `externalIds` (their IDs in the catalogues), `source` and `sourceLicence`. A series has its `seasons`, and `seasonsFrom` says which catalogue record they came from and when it last answered                                                                                                      |
| `stubs`       | Your record of a title: `titleId`, `status`, `rating`, `reaction`, `reasons`, `whereWatched`, `colour`, `ratedAfterSeason`, `localSeasonDates` (your own dates for seasons, each with `season` and `date`), `watchlistPosition` (its place in the order of the watchlist, lowest first, or `null`), `tags` and `version`                  |
| `viewings`    | `stubId`, `seasonNumber`, `completed`, `rating`, `reaction`, `reasons`, `watchedOn` and `datePrecision`. A month or a year is given as its first day, and only the precision says that the day is not known                                                                                                                               |
| `suggestions` | `titleId`, `reason`, `outcome` and `outcomeReason`                                                                                                                                                                                                                                                                                        |
| `tasteRules`  | `kind`, `text` and `active`                                                                                                                                                                                                                                                                                                               |
| `changes`     | Every change, with the record `before` and `after` it, who made it (`actor`, `clientId`, `clientName`) and `undoneAt`. Changes with the same `writeId` were made, and are undone, together. Words that you have deleted are in here. A change with the operation `find_record` was made by the scheduled job, though its actor is `owner` |

- Records are in the order of their IDs, and no list comes before one that its records point to. The order of genres, tags and external IDs means nothing.
- Times are in UTC, as in `2026-12-24T10:00:00.000Z`. Days are as in `2026-12-24`.
- `null` is what is not known.
- An import reads its own version and every older one. A new version comes with a step that turns a file of the version before it into one of its own. Each step is kept for good, with an invented file of the older version as a test. A newer version is refused, with the advice to update Counterfoil first. Version 2 added `ratedAfterSeason` to stubs: the latest season of a series that was finished when the overall rating or reaction was written. A file of version 1 needs no step, as the field is then read as `null`. The same version added `answeredAt` to `seasonsFrom`. After a rollback to code from before them, an export of version 1 may still hold `ratedAfterSeason` in its `changes`, and only the newer code imports that file. Version 3 added `reasons` to stubs and viewings: a list of codes (SPEC.md 4.3). In a file of version 1 or 2 they are read as none. After a rollback to code from before them, exports are version 2 again and their records hold no reasons. Their `changes` may still hold some, and then only the newer code imports the file. Version 4 added `localSeasonDates` to stubs: a list of your own dates for seasons, apart from the `premieredOn` of a season, which is its first airing anywhere. In a file of version 1, 2 or 3 it is read as none. After a rollback to code from before it, exports are version 3 again and their records hold no such dates. Their `changes` may still hold some, and then only the newer code imports the file. Version 4 also added `watchlistPosition` to stubs. In a file of version 1, 2 or 3 it is read as `null`, and what is waiting is then listed in the order it was added, the oldest first. A `null` in a newer file is read the same way.
- Whatever reads a file refuses a version that it does not know, and any field that this page or the schema does not name, in the file or in a record. So nothing is ever dropped without a word.
- The `before` and `after` of an old change are as they were written then, and may lack a field that records have since been given. The schema says what it is taken to be.

What says who may get in is left out: passkeys, sessions, challenges, setup tokens and connected apps with their tokens. So are the keys that keep a request from being done twice, and how far scheduled work has got. An app that changed something is named in `changes`, with its public ID, which opens nothing. The theme belongs to a device and is not in the library.

Text and images from the catalogues keep their licences. If you pass a file on, `source` and `sourceLicence` have to go with it.

## Viewings, as CSV

A line for each viewing, by [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180), in the order in which they were logged. It begins with a byte order mark, so that Excel reads it as UTF-8.

The columns are `Title`, `Kind`, `Year`, `Season`, `Watched on`, `Date precision`, `Finished`, `Rating`, `Reaction`, `Reasons`, `Where watched`, `Title rating`, `Title reaction`, `Title reasons` and `Tags`. Reasons are codes, separated by semicolons. `Watched on` holds no more than is known, such as `2024-03`.

What a spreadsheet could take for a formula has an apostrophe in front, at the start of a cell and after a semicolon, a tab or a line break inside one, where some spreadsheets split it. So the table is for reading and counting, and only the JSON has every word as you wrote it. If everything lands in one column, which happens where a comma is the decimal sign, use your spreadsheet's import from text and choose the comma.

## How it is made

The passkey check is exchanged for a ticket, which is good for ten minutes, in that session, for that kind of file and while that passkey exists. The app then asks for the file in parts and puts them together. SQLite writes the JSON, in parts of about 200,000 bytes. The Worker writes the lines of the CSV, which takes it longer, so those parts are smaller. A part that fails because the connection or the server did is asked for again, three times at most. Before the last part, the server compares the library with how it was before the first. If anything was written meanwhile, the app begins again, three times at most.

## How it is read back

Settings can import the JSON file, into an empty library only: one with no titles, no taste rules and no changes. Passkeys, connected apps and a time zone may be there already, and stay. If the file has a time zone, it replaces the one of the instance.

1. The app takes the file apart and sends it in parts of about 45,000 characters. The server reads each record by the same rules as the library's own, which also put accents and spaces right, and keeps it in a table beside the library.
2. When all parts are there, SQLite looks at the file as a whole: whether every list has as many records as the file had, whether each record that another points to is there, and whether anything is in there twice that can be there once. Anything wrong, and the file is refused and forgotten. Nothing is mended or left out. Changes may point to records that have since been deleted.
3. The app shows what is in the file. Nothing is in the library yet.
4. After a passkey check for that very file, one transaction moves everything into the library and deletes the copy beside it. It first looks again whether the library is empty. So the library has all of the file or nothing of it. A file whose check did not end, or found something wrong, cannot get this far.

A file that is not imported is forgotten when its page is left or cancelled, when another takes its place, and at the latest about a day after it was begun. If the tab is closed or reloaded, the server is not told: its copy then stays until that day is over, or until the page of the import, which names it, is opened and told to delete it. A file may have 100 MB.

Once a file is imported, its ID and the time it was done are remembered for about a day, and nothing else of it. An app that lost the answer can so find out that it was done.

A record has a limit for everything in it, above what the app itself can have stored: 2,000 seasons to a series, a stub version of 1,000,000,000, and 5,120 characters for the ID of a connected app. Two open suggestions of one title are allowed, as two requests at the same moment can leave them.

Records keep their IDs, times and order. New IDs are given only to what the file has no ID for: seasons, genres and tags. A change that was imported can be undone like any other.

Everything in the file is taken at its word, also who made a change. So import only a file that you exported yourself.
