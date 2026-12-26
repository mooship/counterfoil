# What an export holds

Settings makes two files, each after a passkey check of its own. Their names have the day in your time zone, such as `counterfoil-library-2026-12-24.json`. Neither is encrypted.

## Everything, as JSON

One object, in UTF-8. The schema is `libraryExportSchema` in [`src/domain/library-export.ts`](../src/domain/library-export.ts), and its records follow the same rules as those in the library.

| Field         | What it holds                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`      | Always `counterfoil-library`                                                                                                                                                                                                        |
| `version`     | `1`. It goes up with every change to the shape of the file, even one new field                                                                                                                                                      |
| `exportedAt`  | When it was made                                                                                                                                                                                                                    |
| `preferences` | `timeZone`, or `null` if none was chosen in Settings                                                                                                                                                                                |
| `titles`      | Films and series, with their `genres`, `externalIds` (their IDs in the catalogues), `source` and `sourceLicence`. A series has its `seasons`, and `seasonsFrom` says which catalogue record they came from                          |
| `stubs`       | Your record of a title: `titleId`, `status`, `rating`, `reaction`, `whereWatched`, `colour`, `tags` and `version`                                                                                                                   |
| `viewings`    | `stubId`, `seasonNumber`, `completed`, `rating`, `reaction`, `watchedOn` and `datePrecision`. A month or a year is given as its first day, and only the precision says that the day is not known                                    |
| `suggestions` | `titleId`, `reason`, `outcome` and `outcomeReason`                                                                                                                                                                                  |
| `tasteRules`  | `kind`, `text` and `active`                                                                                                                                                                                                         |
| `changes`     | Every change, with the record `before` and `after` it, who made it (`actor`, `clientId`, `clientName`) and `undoneAt`. Changes with the same `writeId` were made, and are undone, together. Words that you have deleted are in here |

- Records are in the order of their IDs, and no list comes before one that its records point to. The order of genres, tags and external IDs means nothing.
- Times are in UTC, as in `2026-12-24T10:00:00.000Z`. Days are as in `2026-12-24`.
- `null` is what is not known.
- Whatever reads a file refuses a version that it does not know, and any field that this page or the schema does not name, in the file or in a record. So nothing is ever dropped without a word.
- The `before` and `after` of an old change are as they were written then, and may lack a field that records have since been given. The schema says what it is taken to be.

What says who may get in is left out: passkeys, sessions, challenges, setup tokens and connected apps with their tokens. So are the keys that keep a request from being done twice, and how far scheduled work has got. An app that changed something is named in `changes`, with its public ID, which opens nothing. The theme belongs to a device and is not in the library.

Text and images from the catalogues keep their licences. If you pass a file on, `source` and `sourceLicence` have to go with it.

## Viewings, as CSV

A line for each viewing, by [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180), in the order in which they were logged. It begins with a byte order mark, so that Excel reads it as UTF-8.

The columns are `Title`, `Kind`, `Year`, `Season`, `Watched on`, `Date precision`, `Finished`, `Rating`, `Reaction`, `Where watched`, `Title rating`, `Title reaction` and `Tags`. `Watched on` holds no more than is known, such as `2024-03`.

What a spreadsheet could take for a formula has an apostrophe in front, at the start of a cell and after a semicolon, a tab or a line break inside one, where some spreadsheets split it. So the table is for reading and counting, and only the JSON has every word as you wrote it. If everything lands in one column, which happens where a comma is the decimal sign, use your spreadsheet's import from text and choose the comma.

## How it is made

The passkey check is exchanged for a ticket, which is good for ten minutes, in that session, for that kind of file and while that passkey exists. The app then asks for the file in parts and puts them together. SQLite writes the JSON, in parts of about 200,000 bytes. The Worker writes the lines of the CSV, which takes it longer, so those parts are smaller. A part that fails because the connection or the server did is asked for again, three times at most. Before the last part, the server compares the library with how it was before the first. If anything was written meanwhile, the app begins again, three times at most.
