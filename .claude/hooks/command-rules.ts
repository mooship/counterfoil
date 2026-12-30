import { commandsIn } from './shell-commands.ts';

const OWNER = 'mooship';
const NAME = 'counterfoil';
const REPOSITORY = `${OWNER}/${NAME}`;
const nameTheRepository = `Name the repository: add -R ${REPOSITORY}.`;
const settingsAreTheOwners =
  'Only the owner changes repository settings, rulesets, secrets, variables and environments. That includes AGENT_PAUSED.';

const approvals = 'Only the owner approves a pull request or a deployment.';

const mainIsForPullRequests = 'Only a merged pull request changes main.';
const workflowsStayOn = 'Only the owner switches a workflow off.';

const ownersSettings =
  /\/(rulesets|branches\/[^/]+\/protection|secrets|variables|environments|transfer|permissions|collaborators|keys|hooks|default-setup|automated-security-fixes|vulnerability-alerts|private-vulnerability-reporting)(\/|\?|$)/;

type Options = { values: Map<string, string[]>; positional: string[] };

/** Separates options from positional words. Only the options in `takesValue` consume the next word. */
function parseOptions(words: string[], takesValue: Record<string, string>): Options {
  const values = new Map<string, string[]>();
  const positional: string[] = [];
  const add = (name: string, value: string) =>
    values.set(name, [...(values.get(name) ?? []), value]);

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? '';
    const [, long, longValue] = /^(--[\w-]+)(?:=([\s\S]*))?$/.exec(word) ?? [];
    if (long) {
      const needsNext = longValue === undefined && Object.values(takesValue).includes(long);
      if (needsNext) index += 1;
      add(long, longValue ?? (needsNext ? (words[index] ?? '') : ''));
    } else if (/^-\w/.test(word)) {
      // One word may join several flags, and end with one that takes a value: -iXPOST.
      let joined = word.slice(1);
      while (joined) {
        const name = takesValue[`-${joined[0]}`];
        joined = joined.slice(1);
        if (!name) continue;
        const attached = joined.replace(/^=/, '');
        if (!attached) index += 1;
        add(name, attached || (words[index] ?? ''));
        break;
      }
    } else {
      positional.push(word);
    }
  }
  return { values, positional };
}

/**
 * Whether a program would only print its help. The flag must be the last word and the only option:
 * a later one can undo it, an earlier one can take it as its value, and after `--` it is no flag.
 */
function onlyAsksForHelp(words: string[], helpFlags: string[]): boolean {
  const [flag = '', ...others] = words.filter((word) => word.startsWith('-'));
  return others.length === 0 && helpFlags.includes(flag) && words.at(-1) === flag;
}

/** Options of other gh commands whose value could be mistaken for a target. */
const ghOptions = {
  '-R': '--repo',
  '-b': '--body',
  '-t': '--title',
  '-n': '--notes',
  '-F': '--body-file',
  '-l': '--label',
  '-q': '--jq',
  '-S': '--search',
  comment: '--comment',
  description: '--description',
  json: '--json',
  subject: '--subject',
  commit: '--match-head-commit',
};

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
  if (endpoint === 'rate_limit') return null;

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
  if (!writes) return null;
  // As GitHub reads it: without the empty and the dot parts of the path.
  const target = rest.replace(/\/(\.?\/)+/g, '/');
  if (writesMainReference(target, fields, values)) return mainIsForPullRequests;
  if (/^\/actions\/workflows\/[^/]+\/disable/.test(target)) return workflowsStayOn;
  if (/^\/pulls\/\d+\/merge/.test(rest)) return 'Merge with gh pr merge and --match-head-commit.';
  if (/^\/pulls\/\d+\/reviews/.test(rest) && !fields.includes('event=COMMENT')) return approvals;
  if (/\/pending_deployments/.test(rest)) return approvals;
  return /^\/?(\?|$)/.test(rest) || ownersSettings.test(rest) ? settingsAreTheOwners : null;
}

