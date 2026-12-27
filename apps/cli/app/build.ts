// Builds Context Compiler.app: the Electron app of apps/desktop, whose
// executable shows the window and the tray, and beside it the CLI as a Node
// single executable application whose JavaScript is embedded in the signed
// executable (see hooks.ts), with the helper programs and native libraries it
// starts or loads, each signed with the same Developer ID. macOS charges what
// a job started by launchd reads to the bundle of the program launchd starts,
// so this app, not node, holds the privacy access of the background watch.
// The CLI is signed with the app's identifier, so one grant to the app covers
// both programs, stays across rebuilds, and reaches no other program.
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses';
import { sign } from '@electron/osx-sign';
import { packager } from '@electron/packager';
import { isErrno } from '@zukhruf/fs';
import { Command, type Completed, ExitError } from '@zukhruf/process';
import { type BuildOptions, type Plugin, build, transform } from 'esbuild';

import { hostModules } from '@workspace/connector-manifest/host-modules';

import { appBundle, bundledHelpers } from '../src/app-bundle.ts';

async function run(
  file: string,
  args: readonly string[],
  input?: string,
): Promise<Completed> {
  const completed = await new Command(file, args, {
    env: process.env,
    clock: globalThis,
  }).run({ input });
  if (completed.exitCode !== 0) throw new ExitError(basename(file), completed);
  return completed;
}

const { identifier, team } = appBundle;

// The version of a release is its tag, which the release workflow gives. A
// build without one is local: 0.0.0, below every release. Info.plist takes
// three integers alone, so a tag such as v1.2.3-beta.1 is refused.
const localTag = 'v0.0.0';
const releaseTag = process.env['RELEASE_TAG'];
if (
  releaseTag !== undefined &&
  (releaseTag === localTag ||
    !/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(releaseTag))
)
  throw new Error(
    `RELEASE_TAG is "${releaseTag}"; a release has a tag such as v1.2.3, above ${localTag}.`,
  );
const version = (releaseTag ?? localTag).slice(1);

// A machine without the certificate, such as the release workflow's build with
// no secret, proves everything up to the signing with --unsigned. That app does
// not open: the fuses change it after its last signature.
const {
  values: { unsigned },
} = parseArgs({ options: { unsigned: { type: 'boolean', default: false } } });

const project = fileURLToPath(new URL('..', import.meta.url));
// Not in dist: cli:build's cached outputs are the scripts in it, and a restore
// of them would write into the bundle (#9851).
const out = join(project, 'out/macos');
const bundle = join(out, 'bundle');
const app = join(out, `${appBundle.name}.app`);
const contents = join(app, 'Contents');
const cli = join(contents, 'MacOS', appBundle.cli);

// The helper programs the CLI starts, by the specifier it resolves each with
// in a checkout and the name each has in Contents/Helpers.
const helpers = [
  {
    specifier: '@eltjs/source-apple-macos/vision-worker',
    name: bundledHelpers['vision-worker'],
    entitlements: [],
  },
  {
    specifier: '@eltjs/transcription-local/transcribe-local',
    name: bundledHelpers['transcribe-local'],
    entitlements: [],
  },
  {
    specifier: '@eltjs/sdk-apple-eventkit/eventkit-helper',
    name: bundledHelpers['eventkit-helper'],
    entitlements: ['com.apple.security.personal-information.calendars'],
  },
  {
    specifier: '@zukhruf/powerd/helper',
    name: bundledHelpers['power-events'],
    entitlements: [],
  },
] as const;

// Modules that start a worker thread from a file beside them, by the bundled
// module that starts it and the file it names.
const threads = [
  /@zukhruf\/(sqlite-notify)\/dist\/thread\/engine-thread\.js$/,
  /@zukhruf\/(sqlite-queue)\/dist\/thread\/engine-thread\.js$/,
];

