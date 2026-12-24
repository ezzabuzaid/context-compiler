import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';

import type postgres from 'postgres';

import type { RecordDraft } from '@eltjs/elt';
import type { PostgresReading } from '@eltjs/elt-postgresql';

import { type ImportQuery, ImportStream } from '../import-stream.ts';

const mailPackage = findPackageJSON(
  '@workspace/connector-apple-mail',
  import.meta.url,
);
if (mailPackage === undefined)
  throw new Error('The package @workspace/connector-apple-mail is not found');

// Mail's own model of a message as its reader sees it, the mail_full_messages
// preset the Mail connector keeps in its presets folder: a query that a
// reader names in a WITH clause.
const fullMessages = readFileSync(
  join(dirname(mailPackage), 'presets/mail_full_messages.sql'),
  'utf8',
);

const text = { type: ['string', 'null'] } as const;

const properties = {
  id: {
    type: 'string',
    minLength: 1,
    description:
      "Mail's local message identifier in the Mail import (mail_messages.id); the primary key.",
  },
  conversation_id: {
    ...text,
    description:
      "Mail's conversation identifier; messages of one thread share it.",
  },
  received_at: {
    type: ['string', 'null'],
    format: 'date-time',
    description: 'When Mail received the message, as a UTC timestamp.',
  },
  sender: { ...text, description: "The sender's email address." },
  sender_name: { ...text, description: "The sender's display name." },
  subject: {
    ...text,
    description:
      'The subject as Mail shows it, with its reply or forward prefix.',
  },
  body_text: {
    ...text,
    description: 'The text/plain parts of the message, joined in part order.',
  },
  body_html: {
    ...text,
    description:
      'The text/html parts of the message, joined in part order, as raw HTML.',
  },
  attachment_text: {
    type: 'array',
    items: { type: 'string' },
    description:
      "The text Context Compiler read from each of the message's attachments, such as a PDF invoice; empty when it read none or the import copies no attachments.",
  },
} as const;

// Words of a subject that a receipt, an invoice or a charge is sent under,
// in English and Arabic: the candidates the invoice rule reads.
const subjectTerms = [
  'receipt',
  'invoice',
  'payment',
  'your order',
  'order confirm',
  'your delivery from',
  'subscription',
  'renew',
  'billing',
  'charged',
  'purchase',
  'فاتور',
  'إيصال',
  'دفع',
  'اشتراك',
];
// A body that names an invoice or a fare together with a sum, as ipay's
// first version found invoices sent under other subjects.
const bodyNames = ['invoice', ' fare'];
const bodySums = ['total', 'charged', 'amount', 'receipt', 'paid'];

const patterns = (terms: readonly string[]) => terms.map((term) => `%${term}%`);

export class InvoiceEmailsStream extends ImportStream<typeof properties> {
  readonly name = 'invoice_emails';
  readonly connector = 'mail';
  readonly reads = ['messages', 'messageParts', 'attachments'];
  readonly primaryKey = ['id'];
  readonly jsonSchema = {
    type: 'object',
    description:
      'The Mail messages that may state a payment: a subject with a receipt, invoice, payment, order or subscription term, or a body that names an invoice or a fare with a sum. Candidates, not payments: invoice_payments says which state one. Primary key id.',
    properties,
    required: Object.keys(properties),
  } as const;

  protected async query({ sql }: PostgresReading): Promise<ImportQuery> {
    // An import that copies no attachments has no text of them.
    const [{ copied }] = await sql<[{ copied: boolean }]>`
      SELECT to_regclass('marts.mail_attachment_text') IS NOT NULL AS copied`;
    const attachmentText = copied
      ? `coalesce((SELECT jsonb_agg(t.content ORDER BY a."partId") FROM marts.mail_attachments a JOIN marts.mail_attachment_text t ON t.ref = a."attachmentRef" WHERE a."messageId" = m.id AND t.status = 'computed'), '[]'::jsonb)`
      : `'[]'::jsonb`;
    const subject = "lower(coalesce(m.subject, ''))";
    const body =
      "lower(coalesce(m.body_text, '') || E'\\n' || coalesce(m.body_html, ''))";
    return {
      text: `WITH mail_full_messages AS (${fullMessages})
        SELECT m.id, m.conversation_id, m.received_at, m.sender, m.sender_name, m.subject, m.body_text, m.body_html, ${attachmentText} AS attachment_text
        FROM mail_full_messages m
        WHERE ${subject} LIKE ANY($1) OR (${body} LIKE ANY($2) AND ${body} LIKE ANY($3))`,
      parameters: [
        patterns(subjectTerms),
        patterns(bodyNames),
        patterns(bodySums),
      ],
    };
  }

  protected record({
    id,
    conversation_id,
    received_at,
    sender,
    sender_name,
    subject,
    body_text,
    body_html,
    attachment_text,
  }: postgres.Row & { readonly received_at: Date | null }): RecordDraft<
    typeof properties
  > {
    return {
      id,
      conversation_id,
      received_at: received_at?.toISOString() ?? null,
      sender,
      sender_name,
      subject,
      body_text,
      body_html,
      attachment_text,
    };
  }
}
