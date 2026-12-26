import type { ChoiceOptions } from '@workspace/connector/connector';
import { since, until } from '@workspace/connector/day-bound';
import type { Selection } from '@workspace/settings';

import type { ChoiceList, Narrowing } from './lines/narrowing.ts';

// A saved selection as the status gives it.
export function describeNarrowing({
  scope,
  includeAttachments,
}: Selection): Narrowing {
  return {
    accountIds: ids(scope.accountIds),
    collectionIds: ids(scope.collectionIds),
    since: scope.startAt === undefined ? null : since.show(scope.startAt),
    until: scope.endAt === undefined ? null : until.show(scope.endAt),
    attachments: includeAttachments,
  };
}

function ids([
  first,
  ...others
]: readonly string[] = []): Narrowing['accountIds'] {
  return first === undefined ? null : [first, ...others];
}

// The options that the app has now, and each saved id that it no longer has.
export function choiceLists(
  choices: readonly ChoiceOptions[],
  saved: Selection | undefined,
): readonly ChoiceList[] {
  return choices.map(({ scope, options }) => ({
    scope,
    options: [
      ...options,
      ...(saved?.scope[scope] ?? [])
        .filter((id) => !options.some((option) => option.id === id))
        .map((id) => ({ id, label: id })),
    ],
  }));
}
