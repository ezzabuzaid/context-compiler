import { type ReactNode, useState } from 'react';

import type { Narrowing } from '../../../contract/narrowing.ts';
import { knownConnector, useKnownConnector } from '../../feed-store.ts';
import { useCommand } from '../../use-command.ts';
import { NarrowingContext } from './narrowing-context.ts';
import { sameNarrowing } from './same-narrowing.ts';

// What a connector imports that was never narrowed.
const everything: Narrowing = {
  accountIds: null,
  collectionIds: null,
  since: null,
  until: null,
  attachments: true,
};

// The user's changes, until they are applied or the page is left.
export function NarrowingProvider({
  connector,
  children,
}: {
  readonly connector: string;
  readonly children: ReactNode;
}) {
  const known = useKnownConnector(connector);
  const [changes, setChanges] = useState<Partial<Narrowing>>({});
  const command = useCommand(
    async (narrowing: Narrowing) => {
      const answer = await window.desktop.narrow(connector, narrowing);
      // Not those that the user made while it was saved.
      if (answer.kind === 'done')
        setChanges((current) => (current === changes ? {} : current));
      return answer;
    },
    {
      shown: (feed, { asked }) => {
        const narrowing = knownConnector(feed, connector)?.narrowing ?? null;
        return narrowing !== null && sameNarrowing(narrowing, asked);
      },
      bookmark: (read) =>
        read.kind === 'settings' && read.connectors.includes(connector),
    },
  );
  const saved = command.asked ?? known?.narrowing ?? everything;
  const draft = { ...saved, ...changes };
  return (
    <NarrowingContext
      value={{
        saved,
        draft,
        disabled: known?.kind !== 'on',
        changed: command.running || !sameNarrowing(draft, saved),
        change: (part) => {
          setChanges((current) => ({ ...current, ...part }));
        },
        command,
      }}
    >
      {children}
    </NarrowingContext>
  );
}
