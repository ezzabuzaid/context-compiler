import {
  F1,
  Gate,
  Grouped,
  Penalized,
  Precision,
  Ratio,
  Recall,
  type Scorer,
} from '@zukhruf/evals';
import {
  AssertionModule,
  BreakdownAssertion,
  ScorerAssertion,
} from '@zukhruf/evals/promptfoo';
import {
  AllMatched,
  ByBestMatch,
  type Comparison,
  ComparisonSpec,
  type Item,
  ItemMatches,
  JsonSchema,
  JsonValue,
  type Match,
  PathMatches,
  PerField,
  SchemaCompliance,
  TokenF1,
  TreeWalk,
  ValueMatches,
  ValueVarsCase,
} from '@zukhruf/evals/structured';
import { type JsonData, toJsonParseValue } from '@zukhruf/python';
import { z } from 'zod';

import { spanSchema, storedOffersSchema } from '../../src/offer.ts';
import { pageKinds } from '../../src/rules/page-kinds.ts';
import { same } from '../../src/same.ts';
import { lookalikeSchema } from '../dataset/answer-key.ts';

const statedOffer = z.object({ span: spanSchema });
const expectedOffer = z.object({ mentions: z.array(spanSchema) });

// A stated offer and a labelled offer are one offer when the stated quote
// and a sentence that the label marks share at least half of the shorter
// span, the rule of src/same.ts. The walk gives JSON data, whose objects are
// Maps, so zod reads them as JSON.parse would give them.
class SameSentence implements Match {
  canPair(stated: JsonData, expected: JsonData): boolean {
    const statedSpan = statedOffer.safeParse(toJsonParseValue(stated));
    const expectedMentions = expectedOffer.safeParse(
      toJsonParseValue(expected),
    );
    return (
      statedSpan.success &&
      expectedMentions.success &&
      expectedMentions.data.mentions.some((mention) =>
        same(statedSpan.data.span, mention),
      )
    );
  }
}

// The quote and its span are publisher text and its position; who and
// duration are free text, not compared yet. The kind and the lookalikes of
// the page are labels, not stated values: FalseAlarmsByReason reads them. A
// support offer has no value: its label writes `value: null`, and the harness
// writes no key. So the comparison reads null as no value.
const sameSentence = new SameSentence();
const offerSpec = new ComparisonSpec({
  arrays: { '$.offers': new ByBestMatch(sameSentence) },
  nullIsMissing: true,
  exclude: [
    '$.kind',
    '$.lookalikes',
    '$.offers[*].quote',
    '$.offers[*].span',
    '$.offers[*].mentions',
    '$.offers[*].who',
    '$.offers[*].duration',
  ],
});

// Why a stated offer is a false alarm, in the order that the reason rule
// asks: an invalid answer has no hits, a page that is not a program states
// no offers, the pairing gives each labelled offer one stated offer, so a
// second offer from a labelled sentence is a duplicate, then the reason of
// the lookalike on its sentence, else a sentence that no label marks.
const reasons = [
  'invalid answer',
  ...pageKinds.flatMap((kind) => (kind === 'program' ? [] : [`${kind} page`])),
  'duplicate',
  ...lookalikeSchema.shape.reason.options,
  'unlabelled',
];
const labelSchema = z.object({
  kind: z.enum(pageKinds),
  lookalikes: z.array(lookalikeSchema),
});

// Whether the harness answered the page: its answer agrees with the schema
// of the offers that the provider gives. A failed call (FailedCall's answer
// null, ADR 0005 of @zukhruf/evals) and an invalid answer do not. A page that
// the harness did not answer has no hits, and its expected offers stay in
// the wholes.
const answered = new SchemaCompliance();

// The stated offers of one reason, of all stated offers.
type Share = { readonly part: number; readonly whole: number };

