import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, extname, join } from 'node:path';
import { type TestContext, test } from 'node:test';

import { Latch, SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { waitFor } from '@zukhruf/testing/async';
import { Postgres } from '@zukhruf/testing/postgres';
import { MockTranscriptionModelV4 } from 'ai/test';
import postgres from 'postgres';

import {
  Catalog,
  type CopyConfiguration,
  type DocumentFile,
  DocumentParser,
  EscalatedFailure,
  Gauge,
  Pipeline,
  Source,
  type SourceMessage,
  Stream,
  type Upstream,
} from '@eltjs/elt';
import {
  PostgresSyncHistory,
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { AudioFormat } from '@eltjs/source-apple-macos/audio-format';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import { Connector } from './connector.ts';
import { installSettings } from './testing/settings.ts';

// The warehouses of these tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it at
// start. The key is the declaration's statements, so a change to them builds
// a new template. Each test file that loads into a warehouse keeps its own
// copy, since the packages here export no testing modules.
const warehouses = new Postgres({ environment: process.env }).template({
  key: warehouseDeclaration.statements.join(';\n'),
  build: async ({ connectionString }) => {
    await using sql = postgres(connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await warehouseDeclaration.apply(postgresSession(sql), { rows: 'replace' });
  },
});

// The rows a query gives in the warehouse at url, on a session of its own.
async function query(
  url: string,
  text: string,
): Promise<Record<string, unknown>[]> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return (await sql.unsafe(text)).map((row) =>
    Object.fromEntries(Object.entries(row)),
  );
}

const readers = availableParallelism();

// A source whose upstream is current whenever it is read.
abstract class LiveSource<
  Context extends AsyncDisposable = AsyncDisposable,
> extends Source<Context> {
  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }
}

// Counts the changes that the test reports.
class Changes extends Gauge {
  #count = 0;

  add() {
    this.#count += 1;
  }

  protected async read() {
    return this.#count;
  }
}

// An app that keeps files in a folder: one record per file, its copy stored
// as Connector stores attachments, and deleted once its file is. It reports a
// change each time the test says the folder changed.
class FolderSource extends LiveSource {
  readonly identity = 'folder';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'documents',
      jsonSchema: {
        type: 'object',
        description: 'One record per file in the folder.',
        properties: {
          name: { type: 'string', description: 'The file name in the folder.' },
        },
        required: ['name'],
      },
      primaryKey: ['name'],
      supportedSyncModes: ['incremental'],
      supportsFileTransfer: true,
      sourceDefinedCursor: true,
      emitsDeletes: true,
    }),
  ]);
  readonly #folder: string;
  readonly #changes = new Changes();

  constructor(folder: string) {
    super();
    this.#folder = folder;
  }

  changed() {
    this.#changes.add();
  }

  override coverage() {
    return { description: 'Every file in the folder.', selection: {} };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [{ gauge: this.#changes, streams, interval: 10, timeout: 1000 }];
  }

  // Every file each run, and a deletion for each file gone since the last.
  protected override async *extract(
    { fileReads }: CopyConfiguration,
    state: unknown,
  ): AsyncGenerator<SourceMessage> {
    const names = (await readdir(this.#folder)).sort();
    for (const name of names)
      yield {
        stream: 'documents',
        data: { name },
        ...(fileReads.length === 0 ? {} : { file: join(this.#folder, name) }),
      };
    if (Array.isArray(state))
      for (const name of state)
        if (typeof name === 'string' && !names.includes(name))
          yield { type: 'DELETE', stream: 'documents', key: { name } };
    yield { type: 'STATE', stream: 'documents', state: names };
  }
}

// The host's parser is the one the test last chose, as a host's is the
// transcription choice saved last.
class FolderConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #source: FolderSource;

  constructor(
    host: { documentParser: DocumentParser },
    source: FolderSource,
    warehouse: string,
  ) {
    super(
      {
        warehouse,
        clock: globalThis,
        get documentParser() {
          return host.documentParser;
        },
        home: '',
        env: {},
        eventKitHelper: '',
        admission: new SemaphoreSlim(1),
      },
      { name: 'folder', title: 'Folder', group: 'own', folder: '/nonexistent' },
    );
    this.#source = source;
  }

  protected sources() {
    return [this.#source] as const;
  }
}

// One import as a host keeps it, in directory and the warehouse: the pipeline
// Connector builds from its connection and derived datasets, over a folder in
// upstream.
async function importStore(
  directory: string,
  warehouse: string,
  signal: AbortSignal,
) {
  const upstream = join(directory, 'upstream');
  await mkdir(upstream, { recursive: true });
  const host: { documentParser: DocumentParser } = {
    documentParser: new MacOSDocumentParser(),
  };
  const source = new FolderSource(upstream);
  const connector = new FolderConnector(host, source, warehouse);
  const imported = join(directory, 'import');
  // The pipeline and the wiring it runs on, which the caller disposes once
  // the pipeline ends.
  const pipeline = async (includeAttachments: boolean) => {
    const wiring = await connector.connections(
      imported,
      { connector: connector.name, scope: {}, includeAttachments },
      signal,
    );
    return {
      pipeline: new Pipeline({
        clock: globalThis,
        admission: new SemaphoreSlim(1),
        connections: wiring.connections,
        history: new PostgresSyncHistory({ url: warehouse }),
        derived: wiring.derived,
      }),
      [Symbol.asyncDispose]: () => wiring[Symbol.asyncDispose](),
    };
  };
  const read = (sql: string) => query(warehouse, sql);
  return {
    source,
    put: (name: string, content: string) =>
      writeFile(join(upstream, name), content),
    remove: (name: string) => rm(join(upstream, name)),
    // The pipeline a host watches with, reading text with parser.
    watching: (parser: DocumentParser) => {
      host.documentParser = parser;
      return pipeline(true);
    },
    // One sync as a host runs it: a pass, then the text of what it stored.
    sync: async (parser: DocumentParser, signal?: AbortSignal) => {
      host.documentParser = parser;
      await using wired = await pipeline(true);
      await wired.pipeline.run({ signal });
    },
    // One sync of a selection that leaves the attachments out.
    syncWithoutFiles: async () => {
      await using wired = await pipeline(false);
      await wired.pipeline.run();
    },
    clear: () => connector.clear(signal),
    // The tables of the warehouse that hold text anywhere in a row.
    holding: async (text: string) => {
      const tables = await read(
        `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
         WHERE schemaname IN ('marts', '_warehouse') ORDER BY 1`,
      );
      const found = await Promise.all(
        tables.map(({ name }) =>
          read(
            `SELECT '${String(name)}' AS name FROM ${String(name)} t
             WHERE position('${text}' IN t::text) > 0 LIMIT 1`,
          ),
        ),
      );
      return found.flat().map(({ name }) => name);
    },
    read,
    // What a reader searching attachment text sees, by document; none before
    // the first refresh creates its view.
    texts: async () =>
      (
        await read(
          `SELECT 1 FROM information_schema.views WHERE table_schema = 'marts'
           AND table_name IN ('folder_attachment_text', 'folder_documents')`,
        )
      ).length < 2
        ? []
        : read(
            `SELECT d.name, t.status, t.content, t.error, t.rule
             FROM marts.folder_documents d
             JOIN marts.folder_attachment_text t ON t.ref = d."attachmentRef"
             ORDER BY d.name`,
          ),
  };
}

// The real parser, counting what it is asked to read: whether a sync read a
// file has no other output a test can see.
class CountingParser extends DocumentParser {
  readonly read: string[] = [];
  readonly #parser = new MacOSDocumentParser();

  constructor(identity = new MacOSDocumentParser().identity) {
    super(identity);
  }

  override identityFor(file: DocumentFile) {
    return this.identity === this.#parser.identity
      ? this.#parser.identityFor(file)
      : super.identityFor(file);
  }

  override parse(path: string) {
    this.read.push(path);
    return this.#parser.parse(path);
  }
}

// The real parser, holding each file whose text contains "hold" until
// release(). The real one cannot be made to take long on demand.
class HoldingParser extends DocumentParser {
  inFlight = 0;
  peak = 0;
  readonly #parser = new MacOSDocumentParser();
  readonly #release = new Latch();

  constructor() {
    super(new MacOSDocumentParser().identity);
  }

  override identityFor(file: DocumentFile) {
    return this.#parser.identityFor(file);
  }

  release() {
    this.#release.open();
  }

  override async parse(path: string) {
    this.inFlight += 1;
    this.peak = Math.max(this.peak, this.inFlight);
    try {
      if ((await readFile(path, 'utf8')).includes('hold'))
        await this.#release.wait();
      return await this.#parser.parse(path);
    } finally {
      this.inFlight -= 1;
    }
  }
}

// One page with a line of text in Helvetica: a PDF with a text layer.
function textPdf(text: string): string {
  const content = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return body;
}

test('an unreadable file loads as failed with its error, and the sync still reads every other file', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('invoice.txt', 'Careem invoice 4471');
  await store.put('corrupt.pdf', 'not a pdf');
  await store.put('note.txt', 'Dinner at eight');

  await store.sync(new MacOSDocumentParser());

  const texts = await store.texts();
  assert.deepEqual(
    texts.map(({ name, status, content }) => ({ name, status, content })),
    [
      { name: 'corrupt.pdf', status: 'failed', content: null },
      {
        name: 'invoice.txt',
        status: 'computed',
        content: 'Careem invoice 4471',
      },
      { name: 'note.txt', status: 'computed', content: 'Dinner at eight' },
    ],
  );
  assert.match(String(texts[0]?.error), /Cannot read PDF/);
});

test('a file whose read failed is read again on the next sync', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('invoice.txt', 'Careem invoice 4471');
  // The real parser fails only for reasons a test cannot switch on and off,
  // such as Vision under a sandbox or an osascript timeout.
  const flaky = new (class extends DocumentParser {
    failures = 1;
    readonly #parser = new MacOSDocumentParser();
    override parse(path: string) {
      if (this.failures-- > 0) throw new Error('Vision failed');
      return this.#parser.parse(path);
    }
  })(new MacOSDocumentParser().identity);
  await store.sync(flaky);
  assert.equal((await store.texts())[0]?.status, 'failed');

  await store.sync(flaky);

  assert.deepEqual(
    (await store.texts()).map(({ status, content }) => ({ status, content })),
    [{ status: 'computed', content: 'Careem invoice 4471' }],
  );
});

// The import of a folder as a host watches it: a selection the settings
// keep, over a folder in upstream, read with the parser the test gives.
async function watchedImport(
  directory: string,
  warehouse: string,
  parser: DocumentParser,
) {
  const upstream = join(directory, 'upstream');
  await mkdir(upstream, { recursive: true });
  const source = new FolderSource(upstream);
  const connector = new FolderConnector(
    { documentParser: parser },
    source,
    warehouse,
  );
  installSettings(join(directory, 'Imports'));
  const settings = new Settings(join(directory, 'Imports'));
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: true,
  };
  settings.select([selection], { facts: () => connector });
  return {
    connector,
    settings,
    selection,
    source,
    put: (name: string, content: string) =>
      writeFile(join(upstream, name), content),
    texts: () =>
      query(
        warehouse,
        `SELECT d.name, t.status, t.error
         FROM marts.folder_documents d
         JOIN marts.folder_attachment_text t ON t.ref = d."attachmentRef"
         ORDER BY d.name`,
      ),
  };
}

test('under a watch, a file whose parse escalates a failure ends the watch with that failure, and the connector keeps no connection failure, since its connection did not fail', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  // The real parser escalates only when the store of its OCR pool holds a
  // newer revision, which the CLI's sync watch test drives for real.
  const escalated = new EscalatedFailure(
    new Error('The pool of vision revision 1 is deprecated'),
  );
  const parser = new (class extends DocumentParser {
    override async parse(): Promise<string | null> {
      throw escalated;
    }
  })(new MacOSDocumentParser().identity);
  const watched = await watchedImport(
    directory.path,
    database.connectionString,
    parser,
  );
  using settings = watched.settings;
  await watched.put('invoice.txt', 'Careem invoice 4471');

  await assert.rejects(
    watched.connector.watch(settings, watched.selection, t.signal),
    (error) => error === escalated,
  );

  assert.equal(settings.connectionFailure(watched.selection), undefined);
});

test('under a watch, a file whose parse fails loads as failed with its error, and the watch goes on to read the next file', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const real = new MacOSDocumentParser();
  const parser = new (class extends DocumentParser {
    // The stored copy has a name of its own, so the file is known by its
    // text.
    override async parse(path: string) {
      if ((await readFile(path, 'utf8')).includes('invoice'))
        throw new Error('Vision failed');
      return real.parse(path);
    }
  })(real.identity);
  const watched = await watchedImport(
    directory.path,
    database.connectionString,
    parser,
  );
  using settings = watched.settings;
  await watched.put('invoice.txt', 'Careem invoice 4471');
  const stop = new AbortController();
  const watching = watched.connector.watch(
    settings,
    watched.selection,
    stop.signal,
  );
  try {
    await waitFor(async () => assert.equal((await watched.texts()).length, 1), {
      signal: t.signal,
      interval: 10,
    });

    await watched.put('note.txt', 'Dinner at eight');
    watched.source.changed();

    await waitFor(
      async () =>
        assert.deepEqual(await watched.texts(), [
          { name: 'invoice.txt', status: 'failed', error: 'Vision failed' },
          { name: 'note.txt', status: 'computed', error: null },
        ]),
      { signal: t.signal, interval: 10 },
    );
  } finally {
    stop.abort();
  }
  assert.deepEqual(await watching, { status: 'imported' });
  assert.equal(settings.connectionFailure(watched.selection), undefined);
});

test('under a watch, a stored copy that a commit removes with its document while the copy is read leaves no row and no failure once the refresh after that commit ends', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('invoice.txt', 'hold Careem invoice 4471');
  await store.put('note.txt', 'Dinner at eight');
  const parser = new HoldingParser();
  const stop = new AbortController();
  await using watched = await store.watching(parser);
  const passes = watched.pipeline.watch({ signal: stop.signal });
  const status = `SELECT state, inputs::int AS inputs, computed::int AS computed, failed::int AS failed, pending::int AS pending
    FROM marts.derived_status WHERE dataset = 'marts.folder_attachment_text'`;
  try {
    await passes.next();
    await waitFor(
      () => assert.equal(parser.inFlight, 1, 'the held read to start'),
      { signal: t.signal },
    );
    await store.remove('invoice.txt');
    store.source.changed();
    await passes.next();
    parser.release();

    // The refresh that read invoice.txt counts two inputs; the one after the
    // commit that removed it counts one.
    await waitFor(
      async () =>
        assert.deepEqual(await store.read(status), [
          { state: 'current', inputs: 1, computed: 1, failed: 0, pending: 0 },
        ]),
      { signal: t.signal },
    );

    assert.deepEqual(
      await store.read(
        'SELECT status, content, error FROM marts.folder_attachment_text',
      ),
      [{ status: 'computed', content: 'Dinner at eight', error: null }],
    );
  } finally {
    parser.release();
    stop.abort();
    await passes.return(undefined);
  }
});

