import assert from 'node:assert/strict';
import test from 'node:test';

import type { LoadedRow } from '@eltjs/elt';

import { Evaluation } from './evaluation.ts';
import { FieldValue } from './field.ts';

const page = {
  articleUrl: 'https://tools.test/notes',
  title: 'Notes',
  textContent: 'Notes has a free tier. Its paid plan costs 8 dollars.',
  dataset: 'tools',
  loaded_at: '2026-12-10T08:00:00Z',
};

const only = (row: LoadedRow, reads: readonly string[]): LoadedRow =>
  Object.fromEntries(reads.map((name) => [name, row[name]]));

test('an evaluation reads only the pair, the page and the criterion: those columns alone give the key and input that the whole row gives', () => {
  const rule = new Evaluation();
  const row: LoadedRow = {
    ...page,
    pair: JSON.stringify([page.articleUrl, 'Has a free tier']),
    criterion: 'Has a free tier',
  };
  const read = rule.read(row);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(row, rule.reads)), read);
});

test('a field value reads only the pair, the page and the field: those columns alone give the key and input that the whole row gives', () => {
  const rule = new FieldValue();
  const row: LoadedRow = {
    ...page,
    pair: JSON.stringify([page.articleUrl, 'The monthly price', 'number']),
    name: 'price',
    description: 'The monthly price',
    format: 'number',
    options: null,
  };
  const read = rule.read(row);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(row, rule.reads)), read);
});

test('a field value of options reads its options among its columns: those columns alone give the options that the whole row gives', () => {
  const rule = new FieldValue();
  const row: LoadedRow = {
    ...page,
    pair: JSON.stringify([page.articleUrl, 'The plan', 'options']),
    name: 'plan',
    description: 'The plan',
    format: 'options',
    options: JSON.stringify(['free', 'paid']),
  };
  const read = rule.read(row);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(row, rule.reads)), read);
});

test('the fingerprint of an evaluation is its identity, which names the model, the prompt, the schema and the settings that judge every page', async () => {
  const rule = new Evaluation();

  assert.equal(await rule.fingerprint(), await rule.identity());
});
