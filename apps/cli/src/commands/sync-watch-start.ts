import { FullDiskAccess } from '@zukhruf/tcc';

import { Command, type Output } from './command.ts';

export class SyncWatchStartCommand extends Command {
  readonly name = 'start';
  readonly summary =
    'Keep every enabled connector current in the background, from each login on';

  protected configure(): void {}

  protected async run(): Promise<Output> {
    const watch = await this.imports.startWatch(this.signal);
    const { grantee, log } = watch;
    return {
      data: { grantee: grantee.path, log },
      text: () =>
        [
          'Watching in the background, from each login on.',
          // macOS charges the job's reads to the program it runs, not the terminal.
          `Connectors that need Full Disk Access fail until then. ${new FullDiskAccess().remedy(grantee)} sync watch restart starts it again.`,
          `Errors: ${log}`,
        ].join('\n'),
    };
  }
}
