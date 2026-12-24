import { securityHeaders } from '#api/security-headers.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The files that a page starts, whose names change with what is in them. */
export const scriptsIn = (html: string): string[] =>
  [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(([, source]) => source ?? '');

/**
 * Looks at a running instance from outside, and only reads. `scripts` are those of the
 * page that should be live. The answers never hold an address, because they are printed.
 */
export async function siteProblems(
  fetch: Fetch,
  origin: string,
  scripts: readonly string[],
): Promise<string[]> {
  const problems: string[] = [];

  async function look(
    path: string,
    status: number,
    check: (response: Response, text: string) => string | false | undefined,
  ) {
    try {
      const response = await fetch(`${origin}${path}`, {
        redirect: 'manual',
        headers: { 'User-Agent': 'counterfoil-deployment-check', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(15_000),
      });
      const text = await response.text();
      if (response.status !== status) {
        problems.push(`${path} answers ${response.status} and not ${status}`);
        return;
      }
      const problem = check(response, text);
      if (problem) problems.push(`${path} ${problem}`);
      const headers = Object.entries(securityHeaders);
      const wrong = headers.filter(([name, value]) => response.headers.get(name) !== value);
      if (wrong.length > 0)
        problems.push(`${path} lacks ${wrong.map(([name]) => name).join(', ')}`);
    } catch {
      problems.push(`${path} does not answer`);
    }
  }

  const holds = (text: string, name: string, value: string) => {
    const found = (JSON.parse(text) as Record<string, unknown>)[name];
    return found !== value && `has the wrong ${name}`;
  };

  const mcp = `${origin}/mcp`;
  const metadata = '/.well-known/oauth-protected-resource/mcp';
  await look('/healthz', 200, (_, text) => holds(text, 'status', 'ok'));
  await look('/', 200, (_, text) => {
    if (!text.includes('<div id="root">')) return 'is not the app';
    const live = scriptsIn(text);
    return scripts.some((script) => !live.includes(script)) && 'is still another version';
  });
  await look('/.well-known/oauth-authorization-server', 200, (_, text) =>
    holds(text, 'issuer', origin),
  );
  await look(metadata, 200, (_, text) => holds(text, 'resource', mcp));
  await look('/mcp', 401, (response) => {
    const challenge = response.headers.get('WWW-Authenticate') ?? '';
    const names = `resource_metadata="${origin}${metadata}"`;
    return (
      !(challenge.startsWith('Bearer ') && challenge.includes(names)) &&
      'does not say how to connect'
    );
  });
  return problems;
}

/** Gives a new version time to reach every data centre. It must pass twice, as old and new can take turns. */
export async function waitForSite(
  look: () => Promise<string[]>,
  wait: (milliseconds: number) => Promise<void>,
  attempts: number,
): Promise<string[]> {
  let problems: string[] = [];
  let passes = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    problems = await look();
    passes = problems.length === 0 ? passes + 1 : 0;
    if (passes === 2) return [];
    if (attempt < attempts) await wait(10_000);
  }
  return problems.length > 0 ? problems : ['The site answers rightly only some of the time'];
}
