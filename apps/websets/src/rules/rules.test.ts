import assert from 'node:assert/strict';
import test from 'node:test';

import { Evaluation } from './evaluation.ts';

test('the fingerprint of an evaluation is its identity, which names the model, the prompt, the schema and the settings that judge every page', async () => {
  const rule = new Evaluation();

  assert.equal(await rule.fingerprint(), await rule.identity());
});
