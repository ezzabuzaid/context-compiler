import { Menu, Tray as MenuBarItem } from 'electron';

import type { Commands } from '../commands.ts';
import type { StatusFeed } from '../feed.ts';
import type { Refusals } from '../notifications/refusals.ts';
import type { MainWindow } from '../window.ts';
import { icon } from './icon.ts';
import { type MenuActions, menu } from './menu.ts';
import { type Summary, summary } from './summary.ts';

// Beside the icon, in the ANSI colors that the title of a menu bar item takes.
const badges: Readonly<Record<Summary['tone'], string>> = {
  calm: '',
  off: '',
  needs: '\u001B[33m●',
  failed: '\u001B[31m●',
};

// The app's item in the menu bar, which keeps the app when its window closes.
export class Tray implements Disposable {
  readonly #feed: StatusFeed;
  readonly #commands: Commands;
  readonly #window: MainWindow;
  readonly #refusals: Refusals;
  readonly #icon = icon(1);
  readonly #dimmed = icon(0.45);
  readonly #item = new MenuBarItem(this.#icon);
  // What the item shows, as text.
  #drawn = '';

  constructor({
    feed,
    commands,
    window,
    refusals,
  }: {
    readonly feed: StatusFeed;
    readonly commands: Commands;
    readonly window: MainWindow;
    readonly refusals: Refusals;
  }) {
    this.#feed = feed;
    this.#commands = commands;
    this.#window = window;
    this.#refusals = refusals;
    this.#item.setToolTip('Context Compiler');
    this.#draw();
    feed.on('change', this.#draw);
  }

  [Symbol.dispose](): void {
    this.#feed.off('change', this.#draw);
    this.#item.destroy();
  }

  readonly #actions: MenuActions = {
    openWindow: () => {
      this.#window.bringForward();
    },
    open: (place) => {
      this.#window.open(place);
    },
    syncNow: () => {
      void this.#refusals.tell(
        'Could not sync',
        this.#commands.syncAll(),
        this.#window,
      );
    },
    startBackgroundSync: () => {
      void this.#refusals.tell(
        'Could not turn on background sync',
        this.#commands.startBackgroundSync(),
        this.#window,
      );
    },
    stopBackgroundSync: () => {
      void this.#refusals.tell(
        'Could not turn off background sync',
        this.#commands.stopBackgroundSync(),
        this.#window,
      );
    },
  };

  // Only when something that shows has changed: a sync prints many lines, and a
  // new menu takes the place of one that is open. The JSON leaves the clicks
  // out, and what they do follows from the words.
  readonly #draw = (): void => {
    const { current } = this.#feed;
    const { tone } = summary(current);
    const template = menu(current, this.#actions);
    const drawn = JSON.stringify([tone, template]);
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    this.#item.setImage(tone === 'off' ? this.#dimmed : this.#icon);
    this.#item.setTitle(badges[tone]);
    this.#item.setContextMenu(Menu.buildFromTemplate(template));
  };
}
