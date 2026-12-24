import { convert } from 'html-to-text';
import { z } from 'zod';

import type { LoadedRow } from '@eltjs/elt';

const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? z
        .array(z.unknown())
        .parse(JSON.parse(value))
        .filter((each) => typeof each === 'string')
    : [];

// The email's plain text, or its HTML as text when it has none.
function bodyText(row: LoadedRow<EmailColumn>): string {
  const { body_text, body_html } = row;
  if (typeof body_text === 'string') return body_text;
  if (typeof body_html !== 'string') return '';
  return convert(body_html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      // Receipts lay out their items and totals in tables: a row is
      // a line, with its cells apart, as a reader sees it.
      { selector: 'table', format: 'dataTable' },
    ],
  });
}

// The columns of a row that emailText reads.
export const emailColumns = [
  'sender',
  'subject',
  'body_text',
  'body_html',
  'attachment_text',
] as const;

export type EmailColumn = (typeof emailColumns)[number];

// The email as one text, as each model reads it: its sender and subject, its
// body, and the text of each attachment, such as a PDF invoice.
export function emailText(row: LoadedRow<EmailColumn>): string {
  const { sender, subject, attachment_text } = row;
  return [
    `From: ${typeof sender === 'string' ? sender : ''}`,
    `Subject: ${typeof subject === 'string' ? subject : ''}`,
    '',
    bodyText(row),
    ...strings(attachment_text).map((text) => `\nAttachment:\n${text}`),
  ].join('\n');
}
