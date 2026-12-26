import { BrowserWindow, Notification, dialog } from 'electron';
import log from 'electron-log/node';

import type { Answer } from '../../contract/desktop.ts';
import type { MainWindow } from '../window.ts';

type Refused = Extract<Answer<unknown>, { kind: 'refused' }>;

// Tells the user why a command that ran from the menu bar or a notification
// was refused, because neither can show it itself.
export class Refusals {
  readonly #quit: AbortSignal;
  // The last of each failure; its abort takes it off the screen. It holds the
  // notification too, because Electron takes back one that nothing refers to.
  readonly #told = new Map<string, AbortController>();

  constructor(quit: AbortSignal) {
    this.#quit = quit;
  }

  async tell(
    failure: string,
    answer: Promise<Answer<unknown>>,
    window: MainWindow,
  ): Promise<void> {
    const given = await answer;
    // The quit cancels each command that runs. That is no failure to tell.
    if (given.kind === 'done' || this.#quit.aborted) return;
    this.#told.get(failure)?.abort();
    const told = new AbortController();
    this.#told.set(failure, told);
    const notification = new Notification({
      title: failure,
      body: given.message,
    });
    told.signal.addEventListener('abort', () => {
      notification.close();
    });
    notification.on('click', () => {
      window.bringForward();
    });
    // As when the user does not allow the app's notifications.
    notification.on('failed', (_event, error) => {
      log.warn(`macOS did not show the notification "${failure}": ${error}`);
      void this.#tellInWindow(failure, given, window, told);
    });
    notification.show();
  }

  // On the window, because a message box without one stops the main process
  // until the user answers it. Inactive, because a command can take minutes,
  // and a key meant for another app would dismiss the box unread.
  async #tellInWindow(
    failure: string,
    { message }: Refused,
    window: MainWindow,
    told: AbortController,
  ): Promise<void> {
    if (this.#quit.aborted) return;
    window.showInactive();
    const [parent] = BrowserWindow.getAllWindows();
    if (parent === undefined) return;
    if (parent.isMinimized()) parent.restore();
    await dialog.showMessageBox(parent, {
      message: failure,
      detail: message,
      signal: told.signal,
    });
    // Electron reports an error for an abort after the box has gone.
    if (this.#told.get(failure) === told) this.#told.delete(failure);
  }
}
