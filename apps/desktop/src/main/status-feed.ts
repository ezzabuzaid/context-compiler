import { BackgroundService } from '@zukhruf/async';
import log from 'electron-log/node';

import type { KnownConnector, Status, StatusChange } from '../desktop-api.ts';
import { afterChange } from '../status.ts';
import type { Cli, StatusLine } from './cli.ts';

// The status of the connectors as the CLI's one long-lived process feeds it.
// It keeps the latest, for a page that opens later, and pushes each change.
// When the process ends or prints a bad line, the status is ended. Only the
// user starts it again, by retry(), never a delay.
export class StatusFeed implements AsyncDisposable {
  readonly #cli: Cli;
  readonly #push: (change: StatusChange) => void;
  #status: Status = { kind: 'connecting' };
  #work: BackgroundService;

  constructor(cli: Cli, push: (change: StatusChange) => void) {
    this.#cli = cli;
    this.#push = push;
    this.#work = this.#start();
  }

  get status(): Status {
    return this.#status;
  }

  // Reads the whole status again, from a new CLI process, when the page has none
  // to show. The CLI reads an unreachable warehouse again only when a pass or
  // the settings change, so a warehouse that came back needs this too.
  retry(): void {
    if (this.#status.kind === 'ended' || this.#status.kind === 'unreachable')
      this.#work = this.#start(this.#work);
  }

  // Resolves once the CLI process has ended.
  async [Symbol.asyncDispose](): Promise<void> {
    await this.#work[Symbol.asyncDispose]();
  }

  // The process of previous ends before the new one starts.
  #start(previous?: BackgroundService): BackgroundService {
    return BackgroundService.start(async (signal) => {
      this.#take({ kind: 'connecting' });
      try {
        await previous?.[Symbol.asyncDispose]();
        for await (const line of this.#cli.watchStatus(signal)) {
          // A process can still print between its stop and its end.
          signal.throwIfAborted();
          this.#take(this.#read(line));
        }
      } catch (error) {
        // A stop ended the process, so its end is no news.
        if (signal.aborted) return;
        // Nothing else reports it to the terminal, where the log is silent.
        console.error('The status feed ended:', error);
        log.error('The status feed ended:', error);
        this.#take({
          kind: 'ended',
          message: Error.isError(error) ? error.message : String(error),
        });
      }
    });
  }

  #read(line: StatusLine): StatusChange {
    const status = this.#status;
    switch (line.type) {
      case 'connector':
        return { kind: 'changed', connector: line.status };
      case 'warehouse':
        if (status.kind !== 'live')
          throw new Error(
            `The CLI said that the warehouse went away while the status was ${status.kind}.`,
          );
        return {
          kind: 'unreachable',
          error: line.error,
          connectors: byName(
            Array.from(
              status.connectors.values(),
              ({ connector, title, enabled }): KnownConnector => ({
                connector,
                title,
                enabled,
              }),
            ),
          ),
        };
      case 'snapshot':
        return line.warehouse === 'reachable'
          ? { kind: 'live', connectors: byName(line.connectors) }
          : {
              kind: 'unreachable',
              error: line.error,
              connectors: byName(line.connectors),
            };
    }
  }

  #take(change: StatusChange): void {
    this.#status = afterChange(this.#status, change);
    this.#push(change);
  }
}

function byName<T extends { readonly connector: string }>(
  connectors: readonly T[],
): ReadonlyMap<string, T> {
  return new Map(
    connectors.map((connector) => [connector.connector, connector]),
  );
}
