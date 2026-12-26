import { z } from 'zod';

import { permissions } from '@workspace/connector/connector';
import type { Problem, Settings } from '@workspace/settings';

import type { Alerts } from '../lines/alerts.ts';
import type { Fact } from './fact.ts';

const permission = z.enum(permissions);

// The notify limit and the alerts raised by it, as the watch saw the problems
// last: while no watch runs, a problem that ended keeps its alert, and a new one
// gets none.
export function alertsFact({ alerts }: Settings): Fact {
  return {
    hints: ['alerts'],
    read: async () => ({
      type: 'alerts',
      alerts: {
        notifyAfter: alerts.limit(),
        lasting: alerts.raised().map(lasting),
      },
    }),
  };
}

function lasting({
  kind,
  name,
  since,
}: Problem & { readonly since: string }): Alerts['lasting'][number] {
  return kind === 'connector'
    ? { kind, connector: name, since }
    : { kind, permission: permission.parse(name), since };
}
