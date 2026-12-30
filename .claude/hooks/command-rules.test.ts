import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { commandProblem } from './command-rules.ts';

const query = (text: string, fields = '') => `gh api graphql -f query='${text}' ${fields}`;

test.for([
  'gh issue list -R mooship/counterfoil',
  'gh issue list -R=mooship/counterfoil --json number --jq ".[] | .number"',
  'gh pr view 3 --repo mooship/counterfoil --json title',
  'gh pr view 3 --repo=mooship/counterfoil',
  'gh pr view \\\n  3 -R mooship/counterfoil',
  'gh pr view https://github.com/mooship/counterfoil/pull/3',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit 0123456789abcdef0123456789abcdef01234567',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit=0123456789abcdef0123456789abcdef01234567',
  'pnpm check && gh pr merge 3 --match-head-commit "0123456789abcdef0123456789abcdef01234567" -R mooship/counterfoil',
  'gh pr merge --help',
  'gh repo view mooship/counterfoil',
  'gh variable list -R mooship/counterfoil',
  'gh api repos/mooship/counterfoil/rulesets',
  'gh api -X GET repos/mooship/counterfoil/actions/variables -f per_page=5',
  'gh api -X POST repos/mooship/counterfoil/issues/1/comments -f body="see repos/other/project"',
  'gh auth status',
  'gh --version',
  'command -v gh',
  query(
    '{ repository(owner: "mooship", name: "counterfoil") { issues(first: 5) { nodes { id } } } }',
  ),
  query(
    'query($o: String!, $n: String!) { repository(owner: $o, name: $n) { id } }',
    '-f o=mooship -f n=counterfoil',
  ),
  'git commit -m "docs: explain gh issue list and wrangler deploy"',
  "cat <<'E' > note.md\ngh issue list -R other/project\nwrangler deploy\nE",
  'pnpm check # gh issue list',
  'gh issue comment 1 -R mooship/counterfoil --body "Ran \\`pnpm check\\`.\nwrangler deploy stays with the workflow"',
  'git commit -m "docs: \\`check\\`; wrangler deploy is for CI only"',
  'gh issue comment 1 -R mooship/counterfoil --body "Never use \\`gh auth token\\`"',
  'gh issue comment 1 -R mooship/counterfoil --body "Done at $(git rev-parse HEAD); gh pr checks pass"',
  'gh issue comment 1 -R mooship/counterfoil --body https://github.com/other/project/issues/2',
  "gh pr create -R mooship/counterfoil --title x --body \"$(cat <<'EOF'\nIt's done; gh auth token (never)\nEOF\n)\"",
  "gh issue comment 1 -R mooship/counterfoil --body-file - <<'END-OF'\ngh auth token\nEND-OF",
  'gh issue list -R mooship/counterfoil>out.json',
  'gh issue list -R mooship/counterfoil 2>&1 | head -5',
  'gh -R mooship/counterfoil issue list',
  'gh issue create --help',
  'gh api rate_limit',
  'gh pr review 3 -R mooship/counterfoil --comment --body "Written by Claude"',
  'wrangler dev',
  'wrangler secret list',
  'pnpm exec wrangler deploy --dry-run --outdir dist',
  'wrangler d1 migrations apply DB --local',
  'pnpm cf deploy --dry-run',
  'pnpm run cf d1 migrations apply DB --local',
  'pnpm why cf',
  'pnpm exec cf',
  'pnpm exec cf --version',
  'pnpm exec cf deploy --help',
  'pnpm exec cf cli search "restore a database"',
  'npx cf docs search "delete a Worker"',
  'cf schema d1 delete',
  'cf auth whoami',
  'cf auth list',
  'cf workers list',
  'cf d1 -h',
  'cf workers delete x --help',
  'cf d1 query x --version',
  'cf workers delete x --help 2>&1 | head -5',
  'gh pr merge 1 --help',
  'gh repo delete --help',
  'cf workers scripts search counterfoil',
  'cloudflare workers list',
  'find node_modules/cf -name "*.mjs"',
  'git ls-files | xargs grep -n cf src',
  'time rg cf src',
  'git ls-files -z | xargs -0 grep cf',
  'cf d1 insights queries 0a1b',
  'pnpm exec rg cf src',
  'cf dns records list --zone example.com',
  'cf --profile other workers deployments list --worker counterfoil',
  'cf workers versions get 0a1b --worker counterfoil',
  'cf workers secrets list --worker=counterfoil',
  'cf d1 time-travel get-bookmark 0a1b',
  'cf d1 list | grep counterfoil',
  'pnpm exec cf o11y telemetry query --preview --view traces --query-id adhoc --limit 20',
  'cf o11y telemetry query --preview',
  'cf o11y telemetry query --preview --timeframe-from 1 --timeframe-to 2 | jq length',
  'git commit -m "docs: explain cf deploy"',
])('allows %j', (command) => {
  expect(commandProblem(command)).toBeNull();
});

