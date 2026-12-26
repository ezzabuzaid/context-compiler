import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import {
  Fixed,
  LeaderFirst,
  NoEviction,
  Pool,
  PoolWorkers,
} from '@zukhruf/pool';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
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
import { SpeechModels } from '@eltjs/sdk-macos-speech-models';
import { VisionWorker } from '@eltjs/source-apple-macos/vision';
import { visionKind } from '@eltjs/source-apple-macos/vision-kind';
import { Settings } from '@workspace/settings';

import { Connector, type ConnectorHost } from './connector.ts';
import { installSettings } from './testing/settings.ts';
import { Transcription } from './transcription.ts';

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

// A store that the first check of a watch reads as changed, and that never
// changes after it.
class Unchanging extends Gauge {
  protected async read() {
    return 0;
  }
}

// An app with one voice note in its store, whose copy the import stores.
class VoiceNoteSource extends Source {
  readonly identity = 'voice-note';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'documents',
      jsonSchema: {
        type: 'object',
        description: 'One file.',
        properties: { name: { type: 'string', description: 'The file.' } },
        required: ['name'],
      },
      primaryKey: ['name'],
      supportedSyncModes: ['incremental'],
      supportsFileTransfer: true,
      sourceDefinedCursor: true,
    }),
  ]);
  readonly #file: string;

  constructor(file: string) {
    super();
    this.#file = file;
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  override coverage() {
    return { description: 'The voice note.', selection: {} };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 },
    ];
  }

  protected override async *extract(): AsyncGenerator<SourceMessage> {
    yield {
      stream: 'documents',
      data: { name: 'voice.opus' },
      file: this.#file,
    };
    yield { type: 'STATE', stream: 'documents', state: null };
  }
}

class VoiceNoteConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #file: string;

  constructor(host: ConnectorHost, file: string) {
    super(host, {
      name: 'voice-note',
      title: 'Voice Note',
      group: 'own',
      folder: '/nonexistent',
    });
    this.#file = file;
  }

  protected sources() {
    return [new VoiceNoteSource(this.#file)] as const;
  }
}

test('an existing import pipeline reads audio with a model saved or disabled by another host', async (t) => {
  await using directory = await new TemporaryFiles().directory(
    'transcription-host-',
  );
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(directory.path);
  const audio = join(directory.path, 'voice.opus');
  await writeFile(audio, Buffer.from([0, 1, 2, 3]));
  // A whisper.cpp model's magic is enough for discovery to list the model.
  // hf-hub's refs/main names the snapshot of the repo's main branch.
  const repo = join(directory.path, 'hub/models--ggerganov--whisper.cpp');
  const snapshot = join(repo, 'snapshots/a1');
  await mkdir(snapshot, { recursive: true });
  await mkdir(join(repo, 'refs'));
  await writeFile(join(repo, 'refs/main'), 'a1');
  await writeFile(join(snapshot, 'ggml-small.bin'), 'lmgg');
  // The Vision pool on a store of the test's own: a Pool sends the reads and
  // a PoolWorkers offers the worker.
  await using _vision = new PoolWorkers({
    kind: visionKind,
    store: join(directory.path, 'pool.sqlite'),
    clock: globalThis,
    size: new Fixed(1),
    startup: new LeaderFirst(),
    eviction: new NoEviction(),
    create: () =>
      new VisionWorker(
        fileURLToPath(
          import.meta.resolve('@eltjs/source-apple-macos/vision-worker'),
        ),
        { env: process.env, clock: globalThis },
      ),
  });
  await using ocr = new Pool({
    kind: visionKind,
    store: join(directory.path, 'pool.sqlite'),
    clock: globalThis,
  });
  await using host = new Transcription(
    directory.path,
    new SpeechModels({
      hub: join(directory.path, 'hub'),
      home: directory.path,
      clock: globalThis,
      env: process.env,
    }),
    ocr,
    fileURLToPath(
      import.meta.resolve('@eltjs/transcription-local/transcribe-local'),
    ),
    join(directory.path, 'pool.sqlite'),
    globalThis,
    process.env,
  );
  using other = new Settings(directory.path);
  // The host offers its connectors the parser of the choice it read last, as
  // the CLI's TerminalHost does.
  const connector = new VoiceNoteConnector(
    {
      warehouse: database.connectionString,
      clock: globalThis,
      get documentParser() {
        return host.parser;
      },
      home: '',
      env: {},
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
    },
    audio,
  );
  const imported = join(directory.path, 'import');
  await using wiring = await connector.connections(
    imported,
    {
      connector: connector.name,
      scope: {},
      includeAttachments: true,
    },
    t.signal,
  );
  const {
    connections: [connection],
    derived,
  } = wiring;
  const pipeline = new Pipeline({
    clock: globalThis,
    admission: new SemaphoreSlim(1),
    connections: [connection],
    history: new PostgresSyncHistory({ url: database.connectionString }),
    derived,
  });
  const status = async () =>
    (
      await query(
        database.connectionString,
        'SELECT status FROM marts.voice_note_attachment_text',
      )
    )[0]?.status;
  await pipeline.run();
  assert.equal(await status(), 'empty');
  other.transcription.choose('Hugging Face:ggerganov/whisper.cpp:small');
  await host.refresh();
  // The stored voice note as the attachment text rule gives it to the parser.
  const stored = {
    name: basename(audio),
    head: async (length: number) => (await readFile(audio)).subarray(0, length),
  };
  const identity = await host.parser.identityFor(stored);
  assert.ok(identity?.includes('Hugging Face:ggerganov/whisper.cpp:small'));
  // The real decoder fails on these deliberately corrupt bytes. Its failure
  // proves that the already-built pipeline used the newly enabled model.
  await pipeline.run();
  assert.equal(await status(), 'failed');
  // A model not installed on this Mac reads no audio.
  other.transcription.choose('missing');
  await host.refresh();
  assert.notEqual(await host.parser.identityFor(stored), identity);
  other.transcription.choose(null);
  await host.refresh();
  await pipeline.run();
  assert.equal(await status(), 'empty');
});

// Stand-ins for df and mdutil, the only programs on the PATH of the env that
// SpeechModels gives Spotlight: Spotlight indexing that is off for the home folder's volume
// cannot be made without turning it off for the whole Mac. `df -P <home>` names
// the volume and `mdutil -s <volume>` says that Spotlight does not index it.
// Any other call exits with 64.
async function spotlightOff(
  folder: string,
  home: string,
  volume: string,
): Promise<Record<string, string | undefined>> {
  const bin = join(folder, 'bin');
  await mkdir(bin);
  const scripts = {
    df: `const args = process.argv.slice(2);
if (args.length === 2 && args[0] === '-P' && args[1] === ${JSON.stringify(home)})
  process.stdout.write(${JSON.stringify(`Filesystem 512-blocks Used Available Capacity Mounted on\n/dev/disk3s5 1942700360 1 1 1% ${volume}\n`)});
else process.exitCode = 64;
`,
    mdutil: `const args = process.argv.slice(2);
if (args.length === 2 && args[0] === '-s' && args[1] === ${JSON.stringify(volume)})
  process.stdout.write(${JSON.stringify(`${volume}:\n\tIndexing disabled.\n`)});
else process.exitCode = 64;
`,
  };
  for (const [name, script] of Object.entries(scripts)) {
    const path = join(bin, name);
    await writeFile(path, `#!${process.execPath}\n${script}`);
    await chmod(path, 0o755);
  }
  return { PATH: bin };
}

test('a model that is not installed is refused with the ids of the installed models and the problems that may hide it', async (t) => {
  // Arrange
  await using directory = await new TemporaryFiles().directory(
    'transcription-configure-',
  );
  installSettings(directory.path);
  const hub = join(directory.path, 'hub');
  const repo = join(hub, 'models--ggerganov--whisper.cpp');
  await mkdir(join(repo, 'snapshots/a1'), { recursive: true });
  await mkdir(join(repo, 'refs'));
  await writeFile(join(repo, 'refs/main'), 'a1');
  await writeFile(join(repo, 'snapshots/a1/ggml-small.bin'), 'lmgg');
  // Outside a store that names its files, a whisper.cpp model counts from
  // 1 MiB.
  const hex = join(
    directory.path,
    'Library/Application Support/hex/models/ggml-large-v3-turbo.bin',
  );
  await mkdir(dirname(hex), { recursive: true });
  await writeFile(
    hex,
    Buffer.concat([Buffer.from('lmgg'), Buffer.alloc(1024 * 1024)]),
  );
  const volume = '/System/Volumes/Data';
  await using ocr = new Pool({
    kind: visionKind,
    store: join(directory.path, 'pool.sqlite'),
    clock: globalThis,
  });
  await using host = new Transcription(
    directory.path,
    new SpeechModels({
      hub,
      home: directory.path,
      clock: globalThis,
      env: await spotlightOff(directory.path, directory.path, volume),
    }),
    ocr,
    fileURLToPath(
      import.meta.resolve('@eltjs/transcription-local/transcribe-local'),
    ),
    join(directory.path, 'pool.sqlite'),
    globalThis,
    process.env,
  );

  // Act
  const configured = host.configure('ggml-small.bin', t.signal);

  // Assert
  await assert.rejects(configured, {
    message: `No speech model ggml-small.bin is installed on this Mac. Installed: Hex:ggml-large-v3-turbo, Hugging Face:ggerganov/whisper.cpp:small. Problems: {"kind":"spotlight-off","discoverer":"spotlight","volume":"${volume}"}.`,
  });
  using settings = new Settings(directory.path);
  assert.equal(settings.transcription.model(), null);
});