// The commits that the app is built from, as the checkout's CLI names them
// before the bundling starts: its first line is the checkout's own version.
const { stdout: checkout } = await run(process.execPath, [
  join(project, 'dist/main.js'),
  '--version',
]);
const [, ...commits] = checkout.split('\n');

await rm(out, { recursive: true, force: true });

// The bundle starts as the Electron app that desktop:build builds. Its
// archive holds that build alone, an allowlist so that no source, test or
// node_modules ships: main and preload bundle every import but electron.
// Packager writes Info.plist, with the hash of the archive that Electron
// checks, so the CLI's keys join it there.
const [packaged] = await packager({
  dir: join(project, '../desktop'),
  out: join(out, 'packager'),
  name: appBundle.name,
  appBundleId: identifier,
  appVersion: version,
  buildVersion: version,
  asar: true,
  ignore: (path) =>
    !/^(?:\/package\.json|\/dist|\/dist\/(?:main|preload|renderer)(?:\/.*)?)?$/.test(
      path,
    ),
  extendInfo: {
    // Electron's own says developer tools.
    LSApplicationCategoryType: 'public.app-category.productivity',
    LSUIElement: true,
    NSCalendarsFullAccessUsageDescription:
      'Context Compiler imports your calendars.',
    NSRemindersFullAccessUsageDescription:
      'Context Compiler imports your reminders.',
  },
});
await rename(join(packaged ?? '', `${appBundle.name}.app`), app);
await writeFile(
  join(contents, 'Resources/version.txt'),
  [version, ...commits].join('\n'),
);
await rm(join(out, 'packager'), { recursive: true });

// Electron's own Info.plist asks for devices and a network exception this app
// never uses; extendInfo can only add keys, so they go before signing.
for (const key of [
  'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
  'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription',
  'NSBluetoothPeripheralUsageDescription',
  'NSAppTransportSecurity',
])
  await run('/usr/bin/plutil', ['-remove', key, join(contents, 'Info.plist')]);

// The package a resolved file belongs to: its folder and its manifest.
type Owner = { root: string; name: string; version: string; type?: string };
async function owner(file: string): Promise<Owner> {
  for (let root = dirname(file); root !== dirname(root); root = dirname(root)) {
    const manifest: unknown = await readFile(join(root, 'package.json'), 'utf8')
      .then((text): unknown => JSON.parse(text))
      .catch((error: unknown) => {
        if (isErrno(error, 'ENOENT')) return undefined;
        throw error;
      });
    if (
      typeof manifest === 'object' &&
      manifest !== null &&
      'name' in manifest &&
      'version' in manifest
    )
      return {
        root,
        name: String(manifest.name),
        version: String(manifest.version),
        ...('type' in manifest ? { type: String(manifest.type) } : {}),
      };
  }
  throw new Error(`${file} belongs to no package.`);
}

const entryPoints: Record<string, string> = {
  main: join(project, 'dist/main.js'),
  ...Object.fromEntries(
    hostModules.map(({ specifier, file }) => [
      file,
      fileURLToPath(import.meta.resolve(specifier)),
    ]),
  ),
};
// elt's linked packages resolve @zukhruf from elt's own node_modules, so a
// bundle would carry two copies: two worker threads behind one file name and
// two of each class. Every import of @zukhruf resolves to this checkout's
// copy, as Vite's resolve.dedupe does, and a copy of another version fails
// the build, since its code would then run against the wrong version.
const dedupe: Plugin = {
  name: 'dedupe-zukhruf',
  setup(build) {
    build.onResolve({ filter: /^@zukhruf\// }, async (args) => {
      if (args.pluginData === dedupe) return undefined;
      const resolve = (resolveDir: string) =>
        build.resolve(args.path, {
          kind: args.kind,
          resolveDir,
          pluginData: dedupe,
        });
      const [own, shared] = await Promise.all([
        resolve(args.resolveDir),
        resolve(project),
      ]);
      // A package only elt installs has one copy already.
      if (own.errors.length > 0 || shared.errors.length > 0) return own;
      const [{ version: ownVersion }, { version: sharedVersion }] =
        await Promise.all([owner(own.path), owner(shared.path)]);
      if (ownVersion !== sharedVersion)
        return {
          errors: [
            {
              text: `${args.path} is ${ownVersion} for ${args.importer} and ${sharedVersion} here. Run npm install so that @zukhruf follows elt.`,
            },
          ],
        };
      return shared;
    });
  },
};