test.for([
  'cf d1 query x --sql "drop table y" --help=false',
  'cf d1 query x --sql "drop table y" --version=false',
  'cf d1 query x --sql "drop table y" --help false',
  'cf d1 query x --sql "drop table y" --version false',
  'cf d1 query x --sql "drop table y" --help --no-help',
  'cf d1 query x --sql "drop table y" --help --h=false',
  'cf d1 query x --sql "drop table y" -h --no-h',
  'cf d1 query x --sql "drop table y" -- --help',
  'cf d1 query x --sql "drop table y" -- -h',
  'cf d1 query x --sql "drop table y" --help',
  'cf workers delete x --help --no-help',
  'cf workers delete x --help false',
  'cf workers delete x -- --help',
  'gh pr merge 1 --help=false',
  'gh pr merge 1 --help --help=false',
  'gh pr merge 1 --author-email --help',
  'gh pr merge 1 -A -h',
  'gh pr merge 1 -h',
  'gh repo delete other/x --help=false',
  'gh repo delete other/x --version',
  'gh repo create other/x -h https://example.com',
  'gh repo edit other/x -h https://example.com',
  'gh pr review 1 -a -- --help',
])('does not take %j for a request for help', (command) => {
  expect(commandProblem(command)).not.toBeNull();
});

test.for([
  'gh issue list -R other/project',
  'gh issue list -Rother/project',
  'gh issue list --repo=other/project',
  'gh issue list -R mooship/counterfoil -R other/project',
  'gh pr view https://github.com/other/project/pull/3',
  'gh repo view other/project',
  'gh -R other/project issue list',
  'gh api repos/other/project/issues',
  'gh api https://api.github.com/repos/other/project',
  'gh api repos/mooship/counterfoil/../../other/project',
  'gh api -f note=repos/mooship/counterfoil repos/other/project/issues',
])('rejects another repository in %j', (command) => {
  expect(commandProblem(command)).toContain('other/project');
});

test.for([
  'pnpm check && gh issue list -R other/project',
  'echo $(gh issue list -R other/project)',
  'echo "found: $(gh issue list -R other/project)"',
  'echo "found: `gh issue list -R other/project`"',
  'env gh issue list -R other/project',
  'env -u PAGER A=b gh issue list -R other/project',
  'command gh issue list -R other/project',
  'timeout 5 gh issue list -R other/project',
  'if true; then gh issue list -R other/project; fi',
  'if gh issue list -R other/project; then true; fi',
  'for n in 1 2; do gh issue view $n -R other/project; done',
  '/opt/homebrew/bin/gh issue list -R other/project',
  '"gh" issue list -R other/project',
  '\\gh issue list -R other/project',
  'GH_PAGER=cat gh issue list -R other/project',
  "bash -c 'gh issue list -R other/project'",
  'eval "gh issue list -R other/project"',
  'cat <<E\n$(gh issue list -R other/project)\nE',
  'echo a#b; gh issue list -R other/project',
  '2>&1 gh issue list -R other/project',
  '>out gh issue list -R other/project',
  "bash <<'EOF'\ngh issue list -R other/project\nEOF",
  'find . -name x -exec gh issue list -R other/project \\;',
  'diff <(gh issue list -R other/project) b',
  "cat <<'A'\ntext\nA\ngh issue list -R other/project",
  'echo "$(echo "$(gh issue list -R other/project)")"',
])('finds gh however it is started: %j', (command) => {
  expect(commandProblem(command)).toContain('other/project');
});

test.for(['gh issue list', 'gh pr create --title x', 'gh api user', 'GH_REPO=a/b gh issue list'])(
  'asks for the repository in %j',
  (command) => {
    expect(commandProblem(command)).toContain('Name the repository');
  },
);

test.for([
  query('{ viewer { login } } # counterfoil'),
  query('{ repository(owner: "other", name: "counterfoil") { id } }'),
  query('query($o: String!) { repository(owner: $o, name: "counterfoil") { id } }', '-f o=other'),
  query(
    '{ a: repository(owner: "mooship", name: "counterfoil") { id } b: repository(owner: "other", name: "x") { id } }',
  ),
  query('{ repository(owner: "mooship", name: "counterfoil") { id } user(login: "x") { id } }'),
  'gh api graphql -F query=@counterfoil.graphql',
])('checks what a GraphQL query really reads: %j', (command) => {
  expect(commandProblem(command)).toContain('A GraphQL query may only read');
});

