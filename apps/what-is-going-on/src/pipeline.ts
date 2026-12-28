import { join } from 'node:path';

import { SemaphoreSlim } from '@zukhruf/async';
import { open } from '@zukhruf/sqlite-open';

import { Connection, Copy, Pipeline } from '@eltjs/elt';
import {
  SQLiteDestination,
  SQLiteSyncHistory,
  warehouse,
} from '@eltjs/elt-sqlite';
import {
  AdaptiveRevisit,
  CompositeRevisit,
  FixedRevisit,
  LinkReader,
  type Reader,
  hour,
} from '@eltjs/sdk-web-crawler';
import { ArticleExtractor } from '@eltjs/source-web-pages/article-extractor';
import { WebSource } from '@eltjs/source-web-pages/web-source';
import { WebStream } from '@eltjs/source-web-pages/web-stream';

import directory from './directory.ts';
import { NewestFeedItems } from './newest-feed-items.ts';
import { Reports } from './reports.ts';
import settings from './settings.ts';
import type { Source } from './sources.ts';

// The crawler's name, which robots.txt groups match (RFC 9309).
export const userAgent =
  'WhatIsGoingOn/0.1 (+https://github.com/ezzabuzaid/what-is-going-on)';

const destination = new SQLiteDestination({
  path: join(directory, 'articles.sqlite'),
});
// The destination only checks the objects of elt's warehouse declaration in
// its file, checkpoint tables included; the app applies it before the first
// load (#6879). The sync history and the checkpoints are progress, so a
// changed declaration keeps the rows.
// The app's own file, which Reports writes, has the declaration too: elt
// records there what Reports is made from, and refuses a refresh without it.
const reports = new SQLiteDestination({ path: join(directory, 'app.sqlite') });
for (const { path } of [destination, reports]) {
  using database = open(path, { timeout: 30_000 });
  warehouse.apply(database, { rows: 'keep' });
}
// One server runs the passes, so a pass left running belongs to a server
// that stopped.
const history = new SQLiteSyncHistory({ soleWriter: true });

// A source with a feed is read through its newest feed items. A source
// without one is read through the posts its blog page links to: links that
// match the source's posts pattern, one hop, so a first crawl reads what the page
// shows and never the site's sitemaps or archive. Starting pages are read
// again every hour; posts when they change, as AdaptiveRevisit learns.
function connection(
  name: 'feeds' | 'blogs',
  inputs: readonly string[],
  readers: readonly Reader<unknown, unknown>[],
  include: readonly [URLPattern, ...URLPattern[]] | undefined,
) {
  const source = new WebSource({
    streams: [
      {
        stream: new WebStream({
          name: `${name}_articles`,
          primaryKey: ['articleUrl'],
          readers,
          revisit: new CompositeRevisit(
            inputs.map((input) => [
              new URLPattern(input),
              new FixedRevisit({ every: hour }),
            ]),
            new AdaptiveRevisit(),
          ),
          include,
          extractor: new ArticleExtractor(),
        }),
        inputs,
      },
    ],
    userAgent,
    cachePath: join(directory, 'web-http.sqlite'),
  });
  return new Connection({
    name,
    source,
    destination,
    steps: [
      new Copy(
        { name: `${name}_articles` },
        destination.table(`${name}_articles`),
        {
          id: `${name}:articles`,
          syncMode: 'incremental',
          destinationSyncMode: 'append_dedup',
        },
      ),
    ],
  });
}

// Built from the sources the user added as they are now, as well as the
// given ones, because a WebStream takes its include patterns and its revisit
// policy when it is made.
export default function pipeline(options: { sources: readonly Source[] }) {
  // One input is read once, under the first source that names it.
  const sources = [
    ...Map.groupBy(
      [...options.sources, ...settings.sites()],
      ({ site, feed }) => feed ?? site,
    ).values(),
  ].flatMap(([first]) => first ?? []);
  const feeds = sources.flatMap(({ feed }) => feed ?? []);
  const blogs = sources.filter(({ feed }) => feed === null);
  const [posts, ...morePosts] = blogs.map(({ posts }) => new URLPattern(posts));
  const connections = [
    ...(feeds.length === 0
      ? []
      : [connection('feeds', feeds, [new NewestFeedItems()], undefined)]),
    ...(posts === undefined
      ? []
      : [
          connection(
            'blogs',
            blogs.map(({ site }) => site),
            [new LinkReader({ maxDepth: 0, maxPages: 0 })],
            [posts, ...morePosts],
          ),
        ]),
  ];
  return new Pipeline({
    clock: globalThis,
    // One permit for each connection, so their passes run side by side.
    admission: new SemaphoreSlim(2),
    history,
    connections,
    derived: [
      new Reports({
        into: reports,
        from: connections.flatMap(({ steps }) => steps.map(({ to }) => to)),
        sources,
      }),
    ],
  });
}