// The false alarms of a record by reason: each reason of the closed list,
// also with no false alarm, so the whole of each reason is the whole of
// items precision and the parts add up to that whole minus the hits.
class FalseAlarmsByReason extends Grouped<Comparison, Share> {
  protected *groups(comparison: Comparison): Iterable<[string, Share]> {
    const offers = comparison
      .arrays()
      .find((items) => items.field.toString() === '$.offers');
    if (offers === undefined)
      throw new Error('The expected record of an offers case has no offers');
    const label = labelSchema.parse(toJsonParseValue(comparison.case.expected));
    const expected = [
      ...offers.pairs.map((pair) => pair.expected),
      ...offers.unpairedExpected,
    ];
    // A page that the harness did not answer has no hits, so each offer of
    // its invalid answer is a false alarm.
    const falseAlarms = answered.holds(comparison)
      ? offers.unpairedActual.map(({ value }) =>
          this.#reason(value, label, expected),
        )
      : Array.from({ length: offers.actual }, () => 'invalid answer');
    for (const reason of reasons)
      yield [
        reason,
        {
          part: falseAlarms.filter((other) => other === reason).length,
          whole: offers.actual,
        },
      ];
  }

  #reason(
    offer: JsonData,
    label: z.infer<typeof labelSchema>,
    expected: readonly Item[],
  ): string {
    if (label.kind !== 'program') return `${label.kind} page`;
    if (expected.some(({ value }) => sameSentence.canPair(offer, value)))
      return 'duplicate';
    const { span } = statedOffer.parse(toJsonParseValue(offer));
    return (
      label.lookalikes.find((lookalike) => same(lookalike, span))?.reason ??
      'unlabelled'
    );
  }
}

const share: Scorer<Share> = {
  higherIsBetter: true,
  score: ({ part, whole }) => new Ratio(part, whole),
};

const values = new ValueMatches();
const present = new PathMatches();
const items = new ItemMatches();
const penalized = (scorer: Scorer<Comparison>) =>
  new Penalized(scorer, answered);
const words = new TokenF1({
  whenNoWords: 1,
  absentAs: null,
});

// The case of a page is its label, in vars.expected, with the schema of the
// answer that the provider gives.
const page = {
  comparer: new TreeWalk(offerSpec),
  cases: new ValueVarsCase({
    schema: new JsonSchema(
      JsonValue.from(z.toJSONSchema(z.object({ offers: storedOffersSchema }))),
    ),
  }),
};

// Each score counts 1 in the score of a row, which is the mean of the
// scores. A row passes when each gate holds: a gate passes at 1, and every
// other score passes. A breakdown is not in the score of a row.
const gate = (scorer: Gate<Comparison>) =>
  new ScorerAssertion(scorer, { weight: 1, threshold: 1, ...page });
const score = (scorer: Scorer<Comparison>) =>
  new ScorerAssertion(scorer, { weight: 1, threshold: 0, ...page });
const breakdown = (grouped: Grouped<Comparison, unknown>) =>
  new BreakdownAssertion(grouped, page);

export const scorers = new AssertionModule(import.meta.url, {
  valid: gate(answered),
  perfect: gate(new AllMatched()),
  precision: score(penalized(new Precision(values))),
  recall: score(penalized(new Recall(values))),
  f1: score(penalized(new F1(values))),
  'presence precision': score(penalized(new Precision(present))),
  'presence recall': score(penalized(new Recall(present))),
  'presence f1': score(penalized(new F1(present))),
  'token f1': score(penalized(words)),
  'items precision': score(penalized(new Precision(items))),
  'items recall': score(penalized(new Recall(items))),
  'items f1': score(penalized(new F1(items))),
  'precision by field': breakdown(
    new PerField(penalized(new Precision(values))),
  ),
  'recall by field': breakdown(new PerField(penalized(new Recall(values)))),
  'f1 by field': breakdown(new PerField(penalized(new F1(values)))),
  'presence precision by field': breakdown(
    new PerField(penalized(new Precision(present))),
  ),
  'presence recall by field': breakdown(
    new PerField(penalized(new Recall(present))),
  ),
  'presence f1 by field': breakdown(new PerField(penalized(new F1(present)))),
  'token f1 by field': breakdown(new PerField(penalized(words))),
  'false alarms': breakdown(new FalseAlarmsByReason(share)),
});

export default scorers.functions;
