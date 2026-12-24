import { EventEmitter } from 'node:events';

import { BackgroundService, Latch } from '@zukhruf/async';
import log from 'electron-log/node';

import type { Feed, FeedChange } from '../contract/feed.ts';
import { afterChange, opened } from '../contract/fold.ts';
import type { Cli } from './cli.ts';

type Starting = {
  readonly kind: 'starting';
  readonly process: BackgroundService;
  // Opens when it prints its first line, or ends without one.
  readonly first: Latch;
};
type Reader =
  Starting | { readonly kind: 'started'; readonly process: BackgroundService };

// The feed as the CLI's one long-lived process prints it. It keeps the latest,
// for a page that opens later, and emits each change. When the process ends or
// prints a bad line, the feed is ended. Only an event starts another process,
// by restart(), never a delay.
export class StatusFeed
  extends EventEmitter<{ change: [FeedChange] }>
  implements AsyncDisposable
{
  readonly #cli: Cli;
  #current: Feed = opened;
  #reader: Reader;

  constructor(cli: Cli) {
    super();
    this.#cli = cli;
    this.#reader = this.#start();
  }

  get current(): Feed {
    return this.#current;
  }

  // Reads the whole feed again, from a new process. Each part stays until the
  // new process prints it, so nothing flickers; an ended feed has no part to
  // keep, so it opens empty at once. Resolves when the page has something new
  // to show. A call while a process has printed nothing yet waits for that one
  // and starts no other.
  async restart(): Promise<void> {
    if (this.#current.kind === 'ended') {
      this.#take({ kind: 'whole', feed: opened });
      this.#reader = this.#start(this.#reader.process);
      return;
    }
    if (this.#reader.kind === 'started')
      this.#reader = this.#start(this.#reader.process);
    await this.#reader.first.wait();
  }

  // Resolves once the CLI process has ended.
  async [Symbol.asyncDispose](): Promise<void> {
    await this.#reader.process[Symbol.asyncDispose]();
  }

  // previous ends before the new process starts, so there are never two.
  #start(previous?: BackgroundService): Starting {
    const process = BackgroundService.start(async (signal) => {
      try {
        await previous?.[Symbol.asyncDispose]();
        for await (const line of this.#cli.watchStatus(signal)) {
          // A process can still print between its stop and its end.
          signal.throwIfAborted();
          this.#take({ kind: 'line', line });
          this.#started();
        }
      } catch (error) {
        // A stop ended the process, so its end is no news.
        if (signal.aborted) return;
        // Nothing else reports it to the terminal, where the log is silent.
        console.error('The status feed ended:', error);
        log.error('The status feed ended:', error);
        this.#take({
          kind: 'whole',
          feed: {
            kind: 'ended',
            message: Error.isError(error) ? error.message : String(error),
          },
        });
        this.#started();
      }
    });
    return { kind: 'starting', process, first: new Latch() };
  }

  #started(): void {
    if (this.#reader.kind === 'started') return;
    const { process, first } = this.#reader;
    this.#reader = { kind: 'started', process };
    first.open();
  }

  #take(change: FeedChange): void {
    this.#current = afterChange(this.#current, change);
    this.emit('change', change);
  }
}
