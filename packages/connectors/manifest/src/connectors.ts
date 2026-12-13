import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Connector, ConnectorHost } from '@workspace/connector/connector';

import {
  type BuiltInConnector,
  ConnectorManifest,
} from './connector-manifest.ts';

// A connector that did not load, titled by its manifest, or by its folder
// when the manifest cannot be read.
export type BrokenConnector = {
  readonly title: string;
  readonly error: string;
};

// The connectors a host ships with, then those found in the user's folders:
// each subfolder whose package.json declares a connector. A connector that
// cannot be read or loaded is reported with its error, and the others still
// load.
export class Connectors {
  readonly #builtIns: readonly BuiltInConnector[];
  readonly #userRoots: readonly string[];

  constructor(
    builtIns: readonly BuiltInConnector[],
    userRoots: readonly string[],
  ) {
    this.#builtIns = builtIns;
    this.#userRoots = userRoots;
  }

  async load(
    host: ConnectorHost,
  ): Promise<{ connectors: Connector[]; broken: BrokenConnector[] }> {
    const connectors: Connector[] = [];
    const broken: BrokenConnector[] = [];
    const failed = (title: string, error: unknown) =>
      broken.push({
        title,
        error: Error.isError(error) ? error.message : String(error),
      });
    for (const { folder, read } of this.#candidates()) {
      let manifest: ConnectorManifest | undefined;
      try {
        manifest = await read();
      } catch (error) {
        failed(folder, error);
        continue;
      }
      if (manifest === undefined) continue;
      if (connectors.some(({ name }) => name === manifest.name)) {
        failed(manifest.title, `Another connector is named ${manifest.name}.`);
        continue;
      }
      try {
        connectors.push(await manifest.load(host));
      } catch (error) {
        failed(manifest.title, error);
      }
    }
    return { connectors, broken };
  }

  // The built-in connectors in their order, then what each user root holds,
  // root by root and by name within a root, for ConnectorManifest.read to
  // tell connector folders from the rest; a root that does not exist yet
  // holds none.
  *#candidates(): Generator<{
    folder: string;
    read: () => ConnectorManifest | undefined | Promise<ConnectorManifest>;
  }> {
    for (const builtIn of this.#builtIns)
      yield {
        folder: builtIn.folder,
        read: async () =>
          ConnectorManifest.from(builtIn, (await builtIn.manifest()).default),
      };
    for (const root of this.#userRoots)
      for (const name of entries(root)) {
        const folder = join(root, name);
        yield { folder, read: () => ConnectorManifest.read(folder) };
      }
  }
}

function entries(root: string): string[] {
  try {
    return readdirSync(root).sort();
  } catch (error) {
    if (Error.isError(error) && 'code' in error && error.code === 'ENOENT')
      return [];
    throw error;
  }
}