// CommonJS packages that read files beside them through __dirname or
// __filename, such as jsdom's default stylesheet and header-generator's data
// files. A bundled module has no such folder, so each one reads them from
// Contents/Resources/files/<package>/, where the build copies the package's
// files that are not code, as ncc's asset relocation does. Code stays in the
// signed executable, except a file that a module names in require.resolve for
// the path alone, such as jsdom's synchronous XHR worker, which it spawns and
// never loads.
const relocated = new Map<string, string>();
const named = new Map<string, string>();
const relocate: Plugin = {
  name: 'relocate-assets',
  setup(build) {
    build.onLoad({ filter: /\/node_modules\/.*\.c?js$/ }, async ({ path }) => {
      const contents = await readFile(path, 'utf8');
      if (!/\b__(?:dir|file)name\b|\brequire\.resolve\(/.test(contents))
        return undefined;
      const { root, name, type } = await owner(path);
      if (path.endsWith('.js') && type === 'module') return undefined;
      relocated.set(root, name);
      const file = join(name, relative(root, path));
      for (const [, , specifier] of contents.matchAll(
        /require\.resolve\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g,
      )) {
        const source = join(dirname(path), specifier ?? '');
        named.set(source, join(name, relative(root, source)));
      }
      const resolving = contents.replaceAll(
        /\brequire\.resolve\(/g,
        `__appRequire(${JSON.stringify(file)}).resolve(`,
      );
      return {
        contents: `var __filename = __appFile(${JSON.stringify(file)}), __dirname = __appFile(${JSON.stringify(dirname(file))});\n${resolving}`,
        loader: 'js',
        resolveDir: dirname(path),
      };
    });
  },
};

const options = {
  plugins: [dedupe, relocate],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  splitting: true,
  metafile: true,
  outdir: bundle,
  // A dependency imports Bun's driver only when Bun runs it.
  external: ['bun:*'],
  outExtension: { '.js': '.mjs' },
  entryNames: '[name]',
  chunkNames: '[name]-[hash]',
  // CommonJS dependencies call require; an ES module has none.
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(process.execPath);",
      "const __appFile = (path) => process.getBuiltinModule('node:path').join(process.execPath, '../../Resources/files', path);",
      'const __appRequire = (path) => __createRequire(__appFile(path));',
    ].join('\n'),
  },
  logLevel: 'warning',
} satisfies BuildOptions;

// The thread files are found from the bundle's own inputs, so that a second
// copy of a package, which would start a thread of another version, fails the
// build instead of running.
const { metafile } = await build({ ...options, entryPoints, write: false });
for (const pattern of threads) {
  const starters = Object.keys(metafile.inputs).flatMap((input) => {
    const engine = pattern.exec(input)?.[1];
    return engine === undefined ? [] : [{ input, engine }];
  });
  if (starters.length > 1)
    throw new Error(
      `The CLI bundles ${starters.length} copies of a thread starter: ${starters.map(({ input }) => input).join(', ')}. Run npm install so that @zukhruf follows elt.`,
    );
  for (const { input, engine } of starters) {
    const name = `${engine.replace('sqlite-', '')}-thread`;
    entryPoints[name] = join(dirname(input), `${name}.js`);
  }
}
const built = await build({ ...options, entryPoints });

await writeFile(join(bundle, 'boot.mjs'), "import('./main.mjs');\n");

