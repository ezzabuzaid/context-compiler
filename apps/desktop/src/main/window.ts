import { join } from 'node:path';

import { BrowserWindow, app, nativeTheme, session } from 'electron';
import log from 'electron-log/node';

import type { Place } from '../contract/desktop.ts';
import type { Pushes } from '../preload/calls.ts';
import { hostOrigin } from './host-protocol.ts';

// Read only in development: a packaged app never loads a page from a server. An
// empty variable names no server.
const { ELECTRON_RENDERER_URL: rendererUrl } = process.env;
const devServer =
  app.isPackaged || rendererUrl === '' ? undefined : rendererUrl;
const devOrigin =
  devServer === undefined ? undefined : new URL(devServer).origin;
// The origins the page may load from and call main from.
export const pageOrigins: ReadonlySet<string> = new Set([
  hostOrigin,
  ...(devOrigin === undefined ? [] : [devOrigin]),
]);
// How each URL of those origins starts.
const pagePrefixes = Array.from(pageOrigins, (origin) => `${origin}/`);

type Page =
  | { readonly kind: 'closed' }
  // It does not listen for places yet. place: where it goes once it does; null
  // when nobody asked for a place.
  | {
      readonly kind: 'loading';
      readonly window: BrowserWindow;
      readonly place: Place | null;
    }
  | { readonly kind: 'listening'; readonly window: BrowserWindow };

// The one window of the app. After it closed, a request opens a new one.
export class MainWindow {
  readonly #focused: () => void;
  #page: Page = { kind: 'closed' };

  constructor(focused: () => void) {
    this.#focused = focused;
    nativeTheme.on('updated', () => {
      if (this.#page.kind !== 'closed')
        this.#page.window.setBackgroundColor(background());
    });
  }

  // Leaves the focus with the app the user is in, as at launch.
  showInactive(): void {
    this.#window().showInactive();
  }

  // Only a request of the user brings the window forward: the tray, a
  // notification, a second launch or a reopen.
  bringForward(): void {
    const window = this.#window();
    if (window.isMinimized()) window.restore();
    window.show();
    app.focus({ steal: true });
  }

  open(place: Place): void {
    this.bringForward();
    if (this.#page.kind === 'loading') this.#page = { ...this.#page, place };
    else this.send('open', place);
  }

  listens(): void {
    if (this.#page.kind !== 'loading') return;
    const { window, place } = this.#page;
    this.#page = { kind: 'listening', window };
    if (place !== null) this.send('open', place);
  }

  send<Channel extends keyof Pushes>(
    channel: Channel,
    value: Pushes[Channel],
  ): void {
    if (this.#page.kind !== 'closed')
      this.#page.window.webContents.send(channel, value);
  }

  #window(): BrowserWindow {
    if (this.#page.kind !== 'closed') return this.#page.window;
    const window = openWindow();
    this.#page = { kind: 'loading', window, place: null };
    window.on('focus', this.#focused);
    window.on('closed', () => {
      this.#page = { kind: 'closed' };
    });
    // A reload ends the page that listened.
    window.webContents.on(
      'did-start-navigation',
      ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument && this.#page.kind === 'listening')
          this.#page = { kind: 'loading', window, place: null };
      },
    );
    return window;
  }
}

// The page gets no permission, no download and no request outside its own
// origin.
export function secure(): void {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, _name, callback) =>
    callback(false),
  );
  defaultSession.setPermissionCheckHandler(() => false);
  defaultSession.on('will-download', (event) => event.preventDefault());
  const allowed = [
    ...pagePrefixes,
    ...(devOrigin === undefined
      ? []
      : [`${devOrigin.replace(/^http/, 'ws')}/`]),
  ];
  defaultSession.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !allowed.some((prefix) => url.startsWith(prefix)) }),
  );
}

// What the window shows before the page paints: the kit's --background, in hex,
// since Electron reads no oklch and takes white instead.
function background(): string {
  return nativeTheme.shouldUseDarkColors ? '#0a0a0a' : '#ffffff';
}

function openWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Context Compiler',
    // The page draws the bar. The buttons, 14 px high, stand in the middle of
    // the strip of 52 px that app-shell.tsx leaves above the sidebar.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 19 },
    width: 1180,
    height: 880,
    // The smallest window of GitHub Desktop, which has the same sidebar and bar.
    // The design draws no frame below 1180 px, and below 768 px the kit hides
    // the sidebar.
    minWidth: 960,
    minHeight: 660,
    backgroundColor: background(),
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
    if (!pagePrefixes.some((prefix) => event.url.startsWith(prefix)))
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
  // The page's router reads the path, and its first page is /.
  void window.loadURL(devServer ?? `${hostOrigin}/`);
  return window;
}
