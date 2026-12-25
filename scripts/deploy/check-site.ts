import { pagePolicy, securityHeaders } from '#api/security-headers.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The files that a page starts, whose names change with what is in them. */
export const scriptsIn = (html: string): string[] =>
  [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(([, source]) => source ?? '');

type Look = {
  path: string;
  status: number;
  cookie?: string;
  /** The content policies that it may have. Without them, only the strict one. */
  policies?: readonly string[];
  /** What is wrong with an answer that has the right status. */
  check: (response: Response, text: string) => string | false;
};

const A_YEAR = 365 * 24 * 60 * 60;

/** The owner's whole domain may have a setting for this at Cloudflare, which replaces the Worker's. */
const keepsToHttps = (header: string) =>
  Number(/(?:^|;)\s*max-age="?(\d+)/i.exec(header)?.[1] ?? 0) >= A_YEAR;

async function problemsAt(fetch: Fetch, origin: string, look: Look): Promise<string[]> {
  const {
    'Content-Security-Policy': strict,
    'Strict-Transport-Security': _,
    ...others
  } = securityHeaders;
  const { path, status, cookie, policies = [strict], check } = look;
  try {
    const response = await fetch(`${origin}${path}`, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'counterfoil-deployment-check',
        'Cache-Control': 'no-cache',
        ...(cookie && { Cookie: cookie }),
      },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    if (response.status !== status) {
      return [`${path} answers ${response.status} and not ${status}`];
    }
    const problem = check(response, text);
    const headers = Object.entries({ 'Content-Security-Policy': policies, ...others });
    const wrong = headers
      .filter(([name, allowed]) => ![allowed].flat().includes(response.headers.get(name) ?? ''))
      .map(([name]) => name);
    if (!keepsToHttps(response.headers.get('Strict-Transport-Security') ?? '')) {
      wrong.push('Strict-Transport-Security');
    }
    return [
      ...(problem ? [`${path} ${problem}`] : []),
      ...(wrong.length > 0 ? [`${path} lacks ${wrong.join(', ')}`] : []),
    ];
  } catch {
    return [`${path} does not answer`];
  }
}

function holds(text: string, name: string, value: string): string | false {
  const found = (JSON.parse(text) as Record<string, unknown>)[name];
  return found !== value && `has the wrong ${name}`;
}

/**
 * Looks at a running instance from outside, and only reads. `scripts` are those of the
 * page that should be live, and `webAnalytics` is what it was built with. That is not known of a
 * version that this run did not make, whose page may have the policy for either. The answers
 * never hold an address, because they are printed.
 */
export async function siteProblems(
  fetch: Fetch,
  origin: string,
  scripts: readonly string[],
  webAnalytics?: boolean,
): Promise<string[]> {
  const metadata = '/.well-known/oauth-protected-resource/mcp';
  const looks: Look[] = [
    { path: '/healthz', status: 200, check: (_, text) => holds(text, 'status', 'ok') },
    {
      // The Worker looks for this session in the database, and answers 500 if it cannot. To
      // whoever asks, that there is no such session says nothing.
      path: '/api/passkeys',
      status: 401,
      cookie: '__Host-session=no-such-session',
      check: (_, text) => !text.includes('not_signed_in') && 'refuses for another reason',
    },
    {
      path: '/',
      status: 200,
      policies: (webAnalytics === undefined ? [true, false] : [webAnalytics]).map(pagePolicy),
      check: (_, text) => {
        if (!text.includes('<div id="root">')) return 'is not the app';
        const live = scriptsIn(text);
        return scripts.some((script) => !live.includes(script)) && 'is still another version';
      },
    },
    {
      path: '/.well-known/oauth-authorization-server',
      status: 200,
      check: (_, text) => holds(text, 'issuer', origin),
    },
    {
      path: metadata,
      status: 200,
      check: (_, text) => holds(text, 'resource', `${origin}/mcp`),
    },
    {
      path: '/mcp',
      status: 401,
      check: (response) => {
        const challenge = response.headers.get('WWW-Authenticate') ?? '';
        const names = `resource_metadata="${origin}${metadata}"`;
        const isGood = challenge.startsWith('Bearer ') && challenge.includes(names);
        return !isGood && 'does not say how to connect';
      },
    },
  ];
  // All at once, so that a site that hangs takes the time of one answer and not of six.
  return (await Promise.all(looks.map((look) => problemsAt(fetch, origin, look)))).flat();
}

type Clock = { now: () => Date; wait: (milliseconds: number) => Promise<void> };

const BETWEEN_LOOKS = 10_000;
const LONGEST_LOOK = 15_000;

/** Gives a new version time to reach every data centre. It must pass twice, as old and new can take turns. */
export async function waitForSite(
  look: () => Promise<string[]>,
  { now, wait }: Clock,
  minutes: number,
): Promise<string[]> {
  const deadline = now().getTime() + minutes * 60_000;
  let passes = 0;
  while (true) {
    const problems = await look();
    passes = problems.length === 0 ? passes + 1 : 0;
    if (passes === 2) return [];
    // No look begins that could end too late.
    if (now().getTime() + BETWEEN_LOOKS + LONGEST_LOOK > deadline) {
      return problems.length > 0 ? problems : ['The site answers rightly only some of the time'];
    }
    await wait(BETWEEN_LOOKS);
  }
}
