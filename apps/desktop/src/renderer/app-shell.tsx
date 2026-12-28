import {
  Separator,
  Sidebar,
  SidebarInset,
  SidebarProvider,
} from '@zukhruf/shadcn';
import { useEffect } from 'react';
import { Outlet, useMatch, useNavigate } from 'react-router';

import { BackgroundSyncProvider } from './components/background-sync-provider.tsx';
import { ConnectorSwitchProvider } from './routes/connector-switch/connector-switch-provider.tsx';
import { SyncAllProvider } from './routes/sync/sync-all-provider.tsx';
import { ShellPart } from './shell-part.tsx';
import {
  AppSidebar,
  BackgroundSyncSwitch,
  FeedEndedAlert,
  SyncAll,
  SyncAllStatus,
  WarehouseUnreachableAlert,
} from './shell-parts.ts';

export function AppShell() {
  useOpenedPlace();
  return (
    <BackgroundSyncProvider>
      <ConnectorSwitchProvider>
        <SidebarProvider className="h-dvh">
          <Sidebar collapsible="none">
            {/* macOS draws the window's buttons over this strip. */}
            <div className="app-region-drag h-13 shrink-0" />
            <ShellPart>
              <AppSidebar />
            </ShellPart>
          </Sidebar>
          <Separator orientation="vertical" />
          <SidebarInset className="min-w-0 overflow-hidden">
            <SyncAllProvider>
              <header className="@container app-region-drag shrink-0 border-b">
                {/* In a narrow window an alert goes below the controls: beside
                    them it would be a tall column of single words. A drag region
                    takes the clicks of what is in it, so only the title is one. */}
                <div className="flex items-center gap-4 px-6 py-3 *:not-[h1]:app-region-no-drag @max-3xl:flex-wrap @max-3xl:*:has-[[role=alert]]:order-last @max-3xl:*:has-[[role=alert]]:basis-full">
                  <PageTitle />
                  <ShellPart>
                    <SyncAllStatus />
                  </ShellPart>
                  <ShellPart>
                    <BackgroundSyncSwitch />
                  </ShellPart>
                  <ShellPart>
                    <SyncAll />
                  </ShellPart>
                </div>
              </header>
            </SyncAllProvider>
            <ShellPart>
              <WarehouseUnreachableAlert />
            </ShellPart>
            <ShellPart>
              <FeedEndedAlert />
            </ShellPart>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Outlet />
            </div>
          </SidebarInset>
        </SidebarProvider>
      </ConnectorSwitchProvider>
    </BackgroundSyncProvider>
  );
}

// Goes where the tray or a notification asks.
function useOpenedPlace(): void {
  const navigate = useNavigate();
  useEffect(
    () =>
      window.desktop.onOpen((place) => {
        switch (place.kind) {
          case 'overview':
            void navigate('/');
            break;
          case 'setup':
            void navigate('/setup');
            break;
          case 'connector':
            void navigate(`/connectors/${place.connector}`);
            break;
        }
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
