import { dirname, join } from 'node:path';

import { untilAborted } from '@zukhruf/async';
import { Shutdown } from '@zukhruf/shutdown';
import { app, protocol } from 'electron';
import { z } from 'zod';

import type { Feed } from '../contract/feed.ts';
import { Cli } from './cli.ts';
import { Commands } from './commands.ts';
import { StatusFeed } from './feed.ts';
import { serveHost } from './host-protocol.ts';
import { Ipc } from './ipc.ts';
import { Notifications } from './notifications/notifications.ts';
import { Refusals } from './notifications/refusals.ts';
import { narrowing, notifyLimit, permission } from './schemas/lines.ts';
import { Tray } from './tray/tray.ts';
import { MainWindow, pageOrigins, secure } from './window.ts';

// Electron keeps only the last call, so this is the only one.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cc-host',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

// The packaged CLI is the single executable beside the app's.
const cli = new Cli(
  app.isPackaged
    ? [join(dirname(app.getPath('exe')), 'context-compiler')]
    : checkoutCli(process.env.CONTEXT_COMPILER_CLI),
  process.env,
);

// A checkout names its CLI in CONTEXT_COMPILER_CLI as a JSON argv array. A
// plain `electron apps/desktop` sets nothing, so the failure names the
// variable and its form, not only what the parse expected.
function checkoutCli(value: string | undefined): [string, ...string[]] {
  try {
    return z.tuple([z.string()], z.string()).parse(JSON.parse(value ?? 'null'));
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof z.ZodError))
      throw error;
    throw new Error(
      `CONTEXT_COMPILER_CLI must name the CLI as a JSON argv array, such as ["node","apps/cli/dist/main.js"]; it is ${value === undefined ? 'not set' : JSON.stringify(value)}.`,
      { cause: error },
    );
  }
}

// Runs the app once this module has loaded. Electron emits ready only after
// the main module and its top-level awaits have finished, so a wait for ready
// must not hold the module.
export async function run(): Promise<void> {
  if (app.requestSingleInstanceLock()) await start();
  else app.quit();
}

async function start(): Promise<void> {
  await app.whenReady();
  // Electron's own SIGINT, SIGTERM and SIGHUP handlers quit the app with exit
  // 0, and they replace the listeners that Node.js adds before ready. A
  // Shutdown made after ready replaces them in turn: a stop drains, and then
  // the process dies by the signal, as AGENTS.md "Entry points run without
  // Nx" asks.
  const shutdown = new Shutdown();
  shutdown.signal.addEventListener('abort', () => app.quit(), { once: true });
  secure();
  serveHost(join(app.getAppPath(), 'dist/renderer'));
  // An accessory app, as LSUIElement makes the installed one: no Dock icon,
  // and a launch leaves the focus with the app the user is in.
  app.setActivationPolicy('accessory');

  const quit = new AbortController();
  const feed = new StatusFeed(cli);
  const commands = new Commands(cli, feed, quit.signal);
  // Nothing tells the app that the user did what it waits for in another app, so
  // the feed reads again when the user comes back from there. Once the app
  // quits, a new process would outlive the drain.
  const window = new MainWindow(() => {
    if (!quit.signal.aborted && waitsForAnotherApp(feed.current))
      void feed.restart();
  });
  const refusals = new Refusals(quit.signal);
  const host = { feed, commands, window, refusals };
  answerPage(new Ipc(pageOrigins, quit.signal), host);
  const tray = new Tray(host);
  const notifications = new Notifications();
  feed.on('change', (change) => {
    window.send('feed', change);
    notifications.update(host);
  });

  // The feed and the commands that run stop their CLI processes before the app
  // ends; the bound covers a process that outlives the stop's grace. A stop's
  // quit drains as the menu's Quit does. The drain ends with exit(), which emits
  // no second before-quit; after a stop, the Shutdown then raises its signal
  // again.
  app.on('before-quit', (event) => {
    event.preventDefault();
    if (quit.signal.aborted) return;
    quit.abort(new Error('The app quit.'));
    const bound = AbortSignal.timeout(10_000);
    void Promise.all([
      commands.settled({ signal: bound }),
      untilAborted(feed[Symbol.asyncDispose](), bound),
    ])
      .catch((error: unknown) => {
        if (!(Error.isError(error) && error.name === 'TimeoutError'))
          throw error;
      })
      .finally(() => {
        tray[Symbol.dispose]();
        app.exit(0);
      });
  });
  // The tray keeps the app when its window closes.
  app.on('window-all-closed', () => {});
  app.on('second-instance', () => window.bringForward());
  app.on('activate', () => window.bringForward());
  window.showInactive();
}

// Whether something is missing that the user gives only in another app: a
// permission in System Settings, or the chosen speech model. Setup shows each
// also while no connector that is on needs it, so it counts then too.
function waitsForAnotherApp(feed: Feed): boolean {
  if (feed.kind === 'ended') return false;
  const { permissions, voiceNotes } = feed;
  return (
    (permissions.kind === 'read' &&
      permissions.all.some(({ granted }) => !granted)) ||
    voiceNotes.kind === 'chosen-missing'
  );
}

// The CLI cannot take it for an option.
const word = z.string().regex(/^[^-]/);
const none = z.tuple([]);
const oneWord = z.tuple([word]);

function answerPage(
  ipc: Ipc,
  {
    feed,
    commands,
    window,
  }: {
    readonly feed: StatusFeed;
    readonly commands: Commands;
    readonly window: MainWindow;
  },
): void {
  ipc.handle('followFeed', none, async () =>
    window.send('feed', { kind: 'whole', feed: feed.current }),
  );
  ipc.handle('followOpen', none, async () => window.listens());
  ipc.handle('retryFeed', none, () => commands.retryFeed());
  ipc.handle('enable', oneWord, (connector) => commands.enable(connector));
  ipc.handle('disable', oneWord, (connector) => commands.disable(connector));
  ipc.handle('sync', oneWord, (connector) => commands.sync(connector));
  ipc.handle('syncAll', none, () => commands.syncAll());
  ipc.handle('choices', oneWord, (connector) => commands.choices(connector));
  ipc.handle('narrow', z.tuple([word, narrowing]), (connector, chosen) =>
    commands.narrow(connector, chosen),
  );
  ipc.handle('countRows', oneWord, (connector) =>
    commands.countRows(connector),
  );
  ipc.handle('deleteData', oneWord, (connector) =>
    commands.deleteData(connector),
  );
  ipc.handle('startBackgroundSync', none, () => commands.startBackgroundSync());
  ipc.handle('stopBackgroundSync', none, () => commands.stopBackgroundSync());
  ipc.handle('restartBackgroundSync', none, () =>
    commands.restartBackgroundSync(),
  );
  ipc.handle('openBackgroundLog', none, () => commands.openBackgroundLog());
  ipc.handle('openApp', oneWord, (connector) => commands.openApp(connector));
  ipc.handle('openPermissionSettings', z.tuple([permission]), (name) =>
    commands.openPermissionSettings(name),
  );
  ipc.handle(
    'openSite',
    z.tuple([z.enum(['google-cloud', 'instagram'])]),
    (site) => commands.openSite(site),
  );
  ipc.handle('chooseSpeechModel', z.tuple([word.nullable()]), (model) =>
    commands.chooseSpeechModel(model),
  );
  ipc.handle('chooseGoogleClient', none, () => commands.chooseGoogleClient());
  ipc.handle('signInToGoogle', none, () => commands.signInToGoogle());
  ipc.handle('notifyAfter', z.tuple([notifyLimit]), (limit) =>
    commands.notifyAfter(limit),
  );
}
