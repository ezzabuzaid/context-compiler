import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';

import { serve } from '@hono/node-server';
import { TcpEndpoint } from '@zukhruf/net';
import { HttpServer } from '@zukhruf/net/http';

import { SQLiteDestination } from '@eltjs/elt-sqlite';

import type { Source } from '../sources.ts';

// The app keeps its files under XDG_DATA_HOME, read once at import, so the
// tests of this file share one folder, which reader.test.ts gives this
// process.
if (process.env.XDG_DATA_HOME === undefined)
  throw new Error(
    'Run these tests through reader.test.ts, which gives them their own XDG_DATA_HOME.',
  );
const { default: app } = await import('../app.ts');
const { default: directory } = await import('../directory.ts');
const { default: pipeline } = await import('../pipeline.ts');
const { Reading } = await import('../reading.ts');

// A web site: each path answers its page, every other path 404, and there is
// no robots.txt.
function site(
  pages: Record<string, { type: string; body: (origin: string) => string }>,
) {
  return new HttpServer((request, response) => {
    const page = pages[request.url ?? ''];
    const { host } = request.headers;
    if (page === undefined || host === undefined) response.writeHead(404).end();
    else
      response
        .writeHead(200, { 'content-type': page.type })
        .end(page.body(`http://${host}`));
  }).serve(new TcpEndpoint());
}

// The port of a server that listens on TCP.
function listening(address: string | AddressInfo | null) {
  if (address === null || typeof address === 'string')
    throw new TypeError(
      `The server listens on no TCP port: ${String(address)}`,
    );
  return address;
}

// The app's server, as main.ts serves it, over a reading of no sources but
// the sites a test adds.
async function serveApp() {
  const reading = new Reading([]);
  const server = serve({
    fetch: app(reading).fetch,
    port: 0,
    hostname: '127.0.0.1',
  });
  await once(server, 'listening');
  const { port } = listening(server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    [Symbol.asyncDispose]: async () => {
      server.close();
      await once(server, 'close');
      await reading[Symbol.asyncDispose]();
    },
  };
}

const page = async (url: string) => (await fetch(url)).text();

await test('a form the app cannot accept answers with a page that names the problem, not JSON', async () => {
  await using reader = await serveApp();

  const response = await fetch(`${reader.origin}/interests`, {
    method: 'POST',
    body: new URLSearchParams({ name: ' ', sentence: '' }),
    redirect: 'manual',
  });
  const body = await response.text();

  assert.equal(response.status, 400);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  assert.match(body, /What is going on/);
  assert.match(body, /Name is empty\./);
  assert.doesNotMatch(body, /"code"/);
});

async function addSite(origin: string, url: string, kind: 'lab' | 'outlet') {
  return fetch(`${origin}/sources`, {
    method: 'POST',
    body: new URLSearchParams({ url, kind }),
    redirect: 'manual',
  });
}

await test('an address that answers 404 is not added, and Sources says so', async () => {
  await using gone = await site({});
  await using reader = await serveApp();

  const answer = await addSite(reader.origin, `${gone.origin}/blog`, 'lab');
  const body = await answer.text();
  const sources = await page(`${reader.origin}/sources`);

  assert.equal(answer.status, 422);
  assert.match(
    body,
    new RegExp(`${RegExp.escape(`${gone.origin}/blog`)} answered 404\\.`),
  );
  assert.doesNotMatch(sources, new RegExp(RegExp.escape(gone.origin)));
});

await test('a run records which tables the reports are made from, and a source that changes makes another record', async () => {
  await using blog = await site({
    '/blog': {
      type: 'text/html',
      body: () => '<title>Blog</title><p>No posts yet.</p>',
    },
  });
  const source = {
    name: 'Lab',
    kind: 'lab',
    site: `${blog.origin}/blog`,
    feed: null,
    posts: `${blog.origin}/blog/*`,
  } satisfies Source;
  const store = new SQLiteDestination({
    path: join(directory, 'app.sqlite'),
  }).lineage();
  const recordedAfterRun = async (sources: readonly Source[]) => {
    await pipeline({ sources }).run();
    const rows = await store.read();
    return rows.find(({ dataset }) => dataset === 'report');
  };

  const first = await recordedAfterRun([source]);
  const same = await recordedAfterRun([source]);
  const outlet = await recordedAfterRun([{ ...source, kind: 'outlet' }]);

  assert.deepEqual(first?.reads, ['blogs_articles']);
  assert.equal(typeof first.fingerprint, 'string');
  assert.deepEqual(same, first);
  assert.deepEqual(outlet?.reads, ['blogs_articles']);
  assert.equal(typeof outlet.fingerprint, 'string');
  assert.notEqual(outlet.fingerprint, first.fingerprint);
});
