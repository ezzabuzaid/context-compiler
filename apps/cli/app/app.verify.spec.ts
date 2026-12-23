import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { describe, test } from 'node:test';

import { extractFile, getRawHeader, listPackage } from '@electron/asar';
import { FuseState, getCurrentFuseWire } from '@electron/fuses';
import { poll } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Command, type Completed, ExitError } from '@zukhruf/process';
import { init, parse } from 'es-module-lexer';
import { chromium } from 'playwright';
import { z } from 'zod';

// The app that cli:verify-app builds first.
const built = resolve(
  import.meta.dirname,
  '../dist/macos/Context Compiler.app',
);
// The PATH a Mac app gets from launchd, so the app finds nothing that only a
// developer's shell has.
const launchdPath = '/usr/bin:/bin:/usr/sbin:/sbin';

async function run(
  file: string,
  args: readonly string[],
  options: { env?: Record<string, string>; cwd?: string; input?: string } = {},
): Promise<Completed> {
  const completed = await new Command(file, args, {
    env: options.env ?? { PATH: launchdPath },
    cwd: options.cwd,
    clock: globalThis,
  }).run({ input: options.input });
  if (completed.exitCode !== 0) throw new ExitError(file, completed);
  return completed;
}

// A copy of the built app in a temporary folder outside the repository, with
// a home folder beside it. An app inside the repository finds the
// repository's node_modules, so a module that the app lacks would not fail,
// and a binary started there finds the npm electron package.
async function copyApp() {
  const folder = await new TemporaryFiles().directory('cc-verify-', {
    parent: '/tmp',
    files: { 'home/.keep': '' },
  });
  const app = join(folder.path, 'Context Compiler.app');
  await run('/usr/bin/ditto', ['--clone', built, app]);
  return {
    app,
    home: join(folder.path, 'home'),
    async [Symbol.asyncDispose]() {
      try {
        await unregister(app);
      } finally {
        await folder[Symbol.asyncDispose]();
      }
    },
  };
}

// LaunchServices registers the copy when open starts it, and keeps the record
// of the removed copy, with the bundle identifier of the installed app.
async function unregister(app: string): Promise<void> {
  const lsregister =
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  const completed = await new Command(lsregister, ['-u', app], {
    env: { PATH: launchdPath },
    clock: globalThis,
  }).run();
  // -10814 (kLSApplicationNotFoundErr): no test opened this copy.
  if (completed.exitCode !== 0 && !completed.stderr.includes('-10814'))
    throw new ExitError(lsregister, completed);
}

