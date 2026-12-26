import { useState } from 'react';

import type {
  ChoiceList,
  Ids,
  Narrowable,
} from '../../../contract/narrowing.ts';
import { useNarrowing } from './narrowing-context.ts';

export type Choices = {
  readonly list: Narrowable['lists'][number];
  readonly options: ChoiceList['options'];
};

type Ticks = {
  readonly saved: ReadonlySet<string>;
  readonly ticked: ReadonlySet<string>;
  // Whether the last press was refused, because it would leave no option.
  readonly refused: boolean;
  readonly tick: (id: string, on: boolean) => void;
  // Ticks these and no other.
  readonly tickOnly: (ids: ReadonlySet<string>) => void;
};

// The ticks of one list of the draft. No choice is every option, or none of
// them where the connector then imports nothing.
export function useTicks({ list: { scope, none }, options }: Choices): Ticks {
  const narrowing = useNarrowing();
  const [refused, setRefused] = useState(false);
  const ticksFrom = (ids: Ids | null): ReadonlySet<string> =>
    new Set(
      ids ?? (none === 'everything' ? options.map(({ id }) => id) : undefined),
    );
  const saved = ticksFrom(narrowing.saved[scope]);
  const ticked = ticksFrom(narrowing.draft[scope]);
  const tickOnly = (ids: ReadonlySet<string>) => {
    const next = idsFrom(ids);
    setRefused(next === undefined);
    if (next !== undefined) narrowing.change({ [scope]: next });
  };
  // undefined: no selection says it.
  const idsFrom = (ids: ReadonlySet<string>): Ids | null | undefined => {
    if (ids.symmetricDifference(saved).size === 0)
      return narrowing.saved[scope];
    // Every option is no choice, so an option that comes later is imported too.
    if (none === 'everything' && options.every(({ id }) => ids.has(id)))
      return null;
    const [first, ...rest] = ids;
    return first === undefined ? undefined : [first, ...rest];
  };
  return {
    saved,
    ticked,
    refused,
    tick: (id, on) => {
      const next = new Set(ticked);
      if (on) next.add(id);
      else next.delete(id);
      tickOnly(next);
    },
    tickOnly,
  };
}
