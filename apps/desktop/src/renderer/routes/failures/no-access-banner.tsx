import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import type { Permission } from '../../../contract/connectors.ts';
import { permissionNames } from '../../../contract/permission-names.ts';
import { OpenPermissionSettingsButton } from '../../components/open-permission-settings-button.tsx';

export function NoAccessBanner({
  permission,
}: {
  readonly permission: Permission;
}) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>
        {permissionNames[permission]} is off for Context Compiler.
      </AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <OpenPermissionSettingsButton permission={permission} />
        </div>
      </AlertDescription>
    </Alert>
  );
}
