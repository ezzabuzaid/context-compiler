import { fileURLToPath } from 'node:url';

import type { BuiltInConnector } from './connector-manifest.ts';

// The connectors the host ships with. Each is imported by package name, so a
// bundled host carries it without a folder to read. The folder is the
// package's in a checkout, where the connector's presets are.
export const builtInConnectors: readonly BuiltInConnector[] = [
  {
    manifest: () =>
      import('@workspace/connector-apple-accounts/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-accounts'),
    folder: fileURLToPath(new URL('../../accounts', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-activity/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-activity'),
    folder: fileURLToPath(new URL('../../activity', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-chromium-arc/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-chromium-arc'),
    folder: fileURLToPath(new URL('../../arc', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-books/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-books'),
    folder: fileURLToPath(new URL('../../books', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-calendar/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-calendar'),
    folder: fileURLToPath(new URL('../../calendar', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-call-history/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-call-history'),
    folder: fileURLToPath(new URL('../../call-history', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-chromium-chrome/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-chromium-chrome'),
    folder: fileURLToPath(new URL('../../chrome', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-clock/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-clock'),
    folder: fileURLToPath(new URL('../../clock', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-contacts/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-contacts'),
    folder: fileURLToPath(new URL('../../contacts', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-chromium-dia/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-chromium-dia'),
    folder: fileURLToPath(new URL('../../dia', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-chromium-edge/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-chromium-edge'),
    folder: fileURLToPath(new URL('../../edge', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-instagram-web/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-instagram-web'),
    folder: fileURLToPath(new URL('../../instagram', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-mail/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-mail'),
    folder: fileURLToPath(new URL('../../mail', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-messages/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-messages'),
    folder: fileURLToPath(new URL('../../messages', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-notes/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-notes'),
    folder: fileURLToPath(new URL('../../notes', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-notification-center/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-notification-center'),
    folder: fileURLToPath(
      new URL('../../notification-center', import.meta.url),
    ),
  },
  {
    manifest: () =>
      import('@workspace/connector-opensooq-web/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-opensooq-web'),
    folder: fileURLToPath(new URL('../../opensooq', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-reminders/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-reminders'),
    folder: fileURLToPath(new URL('../../reminders', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-safari/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-safari'),
    folder: fileURLToPath(new URL('../../safari', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-slack-desktop/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-slack-desktop'),
    folder: fileURLToPath(new URL('../../slack', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-microsoft-teams/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-microsoft-teams'),
    folder: fileURLToPath(new URL('../../teams', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-apple-wallet/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-apple-wallet'),
    folder: fileURLToPath(new URL('../../wallet', import.meta.url)),
  },
  {
    manifest: () =>
      import('@workspace/connector-whatsapp-desktop/package.json', {
        with: { type: 'json' },
      }),
    load: () => import('@workspace/connector-whatsapp-desktop'),
    folder: fileURLToPath(new URL('../../whatsapp', import.meta.url)),
  },
];
