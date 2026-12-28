import { Button, FieldError, Item } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { type ReactNode, Suspense, use, useState } from 'react';

import type { KnownConnector } from '../../../contract/connectors.ts';
import type { Answer } from '../../../contract/desktop.ts';
import type { ChoiceList } from '../../../contract/narrowing.ts';
import { usePermissions, useSettledState } from '../../feed-store.ts';
import { LongList } from './long-list.tsx';
import { NarrowingSection } from './narrowing-section.tsx';
import { ShortList } from './short-list.tsx';

type Read = Promise<Answer<readonly ChoiceList[]>>;

// Reads the options from the connector's app each time the page opens.
export function ChoiceLists({ known }: { readonly known: KnownConnector }) {
  const { connector, narrowable } = known;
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
  known,
  read,
  children,
}: {
  readonly known: KnownConnector;
  readonly read: Read;
  readonly children: ReactNode;
}) {
  const { title, narrowable } = known;
  const answer = use(read);
  const withoutAccess = useWithoutAccess(known);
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

// Of one that is on, whether its newest pass that ended had no access, which
// the banner explains. One that is off has no pass, so its permissions say it.
function useWithoutAccess({ kind, connector }: KnownConnector): boolean {
  const state = useSettledState(connector);
  const permissions = usePermissions();
  if (kind === 'on')
    return state?.kind === 'failed' && state.cause.kind === 'no-access';
  return (
    permissions.kind === 'read' &&
    permissions.all.some(
      ({ granted, connectors }) => !granted && connectors.includes(connector),
    )
  );
}
