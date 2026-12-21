// Builds Context Compiler.app: the CLI as a Node single executable application
// whose JavaScript is embedded in the signed executable (see hooks.ts), with
// the helper programs and native libraries it starts or loads, each signed
// with the same Developer ID. macOS charges what a job started by launchd
// reads to the program launchd starts, so this app, not node, holds the
// privacy access of the background watch, and a grant stays with the app
// across rebuilds while no other program can use it.
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command, type Completed, ExitError } from '@zukhruf/process';
import { type BuildOptions, type Plugin, build, transform } from 'esbuild';

import { hostModules } from '@workspace/connector-manifest/host-modules';

import { appBundle } from '../src/app-bundle.ts';
import { bundledHelpers } from '../src/installation.ts';

async function run(file: string, args: readonly string[]): Promise<Completed> {
  const completed = await new Command(file, args, {
    env: process.env,
    clock: globalThis,
  }).run();
  if (completed.exitCode !== 0) throw new ExitError(basename(file), completed);
  return completed;
}

const { identifier, executable, team } = appBundle;

const project = fileURLToPath(new URL('..', import.meta.url));
const out = join(project, 'dist/macos');
const bundle = join(out, 'bundle');
const app = join(out, `${appBundle.name}.app`);
const contents = join(app, 'Contents');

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

await rm(out, { recursive: true, force: true });

// The package a resolved file belongs to: its folder and its manifest.
type Owner = { root: string; name: string; version: string; type?: string };
async function owner(file: string): Promise<Owner> {
  for (let root = dirname(file); root !== dirname(root); root = dirname(root)) {
    const manifest: unknown = await readFile(join(root, 'package.json'), 'utf8')
      .then((text) => JSON.parse(text))
      .catch((error: unknown) => {
        if (Error.isError(error) && 'code' in error && error.code === 'ENOENT')
          return undefined;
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
      const [ownVersion, sharedVersion] = await Promise.all([
        owner(own.path),
        owner(shared.path),
      ]).then((owners) => owners.map(({ version }) => version));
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
  const starters = Object.keys(metafile.inputs).filter((input) =>
    pattern.test(input),
  );
  if (starters.length > 1)
    throw new Error(
      `The CLI bundles ${starters.length} copies of a thread starter: ${starters.join(', ')}. Run npm install so that @zukhruf follows elt.`,
    );
  for (const starter of starters) {
    const name = `${pattern.exec(starter)?.[1]?.replace('sqlite-', '')}-thread`;
    entryPoints[name] = join(dirname(starter), `${name}.js`);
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
await mkdir(join(contents, 'MacOS'), { recursive: true });
await writeFile(
  join(sea, 'sea-config.json'),
  JSON.stringify({
    main: join(sea, 'main.cjs'),
    output: join(contents, 'MacOS', executable),
    disableExperimentalSEAWarning: true,
    // NODE_OPTIONS would run any file in the app's process.
    execArgvExtension: 'none',
    // Worker threads load the app's modules through the same hooks.
    execArgv: [
      `--import=data:text/javascript;base64,${Buffer.from(hooks).toString('base64')}`,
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

// The approvals helper keeps the user's approvals of connectors in a keychain
// access group. macOS lets a program use that entitlement only with a
// provisioning profile, so xcodebuild gets the profile and signs the helper
// with it. The build does not sign the helper again: codesign without --deep
// keeps the signature of a nested app.
const approvals = join(project, 'app/approvals');
const archive = join(out, 'approvals/Approvals.xcarchive');
const exported = join(out, 'approvals/export');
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
  '-allowProvisioningUpdates',
  '-quiet',
]);
await run('xcodebuild', [
  '-exportArchive',
  '-archivePath',
  archive,
  '-exportPath',
  exported,
  '-exportOptionsPlist',
  join(approvals, 'ExportOptions.plist'),
  '-allowProvisioningUpdates',
]);
const approvalsApp = 'Context Compiler Approvals.app';
await cp(
  join(exported, approvalsApp),
  join(contents, 'Helpers', approvalsApp),
  {
    recursive: true,
  },
);

await writeFile(
  join(contents, 'Info.plist'),
  plist({
    CFBundleIdentifier: identifier,
    CFBundleName: appBundle.name,
    CFBundleExecutable: executable,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: '0.0.1',
    CFBundleVersion: '1',
    LSMinimumSystemVersion: '26.0',
    LSUIElement: true,
    NSCalendarsFullAccessUsageDescription:
      'Context Compiler imports your calendars.',
    NSRemindersFullAccessUsageDescription:
      'Context Compiler imports your reminders.',
  }),
);

// V8 compiles JavaScript to machine code at run time.
const jitEntitlements = [
  'com.apple.security.cs.allow-jit',
  'com.apple.security.cs.allow-unsigned-executable-memory',
];

// Inside out: each nested program and library first, the app last.
const signer = await identity();
async function sign(
  path: string,
  entitlements: readonly string[],
  id?: string,
) {
  const file = join(sea, `${basename(path)}.entitlements`);
  await writeFile(
    file,
    plist(Object.fromEntries(entitlements.map((key) => [key, true]))),
  );
  await run('codesign', [
    '--force',
    '--options',
    'runtime',
    '--timestamp',
    '--entitlements',
    file,
    ...(id === undefined ? [] : ['--identifier', id]),
    '--sign',
    signer,
    path,
  ]);
}
for (const { name, entitlements } of helpers) {
  await sign(
    join(contents, 'Helpers', name),
    entitlements,
    `${identifier}.${name}`,
  );
}
for (const file of await readdir(lib)) await sign(join(lib, file), []);
await sign(join(contents, 'MacOS', executable), jitEntitlements);
await sign(app, jitEntitlements);
await run('codesign', ['--verify', '--deep', '--strict', app]);
process.stdout.write(`${relative(process.cwd(), app)}\n`);

// A Developer ID certificate of the team in the login keychain, by its hash:
// the keychain may hold several of the same name, which codesign refuses as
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

function plist(values: Record<string, string | boolean>): string {
  const entries = Object.entries(values).map(
    ([key, value]) =>
      `<key>${key}</key>${typeof value === 'boolean' ? `<${value}/>` : `<string>${value}</string>`}`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${entries.join('\n')}\n</dict></plist>\n`;
}
