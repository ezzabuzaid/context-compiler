import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Item,
  Separator,
} from '@zukhruf/shadcn';
import { Search } from 'lucide-react';
import { Fragment, type KeyboardEvent, useRef, useState } from 'react';

import { ChoiceRow } from './choice-row.tsx';
import { LastTickRefusal } from './last-tick-refusal.tsx';
import { useNarrowing } from './narrowing-context.ts';
import { NarrowingSection } from './narrowing-section.tsx';
import { type Choices, useTicks } from './use-ticks.ts';

// A list too long to read through, such as 809 chats: it has a search, keeps
// one height, and is one stop of the Tab key, in which the arrow keys move.
export function LongList({ list, options }: Choices) {
  const { saved, ticked, refused, tick, tickOnly } = useTicks({
    list,
    options,
  });
  const { disabled } = useNarrowing();
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wanted = search.trim().toLowerCase();
  const found = options.filter(({ label }) =>
    label.toLowerCase().includes(wanted),
  );
  // Those that are saved come first, or a few of many could not be found.
  const shown = [
    ...found.filter(({ id }) => saved.has(id)),
    ...found.filter(({ id }) => !saved.has(id)),
  ];
  const stop = shown.some(({ id }) => id === focused) ? focused : shown[0]?.id;
  const all = new Set(shown.map(({ id }) => id));
  return (
    <NarrowingSection
      title={list.title}
      action={
        <Button
          variant="outline"
          size="sm"
          focusableWhenDisabled={!disabled}
          disabled={
            disabled ||
            all.size === 0 ||
            all.symmetricDifference(ticked).size === 0
          }
          onClick={() => {
            tickOnly(all);
          }}
        >
          {wanted === '' ? 'Select All' : 'Select Only These'}
        </Button>
      }
      note={refused ? <LastTickRefusal list={list.title} /> : undefined}
    >
      <Item>
        <InputGroup data-disabled={disabled}>
          <InputGroupInput
            type="search"
            placeholder="Search"
            aria-label={`Search ${list.title}`}
            disabled={disabled}
            value={search}
            onChange={({ target: { value } }) => {
              setSearch(value);
            }}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
        </InputGroup>
      </Item>
      <Separator aria-hidden="true" />
      {/* relative: it holds the hidden inputs of the checkboxes. */}
      <div ref={listRef} className="relative h-80 overflow-y-auto">
        {shown.map(({ id, label }, index) => (
          <Fragment key={id}>
            {index > 0 && <Separator aria-hidden="true" />}
            <ChoiceRow
              label={label}
              checked={ticked.has(id)}
              tabIndex={id === stop ? 0 : -1}
              onFocus={() => {
                setFocused(id);
              }}
              onKeyDown={(event) => {
                moveFocus(event, listRef.current);
              }}
              onCheckedChange={(on) => {
                tick(id, on);
              }}
            />
          </Fragment>
        ))}
        {shown.length === 0 && (
          <Item>
            <p role="status" className="text-muted-foreground">
              No results for “{search.trim()}”
            </p>
          </Item>
        )}
      </div>
    </NarrowingSection>
  );
}

// The roving tabindex of the ARIA practices.
function moveFocus(
  event: KeyboardEvent<HTMLElement>,
  list: HTMLElement | null,
): void {
  const boxes = [
    ...(list?.querySelectorAll<HTMLElement>('[role=checkbox]') ?? []),
  ];
  const at = boxes.findIndex((box) => box === event.currentTarget);
  const next = {
    ArrowDown: boxes[at + 1],
    ArrowUp: boxes[at - 1],
    Home: boxes[0],
    End: boxes.at(-1),
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}
