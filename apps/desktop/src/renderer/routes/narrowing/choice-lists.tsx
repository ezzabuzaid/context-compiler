import { Button, FieldError, Item } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { type ReactNode, Suspense, use, useState } from 'react';

import type { KnownConnector } from '../../../contract/connectors.ts';
import type { Answer } from '../../../contract/desktop.ts';
import type { ChoiceList } from '../../../contract/narrowing.ts';
import { settled } from '../../../contract/settled.ts';
import { useConnector } from '../../feed-store.ts';
import { LongList } from './long-list.tsx';
import { useNarrowing } from './narrowing-context.ts';
import { NarrowingSection } from './narrowing-section.tsx';
import { ShortList } from './short-list.tsx';

type Read = Promise<Answer<readonly ChoiceList[]>>;

// Reads the options from the connector's app each time the page opens.
export function ChoiceLists({ known }: { readonly known: KnownConnector }) {
  const { connector, narrowable } = known;
  const { disabled } = useNarrowing();
  const [read, setRead] = useState<Read>(() =>
    window.desktop.choices(connector),
  );
  return (
    <Suspense
      fallback={narrowable.lists.map(({ scope, title }) => (
        <NarrowingSection key={scope} title={title}>
          <Item>
            <p role="status" className="text-muted-foreground">
              <StatusIndicator status="in-progress">
                Loading {title}…
              </StatusIndicator>
            </p>
          </Item>
        </NarrowingSection>
      ))}
    >
      <ReadLists known={known} read={read}>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            setRead(window.desktop.choices(connector));
          }}
        >
          Try Again
        </Button>
      </ReadLists>
    </Suspense>
  );
}

// children: what reads them again after a refusal.
function ReadLists({
  known: { connector, title, narrowable },
  read,
  children,
}: {
  readonly known: KnownConnector;
  readonly read: Read;
  readonly children: ReactNode;
}) {
  const answer = use(read);
  const withoutAccess = useWithoutAccess(connector);
  if (answer.kind === 'refused') {
    const titles = new Intl.ListFormat('en').format(
      narrowable.lists.map((list) => list.title),
    );
    return (
      <NarrowingSection title={titles}>
        {withoutAccess ? (
          <Item>
            <p role="status" className="text-muted-foreground">
              Cannot list {titles} without access.
            </p>
          </Item>
        ) : (
          <Item>
            <div className="min-w-0 flex-1 wrap-anywhere">
              <FieldError>{answer.message}</FieldError>
            </div>
            {children}
          </Item>
        )}
      </NarrowingSection>
    );
  }
  return narrowable.lists.map((list) => {
    const options = answer.value.find(
      ({ scope }) => scope === list.scope,
    )?.options;
    if (options === undefined)
      throw new Error(`The CLI gave no options for the ${list.title}.`);
    if (options.length === 0)
      return (
        <NarrowingSection key={list.scope} title={list.title}>
          <Item>
            <p className="text-muted-foreground">
              No {list.title} in {title}.
            </p>
          </Item>
        </NarrowingSection>
      );
    const List = options.length > 10 ? LongList : ShortList;
    return <List key={list.scope} list={list} options={options} />;
  });
}

// Whether its newest pass that ended had no access, which the banner explains.
function useWithoutAccess(connector: string): boolean {
  const status = useConnector(connector);
  if (status?.kind !== 'on') return false;
  const state = settled(status.state);
  return state.kind === 'failed' && state.cause.kind === 'no-access';
}
