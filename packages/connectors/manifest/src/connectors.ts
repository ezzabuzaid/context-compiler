import type { Connector, ConnectorHost } from '@workspace/connector/connector';

import {
  type BuiltInConnector,
  ConnectorManifest,
} from './connector-manifest.ts';
import type { UserFolders } from './user-folders.ts';

// A connector that did not load, titled by its manifest, or by its folder
// when the manifest cannot be read.
export type BrokenConnector = {
  readonly title: string;
  readonly error: string;
};

// The connectors a host ships with, then those found in the user's folders:
// each subfolder whose package.json declares a connector. A connector that
// cannot be read or loaded, or that gives a view of a connector before it, is
// reported with its error, and the others still load. So one of the host always
// wins over one of the user.
export class Connectors {
  readonly #builtIns: readonly BuiltInConnector[];
  readonly #user: UserFolders;

  constructor(builtIns: readonly BuiltInConnector[], user: UserFolders) {
    this.#builtIns = builtIns;
    this.#user = user;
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
        const connector = await manifest.load(host);
        await connector.refuseSharedViews(connectors);
        connectors.push(connector);
      } catch (error) {
        failed(manifest.title, error);
      }
    }
    return { connectors, broken };
  }

  // The built-in connectors in their order, then the user's folders.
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
    for (const folder of this.#user.folders())
      yield { folder, read: () => this.#user.read(folder) };
  }
}
