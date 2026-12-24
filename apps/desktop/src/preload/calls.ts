import type { Desktop, Place } from '../contract/desktop.ts';
import type { FeedChange } from '../contract/feed.ts';

// What the preload asks of the main process. Each name is the name of its
// channel, so both sides hold to one list.
export type Calls = Omit<Desktop, 'onFeed' | 'onOpen'> & {
  // The page listens to the feed: main sends the whole feed first.
  readonly followFeed: () => Promise<void>;
  // The page listens for places: main sends the one that waited for it.
  readonly followOpen: () => Promise<void>;
};

// What the main process sends to the page, by the name of its channel. One
// channel has the whole feed and each change, because one channel keeps its
// order.
export type Pushes = {
  readonly feed: FeedChange;
  readonly open: Place;
};
