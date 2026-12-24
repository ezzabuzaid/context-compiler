import type { Connector } from '@workspace/connector/connector';
import type { Settings } from '@workspace/settings';

// Hears each error that keeps a connector from loading completely, as the
// object that was thrown: the sync history and the settings keep only its
// text, and settings.causes is where its meaning is to be kept. Of a pass it
// comes before the hint that the pass ended; of a connector that could not
// start one, after the hint of its saved failure. No meaning is told yet.
export function keepCause(
  _settings: Settings,
  _connector: Connector,
  _error: unknown,
): void {}
