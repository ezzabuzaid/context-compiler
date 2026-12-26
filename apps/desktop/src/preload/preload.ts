import { type IpcRendererEvent, contextBridge, ipcRenderer } from 'electron';

import type { Desktop } from '../contract/desktop.ts';
import type { Calls, Pushes } from './calls.ts';

function call<Channel extends keyof Calls>(
  channel: Channel,
  ...given: Parameters<Calls[Channel]>
): ReturnType<Calls[Channel]>;
function call(channel: string, ...given: unknown[]): Promise<unknown> {
  return ipcRenderer.invoke(channel, ...given);
}

function listen<Channel extends keyof Pushes>(
  channel: Channel,
  listener: (value: Pushes[Channel]) => void,
): () => void {
  const receive = (_event: IpcRendererEvent, value: Pushes[Channel]) =>
    listener(value);
  ipcRenderer.on(channel, receive);
  return () => {
    ipcRenderer.off(channel, receive);
  };
}

// One function per message, never a generic channel, so the page can reach
// only what this object names.
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('desktop', {
    // Each of the two listens before it asks, so it misses nothing in between.
    onFeed: (listener) => {
      const stop = listen('feed', listener);
      void call('followFeed');
      return stop;
    },
    onOpen: (listener) => {
      const stop = listen('open', listener);
      void call('followOpen');
      return stop;
    },
    retryFeed: () => call('retryFeed'),
    enable: (connector) => call('enable', connector),
    disable: (connector) => call('disable', connector),
    sync: (connector) => call('sync', connector),
    syncAll: () => call('syncAll'),
    choices: (connector) => call('choices', connector),
    narrow: (connector, narrowing) => call('narrow', connector, narrowing),
    countRows: (connector) => call('countRows', connector),
    deleteData: (connector) => call('deleteData', connector),
    startBackgroundSync: () => call('startBackgroundSync'),
    stopBackgroundSync: () => call('stopBackgroundSync'),
    restartBackgroundSync: () => call('restartBackgroundSync'),
    openBackgroundLog: () => call('openBackgroundLog'),
    openApp: (connector) => call('openApp', connector),
    openPermissionSettings: (permission) =>
      call('openPermissionSettings', permission),
    openSite: (site) => call('openSite', site),
    chooseSpeechModel: (model) => call('chooseSpeechModel', model),
    chooseGoogleClient: () => call('chooseGoogleClient'),
    signInToGoogle: () => call('signInToGoogle'),
    notifyAfter: (limit) => call('notifyAfter', limit),
  } satisfies Desktop);