// sqlite-open loads its write-ahead-log extension from ../lib/ of the module
// that loads it, which in the app is Contents/Resources/lib/.
const libraries = [
  ...new Set(
    Object.keys(built.metafile.inputs)
      .filter((input) =>
        input.endsWith(
          '@zukhruf/sqlite-open/dist/persistent-write-ahead-log.js',
        ),
      )
      .map((input) => join(dirname(input), '../lib', `darwin-${process.arch}`)),
  ),
];
if (libraries.length !== 1)
  throw new Error(
    `Expected one sqlite-open library, found ${libraries.length}.`,
  );

const hooks = (
  await transform(await readFile(join(project, 'app/hooks.ts'), 'utf8'), {
    loader: 'ts',
    target: 'node26',
  })
).code;
const sea = join(out, 'sea');
await mkdir(sea, { recursive: true });
await writeFile(
  join(sea, 'main.cjs'),
  `${hooks}\nprocess.getBuiltinModule('node:module').createRequire(process.execPath)(root + 'boot.mjs');\n`,
);
const assets = Object.fromEntries(
  (await readdir(bundle)).map((file) => [file, join(bundle, file)]),
);
await writeFile(
  join(sea, 'sea-config.json'),
  JSON.stringify({
    main: join(sea, 'main.cjs'),
    output: cli,
    disableExperimentalSEAWarning: true,
    // NODE_OPTIONS would run any file in the app's process.
    execArgvExtension: 'none',
    // Worker threads load the app's modules through the same hooks.
    execArgv: [
      `--import=data:text/javascript;base64,${Buffer.from(hooks).toString('base64')}`,
      // Node warns of its FFI, which reads the privacy access, and the app shows
      // the end of stderr when a feed ends with no error of its own. The warning
      // has no code, so only its type can name it.
      '--disable-warning=ExperimentalWarning',
    ],
    assets,
  }),
);
await run(process.execPath, ['--build-sea', join(sea, 'sea-config.json')]);

await mkdir(join(contents, 'Helpers'), { recursive: true });
for (const { specifier, name } of helpers)
  await cp(
    fileURLToPath(import.meta.resolve(specifier)),
    join(contents, 'Helpers', name),
  );
for (const [root, name] of relocated)
  await cp(root, join(contents, 'Resources/files', name), {
    recursive: true,
    filter: (source) =>
      !relative(root, source).split('/').includes('node_modules') &&
      !/\.(?:[cm]?js|[cm]?ts|map|node)$/.test(source),
  });
for (const [source, file] of named)
  await cp(source, join(contents, 'Resources/files', file));
const lib = join(contents, 'Resources/lib', `darwin-${process.arch}`);
await cp(libraries[0] ?? '', lib, { recursive: true });

// macOS refuses to open the app below the minimum that its Info.plist names, but
// a program built for a newer macOS fails only when the app starts it. So the
// app needs what its most demanding program needs, and the approvals helper,
// which is built next, is built for the same macOS.
const minimum = await minimumMacOS(contents);
await run('/usr/bin/plutil', [
  '-replace',
  'LSMinimumSystemVersion',
  '-string',
  minimum,
  join(contents, 'Info.plist'),
]);

// The approvals helper, which this build signs below.
const approvals = join(project, 'app/approvals');
const archive = join(out, 'approvals/Approvals.xcarchive');
await run('xcodebuild', [
  'archive',
  '-project',
  join(approvals, 'Approvals.xcodeproj'),
  '-scheme',
  'Approvals',
  '-configuration',
  'Release',
  '-destination',
  'generic/platform=macOS',
  '-archivePath',
  archive,
  '-derivedDataPath',
  join(out, 'approvals/derived-data'),
  '-quiet',
  'CODE_SIGNING_ALLOWED=NO',
  `MACOSX_DEPLOYMENT_TARGET=${minimum}`,
  `MARKETING_VERSION=${version}`,
  `CURRENT_PROJECT_VERSION=${version}`,
]);
const approvalsName = 'Context Compiler Approvals';
const approvalsHelper = join(contents, 'Helpers', `${approvalsName}.app`);
await cp(
  join(archive, 'Products/Applications', `${approvalsName}.app`),
  approvalsHelper,
  { recursive: true },
);

