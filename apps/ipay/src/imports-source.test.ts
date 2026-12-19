import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { RollbackJournal, open } from '@zukhruf/sqlite-open';
import { waitFor } from '@zukhruf/testing/async';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';
import { z } from 'zod';

import { Connection, Copy, Pipeline, PipelineError } from '@eltjs/elt';
import {
  PostgresSyncHistory,
  postgresSession,
  warehouse as postgresWarehouse,
} from '@eltjs/elt-postgresql';
import {
  SQLiteDestination,
  SQLiteSyncHistory,
  warehouse as sqliteWarehouse,
} from '@eltjs/elt-sqlite';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import MailConnector from '@workspace/connector-apple-mail';
import MessagesConnector from '@workspace/connector-apple-messages';

import { ImportUnavailableError } from './imports.ts';
import { ImportsSource } from './source/imports-source.ts';

// The warehouses of the tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as Context Compiler
// applies it before a pass. A copy of the template of the Mail connector's
// preset test (packages/connectors/mail/src/mail-presets.test.ts): the repo
// keeps no shared test module.
const warehouses = new Postgres({ environment: process.env }).template({
  key: postgresWarehouse.statements.join(';\n'),
  build: async ({ connectionString }) => {
    await using sql = postgres(connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await postgresWarehouse.apply(postgresSession(sql), { rows: 'replace' });
  },
});

// An email as Mail keeps it: its plain text, its HTML, or both, and the text
// of a PDF invoice it attaches.
type Mail = {
  readonly id: number;
  readonly from: string;
  readonly subject: string;
  readonly received: string;
  readonly text?: string;
  readonly html?: string;
  readonly pdf?: string;
};

// A text as Messages keeps one: from the bank's sender ID or from a person.
type Text = {
  readonly guid: string;
  readonly from: 'Arab Bank' | 'Friend';
  readonly text: string;
  readonly sent: string;
};

// Mail's store on macOS 27, copied from the Mail connector's own preset test
// (packages/connectors/mail/src/mail-presets.test.ts).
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

// A one-page PDF whose text layer holds the given line, as an invoice
// generator writes one.
function textPdf(text: string): Buffer {
  const content = `BT /F1 14 Tf 20 100 Td (${text.replace(/[\\()]/gu, (character) => `\\${character}`)}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

// The MIME of an email: one part for its text or HTML, or a mixed message
// with a PDF attachment.
function mime({ from, subject, text, html, pdf }: Mail): string[] {
  const headers = [`From: ${from}`, `Subject: ${subject}`];
  const part = (type: string, body: string) => [
    `Content-Type: ${type}; charset=UTF-8`,
    '',
    body,
  ];
  const body =
    text !== undefined ? part('text/plain', text) : part('text/html', html!);
  if (pdf === undefined) return [...headers, ...body];
  return [
    ...headers,
    'Content-Type: multipart/mixed; boundary="m"',
    '',
    '--m',
    ...body,
    '--m',
    'Content-Type: application/pdf; name="invoice.pdf"',
    'Content-Disposition: attachment; filename="invoice.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    textPdf(pdf).toString('base64'),
    '--m--',
    '',
  ];
}

// Mail's store under the home as Mail leaves it holding these emails: its
// account, its Envelope Index and a message file for each email. Writing it
// again is Mail's store at a later moment.
function mailStore(home: string, mails: readonly Mail[]) {
  const root = join(home, 'Library/Mail');
  const mailbox = join(root, 'V10/ACCOUNT/Inbox.mbox');
  const messages = join(mailbox, 'UUID/Data/Messages');
  const accounts = join(home, 'Library/Accounts/Accounts4.sqlite');
  if (!existsSync(accounts)) {
    mkdirSync(dirname(accounts), { recursive: true });
    using database = open(accounts, { journal: new RollbackJournal() });
    database.exec(`
      CREATE TABLE ZACCOUNT ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZACTIVE INTEGER, ZAUTHENTICATED INTEGER, ZSUPPORTSAUTHENTICATION INTEGER, ZVISIBLE INTEGER, ZWARMINGUP INTEGER, ZACCOUNTTYPE INTEGER, ZPARENTACCOUNT INTEGER, ZDATE TIMESTAMP, ZLASTCREDENTIALRENEWALREJECTIONDATE TIMESTAMP, ZACCOUNTDESCRIPTION VARCHAR, ZAUTHENTICATIONTYPE VARCHAR, ZCREDENTIALTYPE VARCHAR, ZIDENTIFIER VARCHAR, ZMODIFICATIONID VARCHAR, ZOWNINGBUNDLEID VARCHAR, ZUSERNAME VARCHAR, ZDATACLASSPROPERTIES BLOB );
      CREATE TABLE Z_2ENABLEDDATACLASSES ( Z_2ENABLEDACCOUNTS INTEGER, Z_7ENABLEDDATACLASSES INTEGER, PRIMARY KEY (Z_2ENABLEDACCOUNTS, Z_7ENABLEDDATACLASSES) );
      CREATE TABLE Z_2PROVISIONEDDATACLASSES ( Z_2PROVISIONEDACCOUNTS INTEGER, Z_7PROVISIONEDDATACLASSES INTEGER, PRIMARY KEY (Z_2PROVISIONEDACCOUNTS, Z_7PROVISIONEDDATACLASSES) );
      CREATE TABLE ZACCOUNTPROPERTY ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZOWNER INTEGER, ZKEY VARCHAR, ZVALUE BLOB );
      CREATE TABLE ZACCOUNTTYPE ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZOBSOLETE INTEGER, ZSUPPORTSAUTHENTICATION INTEGER, ZSUPPORTSMULTIPLEACCOUNTS INTEGER, ZVISIBILITY INTEGER, ZACCOUNTTYPEDESCRIPTION VARCHAR, ZCREDENTIALPROTECTIONPOLICY VARCHAR, ZCREDENTIALTYPE VARCHAR, ZIDENTIFIER VARCHAR, ZOWNINGBUNDLEID VARCHAR );
      CREATE TABLE ZDATACLASS ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZNAME BLOB , ZENUMVALUE INTEGER);
      INSERT INTO ZACCOUNTTYPE (Z_PK, ZIDENTIFIER) VALUES (1, 'com.apple.account.IMAP');
      INSERT INTO ZACCOUNT (Z_PK, ZACTIVE, ZACCOUNTTYPE, ZACCOUNTDESCRIPTION, ZIDENTIFIER, ZUSERNAME) VALUES (1, 1, 1, 'Personal', 'ACCOUNT', 'me@example.com');
    `);
  }
  rmSync(messages, { recursive: true, force: true });
  mkdirSync(messages, { recursive: true });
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
  for (const mail of mails)
    writeFileSync(join(messages, `${mail.id}.emlx`), emlx(mime(mail)));
  const path = join(root, 'V10/MailData/Envelope Index');
  const created = !existsSync(path);
  using index = open(path);
  if (created) {
    index.exec(envelopeIndexSchema);
    index.exec(
      "INSERT INTO mailboxes(ROWID, url) VALUES (1, 'imap://ACCOUNT/INBOX')",
    );
  }
  index.exec(
    'DELETE FROM messages; DELETE FROM message_global_data; DELETE FROM subjects; DELETE FROM addresses;',
  );
  for (const { id, from, subject, received } of mails) {
    const seconds = Date.parse(received) / 1000;
    // Mail keeps one row for each address and name.
    const address = from.replace(/^.*<|>$/gu, '');
    index
      .prepare(
        "INSERT INTO addresses (address, comment) VALUES (?, '') ON CONFLICT DO NOTHING",
      )
      .run(address);
    const sender = Number(
      index
        .prepare(
          "SELECT ROWID AS id FROM addresses WHERE address = ? AND comment = ''",
        )
        .get(address)!.id,
    );
    index.prepare('INSERT INTO subjects VALUES (?, ?)').run(id, subject);
    index
      .prepare(
        'INSERT INTO message_global_data(ROWID, message_id, message_id_header) VALUES (?, ?, ?)',
      )
      .run(100 + id, id, `<${id}@example.com>`);
    index
      .prepare(
        'INSERT INTO messages(ROWID, message_id, global_message_id, subject, subject_prefix, mailbox, sender, date_sent, date_received, read, flagged, conversation_id) VALUES (?, ?, ?, ?, NULL, 1, ?, ?, ?, 0, 0, ?)',
      )
      .run(id, id, 100 + id, id, sender, seconds, seconds, id);
  }
}

// Messages' own table definitions, copied from the Messages source's test
// (../elt/packages/sources/apple/messages/src/messages-source.test.ts).
const chatSchema = `
  CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, style INTEGER, state INTEGER, account_id TEXT, properties BLOB, chat_identifier TEXT, service_name TEXT, room_name TEXT, account_login TEXT, is_archived INTEGER DEFAULT 0, last_addressed_handle TEXT, display_name TEXT, group_id TEXT, is_filtered INTEGER DEFAULT 0, successful_query INTEGER, engram_id TEXT, server_change_token TEXT, ck_sync_state INTEGER DEFAULT 0, original_group_id TEXT, last_read_message_timestamp INTEGER DEFAULT 0, cloudkit_record_id TEXT, last_addressed_sim_id TEXT, is_blackholed INTEGER DEFAULT 0, syndication_date INTEGER DEFAULT 0, syndication_type INTEGER DEFAULT 0, is_recovered INTEGER DEFAULT 0, is_deleting_incoming_messages INTEGER DEFAULT 0, is_pending_review INTEGER DEFAULT 0);
  CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT UNIQUE, id TEXT NOT NULL, country TEXT, service TEXT NOT NULL, uncanonicalized_id TEXT, person_centric_id TEXT, UNIQUE (id, service) );
  CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, text TEXT, replace INTEGER DEFAULT 0, service_center TEXT, handle_id INTEGER DEFAULT 0, subject TEXT, country TEXT, attributedBody BLOB, version INTEGER DEFAULT 0, type INTEGER DEFAULT 0, service TEXT, account TEXT, account_guid TEXT, error INTEGER DEFAULT 0, date INTEGER, date_read INTEGER, date_delivered INTEGER, is_delivered INTEGER DEFAULT 0, is_finished INTEGER DEFAULT 0, is_emote INTEGER DEFAULT 0, is_from_me INTEGER DEFAULT 0, is_empty INTEGER DEFAULT 0, is_delayed INTEGER DEFAULT 0, is_auto_reply INTEGER DEFAULT 0, is_prepared INTEGER DEFAULT 0, is_read INTEGER DEFAULT 0, is_system_message INTEGER DEFAULT 0, is_sent INTEGER DEFAULT 0, has_dd_results INTEGER DEFAULT 0, is_service_message INTEGER DEFAULT 0, is_forward INTEGER DEFAULT 0, was_downgraded INTEGER DEFAULT 0, is_archive INTEGER DEFAULT 0, cache_has_attachments INTEGER DEFAULT 0, cache_roomnames TEXT, was_data_detected INTEGER DEFAULT 0, was_deduplicated INTEGER DEFAULT 0, is_audio_message INTEGER DEFAULT 0, is_played INTEGER DEFAULT 0, date_played INTEGER, item_type INTEGER DEFAULT 0, other_handle INTEGER DEFAULT 0, group_title TEXT, group_action_type INTEGER DEFAULT 0, share_status INTEGER DEFAULT 0, share_direction INTEGER DEFAULT 0, is_expirable INTEGER DEFAULT 0, expire_state INTEGER DEFAULT 0, message_action_type INTEGER DEFAULT 0, message_source INTEGER DEFAULT 0, associated_message_guid TEXT, associated_message_type INTEGER DEFAULT 0, balloon_bundle_id TEXT, payload_data BLOB, expressive_send_style_id TEXT, associated_message_range_location INTEGER DEFAULT 0, associated_message_range_length INTEGER DEFAULT 0, time_expressive_send_played INTEGER, message_summary_info BLOB, ck_sync_state INTEGER DEFAULT 0, ck_record_id TEXT, ck_record_change_tag TEXT, destination_caller_id TEXT, is_corrupt INTEGER DEFAULT 0, reply_to_guid TEXT, sort_id INTEGER, is_spam INTEGER DEFAULT 0, has_unseen_mention INTEGER DEFAULT 0, thread_originator_guid TEXT, thread_originator_part TEXT, syndication_ranges TEXT, synced_syndication_ranges TEXT, was_delivered_quietly INTEGER DEFAULT 0, did_notify_recipient INTEGER DEFAULT 0, date_retracted INTEGER, date_edited INTEGER, was_detonated INTEGER DEFAULT 0, part_count INTEGER, is_stewie INTEGER DEFAULT 0, is_sos INTEGER DEFAULT 0, is_critical INTEGER DEFAULT 0, bia_reference_id TEXT, is_kt_verified INTEGER DEFAULT 0, fallback_hash TEXT, associated_message_emoji TEXT, is_pending_satellite_send INTEGER DEFAULT 0, needs_relay INTEGER DEFAULT 0, schedule_type INTEGER DEFAULT 0, schedule_state INTEGER DEFAULT 0, sent_or_received_off_grid INTEGER DEFAULT 0, date_recovered INTEGER DEFAULT 0, is_time_sensitive INTEGER DEFAULT 0, ck_chat_id TEXT, index_state INTEGER DEFAULT 0, filter_action INTEGER DEFAULT 0, filter_sub_action INTEGER DEFAULT 0, is_preview_sent INTEGER DEFAULT 0, is_preview_delivered INTEGER DEFAULT 0, date_preview_sent INTEGER, date_preview_delivered INTEGER, date_updated INTEGER, retry_count INTEGER);
  CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, created_date INTEGER DEFAULT 0, start_date INTEGER DEFAULT 0, filename TEXT, uti TEXT, mime_type TEXT, transfer_state INTEGER DEFAULT 0, is_outgoing INTEGER DEFAULT 0, user_info BLOB, transfer_name TEXT, total_bytes INTEGER DEFAULT 0, is_sticker INTEGER DEFAULT 0, sticker_user_info BLOB, attribution_info BLOB, hide_attachment INTEGER DEFAULT 0, ck_sync_state INTEGER DEFAULT 0, ck_server_change_token_blob BLOB, ck_record_id TEXT, original_guid TEXT UNIQUE NOT NULL, is_commsafety_sensitive INTEGER DEFAULT 0, emoji_image_content_identifier TEXT, emoji_image_short_description TEXT, preview_generation_state INTEGER DEFAULT 0, preflight_info BLOB DEFAULT NULL, sensitivity_analysis INTEGER DEFAULT 0);
  CREATE TABLE chat_message_join (chat_id INTEGER REFERENCES chat (ROWID) ON DELETE CASCADE, message_id INTEGER REFERENCES message (ROWID) ON DELETE CASCADE, message_date INTEGER DEFAULT 0, index_state INTEGER NOT NULL DEFAULT 0, filter_action INTEGER NOT NULL DEFAULT 0, filter_sub_action INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, message_id));
  CREATE TABLE chat_handle_join (chat_id INTEGER REFERENCES chat (ROWID) ON DELETE CASCADE, handle_id INTEGER REFERENCES handle (ROWID) ON DELETE CASCADE, UNIQUE(chat_id, handle_id));
  CREATE TABLE message_attachment_join (message_id INTEGER REFERENCES message (ROWID) ON DELETE CASCADE, attachment_id INTEGER REFERENCES attachment (ROWID) ON DELETE CASCADE, UNIQUE(message_id, attachment_id));
  CREATE TABLE chat_recoverable_message_join (chat_id INTEGER REFERENCES chat (ROWID) ON DELETE CASCADE, message_id INTEGER REFERENCES message (ROWID) ON DELETE CASCADE, delete_date INTEGER, ck_sync_state INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id), CHECK (delete_date != 0));
  CREATE TABLE recoverable_message_part (chat_id INTEGER REFERENCES chat (ROWID) ON DELETE CASCADE, message_id INTEGER REFERENCES message (ROWID) ON DELETE CASCADE, part_index INTEGER, delete_date INTEGER, part_text BLOB NOT NULL, ck_sync_state INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id, part_index), CHECK (delete_date != 0));
  CREATE TABLE chat_lookup (identifier TEXT NOT NULL, domain TEXT NOT NULL, chat INTEGER NOT NULL REFERENCES chat(ROWID) ON UPDATE CASCADE ON DELETE CASCADE, priority INTEGER DEFAULT 0, UNIQUE (identifier, domain));
  CREATE TABLE chat_service (service TEXT NOT NULL, chat INTEGER NOT NULL REFERENCES chat(ROWID) ON UPDATE CASCADE ON DELETE CASCADE, UNIQUE (service, chat));
