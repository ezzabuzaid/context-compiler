import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { z } from 'zod';

import {
  Connector,
  type ConnectorGroup,
  type ConnectorHost,
  type ConnectorIdentity,
} from '@workspace/connector/connector';

const entry = z.string().startsWith('./');

const identitySchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  title: z.string().min(1),
  excludes: z.array(z.string().min(1)).optional(),
  permissions: z
    .array(z.enum(['full-disk-access', 'contacts', 'calendars', 'reminders']))
    .optional(),
  voiceNotes: z.boolean().optional(),
});

// A connector package's package.json: an ES module package whose exports
// names the entry point, relative to the folder, and whose contextCompiler
// field holds the connector's name and title and, when it has any, what it
// leaves out, the permissions it needs and that it has voice notes. npm's
// other fields are its own.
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
  contextCompiler: identitySchema,
});

// A built-in connector's manifest also says what the connector reads. A
// user's connector is in the group own because of where it was found, so its
// manifest names no group.
const builtInManifestSchema = manifestSchema.extend({
  contextCompiler: identitySchema.extend({
    group: z.enum(['apple', 'macos', 'apps', 'web']),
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
  readonly #identity: ConnectorIdentity;
  readonly #entry: string;
  readonly #import: (entry: string) => Promise<{ default?: unknown }>;

  private constructor(
    folder: string,
    manifest: z.infer<typeof manifestSchema>,
    group: ConnectorGroup,
    load: (entry: string) => Promise<{ default?: unknown }>,
  ) {
    this.name = manifest.contextCompiler.name;
    this.title = manifest.contextCompiler.title;
    this.#identity = { ...manifest.contextCompiler, group, folder };
    this.#entry = join(folder, manifest.exports);
    this.#import = load;
  }

  // The manifest in the text of a user folder's package.json, whose entry load
  // imports; undefined when it declares no connector.
  static parse(
    folder: string,
    text: string,
    load: (entry: string) => Promise<{ default?: unknown }>,
  ): ConnectorManifest | undefined {
    const json = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
    if (!('contextCompiler' in json)) return undefined;
    return new ConnectorManifest(
      folder,
      manifestSchema.parse(json),
      'own',
      load,
    );
  }

  // A built-in connector's manifest. Its entry is imported by package name,
  // which a bundled host resolves without a file.
  static from({ load, folder }: BuiltInConnector, manifest: unknown) {
    const declared = builtInManifestSchema.parse(manifest);
    return new ConnectorManifest(
      folder,
      declared,
      declared.contextCompiler.group,
      load,
    );
  }

  // Runs the entry point and creates its connector for the host, as this
  // manifest declares it.
  async load(host: ConnectorHost): Promise<Connector> {
    const { default: Exported } = await this.#import(this.#entry);
    if (!isConnectorClass(Exported))
      throw new TypeError(
        `${this.#entry} does not export a Connector class by default.`,
      );
    return new Exported(host, this.#identity);
  }
}

// The folder's manifest; undefined when the folder holds no package.json
// that declares a connector. Node keeps a module it loaded, so the entry's
// URL carries its modification time: an edited entry loads again. Files it
// imports load once.
export function readManifest(folder: string): ConnectorManifest | undefined {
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

function isConnectorClass(value: unknown): value is ConnectorClass {
  return typeof value === 'function' && value.prototype instanceof Connector;
}

function isMissing(error: unknown): boolean {
  return Error.isError(error) && 'code' in error && error.code === 'ENOENT';
}
