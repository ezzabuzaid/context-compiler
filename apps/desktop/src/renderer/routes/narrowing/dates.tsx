import { Separator } from '@zukhruf/shadcn';

import { DaySelect, toDate } from './day-select.tsx';
import { useNarrowing } from './narrowing-context.ts';
import { NarrowingSection } from './narrowing-section.tsx';

export function Dates() {
  const {
    draft: { since, until },
  } = useNarrowing();
  return (
    <NarrowingSection title="dates">
      <DaySelect
        end="since"
        label="From"
        disabled={until === null ? undefined : { after: toDate(until) }}
      />
      <Separator aria-hidden="true" />
      <DaySelect
        end="until"
        label="Through"
        disabled={since === null ? undefined : { before: toDate(since) }}
      />
    </NarrowingSection>
  );
}
