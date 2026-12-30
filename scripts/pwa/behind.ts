import {
  cpSync,
  globSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import { securityHeaders } from '#api/security-headers.ts';
import { type BuiltServer, type ServeOptions, serve } from '../built-worker.ts';
import { listenOnLoopback } from './loopback.ts';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};

/**
 * The files of a build that follows this one: every built file under another name, and those of
 * this one gone, as after a deployment.
 */
export function nextBuild(assetsDir: string): string {
  const next = mkdtempSync(join(tmpdir(), 'next-build-'));
  cpSync(assetsDir, next, { recursive: true });
  const built = globSync(`${next}/assets/*`).map((file) => basename(file));
  for (const file of globSync(`${next}/**/*.{html,js,css}`)) {
    let text = readFileSync(file, 'utf8');
    for (const name of built) text = text.replaceAll(name, `next-${name}`);
    writeFileSync(file, text.replace("const VERSION = '", "const VERSION = 'next-"));
  }
  for (const name of built)
    renameSync(join(next, 'assets', name), join(next, 'assets', `next-${name}`));
  return next;
}

/**
 * The built Worker behind a real address on this computer, where a browser lets a page have a
 * service worker. A test can then deploy the build that follows.
 */
export async function serveOnThisComputer(
  worker: BuildOutputWorker,
  values: Record<string, string>,
  /** Any that is free, unless one is wanted. */
  port = 0,
  options: ServeOptions = {},
) {
  let server: BuiltServer | undefined;
  let deployed: string | undefined;

  const answering = new Set<Promise<unknown>>();
  /** What the server got wrong, which `close` throws, as a browser says little of it. */
  const failures: string[] = [];
  async function answerTo(request: IncomingMessage, reply: ServerResponse) {
    const path = request.url ?? '/';
    const { pathname } = new URL(path, 'http://localhost');
    const isFile = pathname === '/' || pathname === '/sw.js' || pathname.startsWith('/assets/');
    if (deployed && isFile) {
      const files = new Set(
        globSync(`${deployed}/**/*.*`).map((file) => relative(deployed ?? '', file)),
      );
      const asked = pathname.slice(1);
      // What is not there is answered with the page, as static assets do for a single page app.
      const file = files.has(asked) ? asked : 'index.html';
      reply.writeHead(200, {
        ...securityHeaders,
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'public, max-age=0, must-revalidate',
      });
      return reply.end(readFileSync(join(deployed, file)));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { host: _, connection: __, ...headers } = request.headers;
    const response = await server?.fetch(path, {
      method: request.method ?? 'GET',
      headers: headers as Record<string, string>,
      ...(chunks.length > 0 && { body: Buffer.concat(chunks) }),
      redirect: 'manual',
    });
    if (!response) return reply.writeHead(503).end();
    if (response.status >= 500) failures.push(`${response.status} ${request.method} ${pathname}`);
    const answer = [...response.headers].filter(
      ([name]) =>
        !['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie'].includes(name),
    );
    const cookies = response.headers.getSetCookie();
    reply.writeHead(response.status, {
      ...Object.fromEntries(answer),
      ...(cookies.length > 0 && { 'set-cookie': cookies }),
    });
    return reply.end(Buffer.from(await response.arrayBuffer()));
  }
  const front = await listenOnLoopback((request, reply) => {
    const answered = answerTo(request, reply).catch((error: unknown) => {
      // A request that the browser gave up, as on leaving a page, is no failure of the server.
      if (!request.socket.destroyed) failures.push(String(error));
      reply.destroy();
    });
    answering.add(answered);
    answered.finally(() => answering.delete(answered));
  }, port);
  const origin = `http://localhost:${front.port}`;
  server = await serve(worker, { ...values, PUBLIC_ORIGIN: origin }, options);

  return {
    origin,
    database: server.database,
    /** Deploys the build in `next`, which is removed with the server, or one made up from this. */
    deployNext(next = nextBuild(deployed ?? worker.assetsDir ?? '')) {
      if (deployed) rmSync(deployed, { recursive: true });
      deployed = next;
    },
    async close() {
      for (const listening of front.servers) {
        listening.closeAllConnections();
        listening.close();
      }
      // What is still being asked for is answered before what answers it goes.
      await Promise.all(answering);
      await server?.close();
      if (deployed) rmSync(deployed, { recursive: true });
      if (failures.length > 0) throw new Error(`The server failed: ${failures.join('; ')}`);
    },
  };
}
