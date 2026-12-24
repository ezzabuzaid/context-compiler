import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

const folder = fileURLToPath(new URL('..', import.meta.url));

test('subscription evidence combines the warehouse views of three connectors in one read-only statement without confusing their messages or attachments, retains lifecycle records and explains multilingual and attachment matches', async (t) => {
  await using database = await new Postgres({
    environment: process.env,
  }).database({ signal: t.signal });

  // Fixtures at the reader-view boundary, typed as elt-postgresql loads
  // them, including metadata-only imports without attachmentRef. The
  // mail-presets test runs the real Mail source and pipeline and checks the
  // mail_full_messages projection, which a table stands in for here.
  {
    await using sql = postgres(database.connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await sql.unsafe(`
      CREATE SCHEMA marts;
      CREATE TABLE evidence_mail (
        id bigint, received_at timestamptz, sender text, subject text, body text,
        body_html text, attachments jsonb, mailbox_url text, conversation_id bigint,
        message_id_header text, recipients jsonb, deleted bigint
      );
      INSERT INTO evidence_mail (id, received_at, sender, subject, body, attachments, mailbox_url, conversation_id, message_id_header, recipients, deleted) VALUES
        (1, '2026-01-01T00:00:00.000Z', 'billing@example.com', 'ANNUAL RECEIPT', '<p>Paid $20</p>', '[]', 'imap://A/INBOX', 7, '<receipt@example.com>', '[]', 0),
        (2, '2026-02-01T00:00:00.000Z', 'billing@example.com', 'Cancellation confirmed', 'Your plan has ended.', '[]', 'imap://A/INBOX', 7, '<cancel@example.com>', '[]', 0),
        (3, NULL, 'offers@example.com', 'Try Grok Bot', 'Free trial invitation', '[]', 'imap://B/INBOX', 8, NULL, '[]', 0),
        (4, NULL, 'billing@example.com', 'Documents', NULL, '[{"part_id":"2","filename":"invoice.pdf","available_locally":false}]', 'imap://A/INBOX', 9, NULL, '[]', 1),
        (5, NULL, 'friend@example.com', 'Dinner', 'See you tonight', '[]', 'imap://A/INBOX', 10, NULL, '[]', 0);
      INSERT INTO evidence_mail (id, sender, subject, body, body_html, attachments, recipients, deleted)
        VALUES (6, 'orders@example.com', 'Documents', 'Your document is attached.', '<table><tr><td>Annual membership</td></tr></table>', '[]', '[]', 0);
      CREATE TABLE marts.messages_messages (guid text, date timestamptz, handle text, "handleService" text, subject text, text text, "isFromMe" boolean, service text);
      CREATE TABLE marts.messages_message_attachments ("messageGuid" text, "attachmentGuid" text);
      CREATE TABLE marts.messages_attachments (guid text, "transferName" text, "mimeType" text, "availableLocally" boolean);
      INSERT INTO marts.messages_messages VALUES
        ('1', '2026-03-01T00:00:00.000Z', 'Zain', 'SMS', NULL, 'تم تجديد اشتراكك الشهري', false, 'SMS'),
        ('2', NULL, 'Bank', 'SMS', NULL, 'Card charged at an unknown merchant', false, 'SMS'),
        ('3', NULL, 'Friend', 'iMessage', NULL, 'See you tomorrow', true, 'iMessage'),
        ('4', NULL, 'Merchant', 'SMS', NULL, NULL, false, 'SMS');
      INSERT INTO marts.messages_attachments VALUES ('a', 'receipt.pdf', 'application/pdf', false), ('b', 'photo.jpg', 'image/jpeg', true);
      INSERT INTO marts.messages_message_attachments VALUES ('4', 'a'), ('4', 'b');
      CREATE TABLE marts.notes_notes (id text, title text, text text, markdown text, "modifiedAt" timestamptz, "accountId" text, "folderId" text, locked boolean);
      CREATE TABLE marts.notes_attachments (id text, "noteId" text, filename text, type text, "availableLocally" boolean, summary text, "ocrText" text, "handwritingText" text, transcript text);
      INSERT INTO marts.notes_notes VALUES
        ('1', 'Subscriptions', NULL, NULL, '2026-04-01T00:00:00.000Z', 'A', 'F', true),
        ('2', 'Scanned paperwork', NULL, NULL, '2026-05-01T00:00:00.000Z', 'B', 'F', false),
        ('3', 'Hiking', 'Bring water', 'Bring water', NULL, 'A', 'F', false);
      INSERT INTO marts.notes_attachments VALUES
        ('scan', '2', 'scan.png', 'public.png', false, NULL, 'Membership expires in June', NULL, NULL),
        ('transcript', '2', 'audio.m4a', 'public.audio', true, NULL, NULL, NULL, 'تجديد الاشتراك');
    `);
  }

  const mailPreset = join(folder, 'presets/mail_subscription_evidence.sql');
  const messagesPreset = join(
    folder,
    '../messages/presets/message_subscription_evidence.sql',
  );
  const notesPreset = join(
    folder,
    '../notes/presets/note_subscription_evidence.sql',
  );
  const files = [mailPreset, messagesPreset, notesPreset];
  // A reader as agent_reader: a read-only session that reads in marts, each
  // preset named in one WITH clause, so nothing is created or written.
  await using reader = postgres(database.connectionString, {
    max: 1,
    onnotice: () => {},
    connection: { search_path: 'marts', default_transaction_read_only: true },
  });
  const result = await reader.unsafe<
    {
      source: string;
      record_id: string;
      matched_terms: string[];
      attachments: Record<string, unknown>[];
      context: Record<string, unknown>;
      [column: string]: unknown;
    }[]
  >(`WITH
    mail_full_messages AS (SELECT * FROM public.evidence_mail),
    mail_subscription_evidence AS (${readFileSync(mailPreset, 'utf8')}),
    message_subscription_evidence AS (${readFileSync(messagesPreset, 'utf8')}),
    note_subscription_evidence AS (${readFileSync(notesPreset, 'utf8')})
    SELECT * FROM mail_subscription_evidence
    UNION ALL SELECT * FROM message_subscription_evidence
    UNION ALL SELECT * FROM note_subscription_evidence
    ORDER BY source, record_id`);
  const rows = result.map((row) => ({ ...row }));
  assert.deepEqual(
    rows.map(({ source, record_id }) => [source, record_id]),
    [
      ['mail', '1'],
      ['mail', '2'],
      ['mail', '3'],
      ['mail', '4'],
      ['mail', '6'],
      ['messages', '1'],
      ['messages', '2'],
      ['messages', '4'],
      ['notes', '1'],
      ['notes', '2'],
    ],
  );
  const row = (source: string, id: string) => {
    const found = rows.find(
      (item) => item.source === source && item.record_id === id,
    );
    assert.ok(found);
    return found;
  };
  const terms = (found: (typeof rows)[number]) =>
    found.matched_terms.toSorted();
  const attachments = (found: (typeof rows)[number]) => found.attachments;
  const context = (found: (typeof rows)[number]) => found.context;
  assert.deepEqual(terms(row('mail', '1')), ['annual', 'receipt']);
  assert.equal(row('mail', '1').text, '<p>Paid $20</p>');
  assert.equal(row('mail', '3').correspondent, 'offers@example.com');
  assert.equal(row('mail', '4').text, null);
  assert.equal(
    row('mail', '6').text,
    'Your document is attached.\n<table><tr><td>Annual membership</td></tr></table>',
  );
  assert.deepEqual(terms(row('mail', '6')), ['annual', 'membership']);
  assert.equal(context(row('mail', '4')).deleted, 1);
  assert.ok(terms(row('messages', '1')).includes('اشتراك'));
  assert.equal(row('messages', '1').text, 'تم تجديد اشتراكك الشهري');
  assert.equal(attachments(row('messages', '4')).length, 2);
  assert.equal(attachments(row('messages', '4'))[0]?.available_locally, false);
  assert.equal(row('notes', '1').text, null);
  assert.equal(context(row('notes', '1')).locked, true);
  assert.deepEqual(
    row('notes', '1').occurred_at,
    new Date('2026-04-01T00:00:00.000Z'),
  );
  assert.equal(row('notes', '1').date_kind, 'modified');
  assert.match(String(row('notes', '2').text), /Membership expires in June/);
  assert.match(String(row('notes', '2').text), /تجديد الاشتراك/);

  const columns = result.columns.map(({ name }) => name);
  assert.deepEqual(
    files.map((file) =>
      readFileSync(file, 'utf8')
        .matchAll(/^-- (\w+): /gm)
        .drop(1)
        .toArray()
        .map(([, column]) => column),
    ),
    files.map(() => columns),
  );
});
