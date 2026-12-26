import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { RollbackJournal, open } from '@zukhruf/sqlite-open';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import { CopyProgress, PassStarted, Pipeline, passChannels } from '@eltjs/elt';
import {
  PostgresSyncHistory,
  postgresSession,
  warehouse,
} from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import type { Connector, Preset } from '@workspace/connector/connector';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import manifest from '../package.json' with { type: 'json' };
import MailConnector from './mail-connector.ts';

// This package's folder, which holds its manifest and presets.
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

// The connector as a host builds it, with the test's folder as the home its
// stores are under, loading into the warehouse at url.
function connectorUnder(home: string, url: string): Connector {
  // Mail reads nothing through EventKit.
  return new MailConnector(
    {
      warehouse: url,
      clock: globalThis,
      home,
      env: {},
      documentParser: new MacOSDocumentParser(),
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
    },
    {
      ...manifest.contextCompiler,
      group: 'apple',
      permissions: ['full-disk-access'],
      folder,
    },
  );
}

// The import the CLI makes: one pass into the warehouse at url with sync
// history and catalog, metadata only, so the attachments view has no
// attachmentRef.
async function importMail(
  connector: Connector,
  directory: string,
  url: string,
  signal: AbortSignal,
): Promise<void> {
  await using wiring = await connector.connections(
    directory,
    {
      connector: connector.name,
      scope: {},
      includeAttachments: false,
    },
    signal,
  );
  const {
    connections: [connection],
    derived,
  } = wiring;
  await new Pipeline({
    clock: globalThis,
    admission: new SemaphoreSlim(1),
    connections: [connection],
    history: new PostgresSyncHistory({ url }),
    derived,
  }).run();
}

// Runs a query as agent_reader does: on a read-only session of its own that
// reads in marts, with the presets, when given, named in one WITH clause in
// their order. A failing statement fails the test rather than reading as no
// rows.
async function read(
  url: string,
  sql: string,
  presets: readonly Preset[] = [],
): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
  await using session = postgres(url, {
    max: 1,
    onnotice: () => {},
    connection: { search_path: 'marts', default_transaction_read_only: true },
  });
  const result = await session.unsafe(
    presets.length === 0
      ? sql
      : `WITH ${presets
          .map(({ name, file }) => `${name} AS (${readFileSync(file, 'utf8')})`)
          .join(', ')} ${sql}`,
  );
  return {
    rows: result.map((row) => Object.fromEntries(Object.entries(row))),
    columns: result.columns.map(({ name }) => name),
  };
}

// The names a preset's header describes, in order: the preset, then each
// column.
const described = (preset: Preset) =>
  [...readFileSync(preset.file, 'utf8').matchAll(/^-- (\w+): /gm)].map(
    ([, name]) => name,
  );

