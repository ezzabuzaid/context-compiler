import { EventEmitter } from 'node:events';

import type { Clock } from '@zukhruf/async';
import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { Notifications } from '@zukhruf/sqlite-notify';

import { isStrings } from './strings.ts';

// What to read again. It never says what it is now, so a hint that comes
// twice, or late, tells nothing false.
export type Hint =
  // The settings of these connectors changed.
  | { readonly kind: 'settings'; readonly connectors: readonly string[] }
  // A pass of the connector started or ended, or, progress, does something else
  // now.
  | { readonly kind: 'pass' | 'progress'; readonly connector: string }
  // What a source of the connector answers of its upstream changed, as when its
  // app was opened or closed. It comes with a pass or without one.
  | { readonly kind: 'upstream'; readonly connector: string }
  // The user started, stopped or restarted the background watch, or, run, a
  // run of it told of itself. Two kinds, since a reader that waits for the
  // user's change must not take a run's for it.
  | { readonly kind: 'background' | 'run' }
  // What the connectors need set up, or the notifications of problems changed.
  | { readonly kind: 'setup' | 'alerts' };

const channel = 'connector_status';

function isHint(value: unknown): value is Hint {
  if (typeof value !== 'object' || value === null || !('kind' in value))
    return false;
  switch (value.kind) {
    case 'settings':
      return 'connectors' in value && isStrings(value.connectors);
    case 'pass':
    case 'progress':
    case 'upstream':
      return 'connector' in value && typeof value.connector === 'string';
    case 'background':
    case 'run':
    case 'setup':
    case 'alerts':
      return true;
    default:
      return false;
  }
}

function parseHint(payload: string): Hint {
  const hint: unknown = JSON.parse(payload);
  if (!isHint(hint)) throw new TypeError(`Invalid hint ${payload}`);
  return hint;
}

function reason(error: unknown): string {
  return Error.isError(error) ? error.message : String(error);
}

// A failure of the hints. It fails nothing, since what a hint tells of is
// committed.
class HintWarning extends Error {
  override name = 'HintWarning';
  readonly code = 'CONTEXT_COMPILER_HINT';
  readonly detail: string;

  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.detail = reason(cause);
  }
}

// A hint that was not sent or may not have reached a process, or a listener
// that did not end cleanly.
export function warn(error: unknown): void {
  process.emitWarning(
    new HintWarning(
      'A hint of a changed status may not have been delivered',
      error,
    ),
  );
}

// The hints that the processes of this Mac send each other through
// settings.sqlite, over the settings' own connection. missed comes when a
// failure may have kept a hint from here. It cannot say which one, so a reader
// reads everything it follows again and goes on listening, as a Kubernetes
// informer lists again after its watch failed.
export class Hints
  extends EventEmitter<{ hint: [Hint]; missed: [] }>
  implements AsyncDisposable
{
  readonly #notifications: Notifications;

  constructor(database: SqliteDatabase, clock: Clock) {
    super();
    this.#notifications = new Notifications(database, { clock });
    this.#notifications.on('error', (error) => {
      warn(error);
      this.emit('missed');
    });
    // Such as a position that a full disk keeps from being written.
    this.#notifications.on('warning', (error) => {
      process.emitWarning(
        new HintWarning(
          'The upkeep of the hints of a changed status failed; no hint is lost',
          error,
        ),
      );
    });
    this.#notifications.on('notification', ({ payload }) => {
      this.emit('hint', parseHint(payload));
    });
  }

  // Each hint sent after it resolves comes to hint. So a reader listens first
  // and reads the status then: the other order loses what changes between.
  async listen(): Promise<void> {
    await this.#notifications.listen(channel);
  }

  // Sends in the transaction that is open on the settings' connection, or in
  // one of its own.
  send(hint: Hint): void {
    this.#notifications.notify(channel, JSON.stringify(hint));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#notifications[Symbol.asyncDispose]();
  }
}
