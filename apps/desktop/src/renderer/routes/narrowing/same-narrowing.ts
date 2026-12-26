import type { Ids, Narrowing } from '../../../contract/narrowing.ts';

// The settings keep a selection as a set, so the order of its ids says nothing.
export function sameNarrowing(one: Narrowing, other: Narrowing): boolean {
  return (
    sameIds(one.accountIds, other.accountIds) &&
    sameIds(one.collectionIds, other.collectionIds) &&
    one.since === other.since &&
    one.until === other.until &&
    one.attachments === other.attachments
  );
}

function sameIds(one: Ids | null, other: Ids | null): boolean {
  if (one === null || other === null) return one === other;
  return new Set(one).symmetricDifference(new Set(other)).size === 0;
}
