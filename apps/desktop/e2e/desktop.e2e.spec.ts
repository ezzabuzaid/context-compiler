import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { type TestContext, describe, test } from 'node:test';

import { poll, timeout, untilAborted } from '@zukhruf/async';
import { TemporaryFiles, isErrno } from '@zukhruf/fs';
import { Command, ExitError } from '@zukhruf/process';
import { Postgres } from '@zukhruf/testing/postgres';
import { type ElectronApplication, type Page, _electron } from 'playwright';
import { z } from 'zod';

// The built, unpackaged app, which desktop:e2e builds first, the Electron that
// runs it and the CLI it runs: the real commands over a warehouse that a test
// names, since the CLI's entry script names the user's own.
const appFolder = resolve(import.meta.dirname, '..');
const electronApp = resolve(
  z.string().parse(createRequire(import.meta.url)('electron')),
  '../../..',
);
const startCli = resolve(
  import.meta.dirname,
  '../../cli/src/testing/start-cli.ts',
);
const warehouses = new Postgres({ environment: process.env });
// The PATH a Mac app gets from launchd, so the app finds nothing that only a
// developer's shell has.
const launchdPath = '/usr/bin:/bin:/usr/sbin:/sbin';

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

type App = {
  readonly pid: number;
  readonly page: Page;
  readonly main: ElectronApplication;
  // A second launch, as the user's, that ends once it handed off.
  readonly launchAgain: () => Promise<void>;
};

