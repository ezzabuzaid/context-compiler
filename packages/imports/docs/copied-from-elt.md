# Code copied from elt

The CLI's status and elt's pass error both name each distinct failure once, with every stream that failed with it. The CLI keeps its own copy of that rule, separate from elt.

The rule is copied, not imported, because elt keeps its version internal (`describeFailures` is not exported) and the two texts read differently: elt's names each partition and starts with a lead sentence. Shared code is extracted when a third place needs the rule. Until then, a fix in one copy is made in the other copy too, and the commit names both files.

The path on the left is in `../elt/packages/elt/src`. The path on the right is in `packages/imports/src`.

## Copied with changes

**`core/copy.ts` `describeFailures()` → `status/stream-failures.ts` `streamFailures()`.**
Both group failures by their exact error text, in the order each text first appears, and write `a, b: <error>; c: <other>`.

- `streamFailures()` takes one error for each failed stream, with no partition. Status gives it the errors of `readStreamFailures()` of `status/cause.ts`, which passes over a stopped attempt. A sync or a watch gives it the copies' failures of its pass (`passEnd()` of `sync.ts`), so that all of them say one failure in the same words.
- It writes no `The following copies did not load completely:` lead.

Why: status shows a connector's state from the newest attempt of each stream that was not stopped (#4378, #9854), and `waiting` when each one was, which no single pass describes.

**`core/pipeline.ts` `Pipeline.#attempts()` → `sync.ts` `retried()`.**
Both add the passes of one connection in one run: how each copy ended last, with the count and the deleted of all its passes.

- `retried()` adds two passes as the channels publish them, also one whose end the history could not record, not the attempts of a loop.
- When one of the two is a failure that gave no pass, it gives the later of the two.

Why: a run that rejects gives its sum to nobody but the caller of `Pipeline.run`, and a sync hears its passes on the channels.

**`core/pipeline.ts` `retryBackoff` → `replaced.ts` `retryBackoff`.**
Both wait 10 s after the first failure and three times longer after each further one, at most 5 minutes, with equal jitter.

- The values are the same. The copy times how a watch tries again to clear the rows of a replaced or deleted import (`keepClearing()`), with no limit of tries, as elt's watch installs its sync history again. elt also uses it for failed copies and datasets: in a watch with no limit after a `transient` failure and a limit of 5 `system` failures in a row, and in a run with a limit of 5.
- `keepClearing()` stops only at a `config` failure. elt's install of the sync history tries again only after a `transient` one.

Why: elt does not export `retryBackoff`, and nothing else would start the clear again.
