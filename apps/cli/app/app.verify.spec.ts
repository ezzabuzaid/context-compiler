import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { type TestContext, describe, test } from 'node:test';

import { extractFile, getRawHeader, listPackage } from '@electron/asar';
import { FuseState, getCurrentFuseWire } from '@electron/fuses';
import { poll } from '@zukhruf/async';
import { TemporaryFiles, isErrno } from '@zukhruf/fs';
import { Command, type Completed, ExitError } from '@zukhruf/process';
import { init, parse } from 'es-module-lexer';
import { type Page, chromium } from 'playwright';
import { z } from 'zod';

// The app that cli:verify-app builds first.
const built = resolve(import.meta.dirname, '../out/macos/Context Compiler.app');
// The PATH a Mac app gets from launchd, so the app finds nothing that only a
// developer's shell has.
const launchdPath = '/usr/bin:/bin:/usr/sbin:/sbin';
// The version of the build: the release tag that cli:app built, or a local one.
const version = (process.env['RELEASE_TAG'] ?? 'v0.0.0').slice(1);

// A property list that plutil converted to JSON.
const dictionary = z.record(z.string(), z.unknown());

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
async function copyApp(files: Record<string, string> = {}) {
  const folder = await new TemporaryFiles().directory('cc-verify-', {
    parent: '/tmp',
    files: { 'home/.keep': '', ...files },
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
  if (found === undefined)
    throw new Error(`${path} has no designated requirement`);
  return found;
}

// The hidden launch, windowsOnScreen and launchdEnd are copies of the ones in
// apps/desktop (apps/desktop/docs/copied-code.md).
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
async function launchdEnd(pid: number, signal: AbortSignal): Promise<string> {
  const entry = z.object({ eventMessage: z.string() });
  return poll(
    async () =>
      (
        await run('/usr/bin/log', [
          'show',
          '--last',
          '1m',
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

type App = {
  readonly pid: number;
  readonly page: Page;
};

// Runs body against the copy, started with its own home and profile. The
// shipped fuses turn Node.js's inspector off, so the test drives the page
// through Chromium's debugging protocol. The app's own profile keeps it from
// handing off to an installed Context Compiler. LaunchServices starts the copy
// hidden (open -j), so it puts no window on screen and takes no focus, and it
// is no child of the test: the test stops it by its pid.
async function withApp(
  t: TestContext,
  copy: { readonly app: string; readonly home: string },
  body: (app: App) => Promise<void>,
): Promise<void> {
  const stderr = join(copy.home, 'electron.log');
  await run('/usr/bin/open', [
    '-j',
    '-n',
    '-a',
    copy.app,
    '--stderr',
    stderr,
    '--env',
    `HOME=${copy.home}`,
    '--env',
    `PATH=${launchdPath}`,
    '--args',
    '--remote-debugging-port=0',
    `--user-data-dir=${join(copy.home, 'user-data')}`,
  ]);
  const endpoint = await poll(
    async () =>
      /DevTools listening on (\S+)/.exec((await written(stderr)) ?? '')?.[1],
    { interval: 50, signal: t.signal, clock: globalThis },
  );
  await using browser = await chromium.connectOverCDP(endpoint);
  const { processInfo } = await (
    await browser.newBrowserCDPSession()
  ).send('SystemInfo.getProcessInfo');
  const pid = processInfo.find(({ type }) => type === 'browser')?.id;
  if (pid === undefined) throw new Error('Chromium lists no browser process');
  const kill = () => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (!isErrno(error, 'ESRCH')) throw error;
    }
  };
  t.signal.addEventListener('abort', kill, { once: true });
  try {
    const [context] = browser.contexts();
    assert.ok(context);
    await body({
      pid,
      page: context.pages()[0] ?? (await context.waitForEvent('page')),
    });
  } catch (error) {
    t.diagnostic(`The app's stderr:\n${await readFile(stderr, 'utf8')}`);
    throw error;
  } finally {
    t.signal.removeEventListener('abort', kill);
    kill();
  }
}

// The text of a file that the app writes, or undefined before it exists.
async function written(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return undefined;
    throw error;
  }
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
                  dictionary.parse(
                    JSON.parse(
                      (
                        await run(
                          '/usr/bin/plutil',
                          ['-convert', 'json', '-o', '-', '-'],
                          { input: xml },
                        )
                      ).stdout,
                    ),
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
      // sign-app.sh signs it with the keychain group that its profile allows.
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

  test('macOS runs the approvals helper: its profile allows its entitlements and the certificate that signed it', async () => {
    // Arrange
    await using copy = await copyApp();
    const name = 'Context Compiler Approvals';

    // Act: with no command it reads no approval and prints its usage.
    const { exitCode } = await new Command(
      join(copy.app, `Contents/Helpers/${name}.app/Contents/MacOS`, name),
      [],
      { env: { HOME: copy.home, PATH: launchdPath }, clock: globalThis },
    ).run();

    // Assert
    assert.equal(exitCode, 64);
  });

  test('Info.plist names the app and its own icon, keeps it out of the Dock, files it under productivity, names the minimum macOS that its programs need, holds the hash of its archive and asks only for the calendars and reminders', async () => {
    // Arrange
    await using copy = await copyApp();
    const contents = join(copy.app, 'Contents');
    const { headerString } = getRawHeader(join(contents, 'Resources/app.asar'));

    // Act
    const [info, approvals] = await Promise.all(
      [
        'Info.plist',
        'Helpers/Context Compiler Approvals.app/Contents/Info.plist',
      ].map(async (file) => {
        const { stdout } = await run('/usr/bin/plutil', [
          '-convert',
          'json',
          '-o',
          '-',
          join(contents, file),
        ]);
        return dictionary.parse(JSON.parse(stdout));
      }),
    );
    const minimums = await Promise.all(
      (await machOFiles(contents)).map(async (file) => {
        const { stdout } = await run('/usr/bin/vtool', [
          '-show-build',
          join(contents, file),
        ]);
        const versions = [...stdout.matchAll(/^\s*minos (\S+)$/gm)];
        assert.notEqual(versions.length, 0, `${file} names no minimum macOS`);
        return versions.map(([, version]) => version ?? '');
      }),
    );

    // Assert
    assert.ok(info);
    assert.ok(approvals);
    const needed = minimums
      .flat()
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .at(-1);
    assert.partialDeepStrictEqual(approvals, {
      CFBundleShortVersionString: version,
      CFBundleVersion: version,
      LSMinimumSystemVersion: needed,
    });
    assert.partialDeepStrictEqual(info, {
      CFBundleIdentifier: 'com.ezzabuzaid.context-compiler',
      CFBundleName: 'Context Compiler',
      CFBundleExecutable: 'Context Compiler',
      CFBundleIconName: 'Icon',
      CFBundleShortVersionString: version,
      CFBundleVersion: version,
      LSApplicationCategoryType: 'public.app-category.productivity',
      LSMinimumSystemVersion: needed,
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
    assert.ok(
      !('CFBundleIconFile' in info),
      "Info.plist names Electron's icon",
    );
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

  test('the bundle names its version and the commit of each repository, and its CLI prints them', async () => {
    // Arrange
    await using copy = await copyApp();

    // Act
    const named = await readFile(
      join(copy.app, 'Contents/Resources/version.txt'),
      'utf8',
    );
    const { stdout } = await run(
      join(copy.app, 'Contents/MacOS/context-compiler'),
      ['--version'],
      { env: { HOME: copy.home, PATH: launchdPath }, cwd: copy.home },
    );

    // Assert
    const [first, ...commits] = named.trimEnd().split('\n');
    assert.equal(first, version);
    assert.deepEqual(
      commits.map((line) =>
        line.replace(
          / [0-9a-f]{40}(?: \(uncommitted changes\))?$/,
          ' <commit>',
        ),
      ),
      ['context-compiler <commit>', 'elt <commit>'],
    );
    assert.equal(stdout, named);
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
    await init();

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
    assert.deepEqual(
      [
        '/package.json',
        '/dist/main/main.mjs',
        '/dist/preload/preload.cjs',
        '/dist/renderer/index.html',
      ].filter((entry) => !listed.includes(entry)),
      [],
    );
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
    // Without the warehouse, as on a GitHub runner, status lists the same
    // connectors and exits 1.
    const { exitCode, stdout, stderr } = await new Command(
      join(copy.app, 'Contents/MacOS/context-compiler'),
      ['status', '--json'],
      { env, cwd: copy.home, clock: globalThis },
    ).run();
    const status = z
      .object({
        warehouse: z.enum(['reachable', 'unreachable']),
        connectors: z.array(z.object({ title: z.string() })),
      })
      .parse(JSON.parse(stdout), { error: () => stderr });
    assert.equal(exitCode, status.warehouse === 'reachable' ? 0 : 1, stderr);
    const titles = status.connectors.map(({ title }) => title);
    await withApp(t, copy, async ({ pid, page }) => {
      // Act
      const connectors = page.locator('a[href^="/connectors/"]');
      await connectors.filter({ hasText: titles.at(-1) }).waitFor();
      const links = await connectors.allTextContents();
      const onScreen = await windowsOnScreen(pid);
      process.kill(pid, 'SIGTERM');
      const end = await launchdEnd(pid, t.signal);

      // Assert
      assert.equal(page.url(), 'cc-host://app/');
      assert.ok(titles.length > 0);
      assert.equal(links.length, titles.length);
      const missing = titles.filter(
        (title) => !links.some((text) => text.includes(title)),
      );
      assert.deepEqual(
        missing,
        [],
        `${missing.join(', ')} not in ${JSON.stringify(links)}`,
      );
      assert.equal(onScreen, 0);
      // The app raised the signal again itself after its drain.
      assert.match(
        end,
        new RegExp(
          `^exited due to SIGTERM \\| sent by Context Compiler\\[${pid}\\]`,
        ),
      );
    });
  });

  test("a status feed that the CLI ends is in the profile's log with the CLI's error", async (t) => {
    // Arrange: the CLI's folder of imports is a file.
    await using copy = await copyApp({
      'home/Library/Application Support/Context Compiler/Imports':
        'not a directory',
    });
    await withApp(t, copy, async ({ page }) => {
      // Act: the app starts the feed as it opens.
      await page.getByRole('alert').waitFor();
      const log = await written(join(copy.home, 'user-data/logs/main.log'));

      // Assert
      assert.match(
        log ?? '',
        /\[error\] The status feed ended: Error: EEXIST: file already exists/,
      );
    });
  });

  test("the page's errors and warnings are in the profile's log, and its other messages are not", async (t) => {
    // Arrange
    await using copy = await copyApp();
    await withApp(t, copy, async ({ page }) => {
      // Act: the error comes last, so the log holds what came before it.
      await page.evaluate(() => {
        console.info('an info of the page');
        console.warn('a warning of the page');
        setTimeout(() => {
          throw new Error('an error of the page');
        });
      });
      const log = await poll(
        async () => {
          const text = await written(
            join(copy.home, 'user-data/logs/main.log'),
          );
          return text?.includes('an error of the page') ? text : undefined;
        },
        { interval: 50, signal: t.signal, clock: globalThis },
      );

      // Assert
      assert.match(log, /\[warn\]\s+a warning of the page/);
      assert.match(log, /\[error\] .*an error of the page/);
      assert.doesNotMatch(log, /an info of the page/);
    });
  });
});
