import { join } from 'node:path';

import { Notification, app } from 'electron';
import log from 'electron-log/node';

import type { Commands } from '../commands.ts';
import type { StatusFeed } from '../feed.ts';
import type { MainWindow } from '../window.ts';
import { message } from './message.ts';
import { ProblemNotice } from './problem-notice.ts';
import type { Refusals } from './refusals.ts';
import { ShownProblems } from './shown-problems.ts';

type Host = {
  readonly feed: StatusFeed;
  readonly commands: Commands;
  readonly window: MainWindow;
  readonly refusals: Refusals;
};

// The macOS notifications of the problems that last, one for each problem. How
// long one lasted is not for the app to measure: the feed lists it once it is
// past the user's limit.
export class Notifications {
  readonly #shown = new ShownProblems(
    join(app.getPath('userData'), 'shown-problems.json'),
  );
  // Electron takes back a notification that nothing refers to.
  readonly #posted = new Map<string, Electron.Notification>();
  // The problems that an earlier run told of, until this run has looked for
  // their notifications.
  #earlier = this.#shown.ids;

  update({ feed, ...host }: Host): void {
    const { current } = feed;
    if (current.kind !== 'open' || current.alerts.kind !== 'read') return;
    const lasting = new Map(
      current.alerts.lasting
        .map((problem) => new ProblemNotice(problem, host))
        .map((notice) => [notice.id, notice]),
    );
    const told = this.#shown.ids.union(this.#posted);
    this.#takeBack(told.difference(lasting));
    if (this.#earlier.size > 0) void this.#followEarlier(lasting);
    this.#earlier = new Set();
    for (const [id, notice] of lasting) {
      const words = message(current, notice.problem);
      if (words === 'unknown') continue;
      // The feed lists a problem until the next pass ends, also when the user
      // has already done what it asked for.
      if (words === 'none') {
        if (told.has(id)) this.#takeBack(new Set([id]));
      } else if (!told.has(id)) this.#post(notice, words);
    }
  }

  #takeBack(ids: ReadonlySet<string>): void {
    if (ids.size === 0) return;
    // close() leaves a notification that an earlier run posted.
    Notification.remove([...ids]);
    for (const id of ids) {
      this.#posted.get(id)?.close();
      this.#posted.delete(id);
    }
    this.#shown.forget(ids);
  }

  // One that an earlier run posted can still be in Notification Center, but its
  // click and its buttons reach only an object of this run.
  async #followEarlier(
    lasting: ReadonlyMap<string, ProblemNotice>,
  ): Promise<void> {
    for (const notification of await Notification.getHistory()) {
      const { id } = notification;
      const notice = lasting.get(id);
      // The problem can end, and come back, before the history is read.
      if (
        notice !== undefined &&
        this.#shown.ids.has(id) &&
        !this.#posted.has(id)
      )
        this.#follow(notification, notice);
    }
  }

  #post(
    notice: ProblemNotice,
    { title, body }: { readonly title: string; readonly body: string },
  ): void {
    const { id, buttons } = notice;
    const notification = new Notification({
      id,
      title,
      body,
      actions: buttons.map(({ text }) => ({ type: 'button', text })),
    });
    this.#follow(notification, notice);
    notification.on('show', () => {
      this.#shown.add(id);
    });
    // It stays posted, so it is tried again only when the app starts again.
    notification.on('failed', (_event, error) => {
      log.warn(`macOS did not show the notification "${title}": ${error}`);
    });
    notification.show();
  }

  #follow(
    notification: Electron.Notification,
    { id, open, buttons }: ProblemNotice,
  ): void {
    this.#posted.set(id, notification);
    notification.on('click', open);
    notification.on('action', ({ actionIndex }) => {
      buttons[actionIndex]?.press();
    });
  }
}
