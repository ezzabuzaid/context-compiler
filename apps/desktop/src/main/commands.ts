import { WaitGroup, type WaitOptions, untilAborted } from '@zukhruf/async';
import { Command, ExitError } from '@zukhruf/process';
import { dialog, shell } from 'electron';
import log from 'electron-log/node';
import { z } from 'zod';

import type { LastingProblem, NotifyLimit } from '../contract/alerts.ts';
import type { Currency, Permission } from '../contract/connectors.ts';
import type { Answer, Desktop, SyncOutcome } from '../contract/desktop.ts';
import type { Feed } from '../contract/feed.ts';
import type { ChoiceList, Narrowing } from '../contract/narrowing.ts';
import { settled } from '../contract/settled.ts';
import type { Cli } from './cli.ts';
import type { StatusFeed } from './feed.ts';
import {
  choiceLists,
  nothing,
  rowCount,
  syncLines,
} from './schemas/answers.ts';

type Site = Parameters<Desktop['openSite']>[0];

const sites: Readonly<Record<Site, string>> = {
  // Where Google Cloud makes the OAuth client that the CLI signs in with.
  'google-cloud': 'https://console.cloud.google.com/apis/credentials',
  instagram: 'https://www.instagram.com/',
};

// setup saves the selection and then clears what the one before it loaded. It
// ends with 1 also when only the clear failed, and then its answer still names
// what it saved. That is no refusal: the status says what is wrong, and the next
// sync clears it.
const saved = z.union([
  nothing,
  z
    .object({
      exitCode: z.literal(1),
      stdout: z
        .string()
        .transform((stdout, context): unknown => {
          try {
            return JSON.parse(stdout);
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            context.addIssue({ code: 'custom', message: error.message });
            return z.NEVER;
          }
        })
        .pipe(z.object({ connectors: z.array(z.unknown()) })),
    })
    .transform(() => null),
]);

// What the user can do from the page, the tray or a notification. A command
// outlives the window that asked for it: only quit ends it. What it changed
// comes back through the feed, and a failure is a refusal with the reason.
export class Commands implements Omit<Desktop, 'onFeed' | 'onOpen'> {
  readonly #cli: Cli;
  readonly #feed: StatusFeed;
  readonly #quit: AbortSignal;
  readonly #running = new WaitGroup();

  constructor(cli: Cli, feed: StatusFeed, quit: AbortSignal) {
    this.#cli = cli;
    this.#feed = feed;
    this.#quit = quit;
  }

  // Resolves once no command runs, so the processes they started have ended.
  async settled(options: WaitOptions): Promise<void> {
    await this.#running.wait(options);
  }

  // Not through #answer: the feed logs its own failure.
  async retryFeed(): Promise<Answer> {
    await this.#feed.restart();
    const { current } = this.#feed;
    return current.kind === 'ended'
      ? { kind: 'refused', message: current.message }
      : { kind: 'done', value: null };
  }

  enable(connector: string): Promise<Answer> {
    return this.#run(['enable', connector]);
  }

  disable(connector: string): Promise<Answer> {
    return this.#run(['disable', connector]);
  }

