import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import {
  Fixed,
  LeaderFirst,
  NoEviction,
  Pool,
  PoolWorkers,
} from '@zukhruf/pool';
import { open } from '@zukhruf/sqlite-open';

import {
  Catalog,
  Gauge,
  Pipeline,
  Source,
  type SourceMessage,
  Stream,
} from '@eltjs/elt';
import {
  SQLiteSyncHistory,
  openDestination,
  warehouse,
} from '@eltjs/elt-sqlite';
import { SpeechModels } from '@eltjs/sdk-macos-speech-models';
import { VisionWorker } from '@eltjs/source-apple-macos/vision';
import { visionKind } from '@eltjs/source-apple-macos/vision-kind';
import { Settings } from '@workspace/settings';

import { Connector, type ConnectorHost } from './connector.ts';
import { installSettings } from './testing/settings.ts';
import { Transcription } from './transcription.ts';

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

  override async currentAsOf() {
    return null;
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
      folder: '/nonexistent',
    });
    this.#file = file;
  }

  protected sources() {
    return [new VoiceNoteSource(this.#file)] as const;
  }
}

test('an existing import pipeline reads audio with a model saved or disabled by another host', async () => {
  await using directory = await new TemporaryFiles().directory(
    'transcription-host-',
  );
  installSettings(directory.path);
  const audio = join(directory.path, 'voice.opus');
  await writeFile(audio, Buffer.from([0, 1, 2, 3]));
  // A whisper.cpp model's magic is enough for discovery to list the model.
  const snapshot = join(
    directory.path,
    'hub/models--ggerganov--whisper.cpp/snapshots/a1',
  );
  await mkdir(snapshot, { recursive: true });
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
      clock: globalThis,
      get documentParser() {
        return host.parser;
      },
      home: '',
      env: {},
      eventKitHelper: '',
    },
    audio,
  );
  const imported = join(directory.path, 'import');
  const {
    connections: [connection],
    derived,
  } = await connector.connections(imported, {
    connector: connector.name,
    scope: {},
    includeAttachments: true,
  });
  // The host applies elt's warehouse declaration before the first load (#6879).
  {
    using database = openDestination(join(imported, 'data.sqlite'));
    warehouse.apply(database, { rows: 'keep' });
  }
  const pipeline = new Pipeline({
    clock: globalThis,
    connections: [connection],
    history: new SQLiteSyncHistory({ soleWriter: true }),
    derived,
  });
  const status = () => {
    using data = open(join(imported, 'data.sqlite'), {
      readOnly: true,
    });
    return data.prepare('SELECT status FROM attachment_text').get()?.status;
  };
  await pipeline.run();
  assert.equal(status(), 'empty');
  other.setTranscription('ggml-small.bin');
  await host.refresh();
  // The stored voice note as the attachment text rule gives it to the parser.
  const stored = {
    name: basename(audio),
    head: async (length: number) => (await readFile(audio)).subarray(0, length),
  };
  const identity = await host.parser.identityFor(stored);
  assert.ok(identity?.includes('ggml-small.bin'));
  // The real decoder fails on these deliberately corrupt bytes. Its failure
  // proves that the already-built pipeline used the newly enabled model.
  await pipeline.run();
  assert.equal(status(), 'failed');
  // A model not installed on this Mac reads no audio.
  other.setTranscription('missing');
  await host.refresh();
  assert.notEqual(await host.parser.identityFor(stored), identity);
  other.setTranscription(null);
  await host.refresh();
  await pipeline.run();
  assert.equal(status(), 'empty');
});