const envelopeIndexSchema = `CREATE TABLE messages (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
message_id INTEGER NOT NULL DEFAULT 0,
global_message_id INTEGER NOT NULL,
remote_id INTEGER,
document_id TEXT COLLATE BINARY,
sender INTEGER,
subject_prefix TEXT COLLATE BINARY,
subject INTEGER NOT NULL,
summary INTEGER,
date_sent INTEGER,
date_received INTEGER,
mailbox INTEGER NOT NULL,
remote_mailbox INTEGER,
flags INTEGER NOT NULL DEFAULT 0,
read INTEGER NOT NULL DEFAULT 0,
flagged INTEGER NOT NULL DEFAULT 0,
deleted INTEGER NOT NULL DEFAULT 0,
size INTEGER NOT NULL DEFAULT 0,
conversation_id INTEGER NOT NULL DEFAULT 0,
date_last_viewed INTEGER,
list_id_hash INTEGER,
unsubscribe_type INTEGER,
searchable_message INTEGER,
brand_indicator INTEGER,
display_date INTEGER,
flag_color INTEGER,
color TEXT COLLATE BINARY,
type INTEGER,
fuzzy_ancestor INTEGER,
automated_conversation INTEGER DEFAULT 0,
root_status INTEGER DEFAULT -1, is_urgent INTEGER NOT NULL DEFAULT 0);
CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
url TEXT COLLATE BINARY NOT NULL,
total_count INTEGER NOT NULL DEFAULT 0,
unread_count INTEGER NOT NULL DEFAULT 0,
deleted_count INTEGER NOT NULL DEFAULT 0,
unseen_count INTEGER NOT NULL DEFAULT 0,
unread_count_adjusted_for_duplicates INTEGER NOT NULL DEFAULT 0,
change_identifier TEXT COLLATE BINARY,
source INTEGER,
alleged_change_identifier TEXT COLLATE BINARY,
UNIQUE(url) ON CONFLICT ABORT);
CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
address TEXT COLLATE NOCASE NOT NULL,
comment TEXT COLLATE BINARY NOT NULL,
UNIQUE(address, comment) ON CONFLICT ABORT);
CREATE TABLE recipients (ROWID INTEGER PRIMARY KEY,
message INTEGER NOT NULL,
address INTEGER NOT NULL,
type INTEGER,
position INTEGER,
UNIQUE(message, type, position) ON CONFLICT ABORT);
CREATE TABLE attachments (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
message INTEGER NOT NULL REFERENCES messages(ROWID) ON DELETE CASCADE,
attachment_id TEXT COLLATE BINARY,
name TEXT COLLATE BINARY,
UNIQUE(message, attachment_id) ON CONFLICT ABORT);
CREATE TABLE labels (message_id INTEGER REFERENCES messages(ROWID) ON DELETE CASCADE, mailbox_id INTEGER REFERENCES mailboxes(ROWID) ON DELETE CASCADE, PRIMARY KEY(message_id, mailbox_id)) WITHOUT ROWID;
CREATE TABLE server_messages (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
message INTEGER REFERENCES messages(ROWID) ON DELETE SET NULL,
mailbox INTEGER NOT NULL REFERENCES mailboxes(ROWID) ON DELETE CASCADE,
sequence_identifier INTEGER,
read INTEGER NOT NULL,
deleted INTEGER NOT NULL,
replied INTEGER NOT NULL,
flagged INTEGER NOT NULL,
draft INTEGER NOT NULL,
forwarded INTEGER NOT NULL,
redirected INTEGER NOT NULL,
junk_level_set_by_user INTEGER NOT NULL,
junk_level INTEGER NOT NULL,
flag_color INTEGER NOT NULL,
remote_id INTEGER NOT NULL,
UNIQUE(mailbox, remote_id) ON CONFLICT ABORT);
CREATE TABLE server_labels (server_message INTEGER REFERENCES server_messages(ROWID) ON DELETE CASCADE,
label INTEGER REFERENCES mailboxes(ROWID) ON DELETE CASCADE,
PRIMARY KEY(server_message, label)) WITHOUT ROWID;
CREATE TABLE conversations (conversation_id INTEGER PRIMARY KEY AUTOINCREMENT,
flags INTEGER NOT NULL DEFAULT 0,
sync_key TEXT COLLATE BINARY);
CREATE TABLE conversation_id_message_id (conversation_id INTEGER NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE ON UPDATE CASCADE,
message_id INTEGER NOT NULL DEFAULT 0,
date_sent INTEGER NOT NULL DEFAULT 0,
PRIMARY KEY(conversation_id, message_id)) WITHOUT ROWID;
CREATE TABLE message_references (ROWID INTEGER PRIMARY KEY,
message INTEGER NOT NULL REFERENCES messages(ROWID) ON DELETE CASCADE,
reference INTEGER NOT NULL DEFAULT 0,
is_originator INTEGER NOT NULL DEFAULT 0);
CREATE TABLE message_global_data (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
message_id INTEGER,
follow_up_start_date INTEGER,
follow_up_end_date INTEGER,
follow_up_jsonstringformodelevaluationforsuggestions TEXT COLLATE BINARY,
read_later_date INTEGER,
send_later_date INTEGER,
validation_state INTEGER NOT NULL DEFAULT 0,
model_category INTEGER,
model_subcategory INTEGER,
category_model_version INTEGER,
category_is_temporary INTEGER,
model_analytics TEXT COLLATE BINARY,
model_high_impact INTEGER NOT NULL DEFAULT 0,
generated_summary INTEGER,
urgent INTEGER, message_id_header TEXT COLLATE BINARY, due_by INTEGER,
UNIQUE(message_id) ON CONFLICT ABORT);
CREATE TABLE subjects (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
subject TEXT COLLATE RTRIM NOT NULL,
UNIQUE(subject) ON CONFLICT ABORT);
CREATE TABLE summaries (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
summary TEXT COLLATE RTRIM NOT NULL,
UNIQUE(summary) ON CONFLICT ABORT);
CREATE TABLE generated_summaries (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
summary BLOB NOT NULL,
status INTEGER NOT NULL DEFAULT 0);
CREATE TABLE message_metadata (message_id INTEGER PRIMARY KEY,
timestamp INTEGER NOT NULL,
json_values TEXT COLLATE BINARY NOT NULL);
CREATE TABLE data_detection_results (ROWID INTEGER PRIMARY KEY,
global_message_id INTEGER NOT NULL,
category TEXT COLLATE BINARY NOT NULL,
value TEXT COLLATE BINARY NOT NULL,
UNIQUE(global_message_id, category, value) ON CONFLICT ABORT);
CREATE TABLE rich_links (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
title TEXT COLLATE BINARY,
url TEXT COLLATE BINARY NOT NULL,
hash TEXT COLLATE BINARY NOT NULL,
UNIQUE(hash) ON CONFLICT ABORT);
CREATE TABLE message_rich_links (global_message_id INTEGER NOT NULL REFERENCES message_global_data(ROWID) ON DELETE CASCADE,
rich_link INTEGER NOT NULL REFERENCES rich_links(ROWID) ON DELETE CASCADE,
PRIMARY KEY(global_message_id, rich_link)) WITHOUT ROWID;
CREATE TABLE protected_message_data (ROWID INTEGER PRIMARY KEY,
data TEXT COLLATE BINARY);
CREATE TABLE brand_indicators (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
url TEXT COLLATE BINARY NOT NULL,
indicator BLOB,
indicator_hash TEXT COLLATE BINARY,
hash_algorithm TEXT COLLATE BINARY,
UNIQUE(url) ON CONFLICT ABORT);
CREATE TABLE brand_indicator_evidence (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
brand_indicator INTEGER NOT NULL REFERENCES brand_indicators(ROWID) ON DELETE CASCADE ON UPDATE CASCADE,
url TEXT COLLATE BINARY NOT NULL,
evidence BLOB,
unverified_messages TEXT COLLATE BINARY,
UNIQUE(brand_indicator, url) ON CONFLICT ABORT);
CREATE TABLE address_metadata (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
address TEXT COLLATE NOCASE NOT NULL,
smime_capabilities TEXT COLLATE NOCASE NOT NULL,
smime_capabilities_date INTEGER NOT NULL,
UNIQUE(address) ON CONFLICT ABORT);
CREATE TABLE businesses (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
address_comment TEXT COLLATE NOCASE,
domain TEXT COLLATE NOCASE,
brand_id INTEGER,
localized_brand_name TEXT,
UNIQUE(address_comment, domain) ON CONFLICT ABORT,
UNIQUE(brand_id) ON CONFLICT ABORT,
CHECK(((address_comment IS NOT NULL AND domain IS NOT NULL AND brand_id IS NULL AND localized_brand_name IS NULL) OR (address_comment IS NULL AND domain IS NULL AND brand_id IS NOT NULL AND localized_brand_name IS NOT NULL))));
CREATE TABLE business_addresses (ROWID INTEGER PRIMARY KEY,
address INTEGER NOT NULL,
business INTEGER NOT NULL,
category INTEGER,
last_modified INTEGER,
last_bcs_sync INTEGER,
UNIQUE(address) ON CONFLICT ABORT);
CREATE TABLE business_categories (ROWID INTEGER PRIMARY KEY,
business INTEGER NOT NULL,
category INTEGER NOT NULL,
UNIQUE(business) ON CONFLICT ABORT);
CREATE TABLE senders (ROWID INTEGER PRIMARY KEY AUTOINCREMENT,
contact_identifier TEXT COLLATE BINARY,
bucket INTEGER NOT NULL DEFAULT 0,
user_initiated INTEGER NOT NULL DEFAULT 1,
UNIQUE(contact_identifier) ON CONFLICT ABORT);
CREATE TABLE sender_addresses (address INTEGER PRIMARY KEY,
sender INTEGER NOT NULL REFERENCES senders(ROWID) ON DELETE CASCADE);
CREATE TABLE events (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, message_id INTEGER NOT NULL REFERENCES messages(ROWID) ON DELETE CASCADE, start_date INTEGER, end_date INTEGER, location TEXT, out_of_date INTEGER DEFAULT 0, processed INTEGER DEFAULT 0, is_all_day INTEGER DEFAULT 0, associated_id_string TEXT, original_receiving_account TEXT, ical_uid TEXT, is_response_requested INTEGER DEFAULT 0);`;