  sync(connector: string): Promise<Answer<SyncOutcome>> {
    return this.#answer(async () => {
      const [outcome] = await this.#sync(['--connector', connector]);
      if (outcome === undefined)
        throw new Error(`The sync gave no result for ${connector}.`);
      return outcome;
    });
  }

  syncAll(): Promise<Answer<readonly SyncOutcome[]>> {
    return this.#answer(() => this.#sync([]));
  }

  choices(connector: string): Promise<Answer<readonly ChoiceList[]>> {
    return this.#answer(() =>
      this.#cli.run(['options', connector], choiceLists, this.#quit),
    );
  }

  narrow(connector: string, narrowing: Narrowing): Promise<Answer> {
    return this.#answer(async () => {
      await this.#cli.run(
        ['setup', '--connector', connector, ...narrowingFlags(narrowing)],
        saved,
        this.#quit,
      );
      // Not awaited, so a sync that fails never says that nothing was saved.
      // Not through #sync, which refuses while background sync has the
      // connector: here that is no failure, because background sync loads it.
      void this.#answer(() =>
        this.#cli.run(
          ['sync', '--connector', connector],
          syncLines,
          this.#quit,
        ),
      );
      return null;
    });
  }

  countRows(connector: string): Promise<Answer<number>> {
    return this.#answer(() =>
      this.#cli.run(
        ['delete', connector, '--data', '--dry-run'],
        rowCount,
        this.#quit,
      ),
    );
  }

  deleteData(connector: string): Promise<Answer> {
    return this.#run(['delete', connector, '--data']);
  }

  startBackgroundSync(): Promise<Answer> {
    return this.#run(['sync', 'watch', 'start']);
  }

  stopBackgroundSync(): Promise<Answer> {
    return this.#run(['sync', 'watch', 'stop']);
  }

  restartBackgroundSync(): Promise<Answer> {
    return this.#run(['sync', 'watch', 'restart']);
  }

  openBackgroundLog(): Promise<Answer> {
    return this.#answer(async () => {
      const failed = await shell.openPath(backgroundLog(this.#feed.current));
      if (failed !== '') throw new Error(failed);
      return null;
    });
  }

  openApp(connector: string): Promise<Answer> {
    return this.#answer(async () => {
      const { app, bundle } = closedApp(this.#feed.current, connector);
      const name = `open ${app}`;
      const ended = await new Command('/usr/bin/open', ['-b', bundle], {
        name,
        // Nothing of this app's environment is for the other app.
        env: {},
        clock: globalThis,
      }).run({ signal: this.#quit });
      if (ended.exitCode !== 0) throw new ExitError(name, ended);
      return null;
    });
  }

  openPermissionSettings(permission: Permission): Promise<Answer> {
    return this.#answer(async () => {
      await shell.openExternal(settingsPane(this.#feed.current, permission));
      return null;
    });
  }

  openSite(site: Site): Promise<Answer> {
    return this.#answer(async () => {
      await shell.openExternal(sites[site]);
      return null;
    });
  }

  chooseSpeechModel(model: string | null): Promise<Answer> {
    return this.#run(['speech-model', model ?? 'off']);
  }

  chooseGoogleClient(): Promise<Answer<'signed-in' | 'cancelled'>> {
    return this.#answer(async () => {
      // With no parent window, because the command outlives the window.
      const { filePaths } = await untilAborted(
        dialog.showOpenDialog({
          properties: ['openFile'],
          filters: [{ name: 'JSON', extensions: ['json'] }],
        }),
        this.#quit,
      );
      const [file] = filePaths;
      if (file === undefined) return 'cancelled';
      await this.#cli.run(
        ['google', 'sign-in', '--client', file],
        nothing,
        this.#quit,
      );
      return 'signed-in';
    });
  }

  signInToGoogle(): Promise<Answer> {
    return this.#run(['google', 'sign-in']);
  }

  notifyAfter(limit: NotifyLimit): Promise<Answer> {
    return this.#run(['notify', 'after', limit]);
  }

  // Only a notification asks for it, so it is no function of the page. The kind
  // goes too, because contacts names a connector and a permission.
  snooze(problem: LastingProblem): Promise<Answer> {
    return this.#run([
      'notify',
      'snooze',
      problem.kind,
      problem.kind === 'connector' ? problem.connector : problem.permission,
    ]);
  }

  #run(args: readonly string[]): Promise<Answer> {
    return this.#answer(() => this.#cli.run(args, nothing, this.#quit));
  }

  async #sync(args: readonly string[]): Promise<readonly SyncOutcome[]> {
    const lines = await this.#cli.run(['sync', ...args], syncLines, this.#quit);
    const outcomes = lines.filter((line) => 'kind' in line);
    const watched = lines.some(
      (line) => 'status' in line && line.status === 'watched',
    );
    if (outcomes.length === 0 && watched)
      throw new Error(
        'Background sync is running, so it decides when to sync. Turn it off to sync now.',
      );
    return outcomes;
  }

  async #answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
    using _running = this.#running.add();
    try {
      return { kind: 'done', value: await work() };
    } catch (error) {
      // Nothing else reports it to the terminal, where the log is silent.
      console.error('A command failed:', error);
      log.error('A command failed:', error);
      return {
        kind: 'refused',
        message: Error.isError(error) ? error.message : String(error),
      };
    }
  }
}

// Each value is in one word with its flag, because an id can start with a dash.
function narrowingFlags({
  accountIds,
  collectionIds,
  since,
  until,
  attachments,
}: Narrowing): readonly string[] {
  return [
    ...(accountIds ?? []).map((id) => `--account=${id}`),
    ...(collectionIds ?? []).map((id) => `--collection=${id}`),
    ...(since === null ? [] : [`--since=${since}`]),
    ...(until === null ? [] : [`--until=${until}`]),
    ...(attachments ? [] : ['--no-attachments']),
  ];
}

function backgroundLog(feed: Feed): string {
  if (feed.kind === 'open' && 'log' in feed.backgroundSync)
    return feed.backgroundSync.log;
  throw new Error('Background sync has no failure to show the log of.');
}

function settingsPane(feed: Feed, permission: Permission): string {
  if (feed.kind === 'open' && feed.permissions.kind === 'read')
    for (const status of feed.permissions.all)
      if (status.permission === permission) return status.settings;
  throw new Error('The settings of this permission are not known yet.');
}

function closedApp(
  feed: Feed,
  name: string,
): Extract<Currency, { kind: 'closed' }> {
  if (feed.kind === 'open' && feed.imports.kind === 'reachable') {
    const connector = feed.imports.connectors.get(name);
    if (connector?.kind === 'on') {
      const state = settled(connector.state);
      if (state.kind !== 'waiting' && state.loaded?.currency.kind === 'closed')
        return state.loaded.currency;
    }
  }
  throw new Error(`No closed app is known for ${name}.`);
}
