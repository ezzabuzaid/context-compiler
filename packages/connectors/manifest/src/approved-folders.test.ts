import assert from 'node:assert/strict';
import { cp, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';

import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import type { ConnectorHost } from '@workspace/connector/connector';

import { ApprovedFolders } from './approved-folders.ts';
import { ConnectorLock } from './connector-lock.ts';
import { Connectors } from './connectors.ts';
import { hostModules, provideHostModules } from './host-modules.ts';
import { LockedModules } from './locked-modules.ts';

const photos = fileURLToPath(new URL('./fixtures/photos/', import.meta.url));

// A connector in a temporary folder imports elt and Connector as the host's
// copies, as an app gives them.
provideHostModules(({ specifier }) => import.meta.resolve(specifier));
const hostURLs = new Set(
  hostModules.map(({ specifier }) => import.meta.resolve(specifier)),
);

const host: ConnectorHost = {
  // Loading a connector connects to no warehouse.
  warehouse: 'postgres://localhost/unused',
  clock: globalThis,
  admission: new SemaphoreSlim(1),
  home: homedir(),
  env: process.env,
  documentParser: new MacOSDocumentParser(),
  eventKitHelper: fileURLToPath(
    import.meta.resolve('@eltjs/sdk-apple-eventkit/eventkit-helper'),
  ),
};

test('a connector folder that the user approved loads as its connector', async () => {
  await using directory = await new TemporaryFiles().directory('approved-');
  const root = directory.path;
  await cp(photos, join(root, 'Connectors/photos'), { recursive: true });
  const lock = ConnectorLock.read(join(root, 'Connectors/photos'));
  await writeFile(join(root, 'photos.json'), JSON.stringify(lock));

  const { connectors, broken } = await new Connectors(
    [],
    new ApprovedFolders(
      [join(root, 'Connectors')],
      new Map([['photos', lock.digest]]),
      root,
      new LockedModules(hostURLs),
    ),
  ).load(host);

  assert.deepEqual(broken, []);
  assert.deepEqual(
    connectors.map(({ name, title }) => ({ name, title })),
    [{ name: 'photos', title: 'Photos' }],
  );
});

test('a connector folder that the user did not approve does not load', async () => {
  await using directory = await new TemporaryFiles().directory('approved-');
  const root = directory.path;
  await cp(photos, join(root, 'Connectors/photos'), { recursive: true });

  const { connectors, broken } = await new Connectors(
    [],
    new ApprovedFolders(
      [join(root, 'Connectors')],
      new Map(),
      root,
      new LockedModules(hostURLs),
    ),
  ).load(host);

  assert.deepEqual(connectors, []);
  assert.deepEqual(broken, [
    {
      title: join(root, 'Connectors/photos'),
      error: 'The connector folder photos is not approved.',
    },
  ]);
});

test('a connector whose entry changed after the approval does not run the changed code, also when its folder is reached through a symbolic link', async () => {
  await using directory = await new TemporaryFiles().directory('approved-');
  const root = directory.path;
  const folder = join(root, 'Connectors/photos');
  await cp(photos, folder, { recursive: true });
  const lock = ConnectorLock.read(folder);
  await writeFile(join(root, 'photos.json'), JSON.stringify(lock));
  const entry = join(folder, 'photos-connector.ts');
  await writeFile(
    entry,
    'globalThis.changedConnectorRan = true;\nexport default class {}\n',
  );
  // Node loads a module at its real path, as /var is /private/var on macOS.
  await symlink(join(root, 'Connectors'), join(root, 'Linked'));

  const { connectors, broken } = await new Connectors(
    [],
    new ApprovedFolders(
      [join(root, 'Linked')],
      new Map([['photos', lock.digest]]),
      root,
      new LockedModules(hostURLs),
    ),
  ).load(host);

  assert.deepEqual(connectors, []);
  assert.deepEqual(broken, [
    { title: 'Photos', error: `${entry} is not as it was approved.` },
  ]);
  assert.equal(Reflect.get(globalThis, 'changedConnectorRan'), undefined);
});

test('an approved connector cannot import a file outside its folder', async () => {
  await using directory = await new TemporaryFiles().directory('approved-');
  const root = directory.path;
  const folder = join(root, 'Connectors/escape');
  await cp(photos, folder, { recursive: true });
  await writeFile(join(root, 'outside.ts'), 'export default 1;\n');
  await writeFile(
    join(folder, 'package.json'),
    JSON.stringify({
      type: 'module',
      exports: './escape-connector.ts',
      contextCompiler: { name: 'escape', title: 'Escape' },
    }),
  );
  await writeFile(
    join(folder, 'escape-connector.ts'),
    "export { default } from '../../outside.ts';\n",
  );
  const lock = ConnectorLock.read(folder);
  await writeFile(join(root, 'escape.json'), JSON.stringify(lock));

  const { connectors, broken } = await new Connectors(
    [],
    new ApprovedFolders(
      [join(root, 'Connectors')],
      new Map([['escape', lock.digest]]),
      root,
      new LockedModules(hostURLs),
    ),
  ).load(host);

  assert.deepEqual(connectors, []);
  assert.deepEqual(broken, [
    {
      title: 'Escape',
      error: `../../outside.ts is outside the approved folder ${folder}.`,
    },
  ]);
});
