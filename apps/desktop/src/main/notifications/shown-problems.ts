import { readFileSync } from 'node:fs';

import { Lock } from '@zukhruf/async';
import { atomicWrite, isErrno } from '@zukhruf/fs';
import log from 'electron-log/node';
import { z } from 'zod';

// The ids of the lasting problems that a notification has told the user of. In
// a file, because the feed lists a problem as long as it lasts, also when the
// app starts again, and only the app knows what it has shown.
export class ShownProblems {
  readonly #file: string;
  readonly #writes = new Lock();
  #ids: ReadonlySet<string>;

  constructor(file: string) {
    this.#file = file;
    this.#ids = read(file);
  }

  get ids(): ReadonlySet<string> {
    return this.#ids;
  }

  add(id: string): void {
    this.#ids = this.#ids.union(new Set([id]));
    void this.#save();
  }

  // So a problem that comes back, as after a snooze, is told again.
  forget(ids: ReadonlySet<string>): void {
    this.#ids = this.#ids.difference(ids);
    void this.#save();
  }

  // One write after the other, each of the newest ids, so an older write never
  // replaces a newer one.
  async #save(): Promise<void> {
    try {
      await this.#writes.run(
        () =>
          atomicWrite(this.#file, JSON.stringify([...this.#ids]), {
            clock: globalThis,
          }),
        { signal: undefined },
      );
    } catch (error) {
      // Nothing else reports it to the terminal, where the log is silent.
      console.error('The shown problems could not be saved:', error);
      log.error('The shown problems could not be saved:', error);
    }
  }
}

function read(file: string): ReadonlySet<string> {
  try {
    return new Set(
      z.array(z.string()).parse(JSON.parse(readFileSync(file, 'utf8'))),
    );
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return new Set();
    if (!(error instanceof SyntaxError || error instanceof z.ZodError))
      throw error;
    // Without the ids, a problem that still lasts is told once more. That is no
    // reason to stop the app.
    log.warn(`${file} is damaged, so the app starts without it:`, error);
    return new Set();
  }
}
