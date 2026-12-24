import { dirname, join } from 'node:path';

import { untilAborted } from '@zukhruf/async';
import { Shutdown } from '@zukhruf/shutdown';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  nativeImage,
  protocol,
  session,
} from 'electron';
import log from 'electron-log/node';
import { z } from 'zod';

import type { StatusChange } from '../desktop-api.ts';
import { Cli } from './cli.ts';
import { hostOrigin, serveHost } from './host-protocol.ts';
import { Ipc } from './ipc.ts';
import { StatusFeed } from './status-feed.ts';

// Electron keeps only the last call, so this is the only one.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cc-host',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

// Read only in development: a packaged app never loads a page from a server. An
// empty variable names no server.
const { ELECTRON_RENDERER_URL: rendererUrl } = process.env;
const devServer =
  app.isPackaged || rendererUrl === '' ? undefined : rendererUrl;
const devOrigin =
  devServer === undefined ? undefined : new URL(devServer).origin;
// The origins the page may load from and call main from.
const pageOrigins: ReadonlySet<string> = new Set([
  hostOrigin,
  ...(devOrigin === undefined ? [] : [devOrigin]),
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
  let window: BrowserWindow | undefined;
  // One channel for the whole status and each change, because one channel
  // keeps its order.
  const push = (change: StatusChange) =>
    window?.webContents.send('status', change);
  const feed = new StatusFeed(cli, push);
  const ipc = new Ipc(pageOrigins);
  ipc.handle('status:follow', async () => push(feed.status));
  ipc.handle('status:retry', async () => feed.retry());

  // An accessory app, as LSUIElement makes the installed one: no Dock icon,
  // and a launch leaves the focus with the app the user is in.
  app.setActivationPolicy('accessory');
  const open = () => openWindow(() => (window = undefined));
  // Only a request of the user brings the window forward: the tray's Open
  // Window, a second launch or a reopen.
  const bringForward = () => {
    window ??= open();
    if (window.isMinimized()) window.restore();
    window.show();
    app.focus({ steal: true });
  };
  const tray = new Tray(nativeImage.createEmpty());
  tray.setTitle('CC');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Window', click: bringForward },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );

  // The feed and the calls in flight stop their CLI processes before the app
  // ends; the bound covers a process that outlives the stop's grace. A stop's
  // quit drains as the menu's Quit does. The drain ends with exit(), which emits
  // no second before-quit; after a stop, the Shutdown then raises its signal
  // again.
  let draining = false;
  app.on('before-quit', (event) => {
    event.preventDefault();
    if (draining) return;
    draining = true;
    const bound = AbortSignal.timeout(10_000);
    void Promise.all([
      ipc.abort(new Error('The app quit.'), bound),
      untilAborted(feed[Symbol.asyncDispose](), bound),
    ])
      .catch((error: unknown) => {
        if (!(Error.isError(error) && error.name === 'TimeoutError'))
          throw error;
      })
      .finally(() => {
        tray.destroy();
        app.exit(0);
      });
  });
  // The tray keeps the app when its window closes.
  app.on('window-all-closed', () => {});
  app.on('second-instance', bringForward);
  app.on('activate', bringForward);
  window = open();
  window.showInactive();
}

// The page gets no permission, no download and no request outside its own
// origin.
function secure(): void {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, _name, callback) =>
    callback(false),
  );
  defaultSession.setPermissionCheckHandler(() => false);
  defaultSession.on('will-download', (event) => event.preventDefault());
  const allowed = [
    ...[...pageOrigins].map((origin) => `${origin}/`),
    ...(devOrigin === undefined
      ? []
      : [`${devOrigin.replace(/^http/, 'ws')}/`]),
  ];
  defaultSession.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !allowed.some((prefix) => url.startsWith(prefix)) }),
  );
}

function openWindow(closed: () => void): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Context Compiler',
    width: 1100,
    height: 720,
    // The caller shows it: inactive at launch, forward on request.
    show: false,
    webPreferences: {
      preload: join(app.getAppPath(), 'dist/preload/preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The page may reload itself, as Vite's full reload does in development;
  // it never leaves its origins. Node's URL gives cc-host an origin of null,
  // so the check compares the prefix of the URL Chromium normalized.
  const leave = (event: { url: string; preventDefault(): void }) => {
    if (![...pageOrigins].some((origin) => event.url.startsWith(`${origin}/`)))
      event.preventDefault();
  };
  webContents.on('will-navigate', leave);
  webContents.on('will-frame-navigate', leave);
  webContents.on('will-attach-webview', (event) => event.preventDefault());
  webContents.on(
    'console-message',
    ({ level, message, sourceId, lineNumber }) => {
      const line = `${message} (${sourceId}:${lineNumber})`;
      if (level === 'error') log.error(line);
      else if (level === 'warning') log.warn(line);
    },
  );
  window.on('closed', closed);
  void window.loadURL(devServer ?? `${hostOrigin}/index.html`);
  return window;
}