test('a file that is slow to read holds only its own place when the device has spare capacity', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('a-slow.txt', 'hold until released');
  for (const name of ['b', 'c', 'd', 'e', 'f', 'g'])
    await store.put(`${name}.txt`, `text of ${name}`);
  const parser = new HoldingParser();

  const sync = store.sync(parser);
  try {
    await waitFor(() => assert.ok(parser.inFlight > 0, 'the reads to start'), {
      signal: t.signal,
    });
    await waitFor(
      async () =>
        assert.equal(
          (await store.texts()).filter(({ name }) => name !== 'a-slow.txt')
            .length,
          6,
          'every file but the held one is read',
        ),
      { signal: t.signal, interval: 50 },
    );
    assert.ok(parser.peak > 1);
    assert.ok(parser.peak <= readers);
  } finally {
    parser.release();
    await sync;
  }
  assert.deepEqual(
    (await store.texts()).map(({ name, status }) => [name, status]),
    ['a-slow', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => [
      `${name}.txt`,
      'computed',
    ]),
  );
});

test('a watched import loads and commits its rows while a file is still being read', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('slow.txt', 'hold until released');
  const parser = new HoldingParser();
  const stop = new AbortController();
  await using watched = await store.watching(parser);
  const passes = watched.pipeline.watch({ signal: stop.signal });
  try {
    await passes.next();
    await waitFor(
      () => assert.equal(parser.inFlight, 1, 'the held read to start'),
      { signal: t.signal },
    );
    await store.put('invoice.txt', 'Careem invoice 4471');
    store.source.changed();

    await passes.next();

    assert.deepEqual(
      await store.read('SELECT name FROM marts.folder_documents ORDER BY name'),
      [{ name: 'invoice.txt' }, { name: 'slow.txt' }],
    );
    assert.equal(parser.inFlight, 1);
  } finally {
    parser.release();
    stop.abort();
    await passes.return(undefined);
  }
});