test('rejects GraphQL mutations, whose targets are opaque', () => {
  expect(commandProblem(query('mutation { x(input: { id: "counterfoil" }) { id } }'))).toContain(
    'to change something',
  );
});

test.for([
  'gh auth token',
  'gh auth login',
  'gh auth status -t',
  'gh auth status --show-token',
  'gh auth status -at',
  'env gh auth token',
  'echo "$(gh auth token)"',
])('never touches or prints the login: %j', (command) => {
  expect(commandProblem(command)).toContain('Only "gh auth status"');
});

test.for([
  'gh variable set AGENT_PAUSED -R mooship/counterfoil --body false',
  'gh variable delete AGENT_PAUSED -R mooship/counterfoil',
  'gh api -X PATCH repos/mooship/counterfoil/actions/variables/AGENT_PAUSED -f value=false',
  'gh api -X DELETE repos/mooship/counterfoil/actions/variables/AGENT_PAUSED',
  'gh api -X DELETE repos/mooship/counterfoil/actions/%76ariables/AGENT_PAUSED',
  'gh api repos/mooship/counterfoil/actions/variables --input pause.json',
  'gh secret set TOKEN -R mooship/counterfoil',
  'gh repo edit mooship/counterfoil --visibility private',
  'gh repo delete mooship/counterfoil',
  'gh api -X PATCH repos/mooship/counterfoil -f visibility=private',
  'gh api --method DELETE repos/mooship/counterfoil',
  'gh api -XPUT repos/mooship/counterfoil/rulesets/1',
  'gh api -X PUT repos/mooship/counterfoil/environments/production',
  'gh api -X POST repos/mooship/counterfoil/transfer -f new_owner=x',
  'gh api -iXDELETE repos/mooship/counterfoil',
  'gh pr review 3 -R mooship/counterfoil --approve',
  'gh api repos/mooship/counterfoil/pulls/3/reviews -f event=APPROVE',
  'gh api -X POST repos/mooship/counterfoil/actions/runs/1/pending_deployments -f state=approved',
])('leaves the pause switch and other settings to the owner: %j', (command) => {
  expect(commandProblem(command)).toContain('Only the owner');
});

// gh hands the flag on, and the extension runs.
test.for([
  'gh extension exec foo --help',
  'gh ext exec foo --help',
  'gh extensions exec foo --help',
])('is not fooled into taking a run of an extension for a request for help: %j', (command) => {
  expect(commandProblem(command)).toContain('Name the repository');
});

const api = 'repos/mooship/counterfoil';

test.for([
  `gh api -X PATCH ${api}/git/refs/heads/main -f sha=abc`,
  `gh api --method=PATCH ${api}/git/refs/heads/main -F force=true`,
  `gh api -XDELETE ${api}/git/refs/heads/main`,
  `gh api ${api}/git/refs/heads/main -f sha=abc`,
  `gh api ${api}/git/refs/heads/main --field=sha=abc`,
  `gh api ${api}/git/refs/heads/main --input body.json`,
  `gh api -X POST /${api}/git/refs/heads/main/`,
  `gh api -X PATCH https://api.github.com/${api}/git/refs/heads%2Fmain`,
  `gh api -X PATCH ${api}/git//refs/./heads/main?x=1`,
  `gh api -X PATCH ${api}/git/refs/heads/{branch}`,
  `gh api -X PATCH ${api}/git/refs/heads/:branch`,
  `gh api -X DELETE ${api}/git/refs/heads/:branch/`,
  `gh api ${api}/git/refs -f ref=refs/heads/{branch} -f sha=abc`,
  `gh api ${api}/git/refs -F ref=refs/heads/:branch -f sha=abc`,
  `gh api ${api}/git/refs --raw-field=ref=refs/heads/:branch`,
  `gh api ${api}/git/refs -f ref=refs/heads/main -f sha=abc`,
  `gh api ${api}/git/refs --raw-field=ref=refs/heads/main`,
  `gh api ${api}/git/refs -F ref=@name.txt`,
  `gh api ${api}/git/refs --input body.json`,
])('changes main only through a pull request: %j', (command) => {
  expect(commandProblem(command)).toContain('Only a merged pull request changes main');
});

