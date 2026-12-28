import type { DatabaseSync } from 'node:sqlite';

import { SqliteDatabase } from '@zukhruf/database/sqlite';
import { Collection } from '@zukhruf/embeddings';
import { EventDetector, design3152b } from '@zukhruf/event-detection';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';
import { UnavailableError, open } from '@zukhruf/sqlite-open';
import { transaction } from '@zukhruf/sqlite-transaction';
import { z } from 'zod';

import {
  type ConnectionCopy,
  DerivedDataset,
  type PipelineClock,
  type Reads,
} from '@eltjs/elt';
import {
  SQLiteDestination,
  type SQLiteTable,
  recordSkipped,
  sqliteFailureType,
} from '@eltjs/elt-sqlite';

import { articleText, score } from './decisions.ts';
import model from './embedding-model.ts';
import settings from './settings.ts';
import type { Source } from './sources.ts';

// Rebuilt from the crawled articles on any run, so a changed declaration
// replaces the rows.
const declaration = new SqliteDeclaration(
  [
    `CREATE TABLE report (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      lead TEXT NOT NULL,
      source TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('lab', 'outlet')),
      publisher TEXT NOT NULL,
      -- When the report was published, declared by its page or given by its
      -- feed; null when neither gives a date.
      published_at INTEGER,
      -- When the app first stored the report.
      stored_at INTEGER NOT NULL,
      event INTEGER
    ) STRICT`,
    `CREATE TABLE source (
      site TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('lab', 'outlet')),
      feed TEXT
    ) STRICT`,
  ],
  { name: '@workspace/what-is-going-on/reports' },
);

const articleSchema = z.object({
  inputUrl: z.string(),
  articleUrl: z.string(),
  title: z.string(),
  publishedTime: z.string().nullable(),
  published: z.string().nullable(),
  inferredPublished: z.string().nullable(),
  textContent: z.string(),
});

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

// The first sentences of a report, which the decision model reads with its
// title.
function lead(text: string) {
  return [...sentences.segment(text.trim())]
    .slice(0, 3)
    .map(({ segment }) => segment.trim())
    .join(' ');
}

// The reports of the crawled articles, each in the event of
// @zukhruf/event-detection that it reports. Clustering again moves older
// reports between events, so each refresh writes every report's event again.
export class Reports extends DerivedDataset<SQLiteTable> {
  readonly name = 'reports';
  readonly relations: readonly string[] = ['report', 'source'];
  // The app's own SQLite file, which also keeps the detector's tables.
  readonly into: SQLiteDestination;
  // The tables of the crawled articles, each of which a copy loads.
  readonly #from: readonly SQLiteTable[];
  readonly #sources: readonly Source[];

  constructor(options: {
    into: SQLiteDestination;
    from: readonly SQLiteTable[];
    sources: readonly Source[];
  }) {
    super();
    this.into = options.into;
    this.#from = options.from;
    this.#sources = options.sources;
  }

  // Only the tables that the copies load, which no derived dataset makes.
  async reads(): Promise<Reads<SQLiteTable>> {
    return {
      kind: 'known',
      datasets: [],
      names: this.#from.map(({ name }) => name),
    };
  }

