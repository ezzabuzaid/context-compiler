import type { Commands } from '../commands.ts';
import type { StatusFeed } from '../feed.ts';
import type { MainWindow } from '../window.ts';

// The macOS notifications of the problems that last. It shows none yet: slice
// P9 of the page raises them from the alerts of the feed.
export class Notifications {
  update(_host: {
    readonly feed: StatusFeed;
    readonly commands: Commands;
    readonly window: MainWindow;
  }): void {}
}
