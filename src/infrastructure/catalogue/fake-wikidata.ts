/**
 * For tests. Answers as Wikidata's search and query service do, from invented items,
 * each a list of facts: what kind of fact, its value and, for text, its language.
 */
export type Fact = [field: string, value: string, language?: string];

export function createFakeWikidata(items: Readonly<Record<string, readonly Fact[]>>) {
  const requests: { url: URL; headers: unknown }[] = [];
  const entity = 'http://www.wikidata.org/entity/';

  /** The IDs of items of an asked-for class that have every word in a label or title. */
  function search(text: string): string[] {
    const [words = '', classes = ''] = text.split('haswbstatement:');
    const wanted = new Set(classes.split('|').map((clause) => clause.replace('P31=', '')));
    return Object.entries(items)
      .filter(([, facts]) => {
        const names = facts.filter(([field]) => /label|title/i.test(field)).join(' ');
        return (
          facts.some(([field, value]) => field === 'class' && wanted.has(value)) &&
          words
            .trim()
            .split(' ')
            .every((word) => names.toLowerCase().includes(word))
        );
      })
      .map(([id]) => id);
  }

  function factsOf(query: string) {
    const [, values = ''] = /VALUES \?item \{([^}]*)\}/.exec(query) ?? [];
    return [...values.matchAll(/wd:(Q\d+)/g)].flatMap(([, id = '']) =>
      (items[id] ?? [])
        .filter(([field]) => query.includes(`"${field}"`))
        .map(([field, value, language]) => ({
          item: { type: 'uri', value: entity + id },
          field: { type: 'literal', value: field },
          value: {
            type: field === 'class' ? 'uri' : 'literal',
            value: field === 'class' ? entity + value : value,
            ...(language && { 'xml:lang': language }),
          },
        })),
    );
  }

  /** The items that hold any of the values that the query lists for a property. */
  function holders(query: string) {
    const branches = query.matchAll(/VALUES \?value \{([^}]*)\} \?item wdt:(P\d+)/g);
    const wanted = [...branches].flatMap(([, values = '', property]) =>
      [...values.matchAll(/"([^"]*)"/g)].map(([, value]) => ({
        field: property === 'P345' ? 'imdb' : 'tvmaze',
        value,
      })),
    );
    return Object.entries(items)
      .filter(([, facts]) =>
        wanted.some((id) =>
          facts.some(([field, value]) => field === id.field && value === id.value),
        ),
      )
      .map(([id]) => ({ item: { type: 'uri', value: entity + id } }));
  }

  const answerTo = (query: string) =>
    query.startsWith('SELECT DISTINCT') ? holders(query) : factsOf(query);

  async function fetch(address: string, init: RequestInit): Promise<Response> {
    const url = new URL(address);
    requests.push({ url, headers: init.headers });
    const answer =
      url.hostname === 'www.wikidata.org'
        ? {
            query: {
              search: search(url.searchParams.get('srsearch') ?? '').map((title) => ({ title })),
            },
          }
        : { results: { bindings: answerTo(url.searchParams.get('query') ?? '') } };
    return new Response(JSON.stringify(answer));
  }

  return { fetch, requests };
}
