import { createBrowserRouter } from 'react-router';

import { AppShell } from './app-shell.tsx';
import { PageError } from './page-error.tsx';
import { shellPartsLoaded } from './shell-parts.ts';

// Each page is a chunk of its own, so a file that does not load takes down its
// page and not the others. The inner route keeps the shell around the error.
export const router = createBrowserRouter([
  {
    Component: AppShell,
    loader: shellPartsLoaded,
    ErrorBoundary: PageError,
    HydrateFallback: () => null,
    children: [
      {
        ErrorBoundary: PageError,
        children: [
          {
            path: '/',
            lazy: async () => {
              const { OverviewPage } =
                await import('./routes/overview/overview-page.tsx');
              return { Component: OverviewPage };
            },
          },
          {
            path: '/setup',
            lazy: async () => {
              const { SetupPage } =
                await import('./routes/setup/setup-page.tsx');
              return { Component: SetupPage };
            },
          },
          {
            path: '/connectors/:connector',
            lazy: async () => {
              const { ConnectorPage } =
                await import('./routes/connector/connector-page.tsx');
              return { Component: ConnectorPage };
            },
          },
        ],
      },
    ],
  },
]);
