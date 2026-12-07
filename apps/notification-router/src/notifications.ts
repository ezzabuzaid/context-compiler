import postgres from 'postgres';

import { warehouse } from './places.ts';

export interface Notification {
  uuid: string;
  bundleId: string;
  deliveredAt: string;
  title: string;
  subtitle: string;
  body: string;
}

export const pingTitle = 'Notification router';

// A code expires in minutes, and a reply is read soon after it arrives.
const window = 15 * 60_000;

// cmux posts the agents' own "Claude question" notifications; the rest are macOS chores.
const noise = new Set([
  'com.cmuxterm.app',
  'com.apple.BTMNotificationAgent',
  'com.apple.wifi.usernotifications.autohotspot',
  'com.apple.controlcenter.notifications.low-battery',
  'com.apple.SoftwareUpdateNotification',
]);

/** The notifications of the last minutes, read from the Notification Center import. */
export async function recentNotifications(now: Date): Promise<Notification[]> {
  await using sql = postgres(warehouse, { max: 1, onnotice: () => {} });
  const rows = await sql<
    {
      uuid: string;
      bundleId: string | null;
      deliveredAt: Date;
      title: string | null;
      subtitle: string | null;
      body: string | null;
    }[]
  >`
    SELECT uuid, "bundleId", "deliveredAt", title, subtitle, body
    FROM marts.notification_center_notifications
    WHERE "deliveredAt" >= ${new Date(now.getTime() - window)}
      AND "deliveredAt" <= ${now}
    ORDER BY "deliveredAt"`;
  // The upper bound: Calendar stores alerts with future delivery dates (elt #5328).
  return rows
    .map((row) => ({
      uuid: row.uuid,
      bundleId: row.bundleId ?? '',
      deliveredAt: row.deliveredAt.toISOString(),
      title: row.title ?? '',
      subtitle: row.subtitle ?? '',
      body: row.body ?? '',
    }))
    .filter(
      (notification) =>
        !noise.has(notification.bundleId) &&
        !notification.bundleId.toLowerCase().startsWith('_system_center_') &&
        notification.title !== pingTitle,
    );
}

export interface StreamHealth {
  status: string;
  error: string;
}

/**
 * The last load of the import's notifications stream. The router sees nothing
 * new while it fails, as when macOS lost its Notification Center store after the
 * disk filled up (2026-11-24); a failure of another stream does not blind it.
 */
export async function notificationsStreamHealth(): Promise<
  StreamHealth | undefined
> {
  await using sql = postgres(warehouse, { max: 1, onnotice: () => {} });
  const [row] = await sql<{ status: string; error: string | null }[]>`
    SELECT stream.status, attempt.error
    FROM marts.stream_status AS stream
    LEFT JOIN marts.sync_attempts AS attempt
      ON attempt.attempt_id = stream.latest_attempt_id
    WHERE split_part(stream.connector, ':', 1) = 'notification-center'
      AND stream.stream = 'notifications'
    ORDER BY stream.started_at DESC
    LIMIT 1`;
  return row === undefined
    ? undefined
    : { status: row.status, error: row.error ?? '' };
}
