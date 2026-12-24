import type { Fact, Imports, StatusLine } from '@workspace/imports';
import type { Hint } from '@workspace/settings';

// A part of what connectors need set up on this Mac, with the connectors that
// it is for.
export abstract class SetupFact implements Fact {
  readonly hints: readonly Hint['kind'][] = ['setup'];
  protected readonly imports: Imports;

  constructor(imports: Imports) {
    this.imports = imports;
  }

  abstract read(signal: AbortSignal): Promise<StatusLine | null>;
}
