import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { builtInConnectors } from './built-in-connectors.ts';

const packages = fileURLToPath(new URL('../../', import.meta.url));

test('the built-in connectors are the connector packages, each with the manifest of its folder and the entry it exports', async () => {
  const declared: string[] = [];
  for await (const path of glob('*/package.json', { cwd: packages })) {
    const manifest = JSON.parse(await readFile(join(packages, path), 'utf8'));
    if ('contextCompiler' in manifest)
      declared.push(join(packages, dirname(path)));
  }

  assert.deepEqual(
    builtInConnectors.map(({ folder }) => folder).sort(),
    declared.sort(),
  );
  for (const { manifest, load, folder } of builtInConnectors) {
    const own = JSON.parse(
      await readFile(join(folder, 'package.json'), 'utf8'),
    );
    assert.deepEqual((await manifest()).default, own);
    assert.equal(
      (await load()).default,
      (await import(pathToFileURL(join(folder, own.exports['.'])).href))
        .default,
    );
  }
});
