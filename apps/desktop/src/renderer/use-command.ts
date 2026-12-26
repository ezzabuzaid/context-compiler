import { useEffect, useRef, useState } from 'react';

import type { Answer } from '../contract/desktop.ts';
import type { Feed, OpenFeed, Reread } from '../contract/feed.ts';
import { store } from './feed-store.ts';

export type Command<T, A = void> = {
  // Of the last run; null while one runs, and before the first.
  readonly answer: Answer<T> | null;
  // Whether the command has not answered yet. Only then its control is disabled.
  readonly running: boolean;
  // The value of the last run that did not fail, to show in place of the feed's
  // until the feed has caught up; undefined: show the feed's.
  readonly asked: A | undefined;
  readonly run: (argument: A) => void;
};

type Run<T, A> =
  | { readonly kind: 'none' }
  | { readonly kind: 'running'; readonly asked: A }
  | {
      readonly kind: 'answered';
      readonly answer: Answer<T>;
      readonly asked: A | undefined;
    };

// How the feed tells what became of the asked value.
type CaughtUp<A> = {
  // Whether it shows the value. before: the feed when it was asked for.
  readonly shown: (
    feed: OpenFeed,
    done: { readonly asked: A; readonly before: Feed },
  ) => boolean;
  // Whether what the CLI read again has the change that the command makes. Its
  // bookmark comes also when the value will not: another process undid the
  // change, or the read failed.
  readonly bookmark: (read: Reread) => boolean;
};

// What the runs of one command wait for.
type Waits<A> = {
  // The bookmarks still to come: one for each run that the CLI did not refuse.
  owed: number;
  // The last run that worked, until the feed has caught up with it.
  worked: { readonly asked: A; readonly before: Feed } | null;
};

// One command of window.desktop. What it changed comes back through the feed,
// after its answer, so a command that asks for a value shows that value until
// then: optimistic UI, reconciled by the feed. A command that takes no value has
// none to show, and its answer can come before the feed shows what it changed.
//
// A command that works sends one hint, and the feed prints one bookmark for each
// hint, in their order. So a run counts the bookmarks owed to it and to the runs
// before it. The feed has caught up at the last one, whatever it shows then, or
// once it shows the value and only this run's own is owed: before that, it can
// show it from before the first press. A bookmark of everything pays all, and a
// feed that ended owes none. A refused run is owed none, and the run before it
// is again the last that worked. A refusal can change something all the same, as
// one that Google gives: its hint then brings the change and one bookmark, which
// nothing here waits for, so it counts as another change's.
//
// Known limit: a bookmark says what the CLI read, not for which hint. So when
// another change's comes after the press, from a read that started before this
// command wrote, it pays for this run's. The page then shows the old value from
// the answer until this command's line. Only a position of the hint, in the
// answer and in the bookmark, could tell the two apart.
//
// It is no React action (useActionState, useOptimistic): React ends all the
// actions that run at one time together, and holds a navigation back until
// then, so one long sync would block every other command and page.
export function useCommand<T>(command: () => Promise<Answer<T>>): Command<T>;
export function useCommand<T, A>(
  command: (argument: A) => Promise<Answer<T>>,
  caughtUp: CaughtUp<A>,
): Command<T, A>;
export function useCommand<T, A>(
  command: (argument: A) => Promise<Answer<T>>,
  caughtUp?: CaughtUp<A>,
): Command<T, A> {
  const [state, setState] = useState<Run<T, A>>({ kind: 'none' });
  // Aborts when the last run is over: it is owed no bookmark, another run took
  // its place, or its control is gone.
  const lastRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      lastRef.current?.abort();
    },
    [],
  );
  const waitsRef = useRef<Waits<A>>({ owed: 0, worked: null });
  const run = async (asked: A): Promise<void> => {
    const before = store.feed();
    lastRef.current?.abort();
    const over = new AbortController();
    lastRef.current = over;
    const { signal } = over;
    const waits = waitsRef.current;
    const pay = () => {
      waits.owed = Math.max(0, waits.owed - 1);
    };
    const paid = (feed: Feed) => feed.kind === 'ended' || waits.owed === 0;
    if (caughtUp !== undefined) {
      waits.owed += 1;
      // From the press on, since a bookmark can come before the answer.
      store.onBookmark(
        caughtUp.bookmark,
        ({ kind }) => {
          if (kind === 'everything') waits.owed = 0;
          else pay();
        },
        signal,
      );
    }
    setState({ kind: 'running', asked });
    const answer = await answered(() => command(asked));
    if (answer.kind === 'refused') pay();
    if (signal.aborted) return;
    if (answer.kind === 'done') waits.worked = { asked, before };
    const { worked } = waits;
    if (caughtUp !== undefined && worked !== null) {
      setState({ kind: 'answered', answer, asked: worked.asked });
      await store.until(
        (feed) =>
          paid(feed) ||
          (feed.kind === 'open' &&
            waits.owed === 1 &&
            caughtUp.shown(feed, worked)),
        signal,
      );
    }
    waits.worked = null;
    setState({ kind: 'answered', answer, asked: undefined });
    // Its own bookmark can still be owed, and the next run must not take it for
    // one of its own.
    await store.until(paid, signal);
    waits.owed = 0;
    over.abort();
  };
  return {
    answer: state.kind === 'answered' ? state.answer : null,
    running: state.kind === 'running',
    asked: state.kind === 'none' ? undefined : state.asked,
    run: (argument) => {
      void run(argument);
    },
  };
}

// Main answers a failure with a refusal. A call rejects only when main does not
// take it, as while the app quits.
async function answered<T>(call: () => Promise<Answer<T>>): Promise<Answer<T>> {
  try {
    return await call();
  } catch (error) {
    console.error('A command was not taken:', error);
    return {
      kind: 'refused',
      message: Error.isError(error) ? error.message : String(error),
    };
  }
}