test('a sync stopped while files are read keeps no text of the reads it stopped, and the next sync reads every file again', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  // Whichever reads start first stay held, leaving the rest queued.
  const files = readers + 2;
  for (let index = 0; index < files; index++)
    await store.put(`${index}-held.txt`, `hold ${index}`);
  const parser = new HoldingParser();
  const stop = new AbortController();
  const sync = store.sync(parser, stop.signal);
  try {
    await waitFor(() => assert.ok(parser.inFlight > 0, 'a read held'), {
      signal: t.signal,
    });
  } finally {
    stop.abort();
    parser.release();
    await sync;
  }
  // The reads held at the stop settle after it, and elt-postgresql keeps
  // nothing a computed dataset gives after its refresh stopped.
  const kept = await store.texts();
  const counting = new CountingParser();

  await store.sync(counting);

  assert.deepEqual(kept, []);
  assert.equal(counting.read.length, files);
  assert.equal((await store.texts()).length, files);
});

test('a sync of an import with no files yet reads nothing and fails nothing', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  const parser = new CountingParser();

  await store.sync(parser);

  assert.deepEqual(parser.read, []);
  assert.deepEqual(
    await store.read('SELECT ref FROM marts.folder_attachment_text'),
    [],
  );
});

test('a reader finds a stored file by its text: text and PDF files load their text, a file with no text loads empty', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  const contents = {
    'note.txt': 'Dinner at eight',
    'receipt.pdf': textPdf('Careem invoice 4471'),
    'blob.bin': '\u0001\u0002\u0003 binary',
  };
  for (const [name, content] of Object.entries(contents))
    await store.put(name, content);

  await store.sync(new MacOSDocumentParser());

  assert.deepEqual(
    await store.read(
      `SELECT d.name FROM marts.folder_documents d
       JOIN marts.folder_attachment_text t ON t.ref = d."attachmentRef"
       WHERE t.content LIKE '%invoice 4471%'`,
    ),
    [{ name: 'receipt.pdf' }],
  );
  assert.deepEqual(
    (await store.texts()).map(({ name, status }) => [name, status]),
    [
      ['blob.bin', 'empty'],
      ['note.txt', 'computed'],
      ['receipt.pdf', 'computed'],
    ],
  );
  // The ref names the stored copy by the SHA-256 of its bytes.
  assert.deepEqual(
    (
      await store.read(
        'SELECT d.name, t.ref FROM marts.folder_documents d JOIN marts.folder_attachment_text t ON t.ref = d."attachmentRef" ORDER BY d.name',
      )
    ).map(({ name, ref }) => [
      name,
      basename(String(ref), extname(String(ref))),
    ]),
    Object.entries(contents)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, content]) => [name, hash('sha256', content)]),
  );
  assert.deepEqual(
    await store.read(
      `SELECT name FROM marts.catalog WHERE name LIKE 'folder_attachment_text%' ORDER BY name`,
    ),
    [
      'folder_attachment_text',
      ...['content', 'error', 'input_hash', 'ref', 'rule', 'status'].map(
        (column) => `folder_attachment_text.${column}`,
      ),
    ].map((name) => ({ name })),
  );
});

