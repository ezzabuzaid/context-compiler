import { type ConnectorManifest, readManifest } from './connector-manifest.ts';
import { UserFolders } from './user-folders.ts';

// The user's connectors as a checkout loads them: node runs any script it is
// given, so a folder needs no approval to run there.
export class OpenFolders extends UserFolders {
  read(folder: string): ConnectorManifest | undefined {
    return readManifest(folder);
  }
}
