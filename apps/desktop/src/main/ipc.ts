import { WaitGroup } from '@zukhruf/async';
import { type IpcMainInvokeEvent, ipcMain } from 'electron';
import log from 'electron-log/node';

// The one route from the page to the main process. Every handler goes through
// handle(), which refuses any frame but the page's own and every call once the
// app quits. A failure goes to the log; Electron writes it to stderr ("Error
// occurred in handler for '<channel>'").
export class Ipc {
  readonly #origins: ReadonlySet<string>;
  readonly #quit = new AbortController();
  readonly #calls = new WaitGroup();

  // origins: the origins of the page; the security checklist compares the
  // origin, not the URL.
  constructor(origins: ReadonlySet<string>) {
    this.#origins = origins;
  }

  // handler gets a signal that aborts when the page's window closes, its
  // renderer dies or the app quits.
  handle(channel: string, handler: (signal: AbortSignal) => Promise<unknown>) {
    ipcMain.handle(channel, async (event) => {
      try {
        return await this.#call(channel, event, handler);
      } catch (error) {
        log.error(`Error occurred in handler for '${channel}':`, error);
        throw error;
      }
    });
  }

  async #call(
    channel: string,
    { sender, senderFrame }: IpcMainInvokeEvent,
    handler: (signal: AbortSignal) => Promise<unknown>,
  ): Promise<unknown> {
    // Once the app quits, no handler runs, whether or not it reads an
    // aborted signal before it starts its work.
    this.#quit.signal.throwIfAborted();
    if (senderFrame === null)
      throw new Error(`${channel} refused a frame that is gone.`);
    if (
      senderFrame !== sender.mainFrame ||
      !this.#origins.has(senderFrame.origin)
    )
      throw new Error(`${channel} refused a call from ${senderFrame.origin}.`);
    using _call = this.#calls.add();
    const closed = new AbortController();
    const close = () => closed.abort(new Error('The window closed.'));
    sender.once('destroyed', close);
    sender.once('render-process-gone', close);
    try {
      return await handler(AbortSignal.any([this.#quit.signal, closed.signal]));
    } finally {
      sender.off('destroyed', close);
      sender.off('render-process-gone', close);
    }
  }

  // Aborts every call in flight, refuses each new one and resolves once each
  // has settled, so the CLI processes they started have ended; signal bounds
  // the wait.
  async abort(reason: Error, signal: AbortSignal): Promise<void> {
    this.#quit.abort(reason);
    await this.#calls.wait({ signal });
  }
}