// The app's Electron runs the app's archive alone, as the app: no
// ELECTRON_RUN_AS_NODE, NODE_OPTIONS or --inspect makes it a Node.js that runs
// other code with the app's privacy access, and it refuses an archive whose
// hash differs from Info.plist's. The fuses change the framework, so they
// come before the signature. Every fuse is named, so a fuse that a new
// Electron adds fails the build until the app decides it.
await flipFuses(app, {
  version: FuseVersion.V1,
  strictlyRequireAllFuses: true,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  [FuseV1Options.WasmTrapHandlers]: true,
});

if (unsigned) {
  process.stdout.write(`${relative(process.cwd(), app)} (unsigned)\n`);
  process.exit();
}

const signer = await identity();

// osx-sign takes every file in Contents/MacOS for the app's executable and
// signs them in the order it lists them, but codesign refuses the app's
// executable while the CLI beside it is unsigned. So the CLI is signed here
// first. V8 compiles JavaScript to machine code at run time, and the CLI's
// Node.js also needs memory that is writable and executable. The user grants
// the app, and launchd runs the CLI, so the CLI takes the app's identifier:
// with the same team, it meets the app's designated requirement.
const cliEntitlements = join(sea, 'cli.entitlements');
await writeFile(
  cliEntitlements,
  entitlements([
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.allow-unsigned-executable-memory',
  ]),
);
await run('codesign', [
  '--force',
  '--options',
  'runtime',
  '--timestamp',
  '--identifier',
  identifier,
  '--entitlements',
  cliEntitlements,
  '--sign',
  signer,
  cli,
]);

// The approvals helper keeps the user's approvals of connectors in a keychain
// access group. macOS lets a program use that entitlement only when a
// provisioning profile in the program allows it for the certificate that signed
// it. The profile is a file of the repository, as Zed's is: it is no secret,
// every copy of the app holds it, and it is valid to 2044-12-08. So neither a
// Mac nor a runner asks Apple for one. It names the certificates of the team
// that existed on 2026-12-13; a newer one needs a new profile.
await cp(
  join(approvals, 'Approvals.provisionprofile'),
  join(approvalsHelper, 'Contents/embedded.provisionprofile'),
);
const approvalsEntitlements = join(out, 'approvals/Approvals.entitlements');
await writeFile(
  approvalsEntitlements,
  (
    await readFile(join(approvals, 'Approvals/Approvals.entitlements'), 'utf8')
  ).replaceAll('$(AppIdentifierPrefix)', `${team}.`),
);
for (const [key, value] of [
  ['com.apple.application-identifier', `${team}.${identifier}.approvals`],
  ['com.apple.developer.team-identifier', team],
] as const)
  await run('/usr/bin/plutil', [
    '-insert',
    key.replaceAll('.', String.raw`\.`),
    '-string',
    value,
    approvalsEntitlements,
  ]);
await run('codesign', [
  '--force',
  '--options',
  'runtime',
  '--timestamp',
  '--entitlements',
  approvalsEntitlements,
  '--sign',
  signer,
  approvalsHelper,
]);
// macOS kills a program whose profile does not allow its entitlements or its
// certificate, and no check of the signature tells. With no command the helper
// reads no approval and ends with its usage, 64.
const started = await new Command(
  join(approvalsHelper, 'Contents/MacOS', approvalsName),
  [],
  { env: process.env, clock: globalThis },
).run();
if (started.exitCode !== 64) throw new ExitError(approvalsName, started);