const plist = (value: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">${value}</plist>`;

// A message file as Mail keeps one: the MIME's byte length, the MIME, then
// Mail's own property list.
const emlx = (lines: readonly string[]) => {
  const mime = lines.join('\r\n');
  return `${Buffer.byteLength(mime)}      \n${mime}${plist('<dict><key>flags</key><integer>1</integer></dict>')}`;
};

const january = Date.UTC(2026, 0, 1) / 1000;

// The Mail and Accounts stores of a Mac under home, with four messages:
// two with text, one with three attachments, and one whose file is not on
// this Mac. Gives the mailbox folder.
function mailHome(home: string): string {
  const root = join(home, 'Library/Mail');
  const mailbox = join(root, 'V10/ACCOUNT/Inbox.mbox');
  mkdirSync(join(home, 'Library/Accounts'), { recursive: true });
  {
    using accounts = open(join(home, 'Library/Accounts/Accounts4.sqlite'), {
      journal: new RollbackJournal(),
    });
    accounts.exec(`
      CREATE TABLE ZACCOUNT ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZACTIVE INTEGER, ZAUTHENTICATED INTEGER, ZSUPPORTSAUTHENTICATION INTEGER, ZVISIBLE INTEGER, ZWARMINGUP INTEGER, ZACCOUNTTYPE INTEGER, ZPARENTACCOUNT INTEGER, ZDATE TIMESTAMP, ZLASTCREDENTIALRENEWALREJECTIONDATE TIMESTAMP, ZACCOUNTDESCRIPTION VARCHAR, ZAUTHENTICATIONTYPE VARCHAR, ZCREDENTIALTYPE VARCHAR, ZIDENTIFIER VARCHAR, ZMODIFICATIONID VARCHAR, ZOWNINGBUNDLEID VARCHAR, ZUSERNAME VARCHAR, ZDATACLASSPROPERTIES BLOB );
      CREATE TABLE Z_2ENABLEDDATACLASSES ( Z_2ENABLEDACCOUNTS INTEGER, Z_7ENABLEDDATACLASSES INTEGER, PRIMARY KEY (Z_2ENABLEDACCOUNTS, Z_7ENABLEDDATACLASSES) );
      CREATE TABLE Z_2PROVISIONEDDATACLASSES ( Z_2PROVISIONEDACCOUNTS INTEGER, Z_7PROVISIONEDDATACLASSES INTEGER, PRIMARY KEY (Z_2PROVISIONEDACCOUNTS, Z_7PROVISIONEDDATACLASSES) );
      CREATE TABLE ZACCOUNTPROPERTY ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZOWNER INTEGER, ZKEY VARCHAR, ZVALUE BLOB );
      CREATE TABLE ZACCOUNTTYPE ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZOBSOLETE INTEGER, ZSUPPORTSAUTHENTICATION INTEGER, ZSUPPORTSMULTIPLEACCOUNTS INTEGER, ZVISIBILITY INTEGER, ZACCOUNTTYPEDESCRIPTION VARCHAR, ZCREDENTIALPROTECTIONPOLICY VARCHAR, ZCREDENTIALTYPE VARCHAR, ZIDENTIFIER VARCHAR, ZOWNINGBUNDLEID VARCHAR );
      CREATE TABLE ZDATACLASS ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZNAME BLOB , ZENUMVALUE INTEGER);
      INSERT INTO ZACCOUNTTYPE (Z_PK, ZIDENTIFIER) VALUES (1, 'com.apple.account.IMAP');
      INSERT INTO ZACCOUNT (Z_PK, ZACTIVE, ZACCOUNTTYPE, ZACCOUNTDESCRIPTION, ZIDENTIFIER, ZUSERNAME) VALUES (1, 1, 1, 'Work', 'ACCOUNT', 'me@example.com');
    `);
  }
  mkdirSync(join(mailbox, 'UUID/Data/Messages'), { recursive: true });
  mkdirSync(join(root, 'V10/MailData'), { recursive: true });
  writeFileSync(
    join(root, 'PersistenceInfo.plist'),
    plist(
      '<dict><key>LastUsedVersionDirectoryName</key><string>V10</string></dict>',
    ),
  );
  writeFileSync(
    join(mailbox, 'Info.plist'),
    plist('<dict><key>MailboxID</key><string>INBOX</string></dict>'),
  );
  const message = (id: number, lines: readonly string[]) =>
    writeFileSync(
      join(mailbox, 'UUID/Data/Messages', `${id}.emlx`),
      emlx(lines),
    );
  // The HTML has item details missing from the plain alternative, as in
  // Talabat's confirmations: a plain part must not hide the HTML.
  message(1, [
    'From: Ann <ann@example.com>',
    'Subject: Re: Budget',
    'Content-Type: multipart/alternative; boundary="b"',
    '',
    '--b',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'Numbers attached.',
    '--b',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>Numbers attached.</p><table><tr><td>2 × Eggs And Cheese Kaak</td></tr></table>',
    '--b--',
    '',
  ]);
  // HTML only: a reader gets the HTML as it is.
  message(2, [
    'From: Bo <bo@example.com>',
    'Subject: Newsletter',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<h1>News</h1>',
  ]);
  // Two text parts around three attachments: one whose detached file is not
  // on this Mac, and a forwarded message whose text is not this message's.
  message(3, [
    'From: ann@example.com',
    'Subject: Invoice',
    'Content-Type: multipart/mixed; boundary="m"',
    '',
    '--m',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'Part one',
    '--m',
    'Content-Type: application/pdf',
    'Content-Disposition: attachment; filename="invoice.pdf"',
    'X-Apple-Content-Length: 12',
    '',
    '--m',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'Part two',
    '--m',
    'Content-Type: text/csv',
    'Content-Disposition: attachment; filename="rows.csv"',
    '',
    'a,b',
    '--m',
    'Content-Type: message/rfc822',
    'Content-Disposition: attachment; filename="forwarded.eml"',
    '',
    'From: carol@example.com',
    'Subject: Earlier',
    '',
    'Forwarded text',
    '--m--',
    '',
  ]);
  // Message 4 has no file on this Mac: Mail keeps only its index row.
  {
    using index = open(join(root, 'V10/MailData/Envelope Index'));
    index.exec(envelopeIndexSchema);
    index.exec(`
      INSERT INTO mailboxes(ROWID, url) VALUES (1, 'imap://ACCOUNT/INBOX');
      INSERT INTO addresses VALUES
        (1, 'ann@example.com', 'Ann'),
        (2, 'me@example.com', 'Me'),
        (3, 'bo@example.com', '');
      INSERT INTO subjects VALUES (1, 'Budget'), (2, 'Newsletter'), (3, 'Invoice'), (4, 'Offline');
      INSERT INTO message_global_data(ROWID, message_id, message_id_header) VALUES
        (11, 1, '<m1@example.com>'), (12, 2, '<m2@example.com>'),
        (13, 3, '<m3@example.com>'), (14, 4, '<m4@example.com>');
      INSERT INTO messages(ROWID, message_id, global_message_id, subject, subject_prefix, mailbox, sender,
          date_sent, date_received, read, flagged, conversation_id) VALUES
        (1, 1, 11, 1, 'Re: ', 1, 1, ${january}, ${january + 60}, 1, 1, 7),
        (2, 2, 12, 2, NULL, 1, 3, NULL, ${january + 120}, 0, 0, 8),
        (3, 3, 13, 3, NULL, 1, 1, ${january + 180}, ${january + 180}, 1, 0, 9),
        (4, 4, 14, 4, NULL, 1, 3, ${january + 240}, ${january + 240}, 0, 0, 10);
      INSERT INTO recipients VALUES
        (1, 1, 2, 0, 0), (2, 1, 3, 1, 0), (3, 1, 1, 0, 1),
        (4, 2, 2, 0, 0), (5, 3, 2, 0, 0);
    `);
  }
  return mailbox;
}

test('mail_full_messages reads each message with both body formats, recipients, subject, Message-ID and attachments', async (t) => {
  await using scratch = await new TemporaryFiles().directory('mail-presets-');
  await using database = await warehouses.database({ signal: t.signal });
  mailHome(scratch.path);
  const connector = connectorUnder(scratch.path, database.connectionString);
  await importMail(
    connector,
    join(scratch.path, 'import'),
    database.connectionString,
    t.signal,
  );
  const presets = connector.presets();
  const fullMessages = presets.find(
    ({ name }) => name === 'mail_full_messages',
  );
  assert.ok(fullMessages, 'Mail has the mail_full_messages preset');
  const evidence = presets.find(
    ({ name }) => name === 'mail_subscription_evidence',
  );
  assert.ok(
    evidence,
    'Mail discovers the subscription evidence preset without registration',
  );
  const { rows, columns } = await read(
    database.connectionString,
    'SELECT * FROM mail_full_messages ORDER BY id',
    [fullMessages],
  );

  assert.deepEqual(
    described(fullMessages),
    [fullMessages.name, ...columns],
    `${fullMessages.file} describes its query and every column, in order`,
  );
  const found = await read(
    database.connectionString,
    'SELECT * FROM mail_subscription_evidence ORDER BY record_id',
    [fullMessages, evidence],
  );
  assert.deepEqual(
    described(evidence),
    [evidence.name, ...found.columns],
    `${evidence.file} describes its query and every column, in order`,
  );
  assert.deepEqual(
    found.rows.map(({ record_id, matched_terms }) => ({
      record_id,
      matched_terms,
    })),
    [{ record_id: '3', matched_terms: ['invoice'] }],
    'the evidence preset reads the actual imported Mail projection',
  );
  const timestamp = (seconds: number) => new Date(seconds * 1000);
  const recipient = (address: string, name: string | null, kind: string) => ({
    address,
    name,
    kind,
  });
  assert.deepEqual(rows, [
    {
      id: '1',
      received_at: timestamp(january + 60),
      sent_at: timestamp(january),
      mailbox: '1',
      mailbox_url: 'imap://ACCOUNT/INBOX',
      conversation_id: '7',
      read: 1,
      flagged: 1,
      deleted: 0,
      sender: 'ann@example.com',
      sender_name: 'Ann',
      recipients: [
        recipient('me@example.com', 'Me', 'to'),
        recipient('ann@example.com', 'Ann', 'to'),
        recipient('bo@example.com', null, 'cc'),
      ],
      subject: 'Re: Budget',
      message_id_header: '<m1@example.com>',
      body: 'Numbers attached.',
      body_text: 'Numbers attached.',
      body_html:
        '<p>Numbers attached.</p><table><tr><td>2 × Eggs And Cheese Kaak</td></tr></table>',
      attachments: [],
    },
    {
      id: '2',
      received_at: timestamp(january + 120),
      sent_at: null,
      mailbox: '1',
      mailbox_url: 'imap://ACCOUNT/INBOX',
      conversation_id: '8',
      read: 0,
      flagged: 0,
      deleted: 0,
      sender: 'bo@example.com',
      sender_name: null,
      recipients: [recipient('me@example.com', 'Me', 'to')],
      subject: 'Newsletter',
      message_id_header: '<m2@example.com>',
      body: '<h1>News</h1>',
      body_text: null,
      body_html: '<h1>News</h1>',
      attachments: [],
    },
    {
      id: '3',
      received_at: timestamp(january + 180),
      sent_at: timestamp(january + 180),
      mailbox: '1',
      mailbox_url: 'imap://ACCOUNT/INBOX',
      conversation_id: '9',
      read: 1,
      flagged: 0,
      deleted: 0,
      sender: 'ann@example.com',
      sender_name: 'Ann',
      recipients: [recipient('me@example.com', 'Me', 'to')],
      subject: 'Invoice',
      message_id_header: '<m3@example.com>',
      body: 'Part one\nPart two',
      body_text: 'Part one\nPart two',
      body_html: null,
      attachments: [
        {
          part_id: '2',
          filename: 'invoice.pdf',
          content_type: 'application/pdf',
          declared_bytes: 12,
          available_locally: false,
        },
        {
          part_id: '4',
          filename: 'rows.csv',
          content_type: 'text/csv',
          declared_bytes: null,
          available_locally: true,
        },
        {
          part_id: '5',
          filename: 'forwarded.eml',
          content_type: 'message/rfc822',
          declared_bytes: null,
          available_locally: true,
        },
      ],
    },
    {
      id: '4',
      received_at: timestamp(january + 240),
      sent_at: timestamp(january + 240),
      mailbox: '1',
      mailbox_url: 'imap://ACCOUNT/INBOX',
      conversation_id: '10',
      read: 0,
      flagged: 0,
      deleted: 0,
      sender: 'bo@example.com',
      sender_name: null,
      recipients: [],
      subject: 'Offline',
      message_id_header: '<m4@example.com>',
      body: null,
      body_text: null,
      body_html: null,
      attachments: [],
    },
  ]);
});

test('setup lists an account that has no name by its kind and identifier, and its mailboxes under that label', async (t) => {
  await using home = await new TemporaryFiles().directory('mail-choices-');
  mailHome(home.path);
  {
    using accounts = open(
      join(home.path, 'Library/Accounts/Accounts4.sqlite'),
      { journal: new RollbackJournal() },
    );
    accounts.exec('UPDATE ZACCOUNT SET ZACCOUNTDESCRIPTION = NULL');
  }
  // Listing choices loads nothing, so no warehouse answers at this address.
  const connector = connectorUnder(home.path, 'postgres://localhost/unused');

  const choices = await connector.listChoices(t.signal);

  assert.deepEqual(
    choices.map(({ title, options }) => ({ title, options })),
    [
      {
        title: 'accounts',
        options: [{ id: 'ACCOUNT', label: 'com.apple.account.IMAP ACCOUNT' }],
      },
      {
        title: 'mailboxes',
        options: [{ id: '1', label: 'com.apple.account.IMAP ACCOUNT / INBOX' }],
      },
    ],
  );
});

// Imports the mailbox under home into the warehouse at url while Mail changes
// message 1 during each of the first passes, with message 2 malformed or not:
// how many passes started, and how each ended.
async function importWhileMailChanges(
  { home, mailbox }: { readonly home: string; readonly mailbox: string },
  url: string,
  {
    changes,
    malformed,
  }: { readonly changes: number; readonly malformed: boolean },
  signal: AbortSignal,
): Promise<{ attempts: number; statuses: unknown[] }> {
  await using store = await new TemporaryFiles().directory('mail-settings-');
  const connector = connectorUnder(home, url);
  {
    using created = openSettingsDatabase(store.path);
    Settings.declaration.apply(created, { rows: 'keep' });
  }
  using settings = new Settings(store.path);
  const selection = {
    connector: 'mail',
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  const file = join(mailbox, 'UUID/Data/Messages/1.emlx');
  const original = readFileSync(file);
  const malformedFile = join(mailbox, 'UUID/Data/Messages/2.emlx');
  const originalOther = readFileSync(malformedFile);
  let attempts = 0;
  if (malformed) writeFileSync(malformedFile, 'not an emlx');
  // Each pass that starts is an attempt; the first ones change a
  // message once its copy completed, so the run tries again. The
  // channels also carry the passes of the tests that run beside it, so
  // only those of this import, in its async context, count.
  const own = new AsyncLocalStorage<true>();
  const hear = (message: unknown) => {
    if (own.getStore() !== true) return;
    if (message instanceof PassStarted) attempts++;
    if (
      message instanceof CopyProgress &&
      message.copy.from.name === 'messages' &&
      message.status === 'complete' &&
      attempts <= changes
    )
      writeFileSync(file, original);
  };
  using subscriptions = new DisposableStack();
  for (const channel of [passChannels.start, passChannels.progress]) {
    channel.subscribe(hear);
    subscriptions.defer(() => channel.unsubscribe(hear));
  }
  try {
    await own.run(true, () => connector.import(settings, selection, signal));
  } finally {
    writeFileSync(file, original);
    writeFileSync(malformedFile, originalOther);
  }
  const { rows } = await read(
    url,
    'SELECT status FROM sync_attempts ORDER BY attempt_id',
  );
  return { attempts, statuses: rows.map(({ status }) => status) };
}

test('a Mail import whose run meets a message file Mail changes reads that file again, and its content status counts what it loaded', async (t) => {
  await using home = await new TemporaryFiles().directory('mail-retries-');
  await using database = await warehouses.database({ signal: t.signal });
  const url = database.connectionString;

  assert.deepEqual(
    await importWhileMailChanges(
      { home: home.path, mailbox: mailHome(home.path) },
      url,
      { changes: 1, malformed: false },
      t.signal,
    ),
    { attempts: 2, statuses: ['partial', 'succeeded'] },
  );

  assert.equal(
    (await read(url, 'SELECT count(*)::int AS total FROM mail_messages'))
      .rows[0]?.total,
    4,
  );
  assert.deepEqual(
    (
      await read(
        url,
        `SELECT message_count::int AS message_count, latest_received_at,
          missing_message_files::int AS missing_message_files,
          missing_text_bodies::int AS missing_text_bodies,
          attachment_count::int AS attachment_count,
          unavailable_attachments::int AS unavailable_attachments
        FROM mail_content_status`,
      )
    ).rows,
    [
      {
        message_count: 4,
        latest_received_at: new Date((january + 240) * 1000),
        missing_message_files: 1,
        missing_text_bodies: 1,
        attachment_count: 3,
        unavailable_attachments: 1,
      },
    ],
  );
});

test('a Mail import whose run meets a malformed message file ends partial', async (t) => {
  await using home = await new TemporaryFiles().directory('mail-retries-');
  await using database = await warehouses.database({ signal: t.signal });

  assert.deepEqual(
    await importWhileMailChanges(
      { home: home.path, mailbox: mailHome(home.path) },
      database.connectionString,
      { changes: 0, malformed: true },
      t.signal,
    ),
    { attempts: 1, statuses: ['partial'] },
  );
});

test('a Mail import whose run meets a malformed message file beside one that Mail changes ends partial', async (t) => {
  await using home = await new TemporaryFiles().directory('mail-retries-');
  await using database = await warehouses.database({ signal: t.signal });

  assert.deepEqual(
    await importWhileMailChanges(
      { home: home.path, mailbox: mailHome(home.path) },
      database.connectionString,
      { changes: 1, malformed: true },
      t.signal,
    ),
    { attempts: 2, statuses: ['partial', 'partial'] },
  );
});
