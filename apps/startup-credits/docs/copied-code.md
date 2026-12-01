# Code copied into this app

The Rule of Three counts places, not packages. Code that a second place needs is copied, and it is extracted only when a third place needs it. A tiny helper stays copied even then only when its shared home would give a consumer a dependency that the consumer does not have yet, such as a third-party package: a little copying is better than a little dependency. The rule says: "Tiny helpers in a package with a different dependency profile stay copied" (backlog #4003). A fix in one copy is made in the other copies too, and the commit names each file.

## The latest result of each test

**`offers-evals` `apps/sob/src/summary/latest-results.ts` → `promptfoo/summary/latest-results.ts`, with the same code; only the comments differ.**
After a retry, promptfoo gives the `afterAll` hook each error result next to the result of its retry. `latestResults` keeps one result for each test: the result that is not an error, or one error result when the error results have the same scores. The page-kinds summary reads only these results. A third place that reads the results of `afterAll` after a retry extracts the function, probably into `@zukhruf/evals/promptfoo` (backlog #3996).

## Test helpers

Each helper below is in two tests of this app. When a third test needs a helper, the helper moves into `src/testing/`, next to `promptfoo.ts` (backlog #3972). The runner of the promptfoo CLI moved there in this way.

- **The Codex Responses stub:** `src/startup-credits.test.ts` → `promptfoo/test-pages.test.ts`. msw answers at the wire with the SSE events of the Responses API, and a fake JWT login in a temporary `CODEX_HOME` signs in the calls.
- **The OpenRouter Decisions stub:** `src/startup-credits.test.ts` → `promptfoo/page-kinds.test.ts`. msw answers only a call that has the test key and the text of the page.
- **The answer key and cache builders** (`answerKeyOf`, `cacheOf`, `sha256`): `promptfoo/test-pages.test.ts` → `promptfoo/page-kinds.test.ts`. The page-kinds copy keeps the kinds only, with no offers or lookalikes.

## Copied out to offers-evals

offers-evals copies the offers eval of this app into its `apps/offers` at context-compiler 2f5ee6c (offers-evals 17f5308): `promptfoo/promptfooconfig.ts`, `promptfoo/providers/program-offers.ts`, `promptfoo/tests.ts`, `promptfoo/assertions/offers.ts`, the dataset in `promptfoo/dataset/`, `promptfoo/offers.test.ts`, `promptfoo/test-pages.test.ts` and `src/testing/promptfoo.ts`. Its ledger `apps/offers/docs/copied-from-startup-credits.md` names each copy and what changed. Make a fix to one of these files in both repositories, and name both files in each commit. The copies go when this app takes the published `@offers-evals/extract` (offers-evals backlog #4017).

`@zukhruf/evals` deleted `PromptfooAssertion` (zukhruf #6809, structured ADR 0018), so `promptfoo/assertions/offers.ts` is an `AssertionModule` of one `ScorerAssertion` for each score and one `BreakdownAssertion` for each breakdown, `promptfooconfig.ts` gives them to every row in its `defaultTest`, and `tests.ts` puts the label of each page in `vars.expected`, where it was in the config of the assertion (context-compiler #6812). The case reader reads only the vars, so whether the harness answered a page is no longer read from the provider's metadata: the case carries the JSON Schema of the provider's answer, and the `valid` gate, the penalty and the `invalid answer` false alarms read `SchemaCompliance` (#6834). The null rule moved from the scorers to the `ComparisonSpec` of offers (zukhruf #4004). offers-evals' copy follows in offers-evals #4250.
