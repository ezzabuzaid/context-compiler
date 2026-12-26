import { once } from 'node:events';
import { connect } from 'node:net';

import { WaitGroup } from '@zukhruf/async';
import postgres from 'postgres';

import type { CopyProgress, PassStarted } from '@eltjs/elt';
import { PostgresDestination } from '@eltjs/elt-postgresql';
import type { PassPhases, Settings } from '@workspace/settings';

import type { Progress } from '../lines/connectors.ts';

// What the pass of a connector does now, or null when none runs. running: when
// each of its passes that runs started. saved: the phases that the process of a
// pass saved last. They stay after that pass, so they are told only while it is
// one of those that run.
export function readProgress(
  running: readonly string[],
  saved: PassPhases | undefined,
): Progress | null {
  if (running.length === 0) return null;
  if (
    saved === undefined ||
    !running.includes(saved.passStartedAt.toISOString())
  )
    return { kind: 'unreported' };
  const { done, now, later } = saved;
  return { kind: 'phases', done, now, later };
}

// A pass as the sync history recorded its start: when, and the streams that it
// reads. A pass of a watch reads only those that changed.
type RecordedStart = {
  readonly at: Date;
  readonly streams: ReadonlySet<string>;
};

// The streams of a connection by what its passes do with them.
type Phases = {
  readonly done: readonly string[];
  readonly now: readonly string[];
  readonly later: readonly string[];
};

// The newest pass of one connection. Its phases are its streams, which a source
// starts in the order of the connection's copies.
class ConnectionPass {
  readonly #connection: PassStarted['connection'];
  // The streams that the connection's passes before this one loaded.
  readonly #before: ReadonlySet<string>;
  readonly #states = new Map<string, CopyProgress['status']>();
  readonly #end = new AbortController();

  constructor(
    connection: PassStarted['connection'],
    before: ReadonlySet<string>,
  ) {
    this.#connection = connection;
    this.#before = before;
  }

  // Aborts once the pass ended.
  get ended(): AbortSignal {
    return this.#end.signal;
  }

  end(): void {
    this.#end.abort();
  }

