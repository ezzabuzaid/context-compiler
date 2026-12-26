import type { Permission } from './connectors.ts';

// As System Settings writes them.
export const permissionNames: Readonly<Record<Permission, string>> = {
  'full-disk-access': 'Full Disk Access',
  contacts: 'Contacts',
  calendars: 'Calendars',
  reminders: 'Reminders',
};

// For a sentence that says it is off: Contacts is a connector too, so "Contacts
// is off" would say that the connector is off.
export function accessName(permission: Permission): string {
  const name = permissionNames[permission];
  return permission === 'full-disk-access' ? name : `${name} access`;
}
