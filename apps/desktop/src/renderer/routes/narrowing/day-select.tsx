import {
  Button,
  Calendar,
  Field,
  FieldLabel,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@zukhruf/shadcn';
import { type ComponentProps, useId, useState } from 'react';

import { useNarrowing } from './narrowing-context.ts';

// One end of the dates. disabled: the days past the other end.
export function DaySelect({
  end,
  label,
  disabled,
}: {
  readonly end: 'since' | 'until';
  readonly label: string;
  readonly disabled: ComponentProps<typeof Calendar>['disabled'];
}) {
  const id = useId();
  const { draft, disabled: off, change } = useNarrowing();
  const [open, setOpen] = useState(false);
  // A calendar has events of the next year.
  const [endMonth] = useState(() => new Date(new Date().getFullYear() + 1, 11));
  const day = draft[end];
  const date = day === null ? undefined : toDate(day);
  const choose = (next: string | null) => {
    change({ [end]: next });
    setOpen(false);
  };
  return (
    <Field orientation="horizontal" data-disabled={off} className="px-3 py-1.5">
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={off}
          render={
            // Its name has the day too, which a label alone would replace.
            <Button
              id={id}
              aria-labelledby={`${id}-label ${id}`}
              variant="outline"
              size="sm"
            >
              {date === undefined ? 'Any' : written.format(date)}
            </Button>
          }
        />
        <PopoverContent aria-label={label} align="end" className="w-auto">
          <Calendar
            mode="single"
            required
            captionLayout="dropdown"
            endMonth={endMonth}
            defaultMonth={date}
            selected={date}
            disabled={disabled}
            onSelect={(next) => {
              choose(toDay(next));
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              choose(null);
            }}
          >
            Any
          </Button>
        </PopoverContent>
      </Popover>
    </Field>
  );
}

const written = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export function toDate(day: string): Date {
  return new Date(`${day}T00:00`);
}

function toDay(date: Date): string {
  return Temporal.PlainDate.from({
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  }).toString();
}