// Runs body against the app started in its own HOME and profile and over its
// own warehouse, so it never meets the installed Context Compiler's
// single-instance lock or the user's stores. hidden-electron.sh starts it, so
// no launch puts a window on screen or takes the focus. The app is no child of
// the test: the test's deadline kills it by its pid, and a failure shows its
// stderr.
async function withApp(
  t: TestContext,
  home: string,
  body: (app: App) => Promise<void>,
): Promise<void> {
  const executablePath = join(appFolder, 'scripts/hidden-electron.sh');
  const args = [appFolder, `--user-data-dir=${join(home, 'user-data')}`];
  await using warehouse = await warehouses.database({ signal: t.signal });
  // In a HOME of its own, since the CLI loads the connectors that a test put in
  // the app's.
  const started = await new Command(
    process.execPath,
    [
      startCli,
      warehouse.connectionString,
      join(home, 'Library/Application Support/Context Compiler/Imports'),
    ],
    {
      env: { HOME: join(home, 'installer'), PATH: launchdPath },
      clock: globalThis,
    },
  ).run({ signal: t.signal });
  if (started.exitCode !== 0) throw new ExitError('start-cli', started);
  const env = {
    HOME: home,
    PATH: launchdPath,
    ELECTRON_APP: electronApp,
    ELECTRON_RENDERER_URL: '',
    CONTEXT_COMPILER_CLI: started.stdout,
  };
  await using main = await _electron.launch({ executablePath, args, env });
  let stderr = '';
  main.process().stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });
  const pid = await main.evaluate(() => process.pid);
  const kill = () => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (!isErrno(error, 'ESRCH')) throw error;
    }
  };
  t.signal.addEventListener('abort', kill, { once: true });
  try {
    await body({
      pid,
      page: await main.firstWindow(),
      main,
      launchAgain: async () => {
        await new Command(executablePath, args, {
          env,
          clock: globalThis,
        }).run({ signal: t.signal });
      },
    });
  } catch (error) {
    t.diagnostic(`Electron's stderr:\n${stderr}`);
    throw error;
  } finally {
    t.signal.removeEventListener('abort', kill);
  }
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
async function launchdEnd(pid: number, signal: AbortSignal): Promise<string> {
  const entry = z.object({ eventMessage: z.string() });
  return poll(
    async () => {
      const stdout = await command(
        '/usr/bin/log',
        [
          'show',
          '--last',
          '1m',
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

// Whether the screen of this user's login session is locked, as the window
// server publishes it in the I/O Registry. Only a locked session has the key.
async function screenIsLocked(signal: AbortSignal): Promise<boolean> {
  const sessions = z
    .array(
      z.object({
        kCGSSessionUserIDKey: z.number(),
        CGSSessionScreenIsLocked: z.boolean().optional(),
      }),
    )
    .parse(
      JSON.parse(
        await command(
          '/bin/sh',
          [
            '-c',
            'ioreg -n Root -d1 -a | plutil -extract IOConsoleUsers json -o - -',
          ],
          signal,
        ),
      ),
    );
  return sessions.some(
    (session) =>
      session.kCGSSessionUserIDKey === process.getuid?.() &&
      session.CGSSessionScreenIsLocked === true,
  );
}

// Each test starts its own app with its own HOME, profile and ports.
describe('the desktop app', { concurrency: true }, () => {
  test('the page is isolated from Node, keeps to its own origin and gets no permission', async (t) => {
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });
    const requests: string[] = [];
    await using server = createServer((request, response) => {
      requests.push(String(request.url));
      response.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = z.object({ port: z.number() }).parse(server.address());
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
            window.addEventListener(
              'message',
              () => {
                try {
                  // The policy refuses text compiled by Function as it refuses
                  // eval, by the same unsafe-eval.
                  Reflect.construct(Function, ['return 1 + 1']);
                  done('compiled');
                } catch {
                  done('blocked');
                }
              },
              { once: true },
            );
            window.postMessage(null);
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
      const outside = await main.evaluate(
        async ({ session }, url) =>
          session.defaultSession.fetch(url).then(
            (response) => `status ${response.status}`,
            (error: unknown) => String(error),
          ),
        `http://127.0.0.1:${port}/probe`,
      );
      const traversal = await main.evaluate(async ({ net }) => {
        const response = await net.fetch(
          'cc-host://app/%2e%2e%2fmain/main.mjs',
        );
        return response.status;
      });
      const windows = await main.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
      );
      const onScreen = await windowsOnScreen(pid, t.signal);

      // Assert
      assert.deepEqual(isolation, {
        process: 'undefined',
        require: 'undefined',
        ipcRenderer: 'undefined',
        bridge: [
          'choices',
          'chooseGoogleClient',
          'chooseSpeechModel',
          'countRows',
          'deleteData',
          'disable',
          'enable',
          'narrow',
          'notifyAfter',
          'onFeed',
          'onOpen',
          'openApp',
          'openBackgroundLog',
          'openPermissionSettings',
          'openSite',
          'restartBackgroundSync',
          'retryFeed',
          'signInToGoogle',
          'startBackgroundSync',
          'stopBackgroundSync',
          'sync',
          'syncAll',
        ],
        isSecureContext: true,
      });
      const policy = response?.headers()['content-security-policy'] ?? '';
      assert.match(policy, /script-src 'self'/);
      assert.match(policy, /connect-src 'none'/);
      assert.doesNotMatch(policy, /unsafe-eval/);
      assert.equal(injected, undefined);
      assert.equal(evaluated, 'blocked');
      assert.equal(popup, true);
      assert.equal(page.url(), 'cc-host://app/');
      assert.equal(windows, 1);
      assert.deepEqual(permission, { checked: 'denied', requested: 'denied' });
      assert.match(outside, /ERR_BLOCKED_BY_CLIENT/);
      assert.deepEqual(requests, []);
      assert.equal(traversal, 404);
      assert.equal(onScreen, 0);
    });
  });

  test('the window opens in the background and lists the connectors of the real CLI', async (t) => {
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
    await withApp(t, home.path, async ({ page, main, pid }) => {
      // Act
      await page.getByRole('link').filter({ hasText: 'Photos' }).waitFor();
      const links = await page.getByRole('link').allTextContents();
      const launched = {
        front: await frontPid(t.signal),
        onScreen: await windowsOnScreen(pid, t.signal),
        window: await main.evaluate(({ BrowserWindow }) => {
          const all = BrowserWindow.getAllWindows();
          return {
            windows: all.length,
            focused: all.some((window) => window.isFocused()),
          };
        }),
      };

      // Assert
      assert.ok(links.some((text) => text.includes('Photos')));
      assert.ok(links.some((text) => text.includes('Accounts')));
      assert.notEqual(launched.front, pid);
      assert.equal(launched.onScreen, 0);
      assert.deepEqual(launched.window, { windows: 1, focused: false });
    });
  });

  test('a second launch hands off and brings the window forward', async (t) => {
    if (await screenIsLocked(t.signal)) {
      t.skip('the screen is locked, and macOS gives no app the focus');
      return;
    }
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });
    await withApp(t, home.path, async ({ main, launchAgain }) => {
      // Act
      // The event and not the state: a Space change can take the focus away
      // again at once. The handle exists only once the listener is registered.
      const focus = await main.evaluateHandle(({ app, BrowserWindow }) => ({
        forward: new Promise<{ windows: number; visible: boolean }>((done) => {
          app.once('browser-window-focus', (_event, window) => {
            done({
              windows: BrowserWindow.getAllWindows().length,
              visible: window.isVisible(),
            });
          });
        }),
      }));
      await launchAgain();
      using limit = timeout(10_000, { clock: globalThis, ref: true });
      const forward = await untilAborted(
        focus.evaluate(({ forward }) => forward),
        limit.signal,
      ).catch((error: unknown) => {
        if (!limit.signal.aborted) throw error;
        throw new Error(
          'No window of the app got the focus in the 10 s after the second launch: browser-window-focus did not come.',
          { cause: error },
        );
      });
      // Forward only as long as the check takes: hiding gives the focus back.
      await main.evaluate(({ app }) => {
        app.hide();
      });

      // Assert
      assert.deepEqual(forward, { windows: 1, visible: true });
    });
  });

  test('the bridge refuses a page of another origin, and the log says so', async (t) => {
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });
    await withApp(t, home.path, async ({ page, main, pid }) => {
      // A load that main starts skips will-navigate. The session blocks it, and
      // the window commits Chromium's error page, whose main frame the preload
      // still gives the bridge.
      await main.evaluate(async ({ BrowserWindow }) => {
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
      });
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
        window.desktop.retryFeed().then(
          () => 'resolved',
          (error: unknown) => String(error),
        ),
      );
      const onScreen = await windowsOnScreen(pid, t.signal);
      const log = await readFile(
        join(home.path, 'user-data/logs/main.log'),
        'utf8',
      );

      // Assert
      assert.match(call, /retryFeed refused a call from null\./);
      assert.match(log, /retryFeed refused a call from null\./);
      assert.equal(onScreen, 0);
    });
  });

  test("a failed start is on stderr and in the profile's log, and the app exits 1", async (t) => {
    // Arrange
    await using home = await new TemporaryFiles().directory('cc-e2e-', {
      parent: '/tmp',
    });

    // Act: the app ends before it is ready, so it shows no window, and the
    // test starts Electron itself to read its exit code.
    const { exitCode, stderr } = await new Command(
      join(electronApp, 'Contents/MacOS/Electron'),
      [appFolder, `--user-data-dir=${join(home.path, 'user-data')}`],
      {
        env: {
          HOME: home.path,
          PATH: launchdPath,
          CONTEXT_COMPILER_CLI: 'not JSON',
        },
        clock: globalThis,
      },
    ).run({ signal: t.signal });
    const log = await readFile(
      join(home.path, 'user-data/logs/main.log'),
      'utf8',
    );

    // Assert
    const failure =
      /Error: CONTEXT_COMPILER_CLI must name the CLI as a JSON argv array/;
    assert.equal(exitCode, 1);
    assert.match(stderr, failure);
    assert.match(log, failure);
  });

  test('SIGTERM stops the CLI, refuses new calls and then ends the app by the signal', async (t) => {
    // Arrange: a connector of the user that never finishes loading holds the
    // feed of the status. It notes its pid and the SIGTERM of the CLI, which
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
            if (isErrno(error, 'ENOENT')) return undefined;
            throw error;
          }),
        { interval: 50, signal: t.signal, clock: globalThis },
      );
    await withApp(t, home.path, async ({ page, pid }) => {
      const cliPid = Number(await appears('pid'));
      const onScreen = await windowsOnScreen(pid, t.signal);

      // Act: a shell's or launchd's stop, while the CLI runs, and a call that
      // the page starts during the drain.
      process.kill(pid, 'SIGTERM');
      await appears('stopping');
      const late = await page
        .evaluate(() =>
          window.desktop.retryFeed().then(
            () => 'resolved',
            (error: unknown) => String(error),
          ),
        )
        .catch((error: unknown) => String(error));
      const end = await launchdEnd(pid, t.signal);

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
