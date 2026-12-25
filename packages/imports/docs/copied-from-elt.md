# Code copied from elt

The CLI's status and elt's pass error both name each distinct failure once, with every stream that failed with it. The CLI keeps its own copy of that rule, separate from elt.

The rule is copied, not imported, because elt keeps its version internal (`describeFailures` is not exported) and the two texts describe different things: elt's describes one pass, the CLI's describes the newest attempt of each stream that was not stopped. Shared code is extracted when a third place needs the rule. Until then, a fix in one copy is made in the other copy too, and the commit names both files.

The path on the left is in `../elt/packages/elt/src`. The path on the right is in `packages/imports/src`.

## Copied with changes

**`core/copy.ts` `describeFailures()` → `status/stream-failures.ts` `streamFailures()`.**
Both group failures by their exact error text, in the order each text first appears, and write `a, b: <error>; c: <other>`.

- `streamFailures()` takes each failed stream's error from `readStreamFailures()` of `status/cause.ts`, which passes over a stopped attempt, not the copies' failures of one pass.
- It writes no `The following copies did not load completely:` lead.

Why: status shows a connector's state from the newest attempt of each stream that was not stopped (#4378, #9854), and `waiting` when each one was, which no single pass describes.
