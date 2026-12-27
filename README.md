# Context Compiler

The apps on a Mac keep your mail, chats, notes and calendar in their own stores, each with its own format. An agent cannot read them all. Context Compiler is a CLI that imports these stores into one Postgres database on devbox, a view for each stream of each connector, and keeps it current. An agent on any of your tailnet machines then reads it with `psql` as `agent_reader`, read-only. The data stays on your machines.

A connector is the CLI's use of one [elt](https://github.com/ezzabuzaid/elt) source. elt is the ELT (extract, load, transform) library that reads each app and loads Postgres.

| Group      | Connectors                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------ |
| Apple apps | Mail, Messages, Notes, Calendar, Reminders, Contacts, Safari, Books, Clock, Wallet, Call History |
| macOS      | Accounts, Notification Center, Mac activity                                                      |
| Other apps | Slack, Microsoft Teams, WhatsApp, Dia, Google Chrome, Arc, Microsoft Edge                        |
| Web        | Instagram profiles, OpenSooq listings                                                            |

The README of each [elt source](https://github.com/ezzabuzaid/elt/tree/main/packages/sources) lists its streams, fields and limits.

## Start

You need macOS 27, Node.js 26 and a checkout of elt beside this repository.

```sh
git clone https://github.com/ezzabuzaid/elt.git
git clone https://github.com/ezzabuzaid/context-compiler.git
cd elt && npm install && npx nx run-many -t build && cd ..
cd context-compiler && npm install
npx nx run cli:install-app   # Context Compiler.app, and context-compiler on PATH
context-compiler setup
context-compiler sync
```

From a checkout, `npx nx run cli:start -- <command>` runs the same commands with `node`.

The [CLI README](apps/cli/README.md) lists the commands.

## Permissions

macOS gives access to the program that reads: the terminal app when you run the CLI in a terminal, and Context Compiler.app for the background job of `sync watch start`. Give it access in **System Settings › Privacy & Security**. A connector without access fails alone and names the grant.

| Connector                               | Access                          | Is the app necessary?                                                                       |
| --------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| Mail                                    | Full Disk Access                | No. Only Mail downloads new messages and missing content.                                   |
| Notes                                   | Full Disk Access                | No. Only Notes completes the iCloud sync.                                                   |
| Safari                                  | Full Disk Access                | No. Only Safari gets history and tabs from other devices.                                   |
| Books                                   | Full Disk Access                | No. Books that are only in iCloud load without their files.                                 |
| Messages                                | Full Disk Access                | No. Only messages that are on this Mac load.                                                |
| Call History                            | Full Disk Access                | No. One store holds the calls of Phone, FaceTime and the iPhone.                            |
| Notification Center                     | Full Disk Access                | No. Only the notifications that Notification Center still holds load.                       |
| Clock, Accounts, Mac activity           | Full Disk Access                | No.                                                                                         |
| Contacts                                | Contacts or Full Disk Access    | No.                                                                                         |
| Calendar, Reminders                     | Full access, through EventKit   | No. macOS asks at the first read.                                                           |
| Slack                                   | Full Disk Access                | Yes. Open each workspace. Slack saves what it loaded about once an hour, and when it hides. |
| Microsoft Teams                         | Full Disk Access                | Yes. Sign in. Only what Teams loaded on this Mac loads.                                     |
| WhatsApp                                | Full Disk Access                | Yes. WhatsApp saves new messages only while it runs.                                        |
| Dia, Google Chrome, Arc, Microsoft Edge | None                            | No.                                                                                         |
| Wallet                                  | None                            | No. Passes that iCloud brings from the iPhone load too.                                     |
| Instagram                               | Safe Storage key of the browser | Sign in to Instagram in a Chromium browser. Click Always Allow when macOS asks.             |

## Development

```text
apps/cli/              The CLI
apps/desktop/          The Electron app: a tray app and a page over the CLI's --json output
apps/                  Other pipelines and agents on elt (ipay, startup-credits, …)
packages/connectors/   One package for each connector, with Connector and its discovery
packages/imports/      The syncs and the watch that the CLI runs over the enabled connectors
packages/settings/     What the CLI keeps in settings.sqlite: the selections, the chosen speech model, the watch job's run, the notify limit, the snoozes and the raised alerts, the imports whose rows must still be cleared, when and why each connector was last cleared, the causes of failures, the phases of a pass, and the connectors that a host could not load
docs/                  Ledgers of copied code
```

The root `package.json` links every elt package from `../elt` as an npm workspace. It does not take the published `@eltjs` packages from npm: a linked source loads elt's own copy of `@eltjs/elt`, and a `Stream` of one copy is not a `Stream` of the other. Build elt again after you change it.

Run each app through its Nx target. `start` builds the app first and loads the `.env` file of the workspace.

```sh
npx nx run-many -t typecheck   # format, lint, then type-check; desktop also runs knip
npx nx run-many -t test
```

To add a connector, write its source in elt with elt's [add-elt-source skill](https://github.com/ezzabuzaid/elt/blob/main/.agents/skills/add-elt-source/SKILL.md). Then register it here with the [register-connector skill](.agents/skills/register-connector/SKILL.md).