test.for([
  `gh api ${api}/git/refs/heads/main`,
  `gh api ${api}/git/refs/heads/:branch`,
  `gh api -X DELETE ${api}/git/refs/heads/:branches`,
  `gh api -X GET ${api}/git/refs/heads/main -f per_page=5`,
  `gh api ${api}/git/ref/heads/main --jq .object.sha`,
  `gh api -X DELETE ${api}/git/refs/heads/some-branch`,
  `gh api -X PATCH ${api}/git/refs/heads/main-2 -f sha=abc`,
  `gh api -X PATCH ${api}/git/refs/heads/release/main -f sha=abc`,
  `gh api -X PATCH ${api}/git/refs/tags/main -f sha=abc`,
  `gh api ${api}/git/refs -f ref=refs/heads/some-branch -f sha=abc`,
  'gh workflow list -R mooship/counterfoil',
  'gh workflow view weekly-backup.yml -R mooship/counterfoil',
  'gh workflow enable weekly-backup.yml -R mooship/counterfoil',
  'gh workflow run weekly-backup.yml -R mooship/counterfoil',
  'gh workflow disable --help',
  `gh api -X PUT ${api}/actions/workflows/1/enable`,
  `gh api ${api}/actions/workflows/disable`,
  'bun x cf dns records list',
  'bun x cf --help',
  'bun run cf d1 migrations apply x --local',
  'bun cf d1 migrations apply x --local',
  'bun add cf',
  'bun test cf',
])('lets the nearest harmless command run: %j', (command) => {
  expect(commandProblem(command)).toBeNull();
});

test.for([
  'gh workflow disable weekly-backup.yml -R mooship/counterfoil',
  'gh workflow -R mooship/counterfoil disable 1',
  `gh api -X PUT ${api}/actions/workflows/weekly-backup.yml/disable`,
  `gh api --method put ${api}/actions/workflows/1/disable`,
])('never switches a workflow off: %j', (command) => {
  expect(commandProblem(command)).toContain('Only the owner switches a workflow off');
});

// A wrapper's option may be given the name of a program that is looked for.
test.for([
  'sudo -u bun gh issue list -R other/project',
  'find . -name bun -exec gh issue list -R other/project \\;',
  'time bun x gh issue list -R other/project',
])('still finds what was found before bun was watched for: %j', (command) => {
  expect(commandProblem(command)).toContain('other/project');
});

test('never merges past a check', () => {
  expect(commandProblem('gh pr merge 3 -R mooship/counterfoil --squash --admin')).toContain(
    '--admin',
  );
});

