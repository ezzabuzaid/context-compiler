import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { type TestContext, describe, test } from 'node:test';

import { poll } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';
import type * as electron from 'electron';
import { type Page, chromium } from 'playwright';
import { z } from 'zod';

// The built, unpackaged app, the Electron that runs it and the built CLI it
// runs, which desktop:e2e builds first.
const appFolder = resolve(import.meta.dirname, '..');
const electronApp = resolve(
  z.string().parse(createRequire(import.meta.url)('electron')),
  '../../..',
);
const cliEntry = resolve(import.meta.dirname, '../../cli/dist/main.js');
// The PATH a Mac app gets from launchd, so the app finds nothing that only a
// developer's shell has.
const launchdPath = '/usr/bin:/bin:/usr/sbin:/sbin';

function errorCode(error: unknown): unknown {
  return Error.isError(error) && 'code' in error ? error.code : undefined;
}

async function command(
  file: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  const { stdout } = await new Command(file, args, {
    env: { PATH: launchdPath },
    clock: globalThis,
  }).run({ signal });
  return stdout;
}

const reply = z.object({
  id: z.number().optional(),
  error: z.object({ message: z.string() }).optional(),
  result: z
    .object({
      result: z.object({ value: z.unknown().optional() }).optional(),
      exceptionDetails: z
        .object({
          text: z.string(),
          exception: z
            .object({ description: z.string().optional() })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

// The main process over the Node.js inspector protocol, which the inspect
// fuse of the npm Electron leaves on. A call runs in the main process with
// Electron's modules, as Playwright's electron.evaluate does. Each call opens
// its own session and closes it: a process that ends while a session is open
// waits for the debugger to disconnect, so no session outlives a call.
class Main {
  readonly #url: string;

  constructor(url: string) {
    this.#url = url;
  }

  async send(method: string, params: object = {}): Promise<unknown> {
    const socket = new WebSocket(this.#url);
    try {
      await new Promise((open, fail) => {
        socket.addEventListener('open', open, { once: true });
        socket.addEventListener('error', fail, { once: true });
      });
      const answered = Promise.withResolvers<unknown>();
      socket.addEventListener('message', ({ data }) => {
        const message = reply.parse(JSON.parse(String(data)));
        if (message.id !== 1) return;
        const failure =
          message.error?.message ??
          message.result?.exceptionDetails?.exception?.description ??
          message.result?.exceptionDetails?.text;
        if (failure === undefined)
          answered.resolve(message.result?.result?.value);
        else answered.reject(new Error(failure));
      });
      socket.addEventListener('close', () =>
        answered.reject(new Error('The main process closed its inspector.')),
      );
      socket.send(JSON.stringify({ id: 1, method, params }));
      return await answered.promise;
    } finally {
      socket.close();
    }
  }

  async call<T, A>(
    schema: z.ZodType<T>,
    body: (modules: typeof electron, arg: A) => unknown,
    arg: A,
  ): Promise<T> {
    return schema.parse(
      await this.send('Runtime.evaluate', {
        expression: `(${body.toString()})(require('electron'), ${JSON.stringify(arg)})`,
        awaitPromise: true,
        returnByValue: true,
        includeCommandLineAPI: true,
      }),
    );
  }
}

type App = {
  readonly pid: number;
  readonly page: Page;
  readonly main: Main;
  // A second launch, as the user's, that ends once it handed off.
  launchAgain(): Promise<void>;
};

// Runs body against the app started in its own HOME and profile, so it never
// meets the installed Context Compiler's single-instance lock or the user's
// stores. LaunchServices starts it hidden (open -j), so no launch puts a
// window on screen or takes the focus, and the app is no child of the test:
// the test drives it over its inspector and its DevTools port, and stops it
// by its pid. The test's deadline kills it, and a failure shows its stderr,
// which a boot crash leaves as its only trace.
async function withApp(
  t: TestContext,
  home: string,
  body: (app: App) => Promise<void>,
): Promise<void> {
  const env = Object.entries({
    HOME: home,
    PATH: launchdPath,
    ELECTRON_RENDERER_URL: '',
    CONTEXT_COMPILER_CLI: JSON.stringify([process.execPath, cliEntry]),
  }).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  const args = [appFolder, `--user-data-dir=${join(home, 'user-data')}`];
  const stderr = join(home, 'electron.log');
  const logged = (pattern: RegExp) =>
    poll(
      async () =>
        pattern.exec(
          await readFile(stderr, 'utf8').catch((error: unknown) => {
            if (errorCode(error) === 'ENOENT') return '';
            throw error;
          }),
        )?.[1],
      { interval: 50, signal: t.signal, clock: globalThis },
    );
  await command(
    '/usr/bin/open',
    [
      '-j',
      '-n',
      '-a',
      electronApp,
      '--stderr',
      stderr,
      ...env,
      '--args',
      ...args,
      '--inspect=0',
      '--remote-debugging-port=0',
    ],
    t.signal,
  );
  const main = new Main(await logged(/Debugger listening on (\S+)/));
  // Electron waits for the inspector's client before it runs the main module.
  await main.send('Runtime.runIfWaitingForDebugger');
  const pid = await main.call(z.number(), () => process.pid, undefined);
  const kill = () => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (errorCode(error) !== 'ESRCH') throw error;
    }
  };
  t.signal.addEventListener('abort', kill, { once: true });
  try {
    await using browser = await chromium.connectOverCDP(
      await logged(/DevTools listening on (\S+)/),
    );
    const [context] = browser.contexts();
    assert.ok(context);
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    await body({
      pid,
      page,
      main,
      launchAgain: async () => {
        await command(
          '/usr/bin/open',
          [
            '-W',
            '-j',
            '-n',
            '-a',
            electronApp,
            '--stderr',
            join(home, 'second.log'),
            ...env,
            '--args',
            ...args,
          ],
          t.signal,
        );
      },
    });
  } catch (error) {
    t.diagnostic(`Electron's stderr:\n${await readFile(stderr, 'utf8')}`);
    throw error;
  } finally {
    t.signal.removeEventListener('abort', kill);
    await stop(pid, t.signal);
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return false;
    throw error;
  }
}

async function stop(pid: number, signal: AbortSignal): Promise<void> {
  try {
    process.kill(pid, 'SIGTERM');
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return;
    throw error;
  }
  await poll(async () => (alive(pid) ? undefined : true), {
    interval: 50,
    signal,
    clock: globalThis,
  });
}

// The windows of the app that are on screen, as the window server lists
// them, without the menu bar's status item, which sits on a higher layer.
async function windowsOnScreen(
  pid: number,
  signal: AbortSignal,
): Promise<number> {
  const stdout = await command(
    '/usr/bin/osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      'function run([pid]) { ObjC.import("CoreGraphics"); return ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID))).filter((window) => window.kCGWindowOwnerPID === Number(pid) && window.kCGWindowLayer === 0).length; }',
      String(pid),
    ],
    signal,
  );
  return Number(stdout.trim());
}

// How the app ended, as launchd, which started it for LaunchServices and
// reaps it, records it, such as "exited due to SIGTERM | sent by
// Electron[123], ran for 4000ms".
async function launchdEnd(
  pid: number,
  since: Date,
  signal: AbortSignal,
): Promise<string> {
  const entry = z.object({ eventMessage: z.string() });
  return poll(
    async () => {
      const stdout = await command(
        '/usr/bin/log',
        [
          'show',
          '--start',
          since.toLocaleString('sv'),
          '--style',
          'ndjson',
          '--predicate',
          `process == "launchd" AND subsystem BEGINSWITH "gui/" AND subsystem ENDSWITH " [${pid}]" AND eventMessage BEGINSWITH "exited"`,
        ],
        signal,
      );
      return stdout
        .split('\n')
        .flatMap((line) => {
          const found =
            line === '' ? undefined : entry.safeParse(JSON.parse(line));
          return found?.success ? [found.data.eventMessage] : [];
        })
        .at(0);
    },
    { interval: 250, signal, clock: globalThis },
  );
}

// The pid of the app in front, as macOS's lsappinfo reports it.
async function frontPid(signal: AbortSignal): Promise<number> {
  const front = (await command('/usr/bin/lsappinfo', ['front'], signal)).trim();
  const info = await command(
    '/usr/bin/lsappinfo',
    ['info', '-only', 'pid', front],
    signal,
  );
  return Number(/pid = (\d+)/.exec(info)?.[1]);
}

// Each test starts its own app with its own HOME, profile and ports.
describe('the desktop app', { concurrency: true }, () => {
  test('the page is isolated from Node, keeps to its own origin and gets no permission', async (t) => {
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });
    const requests: string[] = [];
    await using server = Object.assign(
      createServer((request, response) => {
        requests.push(String(request.url));
        response.end();
      }),
      {
        async [Symbol.asyncDispose](this: ReturnType<typeof createServer>) {
          this.closeAllConnections();
          await new Promise((done) => this.close(done));
        },
      },
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    await withApp(t, home.path, async ({ page, main, pid }) => {
      // Act
      const response = await page.reload();
      const isolation = await page.evaluate(() => ({
        process: typeof Reflect.get(window, 'process'),
        require: typeof Reflect.get(window, 'require'),
        ipcRenderer: typeof Reflect.get(window, 'ipcRenderer'),
        bridge: Object.keys(window.desktop).sort(),
        isSecureContext,
      }));
      const injected = await page.evaluate(() => {
        const script = document.createElement('script');
        script.textContent = "document.body.dataset.injected = 'yes'";
        document.body.append(script);
        return document.body.dataset.injected;
      });
      const evaluated = await page.evaluate(
        () =>
          new Promise<string>((done) => {
            // A page task avoids DevTools' CSP exemption during evaluate().
            setTimeout(() => {
              try {
                done(
                  String(Reflect.apply(globalThis.eval, undefined, ['1 + 1'])),
                );
              } catch {
                done('blocked');
              }
            }, 0);
          }),
      );
      const popup = await page.evaluate(
        () => window.open('https://example.invalid') === null,
      );
      await page.evaluate(() => {
        window.location.assign('https://example.invalid/top');
      });
      // The page's own reload, as Vite's full reload in development: the load
      // never comes when the navigation guard prevents it.
      await Promise.all([
        page.waitForEvent('load'),
        page.evaluate(() => {
          window.location.reload();
        }),
      ]);
      // Notifications, which no Permissions-Policy of the page lists, so only
      // the session's handlers deny it: the check for query(), the request for
      // requestPermission().
      const permission = await page.evaluate(async () => ({
        checked: (await navigator.permissions.query({ name: 'notifications' }))
          .state,
        requested: await Notification.requestPermission(),
      }));
      const outside = await main.call(
        z.string(),
        async ({ session }, url) =>
          session.defaultSession.fetch(url).then(
            (response) => `status ${response.status}`,
            (error: unknown) => String(error),
          ),
        `http://127.0.0.1:${address.port}/probe`,
      );
      const traversal = await main.call(
        z.number(),
        async ({ net }) => {
          const response = await net.fetch(
            'cc-host://app/%2e%2e%2fmain/main.mjs',
          );
          return response.status;
        },
        undefined,
      );
      const windows = await main.call(
        z.number(),
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
        undefined,
      );
      const onScreen = await windowsOnScreen(pid, t.signal);

      // Assert
      assert.deepEqual(isolation, {
        process: 'undefined',
        require: 'undefined',
        ipcRenderer: 'undefined',
        bridge: ['status'],
        isSecureContext: true,
      });
      const policy = response?.headers()['content-security-policy'] ?? '';
      assert.match(policy, /script-src 'self'/);
      assert.match(policy, /connect-src 'none'/);
      assert.doesNotMatch(policy, /unsafe-eval/);
      assert.equal(injected, undefined);
      assert.equal(evaluated, 'blocked');
      assert.equal(popup, true);
      assert.equal(page.url(), 'cc-host://app/index.html');
      assert.equal(windows, 1);
      assert.deepEqual(permission, { checked: 'denied', requested: 'denied' });
      assert.match(outside, /ERR_BLOCKED_BY_CLIENT/);
      assert.deepEqual(requests, []);
      assert.equal(traversal, 404);
      assert.equal(onScreen, 0);
    });
  });

  test('the window opens in the background, lists the connectors of the real CLI, and a second launch hands off and brings it forward', async (t) => {
    // Arrange: a connector of the user in the test's HOME, which only a CLI that
    // reads this HOME lists.
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
      files: {
        'Library/Application Support/Context Compiler/Connectors/photos/package.json':
          JSON.stringify({
            type: 'module',
            exports: './photos-connector.ts',
            contextCompiler: { name: 'photos', title: 'Photos' },
          }),
        'Library/Application Support/Context Compiler/Connectors/photos/photos-connector.ts':
          readFileSync(
            resolve(
              import.meta.dirname,
              '../../../packages/connectors/manifest/src/fixtures/photos/photos-connector.ts',
            ),
            'utf8',
          ),
      },
    });
    await withApp(t, home.path, async ({ page, main, pid, launchAgain }) => {
      const state = z.object({ windows: z.number(), focused: z.boolean() });
      const windowState = ({ BrowserWindow }: typeof electron) => {
        const all = BrowserWindow.getAllWindows();
        return {
          windows: all.length,
          focused: all.some((window) => window.isFocused()),
        };
      };

      // Act
      await page.getByRole('listitem').filter({ hasText: 'Photos' }).waitFor();
      const titles = await page.getByRole('listitem').allTextContents();
      const launched = {
        front: await frontPid(t.signal),
        onScreen: await windowsOnScreen(pid, t.signal),
        window: await main.call(state, windowState, undefined),
      };
      await launchAgain();
      await poll(
        () =>
          main.call(
            z.literal(true).optional(),
            ({ BrowserWindow }) => {
              const [window] = BrowserWindow.getAllWindows();
              return window?.isVisible() && window.isFocused()
                ? true
                : undefined;
            },
            undefined,
          ),
        { interval: 50, signal: t.signal, clock: globalThis },
      );
      // Forward only as long as the check takes: hiding gives the focus back.
      const forward = await main.call(
        state,
        ({ app, BrowserWindow }) => {
          const all = BrowserWindow.getAllWindows();
          const found = {
            windows: all.length,
            focused: all.some((window) => window.isFocused()),
          };
          app.hide();
          return found;
        },
        undefined,
      );

      // Assert
      assert.ok(titles.some((title) => title.startsWith('Photos')));
      assert.ok(titles.some((title) => title.startsWith('Accounts')));
      assert.notEqual(launched.front, pid);
      assert.equal(launched.onScreen, 0);
      assert.deepEqual(launched.window, { windows: 1, focused: false });
      assert.deepEqual(forward, { windows: 1, focused: true });
    });
  });

  test('the bridge refuses a page of another origin', async (t) => {
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });
    await withApp(t, home.path, async ({ page, main, pid }) => {
      // A load that main starts skips will-navigate. The session blocks it, and
      // the window commits Chromium's error page, whose main frame the preload
      // still gives the bridge.
      await main.call(
        z.undefined(),
        async ({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          await window?.webContents
            .loadURL('https://example.invalid/')
            .catch((error: unknown) => {
              if (!(
                Error.isError(error) &&
                'code' in error &&
                error.code === 'ERR_BLOCKED_BY_CLIENT'
              ))
                throw error;
            });
        },
        undefined,
      );
      // loadURL rejects at the block, before the error page commits. Only the
      // commit is awaited: waiting on the blocked navigation itself throws its
      // ERR_BLOCKED_BY_CLIENT whenever that event comes first.
      await poll(
        async () => (page.url().startsWith('chrome-error:') ? true : undefined),
        { interval: 50, signal: t.signal, clock: globalThis },
      );
      await page.waitForLoadState();

      // Act
      const call = await page.evaluate(() =>
        window.desktop.status().then(
          () => 'resolved',
          (error: unknown) => String(error),
        ),
      );
      const onScreen = await windowsOnScreen(pid, t.signal);

      // Assert
      assert.match(call, /status refused a call from null\./);
      assert.equal(onScreen, 0);
    });
  });

  test('SIGTERM stops the CLI, refuses new calls and then ends the app by the signal', async (t) => {
    // Arrange: a connector of the user that never finishes loading holds the
    // page's status call. It notes its pid and the SIGTERM of the CLI, which
    // the drain sends; the CLI then ends only at the stop's SIGKILL, 5 s
    // later. An app that does not drain ends at once, before the CLI.
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
      files: {
        'Library/Application Support/Context Compiler/Connectors/hang/package.json':
          JSON.stringify({
            type: 'module',
            exports: './hang.ts',
            contextCompiler: { name: 'hang', title: 'Hang' },
          }),
        'Library/Application Support/Context Compiler/Connectors/hang/hang.ts': `
import { renameSync, writeFileSync } from 'node:fs';
process.on('SIGTERM', () => writeFileSync(process.env.HOME + '/stopping', ''));
writeFileSync(process.env.HOME + '/pid.part', String(process.pid));
renameSync(process.env.HOME + '/pid.part', process.env.HOME + '/pid');
await new Promise(() => setInterval(() => {}, 60_000));
`,
      },
    });
    const appears = (name: string) =>
      poll(
        () =>
          readFile(join(home.path, name), 'utf8').catch((error: unknown) => {
            if (errorCode(error) === 'ENOENT') return undefined;
            throw error;
          }),
        { interval: 50, signal: t.signal, clock: globalThis },
      );
    await withApp(t, home.path, async ({ page, pid }) => {
      const cliPid = Number(await appears('pid'));
      const onScreen = await windowsOnScreen(pid, t.signal);
      const since = new Date();

      // Act: a shell's or launchd's stop, while the CLI runs, and a call that
      // the page starts during the drain.
      process.kill(pid, 'SIGTERM');
      await appears('stopping');
      const late = await page
        .evaluate(() =>
          window.desktop.status().then(
            () => 'resolved',
            (error: unknown) => String(error),
          ),
        )
        .catch((error: unknown) => String(error));
      const end = await launchdEnd(pid, since, t.signal);

      // Assert
      assert.equal(onScreen, 0);
      assert.throws(() => process.kill(cliPid, 0), { code: 'ESRCH' });
      assert.match(late, /The app quit\./);
      // The app raised the signal again itself after the drain, so it was not
      // the test's SIGTERM that ended it.
      assert.match(
        end,
        new RegExp(`^exited due to SIGTERM \\| sent by Electron\\[${pid}\\]`),
      );
    });
  });
});
