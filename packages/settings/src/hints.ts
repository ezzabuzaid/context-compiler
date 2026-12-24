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
  // A pass of the connector started or ended, or, progress, it does something
  // else now.
  | { readonly kind: 'pass' | 'progress'; readonly connector: string }
  // The background watch, what the connectors need set up, or the
  // notifications of problems changed.
  | { readonly kind: 'background' | 'setup' | 'alerts' };

const channel = 'connector_status';

function isHint(value: unknown): value is Hint {
  if (typeof value !== 'object' || value === null || !('kind' in value))
    return false;
  switch (value.kind) {
    case 'settings':
      return 'connectors' in value && isStrings(value.connectors);
    case 'pass':
    case 'progress':
      return 'connector' in value && typeof value.connector === 'string';
    case 'background':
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

// A hint that was not sent or may not have reached a process, or a listener
// that did not end cleanly. It fails nothing, since what a hint tells of is
// committed.
class HintWarning extends Error {
  override name = 'HintWarning';
  readonly code = 'CONTEXT_COMPILER_HINT';
  readonly detail: string;

  constructor(cause: unknown) {
    super('A hint of a changed status may not have been delivered', { cause });
    this.detail = reason(cause);
  }
}

export function warn(error: unknown): void {
  process.emitWarning(new HintWarning(error));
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
  // The failures warned of since a hint came last: on a full disk the listener
  // fails to write its position each second, and a warning for each would fill
  // the log.
  readonly #warned = new Set<string>();

  constructor(database: SqliteDatabase, clock: Clock) {
    super();
    this.#notifications = new Notifications(database, { clock });
    this.#notifications.on('error', (error) => {
      const failure = reason(error);
      if (!this.#warned.has(failure)) warn(error);
      this.#warned.add(failure);
      this.emit('missed');
    });
    this.#notifications.on('notification', ({ payload }) => {
      this.#warned.clear();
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
