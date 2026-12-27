import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';

import {
  BrowserWindow,
  Tray as MenuBarItem,
  Notification,
  app,
  dialog,
} from 'electron';

// hidden-app.sh has Electron load this before the app (--require), to keep the
// app from the person at the Mac. open -j hides only the window: the app still
// had a menu bar item, which looks like the one of the installed app, and its
// notifications, and a click on either brings the window forward. A person once
// used and closed the window that a session was looking at (#11284).
// desktop:e2e tests those, so it runs without this.

const nothing = (): void => {};

// A second launch asks for the window too.
BrowserWindow.prototype.show = nothing;
BrowserWindow.prototype.showInactive = nothing;
BrowserWindow.prototype.focus = nothing;
app.focus = nothing;
Notification.prototype.show = nothing;
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });

// Electron adds a Tray to the menu bar as it is made, and lets nobody replace
// the class on its module. So the app's import of electron gets this module:
// all of electron, with a Tray that has every method and never shows.
// @ts-expect-error TS2498: electron.d.ts says export =, but Electron gives an ES
// module each name.
export * from 'electron';
export class Tray extends EventEmitter {}
for (const method of Object.getOwnPropertyNames(MenuBarItem.prototype))
  if (method !== 'constructor')
    Object.defineProperty(Tray.prototype, method, { value: nothing });

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron' &&
    context.parentURL !== import.meta.url &&
    context.conditions.includes('import')
      ? { url: import.meta.url, shortCircuit: true }
      : next(specifier, context),
});
