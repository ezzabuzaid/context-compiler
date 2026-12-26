import { useEffect, useRef, useState } from 'react';

import type { Answer, SyncOutcome } from '../../../contract/desktop.ts';
import type { Feed, OpenFeed } from '../../../contract/feed.ts';
import { store } from '../../feed-store.ts';
import { type Command, useCommand } from '../../use-command.ts';
import { PassesSince } from './passes-since.ts';

type SyncCommand<T> = {
  // Its answer is null again once a refusal no longer holds.
  readonly command: Command<T>;
  // The connectors whose pass started or ended since the last run.
  readonly begun: ReadonlySet<string>;
  // The outcomes of the last run whose connector has had a newer pass since, so
  // they tell nothing of it any more.
  readonly overtaken: ReadonlySet<SyncOutcome>;
};

const noConnectors: ReadonlySet<string> = new Set();
const noOutcomes: ReadonlySet<SyncOutcome> = new Set();

// A command that syncs. outcomes: those in what it answers.
export function useSyncCommand<T>(
  sync: () => Promise<Answer<T>>,
  outcomes: (value: T) => readonly SyncOutcome[],
): SyncCommand<T> {
  const [begun, setBegun] = useState(noConnectors);
  const [overtaken, setOvertaken] = useState(noOutcomes);
  const [refusalOver, setRefusalOver] = useState(false);
  // Aborts when another run takes the place of the last, or its control is gone.
  const lastRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      lastRef.current?.abort();
    },
    [],
  );
  const command = useCommand(async () => {
    lastRef.current?.abort();
    const last = new AbortController();
    lastRef.current = last;
    const { signal } = last;
    setBegun(noConnectors);
    setOvertaken(noOutcomes);
    setRefusalOver(false);
    const passes = new PassesSince(signal, setBegun);
    const overtake = async (outcome: SyncOutcome): Promise<void> => {
      await passes.newerThan(outcome);
      setOvertaken((others) => new Set(others).add(outcome));
    };
    const answer = await sync();
    // A wait that starts after the abort would listen without end.
    if (signal.aborted) return answer;
    if (answer.kind === 'done')
      for (const outcome of outcomes(answer.value)) void overtake(outcome);
    else
      void backgroundSyncStops(signal).then(() => {
        setRefusalOver(true);
      });
    return answer;
  });
  const { answer } = command;
  return {
    command:
      refusalOver && answer?.kind === 'refused'
        ? { ...command, answer: null }
        : command,
    begun,
    overtaken,
  };
}

// Background sync refuses every sync while it runs. A refusal does not say why
// it was given, so each one goes when background sync stops: another reason can
// be gone by then too, and the next press tells.
async function backgroundSyncStops(signal: AbortSignal): Promise<void> {
  const shows =
    (...kinds: readonly OpenFeed['backgroundSync']['kind'][]) =>
    (feed: Feed) =>
      feed.kind === 'open' && kinds.includes(feed.backgroundSync.kind);
  await store.until(shows('starting', 'running'), signal);
  await store.until(shows('off', 'crashing'), signal);
}
