import { homedir } from 'node:os';
import { join } from 'node:path';

// Where the user's own connectors live, one folder each, beside the
// built-in ones: an agent adds a connector here without a release.
export const userConnectors = join(
  homedir(),
  'Library/Application Support/Context Compiler/Connectors',
);

// Where the lock of each approved user connector is, as <folder name>.json.
export const userConnectorLocks = join(
  homedir(),
  'Library/Application Support/Context Compiler/Connector Locks',
);
