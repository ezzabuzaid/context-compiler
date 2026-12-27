import { Calendars, Contacts, FullDiskAccess, Reminders } from '@zukhruf/tcc';

import {
  type Connection,
  type CopyOutcome,
  type Target,
  errorMessage,
} from '@eltjs/elt';
import {
  CalendarUnavailableError,
  RemindersUnavailableError,
} from '@eltjs/sdk-apple-eventkit';
import { StoreUnavailableError } from '@eltjs/sdk-macos-app-database';
import { CrawlError } from '@eltjs/sdk-web-crawler';
import {
  type Connector,
  GoogleSignInMissingError,
  type Permission,
  refusesGoogleSession,
} from '@workspace/connector/connector';
import type { Settings } from '@workspace/settings';

import { type Meaning, combineMeanings } from './status/cause.ts';

// By the name that macOS gives the service: a store of elt holds a service of
// elt's own copy of @zukhruf/tcc, which instanceof does not know. A copy of the
// pairs lives in the CLI's facts/permissions.ts, which reads the grant of each:
// change both.
const permissions: ReadonlyMap<string, Permission> = new Map([
  [new FullDiskAccess().name, 'full-disk-access'],
  [new Contacts().name, 'contacts'],
  [new Calendars().name, 'calendars'],
  [new Reminders().name, 'reminders'],
]);

// All here get errors as the objects that were thrown, and save what their
// classes and fields mean beside their text, since the sync history
// and the settings keep only that.

// The error of an import that failed with no pass, once the settings have it as
// a failure to connect, when it is one.
export function keepCause(
  settings: Settings,
  { name }: Connector,
  error: unknown,
): void {
  const text = errorMessage(error);
  saving(() => {
    settings.causes.importFailed(name, text);
    settings.explainConnectionFailure(name, text, saved(classify(error)));
  });
}

// The error of an import that failed since its connector is not loaded. That is
// no failure to connect, which only a host that loads the connector can have.
export function keepUnloaded(
  settings: Settings,
  connector: string,
  error: string,
): void {
  saving(() => {
    settings.causes.importFailed(connector, error);
  });
}

// The causes of the passes of one import, which one process runs at a time.
export class PassCauses {
  readonly #settings: Settings;
  readonly #connector: string;
  // The errors of each connection's failures with no pass that stood when its
  // running pass started and did not come again since: all that the pass can
  // settle.
  readonly #stood = new Map<string, Set<string>>();

  constructor(settings: Settings, { name }: Connector) {
    this.#settings = settings;
    this.#connector = name;
  }

  started({ name }: Connection<Target>): void {
    this.#stood.delete(name);
    saving(() => {
      this.#stood.set(name, new Set(this.#settings.causes.passErrors(name)));
    });
  }

  // The error of a connection that gave no pass, as the sync history has it. It
  // can come while a pass runs, as when the change signal of one stream fails.
  failed({ name }: Connection<Target>, error: unknown): void {
    const text = errorMessage(error);
    this.#stood.get(name)?.delete(text);
    saving(() => {
      this.#settings.causes.passFailed(
        this.#connector,
        name,
        text,
        saved(classify(error)),
      );
    });
  }

  ended(
    { name, streams: copied }: Connection<Target>,
    outcomes: readonly CopyOutcome<Target>[],
  ): void {
    const streams = streamEnds(outcomes);
    const everyStream = copied.every((each) =>
      streams.some(({ stream }) => stream === each),
    );
    saving(() => {
      this.#settings.causes.passEnded(this.#connector, name, {
        streams,
        settled: everyStream ? [...(this.#stood.get(name) ?? [])] : [],
      });
    });
  }
}

// How each stream of a pass ended. A stream that a stop cancelled says nothing.
function streamEnds(
  outcomes: readonly CopyOutcome<Target>[],
): Parameters<Settings['causes']['passEnded']>[2]['streams'] {
  const ended = outcomes
    .filter(({ cancelled }) => !cancelled)
    .map(({ copy, failures }) => ({
      stream: copy.from.name,
      errors: failures.map(({ error }) => errorMessage(error)),
      meaning: combineMeanings(failures.map(({ error }) => classify(error))),
    }));
  // A stream can end with no error in a pass that could not reach the site: one
  // of the crawl itself, such as its routes or its failures, or one with nothing
  // to read. elt does not tell it from a stream that loaded, nor do its rows,
  // since the crawl's failures are rows too. So none of them counts as loaded
  // until a pass that reaches the site reads it.
  const outage = ended.find(
    ({ meaning }) => meaning?.kind === 'site-unreachable',
  )?.meaning;
  return ended.map(({ stream, errors, meaning }) => {
    const failed = errors.length > 0;
    const cause = saved(failed ? meaning : outage);
    return {
      stream,
      explained:
        cause === null
          ? null
          : { error: failed ? errors.join('\n') : null, cause },
    };
  });
}

function saved(meaning: Meaning | undefined): string | null {
  return meaning === undefined ? null : JSON.stringify(meaning);
}

// A cause that cannot be saved, as on a full disk, is a warning: a pass
// publishes its end to a diagnostics channel, where a throw ends the process
// and every import it runs.
function saving(save: () => void): void {
  try {
    save();
  } catch (failure) {
    process.emitWarning('The cause of a failure could not be saved', {
      type: 'FailureCauseWarning',
      code: 'CONTEXT_COMPILER_FAILURE_CAUSE',
      detail: errorMessage(failure),
    });
  }
}

// undefined: neither the class nor a field of the error tells it.
function classify(error: unknown): Meaning | undefined {
  if (error instanceof StoreUnavailableError) {
    if (error.missing) return { kind: 'no-data' };
    const { service } = error.store;
    const permission = service && permissions.get(service.name);
    return permission && { kind: 'no-access', permission };
  }
  if (error instanceof CalendarUnavailableError)
    return { kind: 'no-access', permission: 'calendars' };
  if (error instanceof RemindersUnavailableError)
    return { kind: 'no-access', permission: 'reminders' };
  if (error instanceof GoogleSignInMissingError || refusesGoogleSession(error))
    return { kind: 'no-google-sign-in' };
  if (error instanceof CrawlError)
    return !error.page && error.reason.kind === 'connection-failed'
      ? { kind: 'site-unreachable', site: new URL(error.url).host }
      : undefined;
  // A crawl throws the errors of all its requests as one. A page with no answer
  // tells nothing of its site, since other pages can load, but it also denies
  // nothing that a starting URL with no connection tells.
  if (error instanceof AggregateError)
    return combineMeanings(
      error.errors.filter((each) => !isUnansweredPage(each)).map(classify),
    );
  return undefined;
}

function isUnansweredPage(error: unknown): boolean {
  return (
    error instanceof CrawlError &&
    error.page &&
    (error.reason.kind === 'connection-failed' ||
      error.reason.kind === 'no-response')
  );
}
