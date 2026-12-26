import { ChoiceRow } from './choice-row.tsx';
import { LastTickRefusal } from './last-tick-refusal.tsx';
import { NarrowingSection } from './narrowing-section.tsx';
import { type Choices, useTicks } from './use-ticks.ts';

export function ShortList({ list, options }: Choices) {
  const { ticked, refused, tick } = useTicks({ list, options });
  return (
    <NarrowingSection title={list.title}>
      <div className="flex w-full flex-col">
        {options.map(({ id, label }) => (
          <ChoiceRow
            key={id}
            label={label}
            checked={ticked.has(id)}
            onCheckedChange={(on) => {
              tick(id, on);
            }}
          />
        ))}
      </div>
      {refused && <LastTickRefusal list={list.title} />}
    </NarrowingSection>
  );
}
