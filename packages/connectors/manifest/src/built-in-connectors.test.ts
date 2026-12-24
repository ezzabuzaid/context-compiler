import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { z } from 'zod';

import { builtInConnectors } from './built-in-connectors.ts';

const packages = fileURLToPath(new URL('../../', import.meta.url));

const packageSchema = z.looseObject({
  exports: z.looseObject({ '.': z.string() }),
});

test('the built-in connectors are the connector packages, each with the manifest of its folder and the entry it exports', async () => {
  const declared: string[] = [];
  for await (const path of glob('*/package.json', { cwd: packages })) {
    const manifest = z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(await readFile(join(packages, path), 'utf8')));
    if ('contextCompiler' in manifest)
      declared.push(join(packages, dirname(path)));
  }

  assert.deepEqual(
    builtInConnectors.map(({ folder }) => folder).sort(),
    declared.sort(),
  );
  assert.deepEqual(
    await Promise.all(
      builtInConnectors.map(async ({ manifest, load }) => ({
        manifest: (await manifest()).default,
        entry: await load(),
      })),
    ),
    await Promise.all(
      builtInConnectors.map(async ({ folder }) => {
        const manifest = packageSchema.parse(
          JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')),
        );
        const entry: unknown = await import(
          pathToFileURL(join(folder, manifest.exports['.'])).href
        );
        return { manifest, entry };
      }),
    ),
  );
});
