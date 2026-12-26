import { ClockProvider } from '@zukhruf/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';

import type { Desktop } from '../contract/desktop.ts';
import { store } from './feed-store.ts';
import { router } from './router.tsx';
import './styles.css';
import { followTheme } from './theme.ts';

declare global {
  interface Window {
    // What the preload exposes.
    desktop: Desktop;
  }
}

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root.');
// Once, outside React, for as long as the page lives.
followTheme();
window.desktop.onFeed(store.take);
createRoot(root).render(
  <StrictMode>
    <ClockProvider clock={globalThis}>
      <RouterProvider router={router} />
    </ClockProvider>
  </StrictMode>,
);
