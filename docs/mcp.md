# The MCP server

What the tools are for is in SPEC.md 5. This records what was measured.

## Changing what a tool answers

An assistant keeps the output schemas that it read when it connected, and its client may refuse an answer that no longer fits them. So every answer must still fit what 1.0.0 published, which `scripts/mcp/published/1.0.0.jsonl` holds. `scripts/mcp/endpoint.test.ts` compares the two.

- **Fits:** a new tool, fewer values, a tighter limit, and a new field, but not in an object that allows no others, such as an item of `localSeasonDates`.
- **Does not fit:** a new value in a list of allowed values, another type, a null where there was none, a field that can now be left out, a wider limit, a tool that is gone.

For something that does not fit, add a new field or a new tool and leave the old one as it is, or make it part of a new major version. Never edit the file of a version that was released. The test refuses a JSON Schema keyword that it does not know, such as `pattern`: teach it that keyword first.

## The size of the taste profile

For a library of 1,000 titles, every reaction and reason as long as it can be, and 20 short taste rules:

| Part            | Characters   | Tokens, estimated |
| --------------- | ------------ | ----------------- |
| Structured data | about 20,800 | about 5,200       |
| Text            | about 13,500 | about 3,400       |

The tokens are the characters divided by four, a usual rule of thumb for English and JSON. No tokeniser was run, and IDs probably take more, so read them as a lower figure. An app may give a model the data, the text or both.

`scripts/mcp/taste-profile.test.ts` holds both parts to a little more than this. Raising a limit in `src/domain/taste-profile.ts` fails it.

The figures are for a library without reasons. With all eleven on every stub and viewing, which no real choice would be, the answer passes its 40,000 characters and `liked`, `disliked`, `dropped`, `recentViewings` and `dismissals` hold 6 instead of 8, with their totals.

Taste rules are never cut. Fifty of the longest take about all of the 40,000 characters that any answer is held to, and the other lists are then left empty, with their totals. The text then says that the rules took the room and names the tools that give the rest.

## What a write answers

Every tool that writes gives one result for each item, in the order sent: what became of it, the title it was about, the records as they are now, and the `writeId` that undoes it. An undo also gives, as `removed`, what it took away, as it was until then: up to ten records, with viewings last. `formerStatus` is the status that a request replaced, which logging a viewing does unasked.

No result is ever left out, so in a long answer the texts are cut shorter instead, at 100 characters or fewer. Of a stub's tags, only the first ones are given, whole, with how many more there are. If there is no room for any text, the tags and the place are left out altogether. `get_stub` has the whole.

Each write needs an `idempotencyKey`. It belongs to the app's client ID and lasts 30 days. With the same key and the same request, the first answer comes back and nothing is written.

`update_stubs` refuses, as a conflict, to replace or clear a rating, a reaction, reasons, tags, a place or a local season date unless the assistant sends `seen`, the version of the stub that it read. A new status, and filling in what is empty, need no `seen`. The owner's app shows what is there, so the rule is for assistants only.

`update_stubs` also takes `localSeasonDate`, the owner's own date for one season, only when they ask. A catalogue's `premieredOn` is a season's first airing anywhere; where there is a local date, it decides what is out, still to come or new, for a season that the catalogue lists. `list_new_seasons` gives both, and `get_stub` gives the local dates with the first airing of each (SPEC.md 6.4).

`resolve_suggestions` does not take `replace`, which the owner's app has. It would overwrite what the owner said, and the tool says that it is not destructive. An answer is changed by undoing the earlier one first.

`add_title` also fills in the Wikidata record of a title that was saved without it, when it is sent the records of the same match and the two share an external ID. `find_title` gives those records beside the `titleId` (SPEC.md 6.3).

`add_title` takes a `status`, any of the five (SPEC.md 4.2) for a film or a series, as `update_stubs` does. The title and its stub are one write with one undo, and no viewing is made. A title that the library has is not given the status, even if it has no stub: the refusal, `title_exists` or `held_by_another`, shows its stub if it has one, and where only its Wikidata record was filled in, `notSaved` names `status`. Only the tool takes it: the app's `POST /titles` refuses the field.

## The CPU time of a full batch

