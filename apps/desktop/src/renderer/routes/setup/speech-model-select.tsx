import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@zukhruf/shadcn';

import type { OpenFeed } from '../../../contract/feed.ts';
import type { SpeechModel } from '../../../contract/setup.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useCommand } from '../../use-command.ts';

// chosen: the id of a model; off: voice notes are off; null: the chosen model
// is not among them.
export function SpeechModelSelect({
  chosen,
  models,
}: {
  readonly chosen: string | null;
  readonly models: readonly SpeechModel[];
}) {
  const { answer, running, asked, run } = useCommand(
    (choice: string) =>
      window.desktop.chooseSpeechModel(choice === 'off' ? null : choice),
    {
      shown: (feed, { asked: choice }) => chosenIn(feed) === choice,
      bookmark: ({ kind }) => kind === 'setup',
    },
  );
  const items = [
    { value: 'off', label: 'Off' },
    // Two files can have one id (zukhruf #11165). The id is all that a choice
    // says, so they are one option.
    ...models
      .filter(
        ({ id }, index) =>
          models.findIndex((other) => other.id === id) === index,
      )
      .map(({ id, title, source }) => ({
        value: id,
        label: `${title} · ${source}`,
      })),
  ];
  return (
    <div className="flex min-w-0 flex-col items-end gap-1">
      <Select
        items={items}
        value={asked === undefined ? chosen : asked}
        disabled={running}
        onValueChange={(choice) => {
          if (choice !== null) run(choice);
        }}
      >
        <SelectTrigger
          aria-label="Speech model for voice notes"
          className="max-w-full"
        >
          <SelectValue placeholder="Choose a model" />
        </SelectTrigger>
        {/* Two models can differ only in the end of their labels. */}
        <SelectContent className="w-auto max-w-(--available-width) min-w-(--anchor-width)">
          <SelectGroup>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Refusal answer={answer} />
    </div>
  );
}

// undefined: not read yet.
function chosenIn({ voiceNotes }: OpenFeed): string | undefined {
  switch (voiceNotes.kind) {
    case 'reading':
      return undefined;
    case 'no-model':
    case 'off':
      return 'off';
    case 'on':
      return voiceNotes.chosen.id;
    case 'chosen-missing':
      return voiceNotes.chosen;
  }
}
