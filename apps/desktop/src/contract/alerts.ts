import type { Permission } from './connectors.ts';
import type { Instant } from './instant.ts';

export type NotifyLimit = '1h' | '6h' | '1d' | 'never';

// A problem that has lasted longer than the limit and is not snoozed.
export type LastingProblem =
  | {
      readonly kind: 'connector';
      readonly connector: string;
      readonly since: Instant;
    }
  | {
      readonly kind: 'permission';
      readonly permission: Permission;
      readonly since: Instant;
    };

export type Alerts = {
  readonly notifyAfter: NotifyLimit;
  readonly lasting: readonly LastingProblem[];
};