// The real path of each Mach-O file of the app, relative to Contents. The
// links of a framework's folders lead to the same files. The build has its
// own classifier; this one stays separate so that a fault in the build's
// cannot hide a file from the check (docs/copied-from-text2sql-mac-signing.md).
async function machOFiles(contents: string): Promise<string[]> {
  const files = (
    await readdir(contents, { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const { stdout } = await run(
    '/usr/bin/file',
    ['--no-pad', '--print0', '--files-from', '-'],
    { input: files.join('\n') },
  );
  const machO = stdout
    .split('\n')
    .map((line) => line.split('\0'))
    .filter(([, type]) => /^:\s*Mach-O /.test(type ?? ''))
    .map(([path]) => path ?? '');
  const real = await Promise.all(machO.map((path) => realpath(path)));
  return [...new Set(real.map((path) => relative(contents, path)))].sort();
}

async function designatedRequirement(path: string): Promise<string> {
  const { stdout } = await run('/usr/bin/codesign', ['--display', '-r-', path]);
  const found = /^designated => (.+)$/m.exec(stdout)?.[1];
  assert.ok(found !== undefined, `${path} has no designated requirement`);
  return found;
}

// The hidden launch, windowsOnScreen and launchdEnd are copies of
// apps/desktop/e2e/desktop.e2e.spec.ts (apps/desktop/docs/copied-code.md).
//
// The windows of the app that are on screen, as the window server lists
// them, without the menu bar's status item, which sits on a higher layer.
async function windowsOnScreen(pid: number): Promise<number> {
  const { stdout } = await run('/usr/bin/osascript', [
    '-l',
    'JavaScript',
    '-e',
    'function run([pid]) { ObjC.import("CoreGraphics"); return ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID))).filter((window) => window.kCGWindowOwnerPID === Number(pid) && window.kCGWindowLayer === 0).length; }',
    String(pid),
  ]);
  return Number(stdout.trim());
}

// How the app ended, as launchd, which started it for LaunchServices and
// reaps it, records it, such as "exited due to SIGTERM | sent by Context
// Compiler[123], ran for 4000ms".
async function launchdEnd(
  pid: number,
  since: Date,
  signal: AbortSignal,
): Promise<string> {
  const entry = z.object({ eventMessage: z.string() });
  return poll(
    async () =>
      (
        await run('/usr/bin/log', [
          'show',
          '--start',
          since.toLocaleString('sv'),
          '--style',
          'ndjson',
          '--predicate',
          `process == "launchd" AND subsystem BEGINSWITH "gui/" AND subsystem ENDSWITH " [${pid}]" AND eventMessage BEGINSWITH "exited"`,
        ])
      ).stdout
        .split('\n')
        .flatMap((line) => {
          const found =
            line === '' ? undefined : entry.safeParse(JSON.parse(line));
          return found?.success ? [found.data.eventMessage] : [];
        })
        .at(0),
    { interval: 250, signal, clock: globalThis },
  );
}

// Each test checks its own copy of the app with its own home.
describe('Context Compiler.app', { concurrency: true }, () => {
  test('the app and each Mach-O file in it carry the Developer ID of the team, the hardened runtime and the entitlements of their part, and the CLI has the designated requirement of the app', async () => {
    // Arrange
    await using copy = await copyApp();
    const contents = join(copy.app, 'Contents');
    const jit = 'com.apple.security.cs.allow-jit';
    const executableMemory =
      'com.apple.security.cs.allow-unsigned-executable-memory';

    // Act
    await run('/usr/bin/codesign', [
      '--verify',
      '--deep',
      '--strict',
      copy.app,
    ]);
    const requirements = {
      app: await designatedRequirement(copy.app),
      cli: await designatedRequirement(
        join(contents, 'MacOS/context-compiler'),
      ),
    };
    const signatures = Object.fromEntries(
      await Promise.all(
        (await machOFiles(contents)).map(async (file) => {
          const path = join(contents, file);
          const { stderr } = await run('/usr/bin/codesign', [
            '--display',
            '--verbose=2',
            path,
          ]);
          const { stdout: xml } = await run('/usr/bin/codesign', [
            '--display',
            '--entitlements',
            '-',
            '--xml',
            path,
          ]);
          const entitlements =
            xml === ''
              ? []
              : Object.keys(
                  JSON.parse(
                    (
                      await run(
                        '/usr/bin/plutil',
                        ['-convert', 'json', '-o', '-', '-'],
                        { input: xml },
                      )
                    ).stdout,
                  ),
                ).sort();
          return [
            file,
            {
              authority: /^Authority=(.+)$/m.exec(stderr)?.[1],
              runtime: /^CodeDirectory .*flags=\S*\(runtime\)/m.test(stderr),
              timestamped: /^Timestamp=/m.test(stderr),
              entitlements,
            },
          ] as const;
        }),
      ),
    );

    // Assert
    // The user grants the app, and launchd runs the CLI, so the CLI answers to
    // the same identifier and team as the app.
    const designated =
      'identifier "com.ezzabuzaid.context-compiler" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = WM5KTF36L4';
    assert.deepEqual(requirements, { app: designated, cli: designated });
    const signed = (entitlements: readonly string[]) => ({
      authority: 'Developer ID Application: IZZIDDEN ABU-ZAID (WM5KTF36L4)',
      runtime: true,
      timestamped: true,
      entitlements: entitlements.toSorted(),
    });
    const framework = 'Frameworks/Electron Framework.framework/Versions/A';
    assert.deepEqual(signatures, {
      'MacOS/Context Compiler': signed([jit]),
      'MacOS/context-compiler': signed([jit, executableMemory]),
      'Helpers/context-compiler-vision-worker': signed([]),
      'Helpers/eventkit-helper': signed([
        'com.apple.security.personal-information.calendars',
      ]),
      'Helpers/transcribe-local': signed([]),
      'Helpers/zukhruf-power-events': signed([]),
      // xcodebuild's signature, with the keychain group of its profile.
      'Helpers/Context Compiler Approvals.app/Contents/MacOS/Context Compiler Approvals':
        signed([
          'com.apple.application-identifier',
          'com.apple.developer.team-identifier',
          'keychain-access-groups',
        ]),
      [`Resources/lib/darwin-${process.arch}/persist_wal.dylib`]: signed([]),
      'Frameworks/Context Compiler Helper.app/Contents/MacOS/Context Compiler Helper':
        signed([jit]),
      'Frameworks/Context Compiler Helper (GPU).app/Contents/MacOS/Context Compiler Helper (GPU)':
        signed([jit]),
      'Frameworks/Context Compiler Helper (Plugin).app/Contents/MacOS/Context Compiler Helper (Plugin)':
        signed([
          jit,
          executableMemory,
          'com.apple.security.cs.disable-library-validation',
        ]),
      'Frameworks/Context Compiler Helper (Renderer).app/Contents/MacOS/Context Compiler Helper (Renderer)':
        signed([jit]),
      [`${framework}/Electron Framework`]: signed([]),
      [`${framework}/Helpers/app_shim_loader`]: signed([jit]),
      [`${framework}/Helpers/chrome_crashpad_handler`]: signed([jit]),
      [`${framework}/Libraries/libffmpeg.dylib`]: signed([]),
      [`${framework}/Libraries/libvk_swiftshader.dylib`]: signed([]),
      'Frameworks/Mantle.framework/Versions/A/Mantle': signed([]),
      'Frameworks/ReactiveObjC.framework/Versions/A/ReactiveObjC': signed([]),
      'Frameworks/Squirrel.framework/Versions/A/Squirrel': signed([]),
      'Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt': signed([
        jit,
      ]),
    });
  });

  test('Info.plist names the app, keeps it out of the Dock, files it under productivity, pins its minimum macOS, holds the hash of its archive and asks only for the calendars and reminders', async () => {
    // Arrange
    await using copy = await copyApp();
    const contents = join(copy.app, 'Contents');
    const { headerString } = getRawHeader(join(contents, 'Resources/app.asar'));

    // Act
    const { stdout } = await run('/usr/bin/plutil', [
      '-convert',
      'json',
      '-o',
      '-',
      join(contents, 'Info.plist'),
    ]);

    // Assert
    const info: unknown = JSON.parse(stdout);
    assert.partialDeepStrictEqual(info, {
      CFBundleIdentifier: 'com.ezzabuzaid.context-compiler',
      CFBundleName: 'Context Compiler',
      CFBundleExecutable: 'Context Compiler',
      CFBundleShortVersionString: '0.0.1',
      CFBundleVersion: '1',
      LSApplicationCategoryType: 'public.app-category.productivity',
      LSMinimumSystemVersion: '26.0',
      LSUIElement: true,
      NSCalendarsFullAccessUsageDescription:
        'Context Compiler imports your calendars.',
      NSRemindersFullAccessUsageDescription:
        'Context Compiler imports your reminders.',
      ElectronAsarIntegrity: {
        'Resources/app.asar': {
          algorithm: 'SHA256',
          hash: hash('sha256', headerString),
        },
      },
    });
    assert.ok(typeof info === 'object' && info !== null);
    assert.deepEqual(
      Object.keys(info)
        .filter(
          (key) =>
            key.endsWith('UsageDescription') ||
            key === 'NSAppTransportSecurity',
        )
        .sort(),
      [
        'NSCalendarsFullAccessUsageDescription',
        'NSRemindersFullAccessUsageDescription',
      ],
    );
  });

  test('the fuses let the app run its signed archive alone, and as Electron only', async () => {
    // Arrange
    await using copy = await copyApp();

    // Act
    const wire = await getCurrentFuseWire(copy.app);

    // Assert
    assert.deepEqual(wire, {
      version: '1',
      0: FuseState.DISABLE, // RunAsNode
      1: FuseState.ENABLE, // EnableCookieEncryption
      2: FuseState.DISABLE, // EnableNodeOptionsEnvironmentVariable
      3: FuseState.DISABLE, // EnableNodeCliInspectArguments
      4: FuseState.ENABLE, // EnableEmbeddedAsarIntegrityValidation
      5: FuseState.ENABLE, // OnlyLoadAppFromAsar
      6: FuseState.DISABLE, // LoadBrowserProcessSpecificV8Snapshot
      7: FuseState.DISABLE, // GrantFileProtocolExtraPrivileges
      8: FuseState.ENABLE, // WasmTrapHandlers
    });
  });

  test('the archive holds the desktop build alone, and its main process imports only electron and Node.js', async () => {
    // Arrange
    await using copy = await copyApp();
    const archive = join(copy.app, 'Contents/Resources/app.asar');
    await init;

    // Act
    const listed = listPackage(archive, { isPack: false });
    const imports = listed
      .filter((path) => /^\/dist\/main\/.*\.m?js$/.test(path))
      .flatMap((path) => {
        const [found] = parse(extractFile(archive, path.slice(1)).toString());
        return found.flatMap((record) =>
          'specifier' in record && typeof record.specifier === 'string'
            ? [record.specifier]
            : [],
        );
      })
      .filter((specifier) => !/^\.\.?\//.test(specifier));

    // Assert
    assert.deepEqual(
      listed.filter(
        (path) =>
          !/^\/(?:package\.json|dist|dist\/(?:main|preload|renderer)(?:\/.*)?)$/.test(
            path,
          ) || /\/node_modules(?:\/|$)|\.(?:map|[cm]?tsx?)$/.test(path),
      ),
      [],
    );
    // The files Electron opens: the manifest, the main process, the preload
    // and the page.
    for (const entry of [
      '/package.json',
      '/dist/main/main.mjs',
      '/dist/preload/preload.cjs',
      '/dist/renderer/index.html',
    ])
      assert.ok(listed.includes(entry), `${entry} is not in the archive`);
    assert.ok(imports.includes('electron'));
    assert.deepEqual(
      imports.filter((specifier) => !/^(?:electron|node:.+)$/.test(specifier)),
      [],
    );
  });

  test('the app opens from its archive and lists the connectors of the CLI in its bundle', async (t) => {
    // Arrange: the connectors that the bundled CLI reports for an empty home.
    await using copy = await copyApp();
    // macOS keeps the defaults of a bundle identifier in the real user's
    // home whatever HOME says (CFFIXED_USER_HOME no longer moves them), so
    // the copy writes AppKit's and Chromium's keys, such as
    // NSTreatUnknownArgumentsAsOpen, to the domain of the installed app,
    // which writes the same keys.
    const env = { HOME: copy.home, PATH: launchdPath };
    const { stdout } = await run(
      join(copy.app, 'Contents/MacOS/context-compiler'),
      ['status', '--json'],
      { env, cwd: copy.home },
    );
    const titles = z
      .array(z.object({ title: z.string() }))
      .parse(JSON.parse(stdout))
      .map(({ title }) => title);
    // The shipped fuses turn Node.js's inspector off, so the test drives the
    // page through Chromium's debugging protocol. The app's own profile keeps
    // it from handing off to an installed Context Compiler. LaunchServices
    // starts the copy hidden (open -j), so it puts no window on screen and
    // takes no focus, and it is no child of the test: the test stops it by
    // its pid and reads its end from launchd.
    const stderr = join(copy.home, 'electron.log');
    await run('/usr/bin/open', [
      '-j',
      '-n',
      '-a',
      copy.app,
      '--stderr',
      stderr,
      ...Object.entries(env).flatMap(([key, value]) => [
        '--env',
        `${key}=${value}`,
      ]),
      '--args',
      '--remote-debugging-port=0',
      `--user-data-dir=${join(copy.home, 'user-data')}`,
    ]);
    const endpoint = await poll(
      async () =>
        /DevTools listening on (\S+)/.exec(
          await readFile(stderr, 'utf8').catch((error: unknown) => {
            if (
              Error.isError(error) &&
              'code' in error &&
              error.code === 'ENOENT'
            )
              return '';
            throw error;
          }),
        )?.[1],
      { interval: 50, signal: t.signal, clock: globalThis },
    );
    await using browser = await chromium.connectOverCDP(endpoint);
    const { processInfo } = await (
      await browser.newBrowserCDPSession()
    ).send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(({ type }) => type === 'browser')?.id;
    assert.ok(pid !== undefined);
    const kill = () => {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (!(
          Error.isError(error) &&
          'code' in error &&
          error.code === 'ESRCH'
        ))
          throw error;
      }
    };
    t.signal.addEventListener('abort', kill, { once: true });
    try {
      const [context] = browser.contexts();
      assert.ok(context);
      const page = context.pages()[0] ?? (await context.waitForEvent('page'));

      // Act
      await page.getByRole('listitem').first().waitFor();
      const listed = await page.getByRole('listitem').allTextContents();
      const onScreen = await windowsOnScreen(pid);
      const since = new Date();
      process.kill(pid, 'SIGTERM');
      const end = await launchdEnd(pid, since, t.signal);

      // Assert
      assert.equal(page.url(), 'cc-host://app/index.html');
      assert.ok(titles.length > 0);
      assert.equal(listed.length, titles.length);
      for (const title of titles)
        assert.ok(
          listed.some((text) => text.startsWith(title)),
          `${title} is not in ${JSON.stringify(listed)}`,
        );
      assert.equal(onScreen, 0);
      // The app raised the signal again itself after its drain.
      assert.match(
        end,
        new RegExp(
          `^exited due to SIGTERM \\| sent by Context Compiler\\[${pid}\\]`,
        ),
      );
    } catch (error) {
      t.diagnostic(`The app's stderr:\n${await readFile(stderr, 'utf8')}`);
      kill();
      throw error;
    } finally {
      t.signal.removeEventListener('abort', kill);
    }
  });
});
