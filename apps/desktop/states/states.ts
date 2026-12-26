import { states as background } from './background.ts';
import { states as closedApps } from './closed-apps.ts';
import { states as connector } from './connector.ts';
import { states as failures } from './failures.ts';
import { states as narrowing } from './narrowing.ts';
import { states as notifications } from './notifications.ts';
import { states as overview } from './overview.ts';
import { states as setup } from './setup.ts';
import { states as sidebar } from './sidebar.ts';
import type { State } from './state.ts';
import { states as storedData } from './stored-data.ts';
import { states as sync } from './sync.ts';

// Every named state of the page, from one file for each of its areas.
export const states = byName(
  overview,
  sidebar,
  connector,
  narrowing,
  storedData,
  failures,
  closedApps,
  background,
  setup,
  sync,
  notifications,
);

export function stateNamed(name: string): State {
  const state = states.get(name);
  if (state === undefined)
    throw new Error(
      `No state is named ${JSON.stringify(name)}. The states are ${[...states.keys()].join(', ')}.`,
    );
  return state;
}

function byName(
  ...areas: readonly Readonly<Record<string, State>>[]
): ReadonlyMap<string, State> {
  const named = new Map<string, State>();
  for (const [name, state] of areas.flatMap((area) => Object.entries(area))) {
    if (named.has(name)) throw new Error(`Two states are named ${name}.`);
    named.set(name, state);
  }
  return named;
}
