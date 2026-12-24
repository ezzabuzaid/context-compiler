import type { Permission } from '@workspace/connector/connector';
import type { NotifyLimit } from '@workspace/settings';

// A problem that has lasted longer than the limit and is not snoozed.
type LastingProblem =
  | {
      readonly kind: 'connector';
      readonly connector: string;
      readonly since: string;
    }
  | {
      readonly kind: 'permission';
      readonly permission: Permission;
      readonly since: string;
    };

export type Alerts = {
  readonly notifyAfter: NotifyLimit;
  readonly lasting: readonly LastingProblem[];
};
