import { relative, sep } from 'node:path';

import type { WallClock } from '@zukhruf/async';
import { SqliteElection } from '@zukhruf/election';

import type { Settings } from '@workspace/settings';

// Who owns an import: the process holding its claim, a sync for one pass, a
// sync watch until it stops, or what clears it. The claim sits at the store's
// root, beside the settings, so the removal of an import's folder never deletes
// a claim a waiting watch holds open.
export function owners(
  settings: Settings,
  directory: string,
  clock: WallClock,
): SqliteElection {
  const name = relative(settings.root, directory).replaceAll(sep, '.');
  return new SqliteElection({
    directory: settings.root,
    claimFile: `${name}.owner.lock`,
    epochFile: `${name}.owner.epoch`,
    clock,
  });
}
