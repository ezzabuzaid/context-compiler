import { SetupFact } from './setup-fact.ts';

// The permissions of macOS that connectors need, and which are granted. It
// says nothing yet, since no manifest declares the permissions it needs.
export class PermissionsFact extends SetupFact {
  async read(): Promise<null> {
    return null;
  }
}
