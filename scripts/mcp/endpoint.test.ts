import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { CallingApp } from '#application/ports/connected-apps.ts';
import { scopeSchema } from '#domain/access.ts';
import { createMcp } from '#mcp/answer.ts';
import { tools } from '#mcp/tools.ts';
import { callMcp, connectClient, generations, registeredApp, tokensIn } from '../connect/app.ts';
import type { Authenticator } from '../sign-in/authenticator.ts';
import {
  createInstance,
  type Instance,
  newDevice,
  openDatabase,
  seedPasskey,
} from '../sign-in/instance.ts';
import { misfits, type Schema } from './fits-older.ts';

let database: Awaited<ReturnType<typeof openDatabase>>;
let instance: Instance;
let owner: Authenticator;
let cookie: string;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await database.empty();
  instance = createInstance(database.d1);
  owner = newDevice();
  ({ cookie } = await seedPasskey(database.d1, owner, { name: 'Phone', now: Date.now() }));
});

const connect = async () => (await registeredApp(instance)).connect(cookie, owner, 'read');

test('the list of tools is what was agreed, for both generations', async () => {
  const { access_token } = await connect();
  const [older, newer] = await Promise.all(
    generations.map(async (generation) => {
      const client = await connectClient(instance, access_token, generation);
      return { instructions: client.getInstructions(), ...(await client.listTools()) };
    }),
  );

  expect(newer?.tools).toEqual(older?.tools);
  expect(newer?.instructions).toBe(older?.instructions);
  // A change here changes what every assistant reads, so it must be meant.
  expect({ instructions: older?.instructions, tools: older?.tools }).toMatchSnapshot();
});

test('an assistant that connected to 1.0.0 can still read every answer', async () => {
  const client = await connectClient(instance, (await connect()).access_token, generations[0]);
  const { tools } = await client.listTools();
  // One line for each tool, as 1.0.0 published it. Never edited: a change that does not fit it
  // needs a new field or tool, or a new major version (docs/mcp.md).
  const older = readFileSync('scripts/mcp/published/1.0.0.jsonl', 'utf8').trim().split('\n');

  const found = older.flatMap((line) => {
    const { name, outputSchema } = JSON.parse(line) as { name: string; outputSchema: Schema };
    const now = tools.find((tool) => tool.name === name);
    return now ? misfits(now.outputSchema as Schema, outputSchema, name) : [`${name}: is gone`];
  });

  expect(older).toHaveLength(17);
  expect(found).toEqual([]);
});

/** Calls a tool as an app with these scopes, in a library that breaks if anything reads it. */
async function callWith(scopes: CallingApp['scopes'], name: string) {
  const noted: string[] = [];
  const answer = createMcp({} as Parameters<typeof createMcp>[0]);
  const response = await answer(
    new Request('https://stubs.example/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }),
    }),
    { clientId: 'app', clientName: 'App', begunAt: new Date(0), scopes },
    (code) => noted.push(code),
  );
  return { text: await response.text(), noted };
}

test.each(tools.map((tool) => [tool.name, tool] as const))(
  '%s does nothing without its scope, and says honestly what it does',
  async (name, { scope, config }) => {
    const others = scopeSchema.options.filter((each) => each !== scope);

    for (const scopes of [[], others]) {
      const { text, noted } = await callWith(scopes, name);
      expect(text).toContain('scope_needed: ');
      expect(noted).toEqual(['scope_needed']);
    }
    // With it, the tool gets as far as the library or its own fields.
    expect((await callWith([scope], name)).noted).not.toContain('scope_needed');

    expect(config.annotations.readOnlyHint).toBe(scope === 'library:read');
    if (config.annotations.readOnlyHint) expect(config.annotations.destructiveHint).toBe(false);
  },
);

/** Whether each object in a JSON Schema refuses fields that it does not name. */
function refusesUnknownFields(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return true;
  const isOpen = 'properties' in schema && Reflect.get(schema, 'additionalProperties') !== false;
  return !isOpen && Object.values(schema).every(refusesUnknownFields);
}

test.each(tools.map((tool) => [tool.name, tool] as const))(
  '%s takes no field that it does not name, at any depth',
  (_name, { config }) => {
    expect(
      refusesUnknownFields(
        config.inputSchema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }),
      ),
    ).toBe(true);
  },
);

test.each(tools.map(({ name, scope }) => [name, scope] as const))(
  'a token without the scope reaches the server but not %s',
  async (name, scope) => {
    const other = scopeSchema.options.filter((each) => each !== scope).join(' ');
    const app = await registeredApp(instance);
    const { refresh_token } = await app.connect(cookie, owner, 'write');
    const { access_token } = await tokensIn(await app.refresh(refresh_token, { scope: other }));
    const client = await connectClient(instance, access_token, '2026-07-28');

    const result = await client.callTool({ name, arguments: {} });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('scope_needed: ');
    expect(instance.logs.at(-1)).toMatchObject({ route: '/mcp', errorCode: 'scope_needed' });
  },
);

