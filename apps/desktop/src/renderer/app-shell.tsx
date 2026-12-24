import { SidebarInset, SidebarProvider } from '@zukhruf/shadcn';
import { useEffect } from 'react';
import { Outlet, useMatch, useNavigate } from 'react-router';

import { BackgroundSyncProvider } from './components/background-sync-provider.tsx';
import { ShellPart } from './shell-part.tsx';
import {
  AppSidebar,
  BackgroundSyncSwitch,
  FeedEndedAlert,
  SyncAll,
  WarehouseUnreachableAlert,
} from './shell-parts.ts';

export function AppShell() {
  useOpenedPlace();
  return (
    <BackgroundSyncProvider>
      <SidebarProvider className="h-dvh">
        <ShellPart>
          <AppSidebar />
        </ShellPart>
        <SidebarInset className="min-w-0 overflow-y-auto">
          <header className="flex items-center gap-4 border-b px-6 py-3">
            <PageTitle />
            <ShellPart>
              <BackgroundSyncSwitch />
            </ShellPart>
            <ShellPart>
              <SyncAll />
            </ShellPart>
          </header>
          <div className="px-6 pt-6 empty:hidden">
            <ShellPart>
              <WarehouseUnreachableAlert />
            </ShellPart>
            <ShellPart>
              <FeedEndedAlert />
            </ShellPart>
          </div>
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </BackgroundSyncProvider>
  );
}

// Goes where the tray or a notification asks.
function useOpenedPlace(): void {
  const navigate = useNavigate();
  useEffect(
    () =>
      window.desktop.onOpen((place) => {
        void navigate(
          place.kind === 'connector'
            ? `/connectors/${place.connector}`
            : place.kind === 'setup'
              ? '/setup'
              : '/',
        );
      }),
    [navigate],
  );
}

function PageTitle() {
  const overview = useMatch('/');
  const setup = useMatch('/setup');
  return (
    <h1 className="me-auto font-semibold">
      {overview ? 'Overview' : setup ? 'Setup' : 'Connectors'}
    </h1>
  );
}
