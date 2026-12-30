import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { listenOnLoopback } from './loopback.ts';

const portOf = (server: Server) => (server.address() as AddressInfo).port;

function closeAfter(...servers: Server[]) {
  onTestFinished(() => {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  });
}

test('answers on both addresses of localhost, at one port', async () => {
  const { port, servers } = await listenOnLoopback((_request, reply) => reply.end('here'), 0);
  closeAfter(...servers);

  for (const host of ['127.0.0.1', '[::1]']) {
    const answer = await fetch(`http://${host}:${port}/`);
    expect(await answer.text()).toBe('here');
  }
});

test.for(['127.0.0.1', '::1'])(
  'refuses a port that another program holds on %s, where a browser could reach it instead',
  async (host) => {
    const other = createServer();
    closeAfter(other);
    other.listen(0, host);
    await once(other, 'listening');

    await expect(listenOnLoopback(() => {}, portOf(other))).rejects.toThrow('EADDRINUSE');
  },
);
