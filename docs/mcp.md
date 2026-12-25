# The MCP server

What the tools are for is in SPEC.md 5. This records what was measured.

## The size of the taste profile

For a library of 1,000 titles, every reaction and reason as long as it can be, and 20 short taste rules:

| Part            | Characters   | Tokens, estimated |
| --------------- | ------------ | ----------------- |
| Structured data | about 20,800 | about 5,200       |
| Text            | about 13,500 | about 3,400       |

The tokens are the characters divided by four, a usual rule of thumb for English and JSON. No tokeniser was run, and IDs probably take more, so read them as a lower figure. An app may give a model the data, the text or both.

`scripts/mcp/taste-profile.test.ts` holds both parts to a little more than this. Raising a limit in `src/domain/taste-profile.ts` fails it.

Taste rules are never cut. Fifty of the longest take about all of the 40,000 characters that any answer is held to, and the other lists are then left empty, with their totals. The text then says that the rules took the room and names the tools that give the rest.

## Seasons still to come

`list_new_seasons` and the app's Up next screen share one use case. Both say whether a season is still to come by the day in the owner's time zone: the one chosen in Settings, or else the instance's own.
