import { EventEmitter } from 'node:events';

import { Latch, untilAborted } from '@zukhruf/async';

import type { Connector } from '@workspace/connector/connector';

import { inWords } from './in-words.ts';
import type { Narrowable } from './lines/narrowing.ts';

// What each loaded connector can be narrowed by. Whether one stores files takes
// a discovery of its streams. A shipped connector reads nothing for that; a
// user's own can take long, or never end, so no status waits for it: until it
// told, the connector counts as one that stores no files, which offers no choice
// that could be wrong. corrected: the connector of that name does store files,
// and was given as one that does not.
export class Narrowables
  extends EventEmitter<{ corrected: [string] }>
  implements Disposable
{
  // Whether each connector that told it stores files.
  readonly #files = new WeakMap<Connector, boolean>();
  // Each opens once its connector told it, or could not.
  readonly #discoveries = new WeakMap<Connector, Latch>();
  readonly #guessed = new WeakSet<Connector>();
  readonly #ended = new AbortController();

  // Starts the discovery of each connector that has none yet, and waits for
  // those of the shipped ones.
  async discover(
    connectors: readonly Connector[],
    signal: AbortSignal,
  ): Promise<void> {
    for (const connector of connectors) {
      if (this.#discoveries.has(connector)) continue;
      const discovery = new Latch();
      this.#discoveries.set(connector, discovery);
      void this.#discover(connector, discovery);
    }
    const shipped = connectors
      .filter(({ group }) => group !== 'own')
      .map((connector) => this.#discoveries.get(connector))
      .filter((discovery) => discovery !== undefined);
    await untilAborted(
      Promise.all(shipped.map((discovery) => discovery.wait())),
      signal,
    );
  }

  // A connector that is not loaded, undefined here, has nothing to narrow by.
  of(connector: Connector | undefined): Narrowable {
    if (connector === undefined)
      return { lists: [], datedBy: null, storesFiles: false };
    const files = this.#files.get(connector);
    if (files === undefined) this.#guessed.add(connector);
    return {
      lists: connector.lists,
      datedBy: connector.datedBy,
      storesFiles: files === true,
    };
  }

  // One that cannot name its streams, as a user's own can fail to, is a warning,
  // so every other connector still has its status.
  async #discover(connector: Connector, discovery: Latch): Promise<void> {
    const { signal } = this.#ended;
    try {
      const files = await connector.storesFiles(signal);
      this.#files.set(connector, files);
      if (files && this.#guessed.has(connector))
        this.emit('corrected', connector.name);
    } catch (error) {
      if (signal.aborted) return;
      this.#files.set(connector, false);
      process.emitWarning('Whether a connector stores files is not known', {
        type: 'ConnectorStreamsWarning',
        code: 'CONTEXT_COMPILER_CONNECTOR_STREAMS',
        detail: `${connector.name}: ${inWords(error)}`,
      });
    }
    discovery.open();
  }

  // Stops the discoveries that still run, so they do not keep the process
  // alive.
  [Symbol.dispose](): void {
    this.#ended.abort();
  }
}
