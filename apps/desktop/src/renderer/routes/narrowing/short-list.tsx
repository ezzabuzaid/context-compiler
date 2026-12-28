import { Separator } from '@zukhruf/shadcn';
import { Fragment } from 'react';

import { ChoiceRow } from './choice-row.tsx';
import { LastTickRefusal } from './last-tick-refusal.tsx';
import { NarrowingSection } from './narrowing-section.tsx';
import { type Choices, useTicks } from './use-ticks.ts';

export function ShortList({ list, options }: Choices) {
  const { ticked, refused, tick } = useTicks({ list, options });
  return (
    <NarrowingSection
      title={list.title}
      note={refused ? <LastTickRefusal list={list.title} /> : undefined}
    >
      {options.map(({ id, label }, index) => (
        <Fragment key={id}>
          {index > 0 && <Separator aria-hidden="true" />}
          <ChoiceRow
            label={label}
            checked={ticked.has(id)}
            onCheckedChange={(on) => {
              tick(id, on);
            }}
          />
        </Fragment>
      ))}
    </NarrowingSection>
  );
}
