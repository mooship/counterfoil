import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const ATTEMPTS = 10;

async function listenOn(host: string, port: number, handle: RequestListener): Promise<Server> {
  const server = createServer(handle);
  server.listen(port, host);
  await once(server, 'listening');
  return server;
}

/**
 * Listens on both addresses of `localhost`, at one port. A browser may ask either, and a port that
 * is taken on one alone can be another program's on the other, which would then answer it. With
 * `port` 0, one that is free on both is found.
 */
export async function listenOnLoopback(handle: RequestListener, port: number) {
  for (let attempt = 1; ; attempt += 1) {
    const first = await listenOn('127.0.0.1', port, handle);
    const taken = (first.address() as AddressInfo).port;
    try {
      return { port: taken, servers: [first, await listenOn('::1', taken, handle)] };
    } catch (error) {
      first.close();
      // Only a port that was ours to choose can be chosen again.
      if (port !== 0 || attempt === ATTEMPTS) throw error;
    }
  }
}
