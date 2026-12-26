import { Button, FieldError, Spinner } from '@zukhruf/shadcn';
import { type ReactNode, Suspense, use, useState } from 'react';

import type { KnownConnector } from '../../../contract/connectors.ts';
import type { Answer } from '../../../contract/desktop.ts';
import type { ChoiceList } from '../../../contract/narrowing.ts';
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
          <Spinner aria-label={`Loading ${title}`} />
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
  known: { title, narrowable },
  read,
  children,
}: {
  readonly known: KnownConnector;
  readonly read: Read;
  readonly children: ReactNode;
}) {
  const answer = use(read);
  if (answer.kind === 'refused')
    return (
      <NarrowingSection
        title={new Intl.ListFormat('en').format(
          narrowable.lists.map((list) => list.title),
        )}
      >
        <div className="min-w-0 flex-1 wrap-anywhere">
          <FieldError>{answer.message}</FieldError>
        </div>
        {children}
      </NarrowingSection>
    );
  return narrowable.lists.map((list) => {
    const options = answer.value.find(
      ({ scope }) => scope === list.scope,
    )?.options;
    if (options === undefined)
      throw new Error(`The CLI gave no options for the ${list.title}.`);
    if (options.length === 0)
      return (
        <NarrowingSection key={list.scope} title={list.title}>
          <p className="text-muted-foreground">
            No {list.title} in {title}
          </p>
        </NarrowingSection>
      );
    const List = options.length > 10 ? LongList : ShortList;
    return <List key={list.scope} list={list} options={options} />;
  });
}