`;

const appleNanoseconds = (iso: string) =>
  BigInt(Date.parse(iso) - Date.UTC(2001, 0, 1)) * 1_000_000n;

// Messages' store under the home holding these received texts, one chat for
// each sender. Writing it again is the store at a later moment.
function chatStore(home: string, texts: readonly Text[]) {
  const path = join(home, 'Library/Messages/chat.db');
  const created = !existsSync(path);
  mkdirSync(dirname(path), { recursive: true });
  using database = open(path);
  if (created) {
    database.exec(chatSchema);
    database.exec(`
      INSERT INTO handle VALUES (1, 'Arab Bank', 'jo', 'SMS', 'Arab Bank', NULL), (2, '+962790000000', 'jo', 'SMS', '0790000000', NULL);
      INSERT INTO chat (ROWID, guid, chat_identifier, service_name, display_name, style) VALUES
        (1, 'SMS;-;Arab Bank', 'Arab Bank', 'SMS', '', 45), (2, 'SMS;-;+962790000000', '+962790000000', 'SMS', '', 45);
      INSERT INTO chat_handle_join VALUES (1, 1), (2, 2);
    `);
  }
  database.exec('DELETE FROM chat_message_join; DELETE FROM message;');
  texts.forEach(({ guid, from, text, sent }, index) => {
    const handle = from === 'Arab Bank' ? 1 : 2;
    database
      .prepare(
        "INSERT INTO message (ROWID, guid, text, handle_id, is_from_me, date, service) VALUES (?, ?, ?, ?, 0, ?, 'SMS')",
      )
      .run(index + 1, guid, text, handle, appleNanoseconds(sent));
    database
      .prepare('INSERT INTO chat_message_join VALUES (?, ?, ?, 0, 0, 0)')
      .run(handle, index + 1, appleNanoseconds(sent));
  });
}

// A connector package's manifest, as Context Compiler reads it.
const manifestSchema = z.object({
  contextCompiler: z.object({ name: z.string(), title: z.string() }),
});

// A connector as Context Compiler builds one, reading the apps under home
// into the warehouse at url.
function connector(
  Connector: typeof MailConnector | typeof MessagesConnector,
  specifier: string,
  home: string,
  url: string,
) {
  const manifest = findPackageJSON(specifier, import.meta.url)!;
  const {
    contextCompiler: { name, title },
  } = manifestSchema.parse(JSON.parse(readFileSync(manifest, 'utf8')));
  return new Connector(
    {
      warehouse: url,
      clock: globalThis,
      home,
      env: {},
      documentParser: new MacOSDocumentParser(),
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
    },
    { name, title, folder: dirname(manifest) },
  );
}

// What a Sync of Context Compiler does: each connector's import loads a pass
// of its app into the warehouse at url. Mail copies its attachments when
// asked, so their text is read too.
async function contextCompilerSync(
  home: string,
  url: string,
  names: readonly ('mail' | 'messages')[],
  signal: AbortSignal,
  { includeAttachments = false } = {},
) {
  for (const name of names) {
    const imported =
      name === 'mail'
        ? connector(MailConnector, '@workspace/connector-apple-mail', home, url)
        : connector(
            MessagesConnector,
            '@workspace/connector-apple-messages',
            home,
            url,
          );
    await using wiring = await imported.connections(
      join(home, 'Imports', name),
      {
        connector: name,
        scope: {},
        includeAttachments: name === 'mail' && includeAttachments,
      },
      signal,
    );
    const { connections, derived } = wiring;
    // A copy that does not load fails the run with a PipelineError.
    await new Pipeline({
      clock: globalThis,
      admission: new SemaphoreSlim(1),
      connections,
      history: new PostgresSyncHistory({ url }),
      derived,
    }).run();
  }
}

// ipay's copies of the imports, as its pipeline makes them: the candidate
// emails and the bank's texts, from the warehouse at url into ipay.sqlite
// under folder.
function ipayCopies(folder: string, url: string) {
  mkdirSync(folder, { recursive: true });
  const destination = new SQLiteDestination({
    path: join(folder, 'ipay.sqlite'),
  });
  {
    using database = open(destination.path, { timeout: 30_000 });
    sqliteWarehouse.apply(database, { rows: 'keep' });
  }
  const source = new ImportsSource(url);
  const pipeline = new Pipeline({
    clock: globalThis,
    admission: new SemaphoreSlim(1),
    history: new SQLiteSyncHistory({ soleWriter: true }),
    connections: [
      new Connection({
        name: 'imports',
        source,
        destination,
        steps: [
          new Copy(source.invoiceEmails, destination.table('invoice_emails'), {
            id: 'imports:invoice_emails',
            syncMode: 'incremental',
            destinationSyncMode: 'append_dedup',
          }),
          new Copy(source.bankMessages, destination.table('bank_messages'), {
            id: 'imports:bank_messages',
            syncMode: 'incremental',
            destinationSyncMode: 'append_dedup',
          }),
        ],
      }),
    ],
  });
  const read = (sql: string) => {
    using database = open(destination.path, { readOnly: true });
    return database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  };
  return { pipeline, read };
}

// A receipt as Careem sends one: HTML only, with the total in a table.
const careemReceipt: Mail = {
  id: 1,
  from: 'Careem <email@transactional.careem.com>',
  subject: 'Your Delivery From Shawerma Reem',
  received: '2026-10-09T18:10:00.000Z',
  html: '<html><body><table><tr><td><b>Total</b></td><td><b>JOD 3.749</b></td></tr></table></body></html>',
};
// An invoice under a subject of no payment term, whose body names an
// invoice with a sum.
const fareInvoice: Mail = {
  id: 2,
  from: 'Rides <hello@rides.example>',
  subject: 'Thanks for riding',
  received: '2026-10-10T08:00:00.000Z',
  text: 'Your invoice is attached. Total JOD 2.100',
};
// An email of no payment.
const dinner: Mail = {
  id: 3,
  from: 'Friend <friend@example.com>',
  subject: 'Dinner',
  received: '2026-10-11T08:00:00.000Z',
  text: 'See you tonight',
};
// An invoice whose amount is only in its attached PDF.
const pdfInvoice: Mail = {
  id: 4,
  from: 'AWS <billing@aws.example>',
  subject: 'Your AWS Invoice',
  received: '2026-10-12T08:00:00.000Z',
  text: 'Your invoice is attached.',
  pdf: 'Amount due USD 12.40',
};
const careemCharge: Text = {
  guid: 'sms-careem',
  from: 'Arab Bank',
  text: 'JO\nتم قيد حركة شراء من حسابكم 500*0145 من www.Careem.com بمبلغ JOD 3.749 بتاريخ 09/10/2026 21:12 .الرصيد 1000.000 دينار اردني.',
  sent: '2026-10-09T18:12:00.000Z',
};
const friendText: Text = {
  guid: 'sms-friend',
  from: 'Friend',
  text: 'Paid you back',
  sent: '2026-10-09T19:00:00.000Z',
};

test("ipay copies the candidate emails, with their attachments' text, and only the bank's texts from the imports in the warehouse, as current as the imports", async (t) => {
  await using home = await new TemporaryFiles().directory('ipay-');
  await using database = await warehouses.database({ signal: t.signal });
  const url = database.connectionString;
  mailStore(home.path, [careemReceipt, fareInvoice, dinner, pdfInvoice]);
  chatStore(home.path, [careemCharge, friendText]);
  await contextCompilerSync(home.path, url, ['mail', 'messages'], t.signal, {
    includeAttachments: true,
  });
  const ipay = ipayCopies(join(home.path, 'ipay'), url);

  await ipay.pipeline.run();

  const emails = ipay
    .read(
      'SELECT id, received_at, sender, subject, body_text, body_html, attachment_text FROM invoice_emails ORDER BY id',
    )
    .map(({ attachment_text, ...row }) => ({
      ...row,
      attachment_text: z
        .array(z.string())
        .parse(JSON.parse(String(attachment_text))),
    }));
  assert.deepEqual(
    emails.map(({ attachment_text: _, ...row }) => row),
    [
      {
        id: '1',
        received_at: careemReceipt.received,
        sender: 'email@transactional.careem.com',
        subject: careemReceipt.subject,
        body_text: null,
        body_html: careemReceipt.html,
      },
      {
        id: '2',
        received_at: fareInvoice.received,
        sender: 'hello@rides.example',
        subject: fareInvoice.subject,
        body_text: fareInvoice.text,
        body_html: null,
      },
      {
        id: '4',
        received_at: pdfInvoice.received,
        sender: 'billing@aws.example',
        subject: pdfInvoice.subject,
        body_text: pdfInvoice.text,
        body_html: null,
      },
    ],
  );
  assert.deepEqual(
    emails.map(({ attachment_text }) => attachment_text.length),
    [0, 0, 1],
  );
  assert.match(emails[2]?.attachment_text[0] ?? '', /Amount due USD 12\.40/u);
  assert.deepEqual(
    ipay.read('SELECT guid, date, handle, text FROM bank_messages'),
    [
      {
        guid: careemCharge.guid,
        date: careemCharge.sent,
        handle: 'Arab Bank',
        text: careemCharge.text,
      },
    ],
  );
  // Each copy is as current as the least current stream of its import.
  await using reader = postgres(url, { max: 1, onnotice: () => {} });
  const [imports] = await reader<[{ mail: Date; messages: Date }]>`
    SELECT
      min(current_as_of) FILTER (WHERE split_part(connector, ':', 1) = 'mail'
        AND stream IN ('messages', 'messageParts', 'attachments')) AS mail,
      min(current_as_of) FILTER (WHERE split_part(connector, ':', 1) = 'messages'
        AND stream = 'messages') AS messages
    FROM marts.stream_status`;
  assert.deepEqual(
    ipay
      .read('SELECT stream, current_as_of FROM stream_status ORDER BY stream')
      .map(({ stream, current_as_of }) => [
        stream,
        Date.parse(String(current_as_of)),
      ]),
    [
      ['bank_messages', imports.messages.getTime()],
      ['invoice_emails', imports.mail.getTime()],
    ],
  );
});

test('a connector ipay reads that Context Compiler has not imported fails its copy with ImportUnavailableError, a config failure, and the other import is still copied', async (t) => {
  await using home = await new TemporaryFiles().directory('ipay-');
  await using database = await warehouses.database({ signal: t.signal });
  const url = database.connectionString;
  mailStore(home.path, [careemReceipt]);
  chatStore(home.path, [careemCharge]);
  await contextCompilerSync(home.path, url, ['messages'], t.signal);
  const ipay = ipayCopies(join(home.path, 'ipay'), url);

  const error = await ipay.pipeline.run().then(
    () => assert.fail('the run fails'),
    (error: unknown) => error,
  );

  assert.ok(error instanceof PipelineError);
  assert.deepEqual(
    error.results
      .map(({ copy, failures }) => [
        copy.from.name,
        failures.map(({ error, failureType }) => [
          error instanceof ImportUnavailableError,
          failureType,
        ]),
      ])
      .sort(),
    [
      ['bank_messages', []],
      ['invoice_emails', [[true, 'config']]],
    ],
  );
  assert.match(
    error.message,
    /Context Compiler has no mail import: set up mail in Context Compiler and sync it/u,
  );
  assert.deepEqual(ipay.read('SELECT guid FROM bank_messages'), [
    { guid: careemCharge.guid },
  ]);
});

test("a watch copies an import's next pass without a restart, and reads only that import again", async (t) => {
  await using home = await new TemporaryFiles().directory('ipay-');
  await using database = await warehouses.database({ signal: t.signal });
  const url = database.connectionString;
  mailStore(home.path, [careemReceipt]);
  chatStore(home.path, [careemCharge]);
  await contextCompilerSync(home.path, url, ['mail', 'messages'], t.signal);
  const ipay = ipayCopies(join(home.path, 'ipay'), url);
  const stop = new AbortController();
  const passes: string[][] = [];
  const watching = (async () => {
    for await (const event of ipay.pipeline.watch({ signal: stop.signal }))
      if ('outcomes' in event)
        passes.push(event.outcomes.map(({ copy }) => copy.from.name).sort());
  })();
  try {
    await waitFor(
      () =>
        assert.deepEqual(ipay.read('SELECT id FROM invoice_emails'), [
          { id: '1' },
        ]),
      { signal: t.signal, interval: 200 },
    );

    mailStore(home.path, [careemReceipt, fareInvoice]);
    await contextCompilerSync(home.path, url, ['mail'], t.signal);

    await waitFor(
      () =>
        assert.deepEqual(
          ipay.read('SELECT id FROM invoice_emails ORDER BY id'),
          [{ id: '1' }, { id: '2' }],
        ),
      { signal: t.signal, interval: 200 },
    );
  } finally {
    stop.abort();
    await watching;
  }
  assert.deepEqual(passes[0], ['bank_messages', 'invoice_emails']);
  assert.deepEqual(
    passes.slice(1).filter((copies) => copies.includes('bank_messages')),
    [],
    'a pass of Mail reads no bank texts',
  );
});
