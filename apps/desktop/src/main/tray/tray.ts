import { Menu, Tray as MenuBarItem, app, nativeImage } from 'electron';

import type { MainWindow } from '../window.ts';

// The app's item in the menu bar, which keeps the app when its window closes.
export class Tray implements Disposable {
  readonly #item = new MenuBarItem(nativeImage.createEmpty());

  constructor({ window }: { readonly window: MainWindow }) {
    this.#item.setTitle('CC');
    this.#item.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Window', click: () => window.bringForward() },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
  }

  [Symbol.dispose](): void {
    this.#item.destroy();
  }
}
