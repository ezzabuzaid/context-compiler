import assert from 'node:assert/strict';
import test from 'node:test';

import type { LoadedRow } from '@eltjs/elt';

import { BankCharges } from './bank-charges.ts';
import { InvoicePayments } from './invoice-payments.ts';
import { PaymentKinds } from './payment-kinds.ts';

const only = (row: LoadedRow, reads: readonly string[]): LoadedRow =>
  Object.fromEntries(reads.map((name) => [name, row[name]]));

const email: LoadedRow = {
  id: '4121',
  sender: 'Spotify <no-reply@spotify.com>',
  subject: 'Your receipt',
  body_text: null,
  body_html: '<table><tr><td>Premium</td><td>JOD 5.99</td></tr></table>',
  attachment_text: JSON.stringify(['Invoice 77: JOD 5.99']),
  mailbox: 'Inbox',
  date_received: '2026-12-01T09:00:00Z',
};

test('the payment kinds read only the id and the email text columns: those columns alone give the key and input that the whole row gives', () => {
  const rule = new PaymentKinds();
  const read = rule.read(email);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(email, rule.reads)), read);
});

test('the invoice payments read only the id and the email text columns: those columns alone give the key and input that the whole row gives', () => {
  const rule = new InvoicePayments();
  const read = rule.read(email);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(email, rule.reads)), read);
});

test('the bank charges read only the guid, the text and the date of a text: those columns alone give the key and input that the whole row gives', () => {
  const rule = new BankCharges();
  const row: LoadedRow = {
    guid: 'C0FFEE-1',
    text: 'A purchase of 12.500 JOD from CAREEM was made with your card.',
    date: '2026-12-01T09:00:00Z',
    handle: 'ArabBank',
    is_from_me: 0,
  };
  const read = rule.read(row);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(row, rule.reads)), read);
});
