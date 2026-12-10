import assert from 'node:assert/strict';
import test from 'node:test';

import type { LoadedRow } from '@eltjs/elt';

import { PageKinds } from './page-kinds.ts';
import { ProgramOffers } from './program-offers.ts';

const page: LoadedRow = {
  articleUrl: 'https://cloud.test/startups',
  title: 'Startup program',
  textContent: 'Startups get 5,000 dollars of credits for one year.',
  inputUrl: 'https://cloud.test/',
  byline: null,
  loaded_at: '2026-12-10T08:00:00Z',
};

const only = (row: LoadedRow, reads: readonly string[]): LoadedRow =>
  Object.fromEntries(reads.map((name) => [name, row[name]]));

test('the page kinds read only the URL, the title and the text of a page: those columns alone give the key and input that the whole row gives', () => {
  const rule = new PageKinds();
  const read = rule.read(page);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(page, rule.reads)), read);
});

test('the program offers read only the URL, the title and the text of a page: those columns alone give the key and input that the whole row gives', () => {
  const rule = new ProgramOffers();
  const read = rule.read(page);

  assert.notEqual(read, null);
  assert.deepEqual(rule.read(only(page, rule.reads)), read);
});
