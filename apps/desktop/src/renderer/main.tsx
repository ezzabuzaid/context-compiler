import { ClockProvider } from '@zukhruf/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ConnectorsPage } from './connectors-page.tsx';
import { store } from './status-store.ts';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root.');
// Once, outside React, for as long as the page lives.
window.desktop.onStatus(store.take);
createRoot(root).render(
  <StrictMode>
    <ClockProvider clock={globalThis}>
      <ConnectorsPage />
    </ClockProvider>
  </StrictMode>,
);
