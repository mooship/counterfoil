# Data sources

Terms read on 24 December 2026, and again on 31 December. Check them before each major release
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
be refused. Counterfoil sends `Counterfoil/0.0 (<CONTACT_URL>)`. On 26 December 2026 the query
service answered 403 to a contact address at `example.com`, and asked for a real one. So local
development with the example's `CONTACT_URL` gets nothing from Wikidata.

### Rate limits

- [Wikimedia APIs](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits): 200 requests
  a minute for an unauthenticated client with a compliant User-Agent, and no more than three
  at once. These limits are new in 2026 and may change.
- [Robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy), for the Action API without
  signing in: one request at a time, and under five a second.
- [Query service](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual): 60
  seconds of processing in each 60 seconds, five queries at once, 30 failed queries a minute,
  and a query stops after 60 seconds. A client that carries on after a 429 may be banned.
  These are the rules of version 1, which stops at the end of June 2027 (#188).
- A 429 or 503 says how long to wait in `Retry-After`, which Counterfoil respects. If the
  wait would outlast the time allowed for the call, the call fails instead. Without the header,
  Wikimedia asks for five seconds or a wait that grows each time, and Counterfoil's grows.

A search makes two requests, one after the other, and a lookup makes one. The scheduled job that
looks for the records of titles saved without one makes two as well, for three titles at most: one
query for the items that hold their IDs (`P345` for IMDb, `P8600` for TVmaze) and one for the facts
about those. It runs at most once in ten minutes, only when no season is due, and not through the
cache. After six tries in a row that got nowhere, and at once after a 401 or 403, it runs at most
once an hour. Workers share
outbound addresses, so a limit can be reached through no fault of this app.

### What goes wrong

Read on 26 December 2026, in [Rate limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits),
the User-Agent policy, [Errors and warnings](https://www.mediawiki.org/wiki/API:Errors_and_warnings),
[Maxlag](https://www.mediawiki.org/wiki/Manual:Maxlag_parameter) and the manual of the query service:

| Answer                                                                  | What it means                                     | What Counterfoil does                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| 429                                                                     | Too many requests                                 | Waits as told, up to three attempts                           |
| 503                                                                     | A service behind is overloaded                    | The same, and for 502 and 504, which the pages do not mention |
| 403                                                                     | The User-Agent is missing, generic or not liked   | Fails at once                                                 |
| 200, with `ratelimited` or `maxlag` in the header `MediaWiki-API-Error` | The Action API was asked too much, or lags behind | As for 429                                                    |
| 200, with a body that is not JSON or has another shape                  | Not described for the query service               | Asks once more, after a second                                |
| 200, with more than 1 MiB                                               |                                                   | Fails at once, as it would be as large again                  |

One more attempt and no more, because the pages ask not to repeat a query that ran out of time, and
the query service allows a client 30 failed queries a minute. The time for a whole search or lookup
stays eight seconds. The same rules hold for TVmaze.

Each answer that could not be used is logged as a line of its own with the catalogue, the status and
which kind of trouble it was: `limited`, `unavailable`, `timed_out`, `refused`, `too_large`,
`not_json` or `wrong_shape`. It never holds the words searched for, an ID, the address or the answer.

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
- Seasons come from TVmaze. Episodes are left out.
- A language has its two-letter code, its Wikimedia code or both. Of several original
  languages, the one that the original title is tagged with is kept, by either code. Failing
  that, it is the first two-letter code in order, and then the first Wikimedia code.
- No more than the first 40 values of one kind are read for an item, and only the start of
  a very long value.
- Film posters are not fetched.

### Checking that it still works

`CONTACT_URL=<address> pnpm catalogue:live` asks both real services a few questions, without
the cache, and reports what is missing from the answers. It is not part of `pnpm check`.
The `Catalogues` workflow runs it every Monday, and can be started by hand. GitHub emails
whoever last changed its schedule when it fails, and no pull request waits for it.

## TVmaze

Used for series only: seasons (number, name, episode count, premiere date), summary, runtime,
language, genres, years, image address, and the IDs of TVmaze and IMDb.

Terms, limits and endpoints are those of the [API documentation](https://www.tvmaze.com/api),
read on 24 December 2026.

### Licence and attribution

The API's data is under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
TVmaze asks to be credited as the source, and says that linking back to it is enough for
attribution. Wherever a title with TVmaze's facts is shown, the screens are to:

- name TVmaze and link to the series there;
- name the licence, CC BY-SA 4.0, and link to it;
- do this too for a list of new seasons, even if the title's `source` does not name TVmaze: seasons
  always come from there, and storing them does not change the title;
- say that the text may have been changed: the licence asks for changes to be indicated, and
  summaries lose their markup and may be shortened, and genre names are put in lower case.

Sharing the data on, as an export does, keeps it under CC BY-SA 4.0, so it must go with its
`source` and `source_licence`. No TVmaze data is in this repository.

### User-Agent

Not required, but asked for. Counterfoil sends `Counterfoil/0.0 (<CONTACT_URL>)`.

### Rate limits

At least 20 calls every 10 seconds for each IP address. Above that a call may be refused with
429, and TVmaze asks for a short pause and another attempt, which Counterfoil makes: after one
second and then two, or as `Retry-After` says, within the time allowed for the call. TVmaze
keeps its own answers for an hour, so a change can take that long to show.

The weekly refresh of seasons asks about five series every ten minutes, one after another. With
every attempt repeated, that is 15 requests. If TVmaze is down or busy, it leaves the rest for ten
minutes later, beginning with the series it had just asked about. A series that gets no answer in
six steps in a row counts as failed, and is asked about again in the next week's run. A record with
another ID than the one asked for is refused.

The same goes for series that were just added, which come before the weekly refresh.

### Endpoints

| Request       | Endpoint                                 |
| ------------- | ---------------------------------------- |
| Find series   | `api.tvmaze.com/search/shows?q=`         |
| Read a series | `api.tvmaze.com/shows/:id?embed=seasons` |

The search forgives small typing mistakes, so it can give more than the words asked for.

### Images

Only an HTTPS address on `static.tvmaze.com` is kept, of the medium size. TVmaze allows
linking to its images and keeping them without limit, since an address never changes what it
shows. No other source gives images, so this is the only host that the app fetches any from.

A browser never asks TVmaze, and is not told an address: the API says only whether a title has
an image. It asks `/api/image/:id` for it, and the
server fetches it, without following redirects, within five seconds and up to 1 MiB. Only
JPEG, PNG and WebP pass, and the type that the answer names has to match the first bytes. A
good image is kept in Cloudflare's cache for 30 days, and not by the browser.
Each request to TVmaze carries the same User-Agent as above.

### Known limits

- Specials are not seasons, and are left out.
- A language that is not in the list in `tvmaze-language.ts` is left unknown.
- Other names for a series are not read.
- A series that has ended by the title's own end year is not asked about, so one that is revived is
  not noticed until the owner changes that year. One that has ended only by TVmaze's word is asked
  about every twelve weeks.
- A season's premiere date before 1900 or more than ten years ahead is taken as unknown, and no more
  than 100 seasons are read.
- Seasons that TVmaze renumbers or withdraws stay as they were, beside the new ones.
- The seasons of a series that was just added or linked come within about ten minutes, or later if
  many were added at once. A series that has ended is asked about once, and not again.

## Two catalogues, one title

A search asks both at once. If one fails, the other's results are still given, and the answer
names the one that failed.

Records are one title only if they are of one kind and share an external ID, never because
their names agree, and never if both have IMDb IDs and none in common. A record that holds
the other's own ID is joined first, then one that shares an IMDb ID. Where one catalogue's
IMDb ID is stale, the two records are shown separately, and linking the second to a title
that has the first's IMDb ID is refused (`imdb_differs`).

| Field                            | In a search                              |
| -------------------------------- | ---------------------------------------- |
| Kind, name, original name        | Wikidata                                 |
| Years, original language, genres | Wikidata, or TVmaze if Wikidata has none |
| Summary, runtime, image, seasons | TVmaze, the only one that has them       |
| External IDs                     | All; each catalogue decides its own ID   |

Linking a title to a record is another matter: it fills only what is empty, so what the owner
typed, or an earlier catalogue gave, stays. Linking adds no genres beyond 20, IDs beyond 50 or
other names beyond 100, and removes none.

"Find in catalogues" on a title's page links one record, so that one Undo takes it back. Where a
match has a record at both, it is TVmaze's, which has the seasons, summary and image. Wikidata's
is then left to the scheduled search, which passes over a title that it has already gone by.

A title with facts from both has `source` `wikidata+tvmaze` and `source_licence`
`CC0-1.0 AND CC-BY-SA-4.0`. `creditsOf` in `src/application/credits.ts` turns a title's
`source` and IDs into the name, licence and link of each credit, and search results carry them.

## Caching

Searches are kept for a day and titles for 30 days, through the `CatalogueCache` port. Keys are
SHA-256 digests of the provider and the question, so no search text is part of an address.
Failures and missing titles are not kept, and what is read back is checked again. The weekly
refresh of seasons asks TVmaze without the cache.

The cache is the [Workers Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/),
available on Workers Free, with its calls counted among the 50 subrequests of a request
([limits](https://developers.cloudflare.com/workers/platform/limits/)). As documented on
24 December 2026:

| Where                           | What happens                                               |
| ------------------------------- | ---------------------------------------------------------- |
| A custom domain                 | It works, in each data centre apart, and may evict at will |
| `workers.dev`                   | Not stated. If nothing is kept, every call asks again      |
| Dashboard editor and Playground | It does nothing                                            |
| `pnpm dev`                      | Simulated, which the tests rely on                         |

## Manual entry

The owner's own words, stored with `source` set to `manual`. Linking such a title to a
catalogue record fills only what is empty, adds other names and IDs, and sets the source,
licence and time of refreshing.

## Cloudflare Web Analytics

Not a source of data, but the one other party that a browser may talk to, and only with
`WEB_ANALYTICS=on`. Cloudflare adds its script to pages itself, so the app holds no snippet.
Read on 25 December 2026:

| What                                                                                                                                                              | Where it says so                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| The script comes from `static.cloudflareinsights.com`                                                                                                             | [FAQ](https://developers.cloudflare.com/web-analytics/faq/), under Content Security Policy                                               |
| With automatic setup it reports to the site's own `/cdn-cgi/rum`, so `connect-src 'self'` is enough. `cloudflareinsights.com` is only for a snippet added by hand | the same FAQ, and [Data origin and collection](https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/) |
| A response with `no-transform` gets no script                                                                                                                     | the same FAQ                                                                                                                             |
| It does not log query strings                                                                                                                                     | the same FAQ                                                                                                                             |
| It uses no cookies or `localStorage`, and does not fingerprint visitors                                                                                           | [cloudflare.com/web-analytics](https://www.cloudflare.com/web-analytics/)                                                                |

The policy names the host and not the FAQ's full path, `beacon.min.js`, because a path in a
policy matches only that exact file, and Cloudflare may add a version after it.

The app's screens are plain files, so the build writes their policy into `_headers` from
`WEB_ANALYTICS` in its environment. A deployment gives the Worker the same value, and checks
that the two agree.
`/authorize`, `/setup` and `/api` keep the strict policy. Any other address gets the
app, with the screens' policy: Cloudflare applies `_headers` rules in the order of their paths,
so a rule for `/` alone could not take away the policy of `/*`.

The FAQ also says that the beacon needs the `Referer` header, and every page of this app is sent
with `Referrer-Policy: no-referrer`. So after the first deployment with analytics on, check that
visits are counted at all.

Seen on 25 December 2026, on a domain with automatic setup: Cloudflare adds the script to the
app's screens, also with `WEB_ANALYTICS=off`. The policy blocked it, so nothing
was sent, but each page logged an error. So with `off` these pages say `no-transform`. Such a page
is not compressed either, so files under `/assets` do not say it.

Not yet seen, because it takes a deployment with analytics on: whether the script runs under
`require-trusted-types-for`.
