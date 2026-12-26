import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import { postgresSession, warehouse } from '@eltjs/elt-postgresql';
import { googleSession } from '@eltjs/google-auth';
import { StubEventKitHelper } from '@eltjs/sdk-apple-eventkit/testing';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import manifest from '../package.json' with { type: 'json' };
import CalendarConnector from './calendar-connector.ts';

// This package's folder, which holds its manifest.
const folder = fileURLToPath(new URL('..', import.meta.url));

// The warehouses of the tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it
// before a pass (#6879).
const warehouses = new Postgres({ environment: process.env }).template({
  key: warehouse.statements.join(';\n'),
  build: async ({ connectionString }) => {
    await using sql = postgres(connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await warehouse.apply(postgresSession(sql), { rows: 'replace' });
  },
});

// The rows a query gives in the warehouse at url, on a session of its own.
async function query(
  url: string,
  text: string,
): Promise<Record<string, unknown>[]> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return (await sql.unsafe(text)).map((row) =>
    Object.fromEntries(Object.entries(row)),
  );
}

test('an import that stores no attachments needs no Google session', async (t) => {
  await using directory = await new TemporaryFiles().directory(
    'calendar-connector-',
  );
  // The CLI's host with no Google client file: asking it for a Google session
  // throws. Setting up an import reads nothing through EventKit and connects
  // to no warehouse.
  const calendar = new CalendarConnector(
    {
      warehouse: 'postgres://localhost/unused',
      clock: globalThis,
      documentParser: new MacOSDocumentParser(),
      home: '',
      env: {},
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
      google: {
        session: () =>
          Promise.reject(
            new Error(
              "Calendar's Drive and Gmail attachments need your Google OAuth client in /Users/me/.config/context-compiler/client_secret.json.",
            ),
          ),
        signedIn: () => Promise.resolve(false),
      },
    },
    {
      ...manifest.contextCompiler,
      group: 'apple',
      permissions: ['calendars'],
      folder,
    },
  );

  await using wiring = await calendar.connections(
    join(directory.path, 'links'),
    {
      connector: 'calendar',
      scope: {},
      includeAttachments: false,
    },
    t.signal,
  );
  const {
    connections: [connection],
  } = wiring;

  const { streams } = await connection.source.discover({ signal: t.signal });
  assert.ok(streams.some(({ name }) => name === 'events'));
});

test('an import whose Google session needs a consent nobody can give loads the events, and fails only the attachments, with the reason', async (t) => {
  await using scratch = await new TemporaryFiles().directory(
    'calendar-consent-',
  );
  await using database = await warehouses.database({ signal: t.signal });
  await using stub = await StubEventKitHelper.create();
  const window = {
    startAt: '2025-01-01T00:00:00.000Z',
    endAt: '2025-02-01T00:00:00.000Z',
  };
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:external-1',
    'ATTACH:https://drive.google.com/file/d/agenda/view',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
  stub.answer(
    { entity: 'events', ...window, ics: true },
    {
      documents: [
        {
          type: 'account',
          id: 'account-1',
          name: 'Default',
          sourceType: 0,
          isDelegate: false,
        },
        {
          type: 'calendar',
          id: 'calendar-1',
          accountId: 'account-1',
          name: 'Work',
          calendarType: 0,
          writable: true,
          subscribed: false,
          immutable: false,
          supportedAvailabilities: 0,
          allowedEntityTypes: 1,
          selected: true,
        },
        {
          type: 'occurrence',
          calendarId: 'calendar-1',
          calendarItemId: 'item-1',
          externalId: 'external-1',
          name: 'Planning',
          startMs: Date.parse('2025-01-02T07:00:00.000Z'),
          endMs: Date.parse('2025-01-02T08:00:00.000Z'),
          startDay: '2025-01-02',
          endDay: '2025-01-02',
          allDay: false,
          detached: false,
          status: 0,
          availability: -1,
          attendees: [],
          alarms: [],
          recurrenceRules: [],
        },
        {
          type: 'ics',
          calendarId: 'calendar-1',
          calendarItemId: 'item-1',
          recurring: false,
          ics: Buffer.from(ics).toString('base64'),
        },
      ],
    },
  );
  const consent =
    'Google asks for your consent, which this import cannot show.';
  const asked: string[] = [];
  // A Google client with no stored grant, whose consent page cannot be
  // shown, as in the background watch.
  const calendar = new CalendarConnector(
    {
      warehouse: database.connectionString,
      clock: globalThis,
      documentParser: new MacOSDocumentParser(),
      home: '',
      env: process.env,
      eventKitHelper: stub.path,
      admission: new SemaphoreSlim(1),
      google: {
        session: (scopes) =>
          googleSession({
            clientId: 'client-id',
            clientSecret: 'client-secret',
            scopes,
            directory: join(scratch.path, 'google'),
            clock: globalThis,
            async openBrowser(url) {
              asked.push(new URL(url).hostname);
              throw new Error(consent);
            },
          }),
        signedIn: () => Promise.resolve(false),
      },
    },
    {
      ...manifest.contextCompiler,
      group: 'apple',
      permissions: ['calendars'],
      folder,
    },
  );
  const root = join(scratch.path, 'Imports');
  {
    using created = openSettingsDatabase(root);
    Settings.declaration.apply(created, { rows: 'keep' });
  }
  using settings = new Settings(root);
  const selection = {
    connector: calendar.name,
    scope: window,
    includeAttachments: true,
  };
  settings.select([selection], { facts: () => calendar });

  const outcome = await calendar.import(settings, selection, t.signal);

  assert.deepEqual(outcome, { status: 'imported' });
  assert.deepEqual(asked, ['accounts.google.com']);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT name FROM marts.calendar_events',
    ),
    [{ name: 'Planning' }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      `SELECT stream, status, failures->0->>'error' AS error FROM marts.extraction_coverage WHERE stream IN ('events', 'icsAttachments') ORDER BY stream`,
    ),
    [
      { stream: 'events', status: 'succeeded', error: null },
      { stream: 'icsAttachments', status: 'failed', error: consent },
    ],
  );
});
