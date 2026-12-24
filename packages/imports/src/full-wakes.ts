import { Latch, WaitGroup, untilAborted } from '@zukhruf/async';
import type {
  PowerMonitor,
  PowerStateChange,
  WillSleepEvent,
} from '@zukhruf/powerd';

// The full wakes of this Mac, as powerd reports them: work runs only while
// the display is on and a user can be there. A dark wake sleeps again within
// seconds, and work it starts freezes there and fails (#9177), so the end of
// a full wake stops the work, and a sleep waits for it to settle, up to the
// 28 seconds powerd gives.
export class FullWakes implements Disposable {
  readonly #power: PowerMonitor;
  // In a full wake, the controller its end aborts; outside one, what the
  // next full wake opens with its signal.
  #now: AbortController | Latch<AbortSignal>;
  readonly #running = new WaitGroup();

  constructor(power: PowerMonitor) {
    this.#power = power;
    this.#now =
      power.state.system === 'fullWake' ? new AbortController() : new Latch();
    power.on('change', this.#change);
    power.on('willSleep', this.#willSleep);
  }

  // Runs watch in each full wake, with a signal the end of that wake or signal
  // aborts, until it returns while its wake lasts. Once signal aborts, the
  // wait for a full wake or the watch stops, and it rejects with the signal's
  // reason.
  async keep<T>(
    watch: (wake: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    for (;;) {
      const now = this.#now;
      const wake =
        now instanceof AbortController
          ? now.signal
          : await untilAborted(now.wait(), signal);
      signal.throwIfAborted();
      // The wake can end between its start and this turn.
      if (wake.aborted) continue;
      using _watching = this.#running.add();
      const ended = AbortSignal.any([wake, signal]);
      const value = await watch(ended);
      signal.throwIfAborted();
      if (!ended.aborted) return value;
    }
  }

  readonly #change = ({ current }: PowerStateChange) => {
    const now = this.#now;
    if (current.system !== 'fullWake')
      this.#end(new Error(`The Mac left its full wake for ${current.system}`));
    else if (!(now instanceof AbortController)) {
      const wake = new AbortController();
      this.#now = wake;
      now.open(wake.signal);
    }
  };

  readonly #willSleep = (sleep: WillSleepEvent) => {
    this.#end(new Error('The Mac sleeps'));
    sleep.waitUntil(this.#running.wait({ signal: undefined }));
  };

  #end(reason: Error): void {
    const now = this.#now;
    if (!(now instanceof AbortController)) return;
    this.#now = new Latch();
    now.abort(reason);
  }

  [Symbol.dispose](): void {
    this.#power.off('change', this.#change);
    this.#power.off('willSleep', this.#willSleep);
    this.#end(new Error('The watch ended'));
  }
}
