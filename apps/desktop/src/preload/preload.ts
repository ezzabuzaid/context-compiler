import { type IpcRendererEvent, contextBridge, ipcRenderer } from 'electron';

import type { DesktopApi, StatusChange } from '../desktop-api.ts';

// One function per message, never a generic channel, so the page can reach
// only what this object names.
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('desktop', {
    onStatus: (listener) => {
      const receive = (_event: IpcRendererEvent, change: StatusChange) =>
        listener(change);
      // It listens before it asks, so it misses nothing in between.
      ipcRenderer.on('status', receive);
      void ipcRenderer.invoke('status:follow');
      return () => {
        ipcRenderer.off('status', receive);
      };
    },
    retryStatus: () => ipcRenderer.invoke('status:retry'),
  } satisfies DesktopApi);
