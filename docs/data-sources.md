# Data sources

Terms read on 24 December 2026. Check them again before each major release
([SPEC.md 6.2](../SPEC.md#62-sources)). TMDB is not used, neither directly nor through
another source: Wikidata holds TMDB identifiers, and Counterfoil never asks for them.

## Wikidata

Used for films and series: identity, kind, year, genres, original language, other names,
and the IDs of IMDb and TVmaze.

### Licence and attribution

Structured data, which is all that Counterfoil reads, is under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
([Wikidata:Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)). CC0 asks for no
attribution. Each title still stores `source` (`wikidata`) and `source_licence` (`CC0-1.0`),
and the screens are to credit the source on the title page and in Settings (SPEC.md 6.3).

### Terms of use

Using the APIs means agreeing to the policies that section 12 of the
[Terms of Use](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use) brings in: the
[User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy),
the [Robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy) and
[API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette). Automated use must not place
an undue burden on the service.

### User-Agent

Every request must identify the client and give a way to contact whoever runs it, or it may
be refused. Counterfoil sends `Counterfoil/0.0 (<CONTACT_URL>)`.

### Rate limits

- [Wikimedia APIs](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits): 200 requests
  a minute for an unauthenticated client with a compliant User-Agent, and no more than three
  at once. These limits are new in 2026 and may change.
- [Robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy), for the Action API without
  signing in: one request at a time, and under five a second.
- [Query service](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual): 60
  seconds of processing in each 60 seconds, five queries at once, 30 failed queries a minute,
  and a query stops after 60 seconds. A client that carries on after a 429 may be banned.
- A 429 or 503 says how long to wait in `Retry-After`, which Counterfoil respects. If the
  wait would outlast the time allowed for the call, the call fails instead.

A search makes two requests, one after the other, and a lookup makes one. Workers share
outbound addresses, so a limit can be reached through no fault of this app.

### Endpoints

| Request    | Endpoint                                                          | Why                                                                                   |
| ---------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Find IDs   | `www.wikidata.org/w/api.php`, `list=search` with `haswbstatement` | Full-text search, narrowed to films and series by the service, in well under a second |
| Read facts | `query.wikidata.org/sparql`                                       | Gives only the facts asked for, in tens of kilobytes                                  |

Reading whole entities (`wbgetentities`) was rejected: ten of them ran from 390 KB to 1.7 MB,
too much to parse in the CPU time of Workers Free, and genre names and language codes would
have needed further requests.

The query service is
[moving to a new backend](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/WDQS_backend_update).
The old one stays until 30 June 2027 and may slow from February 2027. The query uses only
standard SPARQL and was also tried on the new backend, but check the endpoint before then.

### Known limits

- Only items that are directly an instance of a listed class are found. Rarer classes, and
  television programmes that are not series, can be entered by hand.
- Seasons and episodes are left out.
- A language has its two-letter code, its Wikimedia code or both. Of several original
  languages, the one that the original title is tagged with is kept, by either code. Failing
  that, it is the first two-letter code in order, and then the first Wikimedia code.
- No more than the first 40 values of one kind are read for an item, and only the start of
  a very long value.
- Film posters are not fetched.

### Checking that it still works

`CONTACT_URL=<address> pnpm catalogue:live` asks the real service a few questions and reports
what is missing from the answers. It is not part of `pnpm check`.

## Manual entry

The owner's own words, stored with `source` set to `manual`. Linking such a title to a
catalogue record fills only what is empty, adds other names and IDs, and sets the source,
licence and time of refreshing.
