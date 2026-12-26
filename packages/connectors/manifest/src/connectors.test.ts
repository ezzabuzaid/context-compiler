import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';

import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';

import { builtInConnectors } from './built-in-connectors.ts';
import { Connectors } from './connectors.ts';
import { OpenFolders } from './open-folders.ts';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

test('every connector folder loads as its connector for the host, and one that cannot load is reported by its title while the rest still load', async (t) => {
  const { connectors, broken } = await new Connectors(
    builtInConnectors,
    new OpenFolders([
      fixtures,
      fileURLToPath(new URL('./missing/', import.meta.url)),
    ]),
  ).load({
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
  });

  assert.deepEqual(connectors.map(({ name }) => name).sort(), [
    'accounts',
    'activity',
    'arc',
    'books',
    'calendar',
    'call-history',
    'chrome',
    'clock',
    'contacts',
    'dia',
    'edge',
    'instagram',
    'mail',
    'messages',
    'notes',
    'notification-center',
    'opensooq',
    'photos',
    'reminders',
    'safari',
    'slack',
    'teams',
    'wallet',
    'whatsapp',
  ]);
  // Every status waits for a shipped connector to say this.
  const storingFiles = await Promise.all(
    connectors.map(async (connector) =>
      (await connector.storesFiles(t.signal)) ? [connector.name] : [],
    ),
  );
  assert.deepEqual(storingFiles.flat().sort(), [
    'books',
    'calendar',
    'contacts',
    'instagram',
    'mail',
    'messages',
    'notes',
    'safari',
    'slack',
    'wallet',
    'whatsapp',
  ]);
  const titles = Object.fromEntries(
    connectors.map(({ name, title }) => [name, title]),
  );
  assert.equal(titles['notification-center'], 'Notification Center');
  assert.equal(titles.slack, 'Slack');
  assert.equal(titles.dia, 'Dia');
  assert.equal(titles.teams, 'Microsoft Teams');
  assert.equal(titles.instagram, 'Instagram');
  assert.equal(titles.wallet, 'Wallet');
  assert.equal(titles.whatsapp, 'WhatsApp');
  assert.deepEqual(
    broken.sort((a, b) => a.title.localeCompare(b.title)),
    [
      {
        title: 'Broken',
        error: 'The broken fixture fails while loading.',
      },
      {
        title: 'Not a connector',
        error: `${fixtures}not-a-connector/not-a-connector-connector.ts does not export a Connector class by default.`,
      },
      { title: 'Notes again', error: 'Another connector is named notes.' },
      {
        title: 'Notes inline',
        error:
          'Notes inline and Notes both give the view marts.notes_inline_attachments, which only one connector can fill; give Notes inline another name',
      },
    ],
  );
});
