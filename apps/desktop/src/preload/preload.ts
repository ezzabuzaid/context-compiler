import { contextBridge, ipcRenderer } from 'electron';

import type { DesktopApi } from '../desktop-api.ts';

// One function per command, never a generic channel, so the page can reach
// only what this object names.
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('desktop', {
    status: () => ipcRenderer.invoke('status'),
  } satisfies DesktopApi);
