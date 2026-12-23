import { join } from 'node:path';

import { app } from 'electron';

// An unpackaged app has a name and a profile of its own, so it runs beside the
// installed Context Compiler instead of handing off to its single instance.
// A --user-data-dir, as each test gives, wins. The packaged profile stays out
// of the CLI's folders in Context Compiler.
if (!app.isPackaged) app.setName('Context Compiler Development');
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath(
    'userData',
    join(
      app.getPath('appData'),
      app.isPackaged ? 'Context Compiler/Desktop' : app.getName(),
    ),
  );

export const logFile = join(app.getPath('userData'), 'logs/main.log');
