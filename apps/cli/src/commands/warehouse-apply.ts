import type { Imports, Warehouse } from '@workspace/imports';

import { Command, type Output } from './command.ts';

// warehouse apply: the release phase of a deploy. install-app runs it from the
// new version before anything of that version reads the warehouse, whether the
// background watch runs or not.
export class WarehouseApplyCommand extends Command {
  readonly name = 'apply';
  readonly summary =
    'Create or update the tables and views of the warehouse, as this version declares them';

  readonly #warehouse: Warehouse;

  constructor(imports: Imports, signal: AbortSignal, warehouse: Warehouse) {
    super(imports, signal);
    this.#warehouse = warehouse;
  }

  protected configure(): void {}

  protected async run(): Promise<Output> {
    await this.#warehouse.declare();
    return {
      data: { applied: true },
      text: () => 'The warehouse is as this version declares it.',
    };
  }
}