  // Whether a stream began or ended; most progress only counts records.
  heard({ copy, status }: CopyProgress): boolean {
    const stream = copy.from.name;
    if (this.#states.get(stream) === status) return false;
    this.#states.set(stream, status);
    return true;
  }

  // start: undefined before the history gave it and once the pass ended, when
  // nothing is later. later: the streams after the last one that began, since
  // the source is past the ones before it. A stream whose source cannot say how
  // current it is counts as a later one until then: elt does not read it, and
  // says so only at the end (elt #10071). done: also those that a pass before
  // loaded and this one does not read again. A stream that did not load
  // completely is in none of them: it is not done, and the pass does not read
  // it again.
  phases(start: RecordedStart | undefined): Phases {
    const { streams } = this.#connection;
    const read = streams.filter((name) => start?.streams.has(name) === true);
    const later = read.slice(
      read.findLastIndex((name) => this.#states.has(name)) + 1,
    );
    return {
      done: streams.filter(
        (name) =>
          this.#states.get(name) === 'complete' ||
          (this.#before.has(name) &&
            !this.#states.has(name) &&
            !later.includes(name)),
      ),
      now: streams.filter((name) => this.#states.get(name) === 'running'),
      later,
    };
  }
}

// The name of a stream in words, as addressMetadata gives Address metadata: a
// stream has no title of its own.
function inWords(stream: string): string {
  const words = stream
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])|[_-]+/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Saves what the passes of one connector that run in this process do, each
// time a stream begins or ends, for the status that any process of this Mac
// reads. It never fails a pass: when a start cannot be read or phases cannot be
// saved, the status says that the progress is unreported.
export class PassProgressReport {
  readonly #settings: Settings;
  readonly #connector: string;
  // Both by the name of the connection. A pass that ended stays while another
  // runs, so that what it loaded stays done; a start is there once the history
  // gave it, until its pass ends.
  readonly #passes = new Map<string, ConnectionPass>();
  readonly #starts = new Map<string, RecordedStart>();
  readonly #reads = new WaitGroup();

  constructor(settings: Settings, connector: string) {
    this.#settings = settings;
    this.#connector = connector;
  }

  started({ connection }: PassStarted): void {
    const pass = new ConnectionPass(
      connection,
      new Set(this.#passes.get(connection.name)?.phases(undefined).done),
    );
    this.#passes.set(connection.name, pass);
    void this.#readStart(pass, connection);
  }

  heard(progress: CopyProgress): void {
    if (this.#passes.get(progress.connection.name)?.heard(progress) === true)
      this.#save();
  }

  // The saved phases name one running pass, so they are saved again under one
  // that still runs.
  ended({ name }: { readonly name: string }): void {
    this.#passes.get(name)?.end();
    this.#starts.delete(name);
    if (this.#passes.values().every(({ ended }) => ended.aborted))
      this.#passes.clear();
    else this.#save();
  }

  // Resolves once no start is being read; the end of a pass ends its read.
  async settled(): Promise<void> {
    await this.#reads.wait({ signal: undefined });
  }

  async #readStart(
    pass: ConnectionPass,
    { name, destination }: PassStarted['connection'],
  ): Promise<void> {
    if (!(destination instanceof PostgresDestination)) return;
    using _read = this.#reads.add();
    try {
      const start = await recordedStart(destination.url, name, pass.ended);
      if (pass.ended.aborted) return;
      this.#starts.set(name, start);
      this.#save();
    } catch (error) {
      if (!pass.ended.aborted) warn(error);
    }
  }

  // Nothing while no stream is read, or before the history gave a start.
  #save(): void {
    const [start] = this.#starts.values();
    const passes = [...this.#passes].map(([name, pass]) =>
      pass.phases(this.#starts.get(name)),
    );
    const now = passes.flatMap((phases) => phases.now);
    if (start === undefined || now.length === 0) return;
    try {
      this.#settings.progress.save(this.#connector, {
        passStartedAt: start.at,
        done: passes.flatMap(({ done }) => done).map(inWords),
        now: now.map(inWords).join(', '),
        later: passes.flatMap(({ later }) => later).map(inWords),
      });
    } catch (error) {
      warn(error);
    }
  }
}

// elt tells that a pass started once the history recorded it, but not when it
// started (elt #10071), so the newest attempt of the connection is that pass. A
// stream with no description is one that its source does not have, so the pass
// does not read it. Once ended aborts, the read ends and rejects.
//
// The client, with its socket, is a copy of client() in status.ts, with ended as
// its signal: change both.
async function recordedStart(
  url: string,
  connection: string,
  ended: AbortSignal,
): Promise<RecordedStart> {
  await using sql = postgres(url, {
    max: 1,
    query_timeout: 30,
    onnotice: () => {},
    // An end of the client leaves a connection that a silent host does not
    // answer open for 30 seconds, and with it the process; ended closes it.
    async socket(_, host, port) {
      const socket = connect({ host, port, signal: ended });
      await once(socket, 'connect');
      socket.setNoDelay(true);
      // postgres.js types an end whose last bytes are optional, which none of
      // Node's overloads is.
      const end = socket.end.bind(socket);
      return Object.assign(socket, {
        end: (last = new Uint8Array()) => end(last),
      });
    },
  });
  const [attempt] = await sql<
    { readonly at: Date; readonly streams: readonly string[] }[]
  >`
    SELECT a.started_at AS at, ARRAY(
      SELECT c.stream FROM marts.extraction_coverage c
      WHERE c.attempt_id = a.attempt_id AND c.description IS NOT NULL
    ) AS streams
    FROM marts.sync_attempts a WHERE a.connector = ${connection}
    ORDER BY a.attempt_id DESC LIMIT 1`;
  if (attempt === undefined)
    throw new TypeError(`The sync history has no attempt of ${connection}`);
  return { at: attempt.at, streams: new Set(attempt.streams) };
}

function warn(error: unknown): void {
  process.emitWarning('The progress of a running pass could not be told', {
    type: 'PassProgressWarning',
    code: 'CONTEXT_COMPILER_PASS_PROGRESS',
    detail: Error.isError(error) ? error.message : String(error),
  });
}
