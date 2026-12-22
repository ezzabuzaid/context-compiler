import { writeSync } from 'node:fs';
import { inspect } from 'node:util';

// A main process that fails to start shows nothing: no window, and a test or
// launchd sees only a timeout. The stack goes to stderr at once, and the
// process exits 1, not 0.
function fail(error: unknown): never {
  writeSync(2, `${inspect(error, { depth: Infinity })}\n`);
  process.exit(1);
}

try {
  const { run } = await import('./app.ts');
  run().catch(fail);
} catch (error) {
  fail(error);
}