// osx-sign signs the rest inside out, each nested program and library first
// and the app last, with the hardened runtime and a timestamp, and then
// verifies the app with codesign --verify --deep --strict. It picks the files
// to sign by a sniff of their bytes, which takes Electron's data files for
// code: one signature, and one request to Apple's timestamp service, for
// each. So only Mach-O files are signed; the app's signature seals every
// other file (see docs/copied-from-text2sql-mac-signing.md).
const notCode = await notMachO(contents);
await sign({
  app,
  identity: signer,
  ignore: (file) =>
    file === cli ||
    file === approvalsHelper ||
    file.startsWith(`${approvalsHelper}/`) ||
    notCode.has(file),
  optionsForFile: (file) => {
    const helper = helpers.find(
      ({ name }) => file === join(contents, 'Helpers', name),
    );
    if (helper !== undefined)
      return {
        entitlements: [...helper.entitlements],
        additionalArguments: ['--identifier', `${identifier}.${helper.name}`],
      };
    if (file.startsWith(join(contents, 'Resources/')))
      return { entitlements: [] };
    // Chromium's own sets for its renderer, GPU and plugin helpers.
    if (/\((?:GPU|Plugin|Renderer)\)\.app/.test(file)) return {};
    // The window and the tray use no camera, microphone, location or photos,
    // which osx-sign's default for the rest of Electron allows.
    return { entitlements: ['com.apple.security.cs.allow-jit'] };
  },
});
process.stdout.write(`${relative(process.cwd(), app)}\n`);

function entitlements(keys: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${keys.map((key) => `<key>${key}</key><true/>`).join('\n')}\n</dict></plist>\n`;
}

// The highest macOS that a Mach-O file under folder is built for, over each
// architecture of the file.
async function minimumMacOS(folder: string): Promise<string> {
  const versions = await Promise.all(
    (await machOFiles(folder)).map(async (file) => {
      const { stdout } = await run('/usr/bin/vtool', ['-show-build', file]);
      const found = [...stdout.matchAll(/^\s*minos (\S+)$/gm)];
      if (found.length === 0)
        throw new Error(`${file} names no minimum macOS.`);
      return found.map(([, version]) => version ?? '');
    }),
  );
  const highest = versions
    .flat()
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1);
  if (highest === undefined) throw new Error(`${folder} has no Mach-O file.`);
  return highest;
}

// The symbolic links and the files that are not Mach-O under folder.
async function notMachO(folder: string): Promise<Set<string>> {
  const machO = new Set(await machOFiles(folder));
  return new Set(
    (await readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((entry) => !entry.isDirectory())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => !machO.has(path)),
  );
}

// The Mach-O files under folder, as macOS file(1) tells them by their magic
// numbers.
async function machOFiles(folder: string): Promise<string[]> {
  const files = (
    await readdir(folder, { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const { stdout } = await run(
    '/usr/bin/file',
    ['--no-pad', '--print0', '--files-from', '-'],
    files.join('\n'),
  );
  const machO = new Set(
    stdout
      .split('\n')
      .map((line) => line.split('\0'))
      .filter(([, type]) => /^:\s*Mach-O /.test(type ?? ''))
      .map(([path]) => path),
  );
  return files.filter((path) => machO.has(path));
}

// A Developer ID certificate of the team in the keychains that macOS searches,
// by its hash: they may hold several of the same name, which codesign refuses as
// ambiguous. macOS ties a grant to the team, not to one certificate.
async function identity(): Promise<string> {
  const { stdout } = await run('security', [
    'find-identity',
    '-v',
    '-p',
    'codesigning',
  ]);
  const found = new RegExp(
    `([0-9A-F]{40}) "Developer ID Application: [^"]+\\(${team}\\)"`,
  ).exec(stdout);
  if (found?.[1] === undefined)
    throw new Error(
      `No Developer ID Application certificate of team ${team} in the keychain.`,
    );
  return found[1];
}
