import { F1, Precision, Recall } from '@zukhruf/evals';
import {
  AllClassMatches,
  LabelComparer,
  LabelVarsCase,
  LabelsMatch,
  PerClass,
} from '@zukhruf/evals/classification';
import {
  AssertionModule,
  BreakdownAssertion,
  ScorerAssertion,
} from '@zukhruf/evals/promptfoo';

import { pageKinds } from '../../src/rules/page-kinds.ts';

// The kind that the harness chose against the kind of the label. The classes
// are the app's page kinds (ADR 0006 of @zukhruf/evals): a page whose call
// failed answers the label "null", which is a miss of its kind and no class
// of its own. A kind that no page has and no answer chooses has no column.
// Each ratio keeps its whole, so promptfoo's column of a class is the ratio
// of sums over the rows. The accuracy is the score of a row, and the row
// passes when the kind is right.
const labels = {
  comparer: new LabelComparer({ labels: pageKinds }),
  cases: new LabelVarsCase(),
};

export const scorers = new AssertionModule(import.meta.url, {
  accuracy: new ScorerAssertion(new LabelsMatch(), {
    weight: 1,
    threshold: 1,
    ...labels,
  }),
  precision: new BreakdownAssertion(
    new PerClass(new Precision(new AllClassMatches())),
    labels,
  ),
  recall: new BreakdownAssertion(
    new PerClass(new Recall(new AllClassMatches())),
    labels,
  ),
  f1: new BreakdownAssertion(
    new PerClass(new F1(new AllClassMatches())),
    labels,
  ),
});
export default scorers.functions;
