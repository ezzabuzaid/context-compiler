import { Spinner } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { accessName } from '../../../contract/permission-names.ts';
import type { PermissionStatus } from '../../../contract/setup.ts';
import {
  useFirstRun,
  useImports,
  useNeeds,
  usePermissions,
} from '../../feed-store.ts';

export function PermissionsState() {
  const permissions = usePermissions();
  const imports = useImports();
  if (permissions.kind === 'ended') return null;
  if (permissions.kind === 'reading') return <Spinner />;
  const missing = permissions.all.filter(({ granted }) => !granted);
  if (missing.length === 0)
    return (
      <StatusIndicator status="success">
        All {permissions.all.length} granted
      </StatusIndicator>
    );
  // Only the connectors tell whether anything waits for a missing one.
  if (imports.kind === 'reading') return <Spinner />;
  return <WhatIsOff missing={missing} />;
}

// A permission that only connectors that are off need waits for nobody, so the
// words are about those that a connector that is on needs, while there are any.
function WhatIsOff({
  missing,
}: {
  readonly missing: readonly PermissionStatus[];
}) {
  const firstRun = useFirstRun();
  const needed = useNeeds().filter((need) => need.kind === 'permission');
  const named =
    needed.length > 0 ? needed.map(({ permission }) => permission) : missing;
  // No connector is on at the first launch, so there it is about all of them.
  const blocked = firstRun
    ? missing.find(isFullDiskAccess)?.connectors.length
    : needed.find(({ permission }) => isFullDiskAccess(permission))?.stopped;
  const names = named.map(({ permission }) => accessName(permission));
  return (
    <StatusIndicator
      status={needed.length > 0 || firstRun ? 'warning' : 'neutral'}
    >
      {blocked === undefined
        ? `${new Intl.ListFormat('en').format(names)} ${names.length === 1 ? 'is' : 'are'} off`
        : // Full Disk Access stops most connectors, so its loss is said alone.
          `${accessName('full-disk-access')} is off, so ${String(blocked)} ${blocked === 1 ? 'connector' : 'connectors'} cannot sync`}
    </StatusIndicator>
  );
}

function isFullDiskAccess({ permission }: PermissionStatus): boolean {
  return permission === 'full-disk-access';
}