test('a sync with nothing new reads no file', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('note.txt', 'Dinner at eight');
  await store.put('invoice.txt', 'Careem invoice 4471');
  await store.put('blob.bin', '\u0001\u0002\u0003 binary');
  await store.sync(new MacOSDocumentParser());
  const parser = new CountingParser();

  await store.sync(parser);

  assert.deepEqual(parser.read, []);
  assert.equal((await store.texts()).length, 3);
});

test('a parser with a new identity reads every file again', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('note.txt', 'Dinner at eight');
  await store.put('invoice.txt', 'Careem invoice 4471');
  await store.sync(new MacOSDocumentParser());
  const upgraded = new CountingParser('macos-document-next');

  await store.sync(upgraded);

  assert.equal(upgraded.read.length, 2);
  assert.deepEqual(
    (await store.texts()).map(({ name, rule }) => [name, rule]),
    [
      ['invoice.txt', 'macos-document-next'],
      ['note.txt', 'macos-document-next'],
    ],
  );
});

test('a file the import deletes loses its text on the next sync', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('note.txt', 'Dinner at eight');
  await store.put('invoice.txt', 'Careem invoice 4471');
  await store.sync(new MacOSDocumentParser());
  await store.remove('invoice.txt');

  await store.sync(new MacOSDocumentParser());

  assert.deepEqual(
    await store.read('SELECT content FROM marts.folder_attachment_text'),
    [{ content: 'Dinner at eight' }],
  );
});

