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

// chosen: the id of a model; null: voice notes are off.
export function SpeechModelSelect({
  chosen,
  models,
}: {
  readonly chosen: string | null;
  readonly models: readonly SpeechModel[];
}) {
  const { answer, running, asked, run } = useCommand(
    (model: string | null) => window.desktop.chooseSpeechModel(model),
    {
      shown: (feed, { asked: model }) => chosenIn(feed) === model,
      bookmark: ({ kind }) => kind === 'setup',
    },
  );
  const items = [
    { value: null, label: 'Off' },
    ...models.map(({ id, title, source }) => ({
      value: id,
      label: `${title} · ${source}`,
    })),
  ];
  return (
    <>
      <Select
        items={items}
        value={asked === undefined ? chosen : asked}
        disabled={running}
        onValueChange={run}
      >
        <SelectTrigger aria-label="Speech model for voice notes">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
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
    </>
  );
}

// undefined: not read yet.
function chosenIn({ voiceNotes }: OpenFeed): string | null | undefined {
  switch (voiceNotes.kind) {
    case 'reading':
      return undefined;
    case 'no-model':
    case 'off':
      return null;
    case 'on':
      return voiceNotes.chosen.id;
    case 'chosen-missing':
      return voiceNotes.chosen;
  }
}