Workers Free allows 10 ms of CPU time for a request. This is how long the Worker's own JavaScript ran, in the built Worker under `workerd`, with D1 on the same computer (Apple M4, 25 December 2026). Each is the median of 29 requests, after a first one that is slower.

| Request                                       | Median  | Longest | First   |
| --------------------------------------------- | ------- | ------- | ------- |
| `log_viewings`, 25 with 300 characters each   | 5.2 ms  | 7.1 ms  | 12.5 ms |
| `update_stubs`, 25 with tags                  | 6.5 ms  | 7.4 ms  | 7.3 ms  |
| `record_suggestions`, 25                      | 5.4 ms  | 6.2 ms  | 6.9 ms  |
| `log_viewings`, 25 with 3,000 characters each | 11.6 ms | 14.2 ms | 8.0 ms  |
| `log_viewings`, one                           | 1.9 ms  | 3.0 ms  | 1.8 ms  |
| `check_titles`, 25                            | 1.2 ms  | 3.2 ms  | 1.7 ms  |

The figures come from a profiler that looked every 0.1 ms, and any wait longer than two looks was left out. Cloudflare's computers may well be slower, so a full batch can go over 10 ms there, and one with very long reactions probably does. Nothing stands out as slow: the time goes to reading and checking records. It grows with the viewings that the titles have already, which were up to 30 each. **What a full batch takes on Cloudflare has not been measured.** Look at the CPU time of `/mcp` in the Worker's metrics after the first real batches.

If Cloudflare stops a request, either all of it was saved or nothing was. Sent again with the same key, it gives the right answer in both cases. If nothing was saved and it is stopped again, the batch is too large: send it in smaller parts, each with a new key. Send it once more with the old key first, so that nothing is logged twice.

## The order of the watchlist

`search_library` with `statuses` as `want` alone gives the watchlist in the owner's order, and with no other filter the first is next up. `order_watchlist` puts 1 to 25 titles in the order sent, after the title in `after` or at the top, only when the owner asks. It is one change with one undo, takes no `seen`, and refuses all of it as `not_on_watchlist` if a title or `after` is not on the list. Where there is no room, up to 30 titles just below or above are given new positions, without changing their order. A move into the middle of more than that many equal places, as an imported file can hold, is refused as `too_many_to_move`, as can, rarely, a move after some hundreds that alternated between two places; the top and the end always have room. To sort the whole list, an assistant reads every page, agrees the order with the owner and sends 25 at a time, each request after the last title of the one before. Those are separate changes, undone newest first.

A change of order is undone only while no newer one stands. Otherwise `undo_change` refuses it as `newer_change` and names the newer one. An undone move no longer stands, and adding, rating or removing titles is not a change of order. A move that was undone can be brought back by undoing the undo, on the same terms. Positions are not shown to assistants (SPEC.md 4.2).

## Seasons seen

`get_stub` and `search_library` say `isUpToDate` by the same rule as the app (SPEC.md 4.2), and `search_library` can filter by it. A stub of a series gives `ratedAfterSeason`, the latest finished season when its overall rating or reaction was written, so that an assistant does not take them as said of seasons that came later. Where that is not known the field is left out, which keeps long answers within their size. No tool finishes seasons in one step: that is done with `log_viewings`, or in the app.

## Reasons

`log_viewings`, `update_stubs` and `edit_viewing` take `reasons` (SPEC.md 4.3). An assistant may suggest codes, and saves only those that the owner named or agreed to. `get_stub`, `search_library`, `check_titles`, `get_taste_profile` and the answers to writes give them. `search_library` filters by one reason of the title as a whole.

## What the owner thought

An assistant writes a reaction, a taste rule or the reason for an answer as one short line with the owner's meaning, and not word for word unless they ask (SPEC.md 5.2). A rating is only ever a number that they gave. These rules are in the server's instructions, once, and the descriptions of the fields that take such things repeat only what a model needs there, as not every app may show it the instructions. Nothing on the server can check them, so docs/mcp-evals.md tries them by hand.

## Seasons still to come

`list_new_seasons` and the app's Up next screen share one use case. A series that is `watching`, `watched` or `paused` with no viewing lists the seasons that came after the day it was first recorded as such (SPEC.md 6.4), so one added as already seen starts out quiet. Both say whether a season is still to come by the day in the owner's time zone: the one chosen in Settings, or else the instance's own.
