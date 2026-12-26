import { availableParallelism, homedir } from 'node:os';
import { join } from 'node:path';

import type { WallClock } from '@zukhruf/async';
import {
  HillClimbing,
  IdleTimeout,
  LeaderFirst,
  Pool,
  PoolWorkers,
  computerStore,
} from '@zukhruf/pool';

import type { DocumentParser } from '@eltjs/elt';
import { SpeechModels } from '@eltjs/sdk-macos-speech-models';
import { VisionWorker } from '@eltjs/source-apple-macos/vision';
import {
  type VisionRead,
  type VisionText,
  visionKind,
} from '@eltjs/source-apple-macos/vision-kind';
import { Transcription } from '@workspace/connector/transcription';

import type { Installation } from './installation.ts';
import { stopStep } from './stop-timeline.ts';

// The OCR workers and the speech engine that read the files an import
// stores. The CLI starts them only for a command that reads files, so status
// and help start no native process.
export class Parsing implements AsyncDisposable {
  readonly #directory: string;
  readonly #installation: Installation;
  readonly #clock: WallClock;
  readonly #env: NodeJS.ProcessEnv;
  // The speech models on this Mac. Only a list of them searches for them.
  readonly models: SpeechModels;
  #state: Idle | Started = new Idle();

  // env: the whole environment of the helpers.
  constructor(
    directory: string,
    installation: Installation,
    clock: WallClock,
    env: NodeJS.ProcessEnv,
  ) {
    this.#directory = directory;
    this.#installation = installation;
    this.#clock = clock;
    this.#env = env;
    this.models = new SpeechModels({
      hub: join(homedir(), '.cache/huggingface/hub'),
      home: homedir(),
      clock,
      env,
    });
  }

  get parser(): DocumentParser {
    if (this.#state instanceof Started) return this.#state.transcription.parser;
    throw new Error('Files are read only after Parsing.prepare()');
  }

  async prepare(): Promise<void> {
    await this.#started().refresh();
  }

  async configure(id: string | null, signal: AbortSignal): Promise<void> {
    await this.#started().configure(id, signal);
  }

  #started(): Transcription {
    if (this.#state instanceof Started) return this.#state.transcription;
    const started = new Started(
      this.#directory,
      this.models,
      this.#installation,
      this.#clock,
      this.#env,
    );
    this.#state = started;
    return started.transcription;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#state[Symbol.asyncDispose]();
  }
}

// No command has read a file yet: nothing runs.
class Idle implements AsyncDisposable {
  async [Symbol.asyncDispose](): Promise<void> {}
}

// A command reads files: the OCR workers and the speech engine run until the
// CLI exits. They are workers of the pools of the computer, so the CLI and
// the servers on this Mac share them, and the owner that the election picks
// runs every read.
class Started implements AsyncDisposable {
  readonly #visionWorkers: PoolWorkers<VisionRead, VisionText>;
  readonly #ocr: Pool<VisionRead, VisionText>;
  readonly transcription: Transcription;
  readonly #clock: WallClock;

  constructor(
    directory: string,
    models: SpeechModels,
    installation: Installation,
    clock: WallClock,
    env: NodeJS.ProcessEnv,
  ) {
    this.#clock = clock;
    const store = computerStore(env);
    this.#visionWorkers = new PoolWorkers({
      kind: visionKind,
      store,
      clock,
      size: new HillClimbing({
        memoryPerWorker: VisionWorker.memory,
        computer: {
          availableParallelism,
          availableMemory: () => process.availableMemory(),
        },
      }),
      startup: new LeaderFirst(),
      // Idle Vision workers close after 5 minutes, so a sync watch that waits for
      // changes holds no helpers between passes (#3516).
      eviction: new IdleTimeout({ after: 300_000 }),
      create: () =>
        new VisionWorker(installation.helper('vision-worker'), {
          env,
          clock,
        }),
    });
    this.#ocr = new Pool({ kind: visionKind, store, clock });
    this.transcription = new Transcription(
      directory,
      models,
      this.#ocr,
      installation.helper('transcribe-local'),
      store,
      clock,
      env,
    );
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.transcription[Symbol.asyncDispose]();
    stopStep('the speech engine closed', this.#clock);
    await this.#ocr[Symbol.asyncDispose]();
    stopStep('the OCR pool closed', this.#clock);
    await this.#visionWorkers[Symbol.asyncDispose]();
    stopStep('the Vision workers closed', this.#clock);
  }
}
