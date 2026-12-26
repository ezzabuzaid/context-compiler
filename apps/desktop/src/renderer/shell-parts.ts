import { lazy } from 'react';

const sidebar = import('./routes/sidebar/app-sidebar.tsx');
const backgroundSync = import('./routes/background/background-sync-switch.tsx');
const sync = import('./routes/sync/sync-all.tsx');
const syncStatus = import('./routes/sync/sync-all-status.tsx');
const warehouse = import('./routes/failures/warehouse-unreachable-alert.tsx');
const feed = import('./routes/failures/feed-ended-alert.tsx');

// The parts of the shell that belong to an area. Each is a chunk of its own, so
// a file that does not load takes down its part and no page.
export const AppSidebar = lazy(async () => ({
  default: (await sidebar).AppSidebar,
}));
export const BackgroundSyncSwitch = lazy(async () => ({
  default: (await backgroundSync).BackgroundSyncSwitch,
}));
export const SyncAll = lazy(async () => ({ default: (await sync).SyncAll }));
export const SyncAllStatus = lazy(async () => ({
  default: (await syncStatus).SyncAllStatus,
}));
export const WarehouseUnreachableAlert = lazy(async () => ({
  default: (await warehouse).WarehouseUnreachableAlert,
}));
export const FeedEndedAlert = lazy(async () => ({
  default: (await feed).FeedEndedAlert,
}));

// The router waits for them before its first render, or React shows a part up
// to 300 ms after the page. A part that failed shows its own failure.
export async function shellPartsLoaded(): Promise<null> {
  await Promise.allSettled([
    sidebar,
    backgroundSync,
    sync,
    syncStatus,
    warehouse,
    feed,
  ]);
  return null;
}