  // The interests are not in it: their scores go to decisions.sqlite, not to a
  // relation of Reports.
  async definition(): Promise<string> {
    return JSON.stringify([
      // The code of this file and of the detector. Raise it when either gives
      // other rows for the same articles.
      1,
      declaration.statements,
      // Of two tables that have an article from sources of one kind, the first
      // gives the report.
      this.#from.map(({ name }) => name),
      this.#sources.map(({ site, name, kind, feed }) => [
        site,
        name,
        kind,
        feed,
      ]),
      model.modelId,
      design3152b,
    ]);
  }

  // The pipeline skips only a dataset that reads another one, so it never skips
  // Reports as reads answers now. elt knows a dataset by its first relation.
  async skip({
    by,
    clock,
  }: {
    readonly by: string;
    readonly clock: PipelineClock;
  }) {
    await recordSkipped(this.into, {
      dataset: 'report',
      kind: 'computed',
      by,
      clock,
    });
  }

  // Reports writes its own SQLite file, so its errors are SQLite's: a busy
  // file past the 30 s timeout heals, a model or embedding bug does not.
  override failureType(error: unknown) {
    return sqliteFailureType(error);
  }

  async refresh({
    copies,
    signal,
  }: {
    readonly copies: readonly ConnectionCopy<SQLiteTable>[];
    readonly signal?: AbortSignal;
  }) {
    const sources = new Map(
      this.#sources.flatMap((source) =>
        [source.site, source.feed ?? source.site].map((input) => [
          input,
          source,
        ]),
      ),
    );
    using database = open(this.into.path, { timeout: 30_000 });
    declaration.apply(database, { rows: 'replace' });
    const upsert = database.prepare(
      `INSERT INTO report (id, url, title, lead, source, kind, publisher, published_at, stored_at)
      VALUES (:id, :url, :title, :lead, :source, :kind, :publisher, :published, :now)
      ON CONFLICT (id) DO UPDATE SET
        url = excluded.url, title = excluded.title, lead = excluded.lead,
        source = excluded.source, kind = excluded.kind, publisher = excluded.publisher,
        published_at = excluded.published_at
      RETURNING coalesce(published_at, stored_at) AS at`,
    );
    const addSource = database.prepare(
      'INSERT OR IGNORE INTO source (site, name, kind, feed) VALUES (?, ?, ?, ?)',
    );
    const now = Date.now();
    const reports = transaction(
      database,
      () => {
        database.exec('DELETE FROM source');
        for (const source of this.#sources)
          addSource.run(source.site, source.name, source.kind, source.feed);
        const reports = new Map<
          string,
          { title: string; body: string; publisher: string; publishedAt: Date }
        >();
        const rows = articles(
          this.#from.flatMap((table) =>
            copies.filter(({ copy }) => copy.to === table),
          ),
        )
          .flatMap((row) => {
            const source = sources.get(row.inputUrl);
            return source === undefined ? [] : [{ row, source }];
          })
          // One article reached from a lab's input and an outlet's is the lab's report.
          .toSorted(
            (a, b) =>
              Number(a.source.kind === 'outlet') -
              Number(b.source.kind === 'outlet'),
          );
        for (const { row, source } of rows) {
          if (reports.has(row.articleUrl)) continue;
          // The page's declared date first, then the date its feed gave,
          // then the date the page shows as text near its title.
          const published = [
            row.publishedTime,
            row.published,
            row.inferredPublished,
          ]
            .map((value) => Date.parse(value ?? ''))
            // A date in the future is wrong, as htmldate's max_date rule holds.
            .find((time) => !Number.isNaN(time) && time <= now);
          const publisher = new URL(row.articleUrl).host;
          const stored = upsert.get({
            id: row.articleUrl,
            url: row.articleUrl,
            title: row.title,
            lead: lead(row.textContent),
            source: source.name,
            kind: source.kind,
            publisher,
            published: published ?? null,
            now,
          });
          reports.set(row.articleUrl, {
            title: row.title,
            body: row.textContent,
            publisher,
            // The grouping needs a day; an undated report takes the day the app
            // first stored it.
            publishedAt: new Date(z.number().parse(stored?.at)),
          });
        }
        return reports;
      },
      { mode: 'immediate' },
    );

    const sqlite = new SqliteDatabase(database);
    const detector = new EventDetector(sqlite, {
      vectors: new Collection(sqlite, { model }),
      design: design3152b,
    });
    // The detector skips the reports it has already.
    await detector.add([...reports].map(([id, report]) => ({ id, ...report })));
    const setEvent = database.prepare(
      'UPDATE report SET event = ? WHERE id = ?',
    );
    transaction(
      database,
      () => {
        for (const event of detector.events({ since: new Date(0) }))
          for (const member of event.members) setEvent.run(event.id, member);
      },
      { mode: 'immediate' },
    );
    // The decision model answers for every interest when reports arrive, so
    // a page reads the stored answers (#3430). An interest it did not answer
    // for is asked again when a page misses.
    const stream = new Map(
      [...reports].map(([id, { title, body, publishedAt }]) => [
        id,
        { publishedAt, text: articleText({ title, lead: lead(body) }) },
      ]),
    );
    // A run without a signal has no stop.
    const stop = signal ?? new AbortController().signal;
    // Together, so their questions about one article go as one call.
    await Promise.all(
      settings
        .interests()
        .map((interest) => score(interest, stream, { signal: stop })),
    );
  }
}

// The article pages that the copies loaded; list pages and pages without a
// title are not reports.
function articles(copies: readonly ConnectionCopy<SQLiteTable>[]) {
  return copies.flatMap(
    ({
      connection: { destination },
      copy: {
        to: { name },
      },
    }) => {
      if (!(destination instanceof SQLiteDestination)) return [];
      using database = destinationReader(destination.path);
      if (database === undefined) return [];
      if (
        database
          .prepare('SELECT 1 FROM sqlite_schema WHERE name = ?')
          .get(name) === undefined
      )
        return [];
      return database
        .prepare(
          `SELECT inputUrl, articleUrl, title, publishedTime, published, inferredPublished, textContent FROM "${name}"
          WHERE NOT list AND title IS NOT NULL`,
        )
        .all()
        .map((row) => articleSchema.parse(row));
    },
  );
}

// A reader of a destination's file, which appears with its first pass's first
// record: undefined before it.
function destinationReader(path: string): DatabaseSync | undefined {
  try {
    return open(path, { readOnly: true, timeout: 30_000 });
  } catch (error) {
    if (error instanceof UnavailableError) return undefined;
    throw error;
  }
}
