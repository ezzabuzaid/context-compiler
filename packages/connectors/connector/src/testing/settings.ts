import { catalog } from '@eltjs/elt-sqlite';
import { Settings } from '@workspace/settings';

// Makes settings.sqlite under root as the CLI does at start (#6879), so a test
// can open a Settings on it.
export function installSettings(root: string): void {
  using database = Settings.open(root);
  Settings.declaration.apply(database, { rows: 'keep' });
  catalog.apply(database, { rows: 'keep' });
  Settings.publish(database, root);
}
