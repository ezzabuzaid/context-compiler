import { homedir } from 'node:os';
import { join } from 'node:path';

// Where Context Compiler keeps its files in this home folder, as its CLI
// does. ipay keeps its own files in a folder in it.
export const contextCompiler = join(
  homedir(),
  'Library/Application Support/Context Compiler',
);

// The connectors whose imports ipay reads: Mail for receipts and invoices,
// Messages for the bank's texts.
export type ImportConnector = 'mail' | 'messages';

// The user has not set up a connector that ipay reads, or Context Compiler has
// not imported it yet; only the user can fix it, in Context Compiler.
export class ImportUnavailableError extends Error {
  constructor(connector: ImportConnector) {
    super(
      `Context Compiler has no ${connector} import: set up ${connector} in Context Compiler and sync it`,
    );
    this.name = 'ImportUnavailableError';
  }
}