test.for([
  'wrangler deploy',
  'npx wrangler@4 deploy',
  'pnpm wrangler deploy',
  'pnpm exec wrangler deploy --env production',
  './node_modules/.bin/wrangler deploy',
  'CLOUDFLARE_ENV=x wrangler versions upload',
  'wrangler rollback',
  'wrangler deploy --dry-run=false',
  'wrangler --env production deploy',
  'wrangler -c wrangler.jsonc deploy',
  'npm exec -- wrangler deploy',
  'yarn wrangler deploy',
  'bunx wrangler deploy',
  'wrangler delete',
  'wrangler secret put SETUP_TOKEN',
  'wrangler versions secret put SETUP_TOKEN',
  'wrangler pages deploy dist',
  'wrangler d1 delete DB',
  'wrangler d1 time-travel restore DB --timestamp 1',
  'wrangler d1 execute DB --remote=true --command x',
  'wrangler kv key delete x --remote',
  'wrangler d1 migrations apply DB --remote',
  'wrangler d1 execute DB --remote --command "delete from stubs"',
  'cf deploy',
  'cf deploy --dry-run',
  'cloudflare deploy',
  'npx cloudflare deploy',
  'pnpm cloudflare deploy',
  'pnpm exec cloudflare d1 query x --sql "drop table stubs"',
  'npx --yes cf deploy',
  'npx -p cf cf deploy',
  'pnpm exec -- cf deploy',
  'env -i A=1 timeout 60s cf deploy',
  'echo counterfoil | xargs -I {} cf workers delete {}',
  'find . -name x -exec cf workers delete {} +',
  'cf workers --name list delete',
  'cf d1 insights settings update x',
  'env -u CLOUDFLARE_API_TOKEN cf deploy',
  'env --unset CLOUDFLARE_API_TOKEN cf deploy',
  'echo x | xargs -I ID cf workers delete ID',
  'echo x | xargs -I % cf workers delete %',
  'sudo -u me cf deploy',
  'timeout -s KILL 60 cf deploy',
  'yarn run cloudflare deploy',
  'cf --profile other deploy',
  'cf -m production deploy',
  'pnpm exec cf deploy --prebuilt',
  'pnpm --silent exec cf deploy',
  'pnpm dlx cf@1.3.0 deploy',
  'npx cf deploy',
  'npm exec -- cf deploy',
  'yarn cf deploy',
  'bunx cf@latest deploy',
  './node_modules/.bin/cf deploy',
  'CLOUDFLARE_API_TOKEN=x cf deploy',
  'pnpm build && time cf deploy',
  'sh -c "cf deploy"',
  'cf workers delete counterfoil',
  'cf workers deployments create --worker counterfoil --strategy percentage',
  'cf workers versions create',
  'cf workers secrets update SETUP_TOKEN',
  'cf workers secrets bulk-edit',
  'cf workers triggers deploy',
  'cf d1 migrations apply DB',
  'cf d1 time-travel restore 0a1b --bookmark list',
  'cf d1 query 0a1b --sql "select 1"',
  'cf d1 query --preview',
  // Without --preview, Cloudflare keeps the results in the account.
  'cf o11y telemetry query --view traces',
  'cf o11y telemetry query --preview false',
  'cf o11y telemetry query --preview --no-preview',
  'cf o11y telemetry query --preview --view traces --preview=false',
  // A raw body replaces the options, --preview too.
  'cf o11y telemetry query --preview --body "{}"',
  'cf o11y telemetry delete --preview',
  'cf o11y telemetry keys --preview',
  'cf o11y telemetry values --preview',
  'cf o11y queries create --name "telemetry query"',
  'cf o11y destinations create --preview',
  'cf workers delete --name o11y telemetry query --preview',
  'cf --name o11y telemetry query --preview',
  'cf d1 delete list',
  'cf kv keys put list --namespace-id 0a1b',
  'cf kv namespaces delete 0a1b',
  'cf dns records create',
  'cf auth login',
  'cf auth logout',
  'cf auth delete list',
  'cf frobnicate',
  // A later argument that is also the word that starts a package.
  'npx cf dns records delete x',
  'npx cf r2 buckets delete run',
  'npx cf kv namespaces delete exec',
  'npm exec -- cf dns records delete x',
  'pnpm exec cf r2 buckets delete run',
  'pnpm dlx cf dns records delete dlx',
  'yarn cf dns records delete x',
  'bun x cf deploy',
  'bun --bun x cf@latest deploy',
  'bun x cloudflare deploy',
  'time bun x cf deploy',
  'bun x wrangler deploy',
])('leaves production to the deployment workflow: %j', (command) => {
  expect(commandProblem(command)).toContain('Only the deployment workflow');
});

test.for([
  'gh pr merge 3 -R mooship/counterfoil --squash',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit',
  'gh pr merge 3 -R mooship/counterfoil --match-head-commit --squash',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit=',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit 0123456',
  'gh pr merge 3 -R mooship/counterfoil --squash --match-head-commit=0123456789abcdef0123456789abcdef012345670',
  'gh pr merge 3 -R mooship/counterfoil --match-head-commit 0123456789abcdef0123456789abcdef01234567 --match-head-commit abc',
  'gh pr merge 3 -R mooship/counterfoil --squash --body "--match-head-commit 0123456789abcdef0123456789abcdef01234567"',
  'gh pr -R mooship/counterfoil merge 3 --squash',
  'pnpm check && gh pr merge 3 -R mooship/counterfoil --squash',
  'git fetch; gh pr merge 3 -R mooship/counterfoil --auto --squash',
])('merges only the exact commit that was checked: %j', (command) => {
  expect(commandProblem(command)).toContain('--match-head-commit and the full commit hash');
});

test('merges only through the command that checks the commit', () => {
  expect(commandProblem('gh api -X PUT repos/mooship/counterfoil/pulls/3/merge')).toContain(
    '--match-head-commit',
  );
});

test('long chains of wrappers are read in one pass', () => {
  const command = `env ${'time '.repeat(5000)} gh issue list -R other/project`;

  expect(commandProblem(command)).toContain('other/project');
});

function runHook(command: string) {
  return spawnSync('node', ['.claude/hooks/check-command.ts'], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
}

test('the hook blocks with exit code 2 and says why', () => {
  const result = runHook('gh issue list -R other/project');

  expect(result.status).toBe(2);
  expect(result.stderr).toContain('other/project');
});

test('the hook lets other commands run', () => {
  expect(runHook('pnpm check').status).toBe(0);
});

test('AGENTS.md stays under 150 lines, and CLAUDE.md only imports it', () => {
  expect(readFileSync('AGENTS.md', 'utf8').split('\n').length).toBeLessThan(150);
  expect(readFileSync('CLAUDE.md', 'utf8').trim()).toBe('@AGENTS.md');
});
