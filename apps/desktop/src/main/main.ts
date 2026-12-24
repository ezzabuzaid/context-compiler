import { writeSync } from 'node:fs';
import { inspect } from 'node:util';

import { app } from 'electron';
import log from 'electron-log/node';

import { logFile } from './profile.ts';

// LaunchServices starts the installed app with stderr on /dev/null, so its
// errors go to a file: 1 MB, and one older file. The log writes nothing to the
// terminal, which gets each error once without it: a failed handler from
// Electron, the page's from Vite, and the start's, the status feed's and a
// command's from the code that logs them. electron-log/node, because
// electron-log/main opens IPC channels of its own.
log.transports.file.resolvePathFn = () => logFile;
// The log needs a name for the app, and finds none for an unpackaged app that
// LaunchServices starts.
log.transports.file.setAppName(app.getName());
log.transports.console.level = false;
// The log writes only the stack of an error, which has no cause.
log.hooks.push((message) => ({
  ...message,
  data: message.data.map((part: unknown) =>
    Error.isError(part) ? inspect(part, { depth: Infinity }) : part,
  ),
}));
// A listener replaces Electron's report of a crash before the Shutdown of
// app.ts, so development, whose terminal shows it, has none.
if (app.isPackaged) log.errorHandler.startCatching({ showDialog: false });

// A main process that fails to start shows nothing: no window, and a test or
// launchd sees only a timeout. The stack goes to stderr and the log at once,
// and the process exits 1, not 0.
function fail(error: unknown): never {
  const text = inspect(error, { depth: Infinity });
  writeSync(2, `${text}\n`);
  log.error(text);
  process.exit(1);
}

try {
  const { run } = await import('./app.ts');
  run().catch(fail);
} catch (error) {
  fail(error);
}
