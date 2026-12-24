import { type IpcMainInvokeEvent, ipcMain } from 'electron';
import log from 'electron-log/node';
import type { z } from 'zod';

import type { Calls } from '../preload/calls.ts';

// The one route from the page to the main process. Every handler goes through
// handle(), which refuses any frame but the page's own and every call once the
// app quits. A failure goes to the log; Electron writes it to stderr ("Error
// occurred in handler for '<channel>'").
export class Ipc {
  readonly #origins: ReadonlySet<string>;
  readonly #quit: AbortSignal;

  // origins: the origins of the page; the security checklist compares the
  // origin, not the URL.
  constructor(origins: ReadonlySet<string>, quit: AbortSignal) {
    this.#origins = origins;
    this.#quit = quit;
  }

  handle<Channel extends keyof Calls>(
    channel: Channel,
    argument: z.ZodType<Parameters<Calls[Channel]>[0]>,
    handler: (
      argument: Parameters<Calls[Channel]>[0],
    ) => ReturnType<Calls[Channel]>,
  ): void {
    ipcMain.handle(channel, async (event, given: unknown) => {
      try {
        this.#quit.throwIfAborted();
        this.#check(channel, event);
        return await handler(argument.parse(given));
      } catch (error) {
        log.error(`Error occurred in handler for '${channel}':`, error);
        throw error;
      }
    });
  }

  #check(channel: string, { sender, senderFrame }: IpcMainInvokeEvent): void {
    if (senderFrame === null)
      throw new Error(`${channel} refused a frame that is gone.`);
    if (
      senderFrame !== sender.mainFrame ||
      !this.#origins.has(senderFrame.origin)
    )
      throw new Error(`${channel} refused a call from ${senderFrame.origin}.`);
  }
}