test('one file attached in three chats is read once, and all three find its text', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  for (const chat of ['family', 'work', 'friends'])
    await store.put(`${chat}-invoice.txt`, 'Careem invoice 4471');
  const parser = new CountingParser();

  await store.sync(parser);

  assert.equal(parser.read.length, 1);
  assert.deepEqual(
    (await store.texts()).map(({ name, content }) => [name, content]),
    ['family', 'friends', 'work'].map((chat) => [
      `${chat}-invoice.txt`,
      'Careem invoice 4471',
    ]),
  );
});

// AI SDK's provider stand-in lets one test change a model's answer without
// credentials or downloading different weights. Dispatch and storage are real.
test('enabling or changing an audio model processes stored audio; disabling keeps its transcript', async (t) => {
  await using directory = await new TemporaryFiles().directory('att-audio-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  await store.put('note.txt', 'Keep this document');
  await store.put('voice.opus', '\u0000audio');
  await store.sync(new MacOSDocumentParser());
  assert.equal((await store.texts())[1]?.status, 'empty');
  const model = (id: string) =>
    new MockTranscriptionModelV4({
      modelId: id,
      doGenerate: async () => ({
        text: id,
        segments: [],
        language: undefined,
        durationInSeconds: undefined,
        warnings: [],
        response: { timestamp: new Date(0), modelId: id },
      }),
    });
  await store.sync(new MacOSDocumentParser([new AudioFormat(model('first'))]));
  assert.deepEqual(
    (await store.texts()).map(({ content }) => content),
    ['Keep this document', 'first'],
  );
  // A native document already read keeps its existing identity and content.
  const document = (await store.texts())[0];
  await store.sync(new MacOSDocumentParser([new AudioFormat(model('second'))]));
  assert.deepEqual((await store.texts())[0], document);
  assert.equal((await store.texts())[1]?.content, 'second');
  await store.sync(new MacOSDocumentParser());
  assert.equal((await store.texts())[1]?.content, 'second');
  await store.put('new.opus', '\u0000new audio');
  await store.sync(new MacOSDocumentParser());
  assert.equal(
    (await store.texts()).find(({ name }) => name === 'new.opus')?.status,
    'empty',
  );
});

// attachments: whether the import copied files when it loaded last.
async function clears(
  t: TestContext,
  attachments: 'on' | 'off',
): Promise<void> {
  await using directory = await new TemporaryFiles().directory('clear-');
  await using database = await warehouses.database({ signal: t.signal });
  const store = await importStore(
    directory.path,
    database.connectionString,
    t.signal,
  );
  const heard = new MacOSDocumentParser([
    new AudioFormat(
      new MockTranscriptionModelV4({
        doGenerate: async () => ({
          text: 'spoken words',
          segments: [],
          language: undefined,
          durationInSeconds: undefined,
          warnings: [],
          response: { timestamp: new Date(0), modelId: 'heard' },
        }),
      }),
    ),
  ]);
  await store.put('plan.txt', 'an earlier plan');
  await store.put('voice.opus', '\u0000audio');
  await store.sync(heard);
  await store.put('plan.txt', 'a written plan');
  await store.sync(heard);
  const sync =
    attachments === 'on' ? () => store.sync(heard) : store.syncWithoutFiles;
  await sync();
  const files = async () =>
    (
      await store.read(
        'SELECT count(*)::int AS files FROM _warehouse._elt_files',
      )
    )[0]?.files;
  const before = {
    texts: (
      await store.read(
        'SELECT content FROM marts.folder_attachment_text ORDER BY content',
      )
    ).map(({ content }) => content),
    holding: (await store.holding('spoken words')).length > 0,
    files: await files(),
  };

  await store.clear();
  const left = {
    written: await store.holding('a written plan'),
    earlier: await store.holding('an earlier plan'),
    spoken: await store.holding('spoken words'),
    named: await store.holding('voice.opus'),
    files: await files(),
  };
  await sync();

  assert.deepEqual(before, {
    texts: ['a written plan', 'spoken words'],
    holding: true,
    // The copy of the earlier plan is kept for reads of the past.
    files: 3,
  });
  assert.deepEqual(left, {
    written: [],
    earlier: [],
    spoken: [],
    named: [],
    files: 0,
  });
  assert.deepEqual(
    await store.read('SELECT name FROM marts.folder_documents ORDER BY name'),
    [{ name: 'plan.txt' }, { name: 'voice.opus' }],
  );
}

test('a clear removes the rows, the stored files and the text of documents and voice notes, also from what the warehouse keeps of the past, and the next sync loads from the start', async (t) => {
  await clears(t, 'on');
});

test('a clear of an import that left the attachments out removes the files and the text that an import before it stored too', async (t) => {
  await clears(t, 'off');
});
