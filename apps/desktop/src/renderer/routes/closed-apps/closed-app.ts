import type { Currency, SettledState } from '../../../contract/connectors.ts';

type ClosedApp = Extract<Currency, { kind: 'closed' }>;

// The app that must run for new data, when it is closed.
export function closedApp(state: SettledState): ClosedApp | null {
  if (state.kind === 'waiting' || state.loaded === null) return null;
  const { currency } = state.loaded;
  return currency.kind === 'closed' ? currency : null;
}
