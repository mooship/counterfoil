import { commandsIn } from './shell-commands.ts';

const OWNER = 'mooship';
const NAME = 'counterfoil';
const REPOSITORY = `${OWNER}/${NAME}`;
const nameTheRepository = `Name the repository: add -R ${REPOSITORY}.`;
const settingsAreTheOwners =
  'Only the owner changes repository settings, rulesets, secrets, variables and environments. That includes AGENT_PAUSED.';

const ownersSettings =
  /\/(rulesets|branches\/[^/]+\/protection|secrets|variables|environments|transfer|permissions|collaborators|keys|hooks|default-setup|automated-security-fixes|vulnerability-alerts|private-vulnerability-reporting)(\/|\?|$)/;

type Options = { values: Map<string, string[]>; positional: string[] };

/** Separates options from positional words. Only the options in `takesValue` consume the next word. */
function parseOptions(words: string[], takesValue: Record<string, string>): Options {
  const values = new Map<string, string[]>();
  const positional: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? '';
    const [, long, longValue] = /^(--[\w-]+)(?:=([\s\S]*))?$/.exec(word) ?? [];
    const [, short = '', shortValue] = /^(-\w)=?([\s\S]*)$/.exec(word) ?? [];
    const name = long ?? takesValue[short] ?? short;
    if (!name) {
      positional.push(word);
      continue;
    }
    let value = long ? longValue : shortValue || undefined;
    if (value === undefined && Object.values(takesValue).includes(name)) {
      index += 1;
      value = words[index];
    }
    values.set(name, [...(values.get(name) ?? []), value ?? '']);
  }
  return { values, positional };
}

const apiOptions = {
  '-X': '--method',
  '-H': '--header',
  '-f': '--raw-field',
  '-F': '--field',
  '-q': '--jq',
  '-t': '--template',
  '-p': '--preview',
  input: '--input',
  cache: '--cache',
  hostname: '--hostname',
};

function graphqlProblem(fields: string[]): string | null {
  const variables = new Map(
    fields.map((field) => {
      const equals = field.indexOf('=');
      return [field.slice(0, equals), field.slice(equals + 1)];
    }),
  );
  const query = variables.get('query') ?? '';
  if (/\bmutation\b/.test(query)) return 'Use gh issue, gh pr or the REST API to change something.';

  const reachesElsewhere =
    /\bviewer\b|\b(user|organization|repositoryOwner|nodes?|search|resource|enterprise)\s*\(/;
  const targets = [...query.matchAll(/\brepository\s*\(([^)]*)\)/g)].map(([, inside = '']) => {
    const argument = (name: string) => {
      const [, literal, variable = ''] =
        new RegExp(`\\b${name}\\s*:\\s*(?:"([^"\\\\]*)\\\\?"|\\$(\\w+))`).exec(
          inside.replaceAll('\\"', '"'),
        ) ?? [];
      return literal ?? variables.get(variable);
    };
    return `${argument('owner')}/${argument('name')}`;
  });
  const onlyThisRepository =
    targets.length > 0 && targets.every((target) => target.toLowerCase() === REPOSITORY);
  return onlyThisRepository && !reachesElsewhere.test(query)
    ? null
    : `A GraphQL query may only read repository(owner: "${OWNER}", name: "${NAME}").`;
}

function apiProblem(words: string[]): string | null {
  const { values, positional } = parseOptions(words, apiOptions);
  const endpoint = positional[0] ?? '';
  const fields = [...(values.get('--raw-field') ?? []), ...(values.get('--field') ?? [])];
  if (endpoint === 'graphql') return graphqlProblem(fields);

  let path = endpoint.replace(/^https:\/\/api\.github\.com/, '').replace(/^\//, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    return nameTheRepository;
  }
  const [, repository, rest = ''] = /^repos\/([^/]+\/[^/?]+)(.*)$/.exec(path) ?? [];
  if (!repository) return nameTheRepository;
  if (repository.toLowerCase() !== REPOSITORY || path.includes('..')) return otherRepository(path);

  const method = values.get('--method')?.at(-1) ?? '';
  const writes = method
    ? method.toUpperCase() !== 'GET'
    : fields.length > 0 || values.has('--input');
  return writes && (/^\/?(\?|$)/.test(rest) || ownersSettings.test(rest))
    ? settingsAreTheOwners
    : null;
}

function otherRepository(name: string): string {
  return `This session may only use gh with ${REPOSITORY}, not ${name}.`;
}

function ghProblem([subject = '', action = '', ...rest]: string[]): string | null {
  if (['', '--version', '--help', 'help', 'version'].includes(subject)) return null;
  if (subject === 'auth') {
    const printsToken = rest.some((word) => /^(-\w*t|--show-token)/.test(word));
    return action === 'status' && !printsToken
      ? null
      : 'Only "gh auth status" is allowed, and never with the token.';
  }
  if (subject === 'api') return apiProblem([action, ...rest]);

  const { values, positional } = parseOptions([action, ...rest], { '-R': '--repo' });
  const urls = positional.flatMap(
    (word) => /^https:\/\/github\.com\/([^/]+\/[^/?#]+)/.exec(word)?.[1] ?? [],
  );
  const named = [...(values.get('--repo') ?? []), ...urls];
  if (subject === 'repo' && urls.length === 0 && positional[1]) named.push(positional[1]);

  const other = named.find((name) => name.toLowerCase() !== REPOSITORY);
  if (other !== undefined) return otherRepository(other);
  if (named.length === 0) return nameTheRepository;

  const readsSettings = ['view', 'list', 'get', 'clone', 'check'].includes(action);
  if (['repo', 'secret', 'variable', 'ruleset'].includes(subject) && !readsSettings) {
    return settingsAreTheOwners;
  }
  return subject === 'pr' && values.has('--admin') ? 'Never bypass a check with --admin.' : null;
}

function wranglerProblem(words: string[]): string | null {
  const command = words.filter((word) => !word.startsWith('-')).join(' ');
  const deploys = /^(deploy|publish|rollback|versions (deploy|upload)|triggers deploy)\b/;
  const onlyTries = words.includes('--dry-run');
  if (
    (deploys.test(command) && !onlyTries) ||
    (/^d1\b/.test(command) && words.includes('--remote'))
  ) {
    return 'Only the release workflow deploys, or changes a deployed database (SPEC.md 18.4).';
  }
  return null;
}

/** Returns why shell text must not run, or null. This catches mistakes, not a determined attacker. */
export function commandProblem(shellText: string): string | null {
  for (const [program, ...words] of commandsIn(shellText)) {
    const wrangler = words.findIndex((word) => /^wrangler(@|$)/.test(word));
    const runsPackages = ['npx', 'pnpm', 'pnpx'].includes(program ?? '');
    const problem =
      (program === 'gh' && ghProblem(words)) ||
      (program === 'wrangler' && wranglerProblem(words)) ||
      (runsPackages && wrangler !== -1 && wranglerProblem(words.slice(wrangler + 1)));
    if (problem) return problem;
  }
  return null;
}
