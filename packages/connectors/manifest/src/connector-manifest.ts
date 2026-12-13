import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { z } from 'zod';

import {
  Connector,
  type ConnectorHost,
  type ConnectorIdentity,
} from '@workspace/connector/connector';

const entry = z.string().startsWith('./');

// A connector package's package.json: an ES module package whose exports
// names the entry point, relative to the folder, and whose contextCompiler
// field holds the connector's name and title. npm's other fields are its own.
// The exports is the entry alone, as a user connector's folder holds it, or
// the entry beside the package.json, which a built-in connector exports so
// that its manifest imports by package name.
const manifestSchema = z.object({
  type: z.literal('module'),
  exports: z.union([
    entry,
    z
      .strictObject({
        '.': entry,
        './package.json': z.literal('./package.json'),
      })
      .transform((exports) => exports['.']),
  ]),
  contextCompiler: z.strictObject({
    name: z.string().regex(/^[a-z][a-z0-9-]*$/),
    title: z.string().min(1),
  }),
});

// A connector shipped with the host: functions that import its package.json
// as JSON and its entry, both by package name, and its package folder.
export type BuiltInConnector = {
  readonly manifest: () => Promise<{ default: unknown }>;
  readonly load: () => Promise<{ default: unknown }>;
  readonly folder: string;
};

type ConnectorClass = new (
  host: ConnectorHost,
  identity: ConnectorIdentity,
) => Connector;

// What a connector package says it is, read without running its code.
export class ConnectorManifest {
  readonly name: string;
  readonly title: string;
  readonly folder: string;
  readonly #entry: string;
  readonly #import: (entry: string) => Promise<{ default?: unknown }>;

  private constructor(
    folder: string,
    manifest: z.infer<typeof manifestSchema>,
    load: (entry: string) => Promise<{ default?: unknown }>,
  ) {
    this.name = manifest.contextCompiler.name;
    this.title = manifest.contextCompiler.title;
    this.folder = folder;
    this.#entry = join(folder, manifest.exports);
    this.#import = load;
  }

  // The folder's manifest; undefined when the folder holds no package.json
  // that declares a connector. Node keeps a module it loaded, so the entry's
  // URL carries its modification time: an edited entry loads again. Files it
  // imports load once.
  static read(folder: string): ConnectorManifest | undefined {
    let text: string;
    try {
      text = readFileSync(join(folder, 'package.json'), 'utf8');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
    return ConnectorManifest.parse(folder, text, (path) => {
      const url = pathToFileURL(path);
      url.searchParams.set('modified', String(statSync(path).mtimeMs));
      return import(url.href);
    });
  }

  // The manifest in the text of a folder's package.json, whose entry load
  // imports; undefined when it declares no connector.
  static parse(
    folder: string,
    text: string,
    load: (entry: string) => Promise<{ default?: unknown }>,
  ): ConnectorManifest | undefined {
    const json = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
    if (!('contextCompiler' in json)) return undefined;
    return new ConnectorManifest(folder, manifestSchema.parse(json), load);
  }

  // A built-in connector's manifest. Its entry is imported by package name,
  // which a bundled host resolves without a file.
  static from({ load, folder }: BuiltInConnector, manifest: unknown) {
    return new ConnectorManifest(folder, manifestSchema.parse(manifest), load);
  }

  // Runs the entry point and creates its connector for the host, named and
  // titled by this manifest.
  async load(host: ConnectorHost): Promise<Connector> {
    const { default: Exported } = await this.#import(this.#entry);
    if (!isConnectorClass(Exported))
      throw new TypeError(
        `${this.#entry} does not export a Connector class by default.`,
      );
    return new Exported(host, {
      name: this.name,
      title: this.title,
      folder: this.folder,
    });
  }
}

function isConnectorClass(value: unknown): value is ConnectorClass {
  return typeof value === 'function' && value.prototype instanceof Connector;
}

function isMissing(error: unknown): boolean {
  return Error.isError(error) && 'code' in error && error.code === 'ENOENT';
}
