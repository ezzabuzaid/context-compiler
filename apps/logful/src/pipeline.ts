import { join } from 'node:path';

import { SemaphoreSlim } from '@zukhruf/async';
import { open } from '@zukhruf/sqlite-open';

import { Connection, Copy, Pipeline } from '@eltjs/elt';
import {
  SQLiteDestination,
  SQLiteSyncHistory,
  warehouse,
} from '@eltjs/elt-sqlite';
import { ListingReader, PaginationReader } from '@eltjs/sdk-web-crawler';
import { ArticleExtractor } from '@eltjs/source-web-pages/article-extractor';
import { WebSource } from '@eltjs/source-web-pages/web-source';
import { WebStream } from '@eltjs/source-web-pages/web-stream';
import { dataFolder } from '@workspace/data-folder';

const directory = await dataFolder('logful', process.env);

// The news of anthropic.com: the /news list and the sitemap that its
// robots.txt names, which lists every post.
const source = new WebSource({
  streams: [
    {
      stream: new WebStream({
        name: 'news',
        primaryKey: ['articleUrl'],
        readers: [new ListingReader(), new PaginationReader()],
        include: [new URLPattern('https://www.anthropic.com/news/*')],
        extractor: new ArticleExtractor(),
      }),
      inputs: ['https://www.anthropic.com/news'],
    },
  ],
  // The crawler's name, which robots.txt groups match (RFC 9309).
  userAgent: 'Logful/0.1 (+https://github.com/ezzabuzaid/context-compiler)',
  cachePath: join(directory, 'web-http.sqlite'),
});
const destination = new SQLiteDestination({
  path: join(directory, 'news.sqlite'),
});
// The destination only checks the objects of elt's warehouse declaration in
// its file, checkpoint tables included; the app applies it before the first
// load (#6879). The sync history and the checkpoints are progress, so a
// changed declaration keeps the rows.
{
  using database = open(destination.path, { timeout: 30_000 });
  warehouse.apply(database, { rows: 'keep' });
}

export default new Pipeline({
  clock: globalThis,
  // One permit: this pipeline has one connection.
  admission: new SemaphoreSlim(1),
  history: new SQLiteSyncHistory({ soleWriter: true }),
  connections: [
    new Connection({
      name: 'anthropic',
      source,
      destination,
      steps: [
        new Copy(
          (await source.discover()).get('news'),
          destination.table('news'),
          {
            id: 'anthropic:news',
            syncMode: 'incremental',
            destinationSyncMode: 'append_dedup',
          },
        ),
      ],
    }),
  ],
});
