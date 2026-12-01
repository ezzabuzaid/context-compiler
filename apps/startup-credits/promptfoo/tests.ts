import type { TestCase } from 'promptfoo';

import { type Label, answerKey } from './dataset/answer-key.ts';
import { testPages } from './dataset/pages.ts';

type Paths = { readonly answerKey: string; readonly pages: string };

// One row for each test page of the answer key: the page and its label
// (vars.expected, which the assertions read) as vars, and its kind as
// metadata (for --filter-metadata kind=program). The assertions are in the
// defaultTest of each config. The file has no default export: promptfoo
// looks up :offers or :kinds on a default export when there is one.
function rows(
  paths: Paths,
  expected: (label: Label) => string | object,
): TestCase[] {
  return testPages(answerKey(paths.answerKey), paths.pages).map(
    ({ label, page }) => ({
      description: page.url,
      vars: {
        url: page.url,
        title: page.title,
        text: page.text,
        expected: expected(label),
      },
      metadata: { kind: label.kind },
    }),
  );
}

// The offers that each page states. A page that is not a program states no
// offers, so an offer stated on it counts against precision. The kind and
// the lookalikes of the page are not compared: the assertion reads them to
// give the reason of each wrong offer.
export function offers(paths: Paths): TestCase[] {
  return rows(paths, (label) => ({
    offers: label.kind === 'program' ? label.offers : [],
    kind: label.kind,
    lookalikes: label.lookalikes,
  }));
}

// The kind of each page.
export function kinds(paths: Paths): TestCase[] {
  return rows(paths, (label) => label.kind);
}
