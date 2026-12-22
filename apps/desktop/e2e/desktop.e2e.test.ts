import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { type TestContext, test } from 'node:test';

import { poll } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';
import { type ElectronApplication, _electron } from 'playwright';

// The built, unpackaged app and the built CLI it runs, which desktop:e2e
// builds first.
const appFolder = resolve(import.meta.dirname, '..');
const cliEntry = resolve(import.meta.dirname, '../../cli/dist/main.js');
// The PATH a Mac app gets from launchd, so the app finds nothing that only a
// developer's shell has.
const launchdPath = '/usr/bin:/bin:/usr/sbin:/sbin';

type App = {
  readonly application: ElectronApplication;
  readonly env: Record<string, string>;
  readonly args: readonly string[];
};

// Runs body against the app started in its own HOME and profile, so it never
// meets the installed Context Compiler's single-instance lock or the user's
// stores. The test's deadline kills Electron, and a failure shows Electron's
// end and stderr, which a boot crash leaves as its only trace.
async function withApp(
  t: TestContext,
  home: string,
  body: (app: App) => Promise<void>,
): Promise<void> {
  const env = {
    HOME: home,
    PATH: launchdPath,
    ELECTRON_RENDERER_URL: '',
    CONTEXT_COMPILER_CLI: JSON.stringify([process.execPath, cliEntry]),
  };
  const args = [appFolder, `--user-data-dir=${join(home, 'user-data')}`];
  const application = await _electron.launch({ args, env, cwd: home });
  const electron = application.process();
  const stderr: string[] = [];
  electron.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    stderr.push(chunk);
  });
  const kill = () => electron.kill('SIGKILL');
  t.signal.addEventListener('abort', kill, { once: true });
  try {
    await body({ application, env, args });
  } catch (error) {
    t.diagnostic(
      `Electron ended with ${String(electron.exitCode ?? electron.signalCode)}; stderr:\n${stderr.join('')}`,
    );
    throw error;
  } finally {
    t.signal.removeEventListener('abort', kill);
    await application.close();
  }
}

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
  await withApp(t, home.path, async (app) => {
    const page = await app.application.firstWindow();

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
    const outside = await app.application.evaluate(
      async ({ session }, url) =>
        session.defaultSession.fetch(url).then(
          (response) => `status ${response.status}`,
          (error: unknown) => String(error),
        ),
      `http://127.0.0.1:${address.port}/probe`,
    );
    const traversal = await app.application.evaluate(async ({ net }) => {
      const response = await net.fetch('cc-host://app/%2e%2e%2fmain/main.mjs');
      return response.status;
    });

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
    assert.equal(app.application.windows().length, 1);
    assert.deepEqual(permission, { checked: 'denied', requested: 'denied' });
    assert.match(outside, /ERR_BLOCKED_BY_CLIENT/);
    assert.deepEqual(requests, []);
    assert.equal(traversal, 404);
  });
});

// The pid of the app in front, as macOS's lsappinfo reports it.
async function frontPid(signal: AbortSignal): Promise<number> {
  const lsappinfo = (args: readonly string[]) =>
    new Command('/usr/bin/lsappinfo', args, {
      env: { PATH: launchdPath },
      clock: globalThis,
    }).run({ signal });
  const front = (await lsappinfo(['front'])).stdout.trim();
  const info = (await lsappinfo(['info', '-only', 'pid', front])).stdout;
  return Number(/pid = (\d+)/.exec(info)?.[1]);
}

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
  await withApp(t, home.path, async (app) => {
    const page = await app.application.firstWindow();
    const electron = app.application.process();

    // Act
    await page.getByRole('listitem').filter({ hasText: 'Photos' }).waitFor();
    const titles = await page.getByRole('listitem').allTextContents();
    const launched = {
      front: await frontPid(t.signal),
      window: await app.application.evaluate(({ BrowserWindow }) => {
        const [window] = BrowserWindow.getAllWindows();
        return { visible: window?.isVisible(), focused: window?.isFocused() };
      }),
    };
    const second = await new Command(electron.spawnfile, app.args, {
      env: app.env,
      clock: globalThis,
      cwd: home.path,
    }).run({
      signal: t.signal,
    });
    const windows = app.application.windows().length;
    await poll(
      () =>
        app.application.evaluate(({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          return window?.isVisible() && window.isFocused() ? true : undefined;
        }),
      { interval: 50, signal: t.signal, clock: globalThis },
    );

    // Assert
    assert.ok(titles.some((title) => title.startsWith('Photos')));
    assert.ok(titles.some((title) => title.startsWith('Accounts')));
    assert.notEqual(launched.front, electron.pid);
    assert.deepEqual(launched.window, { visible: true, focused: false });
    assert.equal(second.exitCode, 0);
    assert.equal(windows, 1);
  });
});

test('the bridge refuses a page of another origin', async (t) => {
  // Arrange
  await using home = await new TemporaryFiles().directory('cc-e2e-', {
    parent: '/tmp',
  });
  await withApp(t, home.path, async (app) => {
    const page = await app.application.firstWindow();
    // A load that main starts skips will-navigate. The session blocks it, and
    // the window commits Chromium's error page, whose main frame the preload
    // still gives the bridge.
    await app.application.evaluate(async ({ BrowserWindow }) => {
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
    // loadURL rejects at the block, before the error page commits.
    await page.waitForURL((url) => url.protocol === 'chrome-error:');
    await page.waitForLoadState();

    // Act
    const call = await page.evaluate(() =>
      window.desktop.status().then(
        () => 'resolved',
        (error: unknown) => String(error),
      ),
    );

    // Assert
    assert.match(call, /status refused a call from null\./);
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
          if (
            Error.isError(error) &&
            'code' in error &&
            error.code === 'ENOENT'
          )
            return undefined;
          throw error;
        }),
      { interval: 50, signal: t.signal, clock: globalThis },
    );
  await withApp(t, home.path, async (app) => {
    const page = await app.application.firstWindow();
    const electron = app.application.process();
    const electronPid = electron.pid;
    assert.ok(electronPid !== undefined);
    const cliPid = Number(await appears('pid'));

    // Act: a shell's or launchd's stop, while the CLI runs, and a call that
    // the page starts during the drain.
    const closed = app.application.waitForEvent('close');
    process.kill(electronPid, 'SIGTERM');
    await appears('stopping');
    const late = await page
      .evaluate(() =>
        window.desktop.status().then(
          () => 'resolved',
          (error: unknown) => String(error),
        ),
      )
      .catch((error: unknown) => String(error));
    await closed;

    // Assert
    assert.throws(() => process.kill(cliPid, 0), { code: 'ESRCH' });
    assert.match(late, /The app quit\./);
    assert.deepEqual(
      { exitCode: electron.exitCode, signalCode: electron.signalCode },
      { exitCode: null, signalCode: 'SIGTERM' },
    );
  });
});
