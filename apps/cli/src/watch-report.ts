import { log } from '@clack/prompts';

import type { Connector } from '@workspace/connector/connector';
import type { WatchObserver } from '@workspace/imports';

import { SyncReport } from './sync-report.ts';

// Shows a watch as a sync report shows a sync, with the spinner saying it
// watches between passes, and a line for each import it waits to own while
// another process does, for each whose watch stopped on its own, and for each
// time no connector is enabled to watch. Without a terminal, a JSON line for
// each.
export class WatchReport extends SyncReport implements WatchObserver {
  protected override readonly idle = 'Watching for changes';
  protected override readonly spinsWhenIdle = true;
  protected override readonly interruption = 'Stopped watching';

  waiting({ name, title }: Connector): void {
    this.line({ connector: name, status: 'waiting' }, () =>
      log.info(`${title.padEnd(10)} another sync owns it · waiting to watch…`),
    );
  }

  stopped({ name, title }: Connector): void {
    this.line({ connector: name, status: 'stopped' }, () =>
      log.info(`${title.padEnd(10)} stopped watching`),
    );
  }

  unselected(): void {
    this.line({ status: 'unselected' }, () =>
      log.info('No connector is enabled · waiting for one…'),
    );
  }

  protected override closing(): string {
    return 'Stopped watching.';
  }
}