/** Whether a write through the API would move, make or remove the reference of `main`. */
function writesMainReference(rest: string, fields: string[], values: Options['values']): boolean {
  // `gh` puts the branch that is checked out in place of {branch} and of :branch.
  if (/^\/git\/refs?\/heads\/(main|\{branch\}|:branch)\/?([?#]|$)/i.test(rest)) return true;
  if (!/^\/git\/refs\/?([?#]|$)/i.test(rest)) return false;
  // What a file holds cannot be seen, so it may name main.
  const fromFile = (values.get('--field') ?? []).some((field) => field.startsWith('ref=@'));
  const names = fields.some((field) => /^ref=refs\/heads\/(main|\{branch\}|:branch)$/i.test(field));
  return names || fromFile || values.has('--input');
}

function otherRepository(name: string): string {
  return `This session may only use gh with ${REPOSITORY}, not ${name}.`;
}

function authProblem([action, ...rest]: string[]): string | null {
  const printsToken = rest.some((word) => /^(-\w*t|--show-token)/.test(word));
  return action === 'status' && !printsToken
    ? null
    : 'Only "gh auth status" is allowed, and never with the token.';
}

function ghProblem(words: string[]): string | null {
  const [first = 'help', ...others] = words;
  if (first === 'auth') return authProblem(others);
  if (first === 'api') return apiProblem(others);
  if (['--version', 'help', 'version'].includes(first)) return null;

  const { values, positional } = parseOptions(words, ghOptions);
  const [subject = '', action = '', ...targets] = positional;
  // gh hands the flags of an extension on to it, and it runs.
  const runsExtension = /^(ext|extensions?)$/.test(subject) && action === 'exec' && !!targets[0];
  // To gh, -h can also be --homepage or --host.
  if (!runsExtension && onlyAsksForHelp(words, ['--help'])) return null;
  const named = [
    ...(values.get('--repo') ?? []),
    ...targets.flatMap((word) => /^https:\/\/github\.com\/([^/]+\/[^/?#]+)/.exec(word)?.[1] ?? []),
  ];
  if (subject === 'repo' && targets[0] && named.length === 0) named.push(targets[0]);

  const other = named.find((name) => name.toLowerCase() !== REPOSITORY);
  if (other !== undefined) return otherRepository(other);
  if (named.length === 0) return nameTheRepository;

  const readsSettings = ['view', 'list', 'get', 'clone', 'check'].includes(action);
  if (['repo', 'secret', 'variable', 'ruleset'].includes(subject) && !readsSettings) {
    return settingsAreTheOwners;
  }
  if (subject === 'workflow' && action === 'disable') return workflowsStayOn;
  if (subject !== 'pr') return null;
  if (action === 'review' && words.some((word) => /^(-\w*a|--approve)/.test(word)))
    return approvals;
  if (values.has('--admin')) return 'Never bypass a check with --admin.';
  const commit = values.get('--match-head-commit')?.at(-1) ?? '';
  return action === 'merge' && !/^[0-9a-f]{40}$/i.test(commit)
    ? 'Merge with --match-head-commit and the full commit hash, written out, so that only the commit that was checked can merge.'
    : null;
}

const wranglerOptions = { '-c': '--config', '-e': '--env', cwd: '--cwd', name: '--name' };
const changesProduction =
  /^(deploy|publish|delete|rollback|secret (put|delete|bulk)|versions (deploy|upload|secret)|triggers deploy|pages (deploy|publish)|d1 (delete|time-travel restore)|kv namespace delete|r2 bucket delete)\b/;

function wranglerProblem(words: string[]): string | null {
  const { values, positional } = parseOptions(words, wranglerOptions);
  const command = positional.join(' ');
  const isOn = (flag: string) => values.has(flag) && values.get(flag)?.at(-1) !== 'false';
  const touchesProduction =
    (changesProduction.test(command) && !isOn('--dry-run')) ||
    (isOn('--remote') && /^(d1|kv|r2)\b/.test(command));
  return touchesProduction
    ? 'Only the deployment workflow changes what is deployed: the Worker, its secrets and its data (SPEC.md 18.4).'
    : null;
}

const cfOptions = {
  '-z': '--zone',
  '-m': '--mode',
  profile: '--profile',
  persist: '--persist-to',
  worker: '--worker',
  name: '--name',
  namespace: '--namespace-id',
};
const cfTellsAboutItself = ['cli', 'complete', 'docs', 'schema'];
const cfLooksUp =
  /^(databases|get|get-bookmark|list|queries|recommendations|scopes|search|whoami)$/;
const cfGroups =
  /^(auth|d1|deployments|dns|insights|keys|kv|migrations|namespaces|records|scripts|secrets|time-travel|versions|workers|zones)$/;

/**
 * Reads traces and logs. Only this exact start, as `query` elsewhere can write to a database.
 * Without `--preview` Cloudflare keeps the results in the account, and `--body` replaces the options.
 */
function cfReadsTelemetry(words: string[]): boolean {
  const [next = '--', ...others] = words.slice(4);
  return (
    words.slice(0, 4).join(' ') === 'o11y telemetry query --preview' &&
    next.startsWith('--') &&
    ![next, ...others].some((word) => /^--(no-)?(preview|body)\b/.test(word))
  );
}

/**
 * `cf` changes a real account unless it is told otherwise, and has far more commands than could be
 * listed here. So only what is known to look something up may run.
 */
function cfProblem(words: string[]): string | null {
  const { positional } = parseOptions(words, cfOptions);
  const isHelp = onlyAsksForHelp(words, ['--help', '--version', '-h']);
  const [first] = positional;
  const action = positional.find((word) => !cfGroups.test(word)) ?? '';
  if (isHelp || !first || cfTellsAboutItself.includes(first) || cfLooksUp.test(action)) return null;
  if (cfReadsTelemetry(words)) return null;
  return 'Only the deployment workflow changes what is on Cloudflare (SPEC.md 18.4). Here, cf may only look things up, and traces only with cf o11y telemetry query --preview, in that order. For local work, use pnpm cf, which never reaches an account.';
}

const cfName = /^(cf|cloudflare)(?:@.*)?$/;
const startsPackage = /^(dlx|exec|run|x)$/;

/** The words after `cf`, if it is the first program named after the word at `starter`. */
function cfAfter(program: string, words: string[], starter: number): string[] | null {
  const runs = words.slice(starter + 1);
  const position = runs.findIndex((word) => !word.startsWith('-'));
  const [, name] = cfName.exec(runs[position] ?? '') ?? [];
  const isScript =
    name === 'cf' &&
    !/^(dlx|exec|x)$/.test(words[starter] ?? '') &&
    ['bun', 'npm', 'pnpm'].includes(program);
  return name && !isScript ? runs.slice(position + 1) : null;
}

/**
 * The words after `cf`, also installed as `cloudflare`, where a package manager starts it. `pnpm cf`
 * is a script without a login, but `pnpm cloudflare` is the program itself. The word that starts a
 * package may be before the name, or a mere argument after it, so both readings are returned.
 */
function cfStartedBy(program: string, words: string[]): string[][] {
  const named = words.findIndex((word) => cfName.test(word));
  const readings = [
    words.findIndex((word) => startsPackage.test(word)),
    words.slice(0, Math.max(named, 0)).findIndex((word) => startsPackage.test(word)),
  ];
  return readings.flatMap((starter) => {
    const runs = cfAfter(program, words, starter);
    return runs ? [runs] : [];
  });
}

/** Returns why shell text must not run, or null. This catches mistakes, not a determined attacker. */
export function commandProblem(shellText: string): string | null {
  for (const [program, ...words] of commandsIn(shellText)) {
    const wrangler = words.findIndex((word) => /^wrangler(@|$)/.test(word));
    const runsPackages = ['bun', 'bunx', 'npm', 'npx', 'pnpm', 'pnpx', 'yarn'].includes(
      program ?? '',
    );
    const cf =
      program === 'cf' || program === 'cloudflare'
        ? [words]
        : runsPackages
          ? cfStartedBy(program ?? '', words)
          : [];
    const problem =
      (program === 'gh' && ghProblem(words)) ||
      (program === 'wrangler' && wranglerProblem(words)) ||
      (runsPackages && wrangler !== -1 && wranglerProblem(words.slice(wrangler + 1))) ||
      cf.map(cfProblem).find(Boolean);
    if (problem) return problem;
  }
  return null;
}
