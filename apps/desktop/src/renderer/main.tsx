import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ConnectorsPage } from './connectors-page.tsx';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root.');
createRoot(root).render(
  <StrictMode>
    <ConnectorsPage status={window.desktop.status} />
  </StrictMode>,
);
