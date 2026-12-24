import type { BackgroundWatch } from '../background-watch.ts';
import type { StatusLine } from '../lines/status-line.ts';
import type { Fact } from './fact.ts';

// The job that syncs in the background.
export class BackgroundFact implements Fact {
  readonly hints = ['background'] as const;
  readonly #background: BackgroundWatch;

  constructor(background: BackgroundWatch) {
    this.#background = background;
  }

  async read(signal: AbortSignal): Promise<StatusLine | null> {
    const job = await this.#background.state(signal);
    return job === null ? null : { type: 'background-sync', job };
  }
}
