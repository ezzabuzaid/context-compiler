import { Settings, openSettingsDatabase } from '@workspace/settings';

// Makes settings.sqlite under root as the CLI does at start (#6879), so a test
// can open a Settings on it.
export function installSettings(root: string): void {
  using database = openSettingsDatabase(root);
  Settings.declaration.apply(database, { rows: 'keep' });
}
