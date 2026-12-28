import {
  Item,
  ItemActions,
  ItemContent,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@zukhruf/shadcn';
import { useId } from 'react';

import type { NotifyLimit } from '../../../contract/alerts.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useAlerts } from '../../feed-store.ts';
import { useCommand } from '../../use-command.ts';

const limits: readonly {
  readonly value: NotifyLimit;
  readonly label: string;
}[] = [
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '1d', label: '1 day' },
  { value: 'never', label: 'Never' },
];

export function NotifyAfter() {
  const alerts = useAlerts();
  const id = useId();
  const { answer, running, asked, run } = useCommand(
    (limit: NotifyLimit) => window.desktop.notifyAfter(limit),
    {
      shown: (feed, { asked: limit }) =>
        feed.alerts.kind === 'read' && feed.alerts.notifyAfter === limit,
      bookmark: ({ kind }) => kind === 'alerts',
    },
  );
  if (alerts.kind !== 'read') return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="ps-1 text-sm font-semibold">Notifications</h3>
      <Item variant="outline">
        <ItemContent>
          <Label htmlFor={id}>Tell me when a problem lasts more than</Label>
        </ItemContent>
        <ItemActions>
          <Select
            items={limits}
            value={asked ?? alerts.notifyAfter}
            // A disabled select would lose the keyboard's focus.
            readOnly={running}
            onValueChange={(limit) => {
              if (limit !== null) run(limit);
            }}
          >
            <SelectTrigger id={id}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {limits.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </ItemActions>
      </Item>
      <Refusal answer={answer} />
    </section>
  );
}
