import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import type { Permission } from '../../../contract/connectors.ts';
import { accessName } from '../../../contract/permission-names.ts';
import { OpenPermissionSettingsButton } from '../../components/open-permission-settings-button.tsx';
import { usePermissions } from '../../feed-store.ts';
import { SyncButton } from '../sync/sync-button.tsx';
import { BannerAction } from './banner-action.tsx';

export function NoAccessBanner({
  permission,
}: {
  readonly permission: Permission;
}) {
  const permissions = usePermissions();
  // Granted since the pass that failed without it. The connector stays failed
  // until its next pass ends.
  const granted =
    permissions.kind === 'read' &&
    permissions.all.some(
      (status) => status.permission === permission && status.granted,
    );
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>
        {accessName(permission)} {granted ? 'was' : 'is'} off for Context
        Compiler.
      </AlertTitle>
      <AlertDescription>
        <BannerAction>
          {granted ? (
            <SyncButton>Try Again</SyncButton>
          ) : (
            <OpenPermissionSettingsButton permission={permission} />
          )}
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
