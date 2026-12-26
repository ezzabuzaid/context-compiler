import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  Calendars,
  Contacts,
  FullDiskAccess,
  Reminders,
  type Service,
} from '@zukhruf/tcc';

import type { Permission } from '@workspace/connector/connector';
import type { StatusLine } from '@workspace/imports';

import { SetupFact } from './setup-fact.ts';

type Grant = {
  readonly service: Service;
  // undefined: nothing on this Mac tells it.
  readonly granted: boolean | undefined;
};

// The permissions of macOS that connectors need, and which are granted to the
// program that macOS charges this process to: the terminal, or the app that
// started it. No read shows a prompt.
export class PermissionsFact extends SetupFact {
  async read(): Promise<StatusLine> {
    const grants = await readGrants();
    const needs = this.imports.connectors.flatMap(({ name, permissions }) =>
      permissions.map((permission) => ({ permission, name })),
    );
    return {
      type: 'permissions',
      permissions: [
        ...Map.groupBy(needs, ({ permission }) => permission),
      ].flatMap(([permission, needing]) => {
        const { service, granted } = grants[permission];
        if (granted === undefined) return [];
        return [
          {
            permission,
            granted,
            settings: service.url.href,
            connectors: needing.map(({ name }) => name),
          },
        ];
      }),
    };
  }
}

// The service of macOS behind each permission, and its grant. A copy of the
// pairs lives in pass-causes.ts of @workspace/imports, which finds the
// permission of the service that refused a read: change both.
async function readGrants(): Promise<Readonly<Record<Permission, Grant>>> {
  const disk = new FullDiskAccess();
  const contacts = new Contacts();
  const calendars = new Calendars();
  const reminders = new Reminders();
  const fullDiskAccess = await readsProtected(disk);
  return {
    'full-disk-access': { service: disk, granted: fullDiskAccess },
    contacts: {
      service: contacts,
      // Full Disk Access opens the store of Contacts too.
      granted: fullDiskAccess === true || contacts.status() === 'authorized',
    },
    calendars: {
      service: calendars,
      granted: calendars.status() === 'fullAccess',
    },
    reminders: {
      service: reminders,
      granted: reminders.status() === 'fullAccess',
    },
  };
}

// Whether this process has Full Disk Access, which macOS shows only by a read:
// it opens folders that this grant alone opens. The folder of an app's
// container is none of them, since macOS can ask the user when a program opens
// one. undefined: none of the folders is there, so nothing tells.
async function readsProtected(
  disk: FullDiskAccess,
): Promise<boolean | undefined> {
  const { readable, denied } = await disk.preflight(
    ['Messages', 'Mail', 'Safari'].map((folder) =>
      join(homedir(), 'Library', folder),
    ),
  );
  if (denied.length > 0) return false;
  return readable.length > 0 ? true : undefined;
}