test.each(generations)('whoever has no good token cannot connect with %s', async (generation) => {
  const { access_token } = await connect();
  const client = await connectClient(instance, access_token, generation);
  const { connectedApps } = (await (
    await instance.send('GET', '/api/connected-apps', { cookie })
  ).json()) as { connectedApps: { id: string }[] };
  await instance.send('DELETE', `/api/connected-apps/${connectedApps[0]?.id}`, { cookie });

  await expect(client.callTool({ name: 'search_library', arguments: {} })).rejects.toThrow();
  expect(instance.logs.at(-1)).toMatchObject({ route: '/mcp', status: 401 });
  await expect(connectClient(instance, access_token, generation)).rejects.toThrow();
  await expect(connectClient(instance, 'made:up:token', generation)).rejects.toThrow();
});

/** Asks the MCP server itself, with nothing around it. */
async function answer(body: string, ports: object = {}) {
  const noted: string[] = [];
  const response = await createMcp(ports as Parameters<typeof createMcp>[0])(
    new Request('https://stubs.example/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body,
    }),
    { clientId: 'app', clientName: 'App', begunAt: new Date(0), scopes: ['library:read'] },
    (code) => noted.push(code),
  );
  // As it stands once the answer is ready, which is when the log line is written.
  return { status: response.status, noted: [...noted], text: await response.text() };
}

/** What a search needs, which is the stubs and the day where the owner is. */
const searching = (listStubs: () => Promise<unknown>) => ({
  library: { listStubs },
  preferences: { read: async () => ({ timeZone: null }) },
  configuredTimeZone: 'UTC',
  now: () => new Date('2026-12-24T12:00:00Z'),
});

test('what a slow tool ran into is noted before the answer is given', async () => {
  const listStubs = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    throw new Error('private details');
  };

  const asked = call('tools/call', { name: 'search_library' });
  const { noted, text } = await answer(asked, searching(listStubs));

  expect(noted).toEqual(['internal']);
  expect(text).not.toContain('private');
});

test('a failure inside the SDK is noted, before a tool is reached and after', async () => {
  const [tool] = tools;
  if (!tool) throw new Error('There is no tool');
  const broken = () => {
    throw new Error('broken');
  };

  const register = vi.spyOn(McpServer.prototype, 'registerTool').mockImplementation(broken);
  expect(await answer(call('ping'))).toMatchObject({ status: 500, noted: ['internal'] });
  register.mockRestore();

  vi.spyOn(tool.config.inputSchema['~standard'].jsonSchema, 'input').mockImplementation(broken);
  expect(await answer(call('tools/list'))).toMatchObject({ noted: ['internal'] });
});

test('an ordinary rejection is not noted as a failure', async () => {
  const words = '"error":{"code":-32603}';
  const listStubs = async () => ({ items: [], next: null });
  for (const body of [
    '{',
    `[${call('ping')}]`,
    call('made/up'),
    call('tools/call', { name: words }),
    call('tools/call', { name: 'search_library', arguments: { text: words } }),
    call('ping'),
  ])
    expect((await answer(body, searching(listStubs))).noted, body).toEqual([]);
});

const call = (method: string, params: object = {}) =>
  JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });

test('no answer is stored, in either form', async () => {
  const { access_token } = await connect();

  for (const body of [call('ping'), 'not JSON']) {
    const response = await callMcp(instance, access_token, {}, body);
    expect(response.headers.get('Cache-Control')).toMatch(/^no-store/);
  }
});

test.each([
  ['a body that is too large', 413, {}, call('ping', { x: 'x'.repeat(101 * 1024) })],
  ['a body that is not JSON', 400, {}, '{'],
  ['another type of body', 415, { 'Content-Type': 'text/plain' }, call('ping')],
  // One request could otherwise run a hundred searches, past every limit of the plan.
  ['several messages at once', 400, {}, `[${call('ping')},${call('ping')}]`],
  ['a protocol of the future', 400, { 'MCP-Protocol-Version': '2099-01-01' }, call('ping')],
])('%s is refused', async (_case, status, headers, body) => {
  const { access_token } = await connect();

  const response = await callMcp(instance, access_token, headers, body);

  expect(response.status).toBe(status);
  expect(response.headers.get('Content-Type')).toContain('application/json');
});

test.each(['GET', 'DELETE', 'PUT', 'PATCH'])('%s is not a way to ask', async (method) => {
  const { access_token } = await connect();

  const response = await instance.request('/mcp', {
    method,
    headers: { Authorization: `Bearer ${access_token}` },
  });

  expect(response.status).toBe(405);
  expect(response.headers.get('Allow')).toBe('POST');
});

test.each(['resources/list', 'logging/setLevel', 'made/up'])(
  'the method %s is not known',
  async (method) => {
    const { access_token } = await connect();

    const response = await callMcp(instance, access_token, {}, call(method, { level: 'debug' }));

    expect(await response.text()).toContain('-32601');
  },
);

test('a tool that does not exist is refused, and so is a call without a name', async () => {
  const { access_token } = await connect();

  for (const params of [{ name: 'delete_library' }, {}]) {
    const response = await callMcp(instance, access_token, {}, call('tools/call', params));
    expect(await response.text()).toMatch(/"code":-32602/);
  }
});

test('a request to be told of changes is closed at once', async () => {
  const { access_token } = await connect();
  const client = await connectClient(instance, access_token, '2026-07-28');

  const subscription = await client.listen({ toolsListChanged: true });

  expect(subscription.honoredFilter).toEqual({});
  expect(await subscription.closed).toBe('graceful');
});
