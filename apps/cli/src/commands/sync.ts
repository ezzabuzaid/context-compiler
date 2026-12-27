import { inspect, isDeepStrictEqual } from 'node:util';

import { type Command as Declaration, Option } from 'commander';
import postgres from 'postgres';

import type { ConnectorStatus } from '@workspace/imports';
import { Settings } from '@workspace/settings';

import { type Failure, SyncAnswer } from '../sync-report.ts';
import { Command, type Output } from './command.ts';
import { SyncWatchCommand } from './sync-watch.ts';

// The SQLSTATE codes of a table (42P01) or a column (42703) that is not there.
const missing = new Set(['42P01', '42703']);

type State = Extract<ConnectorStatus, { kind: 'on' }>['state'];

type Cause = Extract<State, { cause: unknown }>['cause'];

// Why each connector did not load completely, by its name.
type Causes = ReadonlyMap<string, Cause>;

export class SyncCommand extends Command {
  readonly name = 'sync';
  readonly summary = 'Load every enabled connector once';

  protected configure(declaration: Declaration): void {
    // A copy lives in sync watch's --connector: change both. The help names the
    // loaded connectors. The sync checks the names: one that is not loaded can
    // be known by its selection, and a command makes the store that has it only
    // once it runs.
    declaration.addOption(
      new Option('--connector <connector...>', 'sync only these connectors')
        .choices(this.imports.names)
        .argParser((name, before: readonly string[] | undefined) => [
          ...(before ?? []),
          name,
        ]),
    );
    new SyncWatchCommand(this.imports, this.signal).attach(declaration);
  }

  protected async run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined> {
    const { connector } = declaration.opts<{ connector?: string[] }>();
    if (interactive) await this.sync(connector, interactive);
    else await this.#answer(connector);
    return undefined;
  }

  // Syncs as the terminal does, and prints the outcome of each connector. What
  // failed before is read before the sync and not beside it: a pass that fails
  // at once can end before that read, which then takes this failure for the one
  // before.
  async #answer(only: readonly string[] | undefined): Promise<void> {
    // Only those that are on: the sync refuses any other.
    const connectors = this.imports
      .saved()
      .enabled.map(({ connector }) => connector)
      .filter((connector) => only?.includes(connector) ?? true);
    const before = await this.#causesBefore(connectors);
    const unrecorded = this.#unrecorded(connectors);
    const answer = new SyncAnswer();
    const [sync] = await Promise.allSettled([
      this.imports.sync(only, answer, this.signal),
    ]);
    if (sync.status === 'fulfilled') process.exitCode = sync.value ? 0 : 1;
    else {
      // With no outcome, the sync itself failed. Else the errors of some
      // connectors rejected it once every other one ended.
      if (this.signal.aborted || !answer.ended) throw sync.reason;
      // Their outcomes name the errors, but not where they were thrown.
      logged(sync.reason);
      process.exitCode = 1;
    }
    if (answer.failed.size === 0) return;
    const after = await this.#causesAfter([...answer.failed.keys()]);
    answer.tellFailed((name, failure) => {
      const earlier = unrecorded.get(name);
      if (earlier === failure.error) return true;
      // The status still shows the pass before that failure, not the failure.
      if (earlier !== undefined && recorded(failure)) return false;
      const cause = after.get(name);
      return (
        cause !== undefined &&
        kept(cause, failure) &&
        isDeepStrictEqual(cause, before.get(name))
      );
    });
  }

  // The error of each connector whose newest import failed with no pass that
  // the sync history recorded.
  #unrecorded(
    connectors: readonly string[],
  ): ReadonlyMap<string, string | undefined> {
    using settings = new Settings(this.imports.root);
    return new Map(
      connectors.map((name) => [name, settings.causes.unrecorded(name)]),
    );
  }

  // None in a warehouse that no sync has declared yet: this one does.
  async #causesBefore(connectors: readonly string[]): Promise<Causes> {
    if (connectors.length === 0) return new Map();
    try {
      return await this.#causes(connectors);
    } catch (error) {
      if (error instanceof postgres.PostgresError && missing.has(error.code))
        return new Map();
      throw error;
    }
  }

  // None when the status cannot be read: the outcomes are known without it.
  async #causesAfter(connectors: readonly string[]): Promise<Causes> {
    try {
      return await this.#causes(connectors);
    } catch (error) {
      this.signal.throwIfAborted();
      logged(error);
      return new Map();
    }
  }

  // Why each of these connectors did not load completely, as status says it.
  async #causes(connectors: readonly string[]): Promise<Causes> {
    const status = await this.imports.status(connectors, this.signal);
    return new Map(
      status.connectors.flatMap((connector) => {
        if (!('state' in connector)) return [];
        const { state } = connector;
        const settled = state.kind === 'syncing' ? state.before : state;
        return 'cause' in settled ? [[connector.connector, settled.cause]] : [];
      }),
    );
  }
}

// Whether the status names this failure: that of a pass that the sync history
// recorded, or that of a start. It names no error that came before the import,
// such as that of its claim file, nor one that ends the process (elt ADR 0037),
// and then it still shows the failure before it, or none.
function kept(cause: Cause, failure: Failure): boolean {
  return (
    recorded(failure) || ('error' in cause && cause.error === failure.error)
  );
}

// Whether the sync history has the pass that failed so.
function recorded({ endedAt, end }: Failure): boolean {
  return endedAt !== undefined || end !== undefined;
}

function logged(error: unknown): void {
  process.stderr.write(`${inspect(error, { depth: Infinity })}\n`);
}
