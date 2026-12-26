import postgres from 'postgres';

import {
  warehouse as declaration,
  grantReading,
  postgresSession,
} from '@eltjs/elt-postgresql';
import type { Warehouse } from '@workspace/imports';

// The warehouse as this host deploys it: its role applies the objects that
// elt-postgresql declares, and its agents read them.
export class HostWarehouse implements Warehouse {
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  // install-app runs this from the new version, as warehouse apply, once the
  // old watch and app ended and before it replaces the app. The sync history
  // and the checkpoints are progress, so a changed declaration keeps the rows.
  // Then agent_reader, the role agents read marts as, may read the warehouse as
  // of a position.
  async declare(): Promise<void> {
    await using sql = postgres(this.url, { max: 1, onnotice: () => {} });
    await declaration.apply(postgresSession(sql), { rows: 'keep' });
    await grantReading(postgresSession(sql), 'agent_reader');
  }
}
