import {
  Alert,
  AlertDescription,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  Button,
} from '@zukhruf/shadcn';
import { Confirm, StatusIndicator } from '@zukhruf/ui';
import { useRef, useState } from 'react';

import type { Answer } from '../../../contract/desktop.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { useConnector, useKnownConnector } from '../../feed-store.ts';
import { useCommand } from '../../use-command.ts';

// Of a connector that is off.
export function StoredData({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const status = useConnector(connector);
  const count = useCommand(() => window.desktop.countRows(connector));
  const deletion = useCommand(
    (_kept: 'nothing') => window.desktop.deleteData(connector),
    {
      shown: ({ imports }) => {
        if (imports.kind !== 'reachable') return false;
        const shown = imports.connectors.get(connector);
        return shown?.kind === 'off' && shown.kept.kind === 'nothing';
      },
      bookmark: (read) =>
        read.kind === 'settings' && read.connectors.includes(connector),
    },
  );
  // before: the answer of the last deletion when the dialog opened, which is
  // not of this one.
  const [opened, setOpened] = useState<{
    readonly before: Answer | null;
  } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  if (known === undefined) return null;

  // Until the feed shows what the deletion left.
  const deleting = deletion.asked !== undefined;
  const deleted = deletion.answer?.kind === 'done' && !deleting;
  const answer = deletion.answer === opened?.before ? null : deletion.answer;
  const open = opened !== null && !(deleted && answer !== null);
  const kept = status?.kind === 'off' && status.kept.kind === 'data';
  const error = refusal(answer) ?? refusal(count.answer);
  return (
    <>
      {/* Also behind the dialog when the warehouse goes away, so the refusal
          stays and the focus has a place to go back to. */}
      {(kept || open) && (
        <Button
          variant="outline"
          size="sm"
          className="self-end"
          onClick={() => {
            setOpened({ before: deletion.answer });
            count.run();
          }}
        >
          Delete Data…
        </Button>
      )}
      {/* Takes the focus, because the button that had it is gone. */}
      {deleted && !kept && !open && (
        <p ref={focus} tabIndex={-1} className="sr-only">
          Data deleted
        </p>
      )}
      {/* No ConfirmDialog: that cannot disable its action alone. */}
      <Confirm
        open={open}
        onOpenChange={() => {
          setOpened(null);
        }}
        loading={deleting}
      >
        <AlertDialogContent initialFocus={cancelRef}>
          {/* Or its columns share the space that a short text leaves, and the
              text moves when the count comes. */}
          <AlertDialogHeader className="sm:justify-start">
            <AlertDialogMedia>
              <ConnectorIcon title={known.title} size="lg" />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete {known.title}’s data?</AlertDialogTitle>
            {count.answer?.kind !== 'refused' && (
              <AlertDialogDescription render={<div />}>
                <div role="status">
                  <Rows
                    title={known.title}
                    count={count.answer?.value}
                    withFiles={
                      known.narrowable.storesFiles &&
                      known.narrowing?.attachments === true
                    }
                  />
                </div>
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          {error !== undefined && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <Confirm.Cancel ref={cancelRef}>Cancel</Confirm.Cancel>
            <Confirm.Action
              variant="destructive"
              disabled={count.answer?.kind !== 'done'}
              // So the keyboard can wait on it for the count.
              focusableWhenDisabled
              onClick={() => {
                deletion.run('nothing');
              }}
            >
              Delete
            </Confirm.Action>
          </AlertDialogFooter>
        </AlertDialogContent>
      </Confirm>
    </>
  );
}

// count: undefined while the rows are counted. withFiles: whether the text read
// from its attachments is among what is removed.
function Rows({
  title,
  count,
  withFiles,
}: {
  readonly title: string;
  readonly count: number | undefined;
  readonly withFiles: boolean;
}) {
  if (count === undefined)
    return (
      <StatusIndicator status="in-progress">Counting rows…</StatusIndicator>
    );
  return (
    <p>
      {count.toLocaleString('en')} {count === 1 ? 'row is' : 'rows are'} removed
      from the warehouse.{' '}
      {withFiles && 'The text read from its attachments goes too. '}
      Turning {title} on imports them again.
    </p>
  );
}

function refusal(answer: Answer<unknown> | null): string | undefined {
  return answer?.kind === 'refused' ? answer.message : undefined;
}

function focus(element: HTMLElement | null): void {
  element?.focus();
}
