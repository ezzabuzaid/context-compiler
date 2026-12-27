---
name: run-context-compiler
description: Runs the Context Compiler CLI on this Mac, which imports what the Mac's apps keep on disk into the one Postgres warehouse on devbox and keeps it current. Covers installing the checkout when it is missing, choosing connectors, loading them with sync, keeping them current with sync watch, and reading status as JSON. Use when someone asks to set up, import, sync, refresh, schedule or troubleshoot the Context Compiler imports, when a sync failed or seems stuck, when a question about mail, messages, WhatsApp, Slack, Teams, calendar, contacts, notes, reminders, browsers, Books, calls, notifications, Wallet or Mac activity needs a newer import first, or when an agent must know how fresh the imports are. Reading an import to answer a question is the query-imports skill.
---

# Run the Context Compiler CLI

The CLI imports what the Mac's apps keep on disk into one Postgres database on devbox, the warehouse, and keeps it current. Agents read it with psql as `agent_reader`, in the views `marts.<connector>_<stream>`. Its commands are the only way to change what is imported.

Reading those imports to answer something is a different job: the `query-imports` skill in this repository (`../query-imports/SKILL.md`) is the reader's guide, and this skill stops where that one starts.

## Before the first command

This file ships inside the CLI's checkout, three folders above it (`<repo>/.agents/skills/run-context-compiler/SKILL.md`). Copied anywhere else, the checkout is wherever the user cloned it: ask, and never guess a path or go looking for one on the disk.

From the checkout, `npx nx run cli:start --output-style=static -- status --json` is the cheapest readiness check: it builds and prints every connector. That first build takes minutes.

When there is no checkout, or the command fails because the tree was never installed — `node_modules` missing, or the build failing on elt's exports — installing it is the user's call: where the clone lives is theirs to choose. Say these steps and stop, unless they ask you to run them.

1. Clone [elt](https://github.com/ezzabuzaid/elt) and [context-compiler](https://github.com/ezzabuzaid/context-compiler) side by side, on macOS 27 with Node.js 26. An elt checkout that already exists can stand in for the clone: link it as that sibling, `ln -s <path> ../elt`, instead of keeping a second copy. Do not repoint the `workspaces` globs in `package.json` to reach it: that is a tracked change, and the lockfile follows it.
2. In `elt`: `npm install`, then `npx nx run-many -t build`. The CLI does not build against an unbuilt elt, and the failure names elt's exports rather than the missing build.
3. In `context-compiler`: `npm install`. Nothing is published to npm, so there is no other way in.

The README's Start section (`../../../README.md#start`) is the canonical copy of this; its Permissions section lists the access each connector needs.

## Running it

Run every command as `context-compiler <command>` once `npx nx run cli:install-app` has installed Context Compiler.app, or from the checkout, where the workspace and its linked packages are:

```sh
npx nx run cli:start --output-style=static -- <command>
```

`start` builds first, so the first run is slow. Without `--output-style=static`, Nx can hide what the command printed when an agent runs it. A built copy runs as `node apps/cli/dist/main.js <command>`. The CLI refuses to run anywhere but macOS.

## Three facts that explain the rest

- **Each connector changes alone.** The CLI keeps one selection per connector: whether it is on, its scope and its attachment choice. `setup --connector`, `enable` and `disable` change only the connectors they name. `disable` keeps the connector's rows, selection and checkpoints, so `enable` resumes where it stopped.
- **One import per scope.** An import is folded from its connector, its accounts, its collections, its dates and its attachment choice. A `setup` that changes any of them, also on a connector that is off, replaces the import: it clears that connector's rows, files and the text read out of them, and the next sync loads it from the start. `setup --connector mail` with no narrowing flag means everything, so on a narrowed Mail it clears and reloads. A `setup` with the selection it already has keeps the rows.
- **One owner per import.** Every process that imports, a sync or a watch, takes a claim on an import. A second sync of the same import waits for the running pass and shows its result; a sync of an import a watch owns skips it and reports `watched`.

## Commands

| Command                         | What it does                                                                |
| ------------------------------- | --------------------------------------------------------------------------- |
| `status`                        | Every connector, enabled or not, with its scope, pass state and freshness.  |
| `status --watch`                | The same, then each connector whose status changes, until stopped.          |
| `options <connector>`           | The account and collection IDs that `setup` can narrow to.                  |
| `setup`                         | Turn connectors on and narrow them; prompts unless `--connector` is given.  |
| `delete <connector> --data`     | Delete what a connector that is off stored; `--dry-run` only counts.        |
| `enable <connector...>`         | Turn connectors on with the selection each one had, or with everything.     |
| `disable <connector...>`        | Stop importing connectors; their rows, selections and checkpoints stay.     |
| `sync`                          | Run one pass of each enabled connector, or of the `--connector` ones.       |
| `sync watch`                    | The same, again on each change the apps report, until stopped.              |
| `sync watch start/restart/stop` | Run `sync watch` with no terminal, at each login, as a launchd job.         |
| `speech-model <id>`, `off`      | Transcribe audio with a speech model on this Mac, or stop.                  |
| `google sign-in`                | Sign in to Google in the browser, and keep the client of `--client <file>`. |
| `warehouse apply`               | Create or update the warehouse's tables and views; `install-app` runs it.   |
| `notify after`, `notify snooze` | Save when the user hears of a problem that lasts.                           |
| `approve <folder>`              | In Context Compiler.app only: approve your connector folder as it is now.   |

`context-compiler --version` prints the version and the commits of context-compiler and elt that the CLI is built from; 0.0.0 is a local build or a checkout.

Every command takes `--json`, which prints JSON and never prompts; one that fails then prints `{"error":"…"}` as its last line and exits 1. `setup` prints `{ connectors, uncleared }`: exit 1 with an `uncleared` entry (`connector`, `error`) means that the selection is saved, and that the rows of the old one are still there. Do not run `setup` again for that; the next sync, or the watch by itself, clears them before the connector loads. `--directory <path>` picks another store. It belongs to the program, not to a command, so it must come before the command name; after it, it fails as an unknown option. `speech-model` takes the id of a model, such as `Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf@11a54d6:Q8_0`; a missing id is refused with the installed ids. `google sign-in` opens the user's browser, so run it only when they ask.

## Set up a connector

Do this in order; each step answers what the next one needs.

**1. Learn the names.** `status --json` lists every connector the CLI knows, with `kind` (`on` or `off`) saying which are imported and `narrowing` what each is narrowed to: `accounts`, `activity`, `arc`, `books`, `calendar`, `call-history`, `chrome`, `clock`, `contacts`, `dia`, `edge`, `instagram`, `mail`, `messages`, `notes`, `notification-center`, `opensooq`, `reminders`, `safari`, `slack`, `teams`, `wallet`, `whatsapp`.

**2. Learn what it can be narrowed to.** `options <connector> --json` returns one array of `{ scope, options }`. `accountIds` is set by `--account` and `collectionIds` by `--collection`; each option has its `id` and `label`. A saved id that the app no longer has is listed with the id as its label. Listing them opens the app on some connectors, so this is where macOS usually asks for access first.

```sh
npx nx run cli:start --output-style=static -- options mail --json
```

**3. Turn it on.** To resume a connector that was on before, or to import all of a new one, run `enable <connector>`. To narrow it, run `setup` and repeat `--connector` for each connector to change; the ones you do not name stay as they are. `setup` replaces the whole scope of a connector it names, so give every flag it should keep. The narrowing flags belong to the `--connector` before them, in the order typed, so a flag typed before any `--connector` is an error and one after `--connector slack` narrows Slack, not Mail. Dates are `YYYY-MM-DD` on this Mac's clock: `--since` includes that day and `--until` includes the whole of it.

```sh
npx nx run cli:start --output-style=static -- setup \
  --connector mail --collection Inbox --since 2026-01-01 \
  --connector slack --connector calendar \
  --sync
```

`--no-attachments` applies to the connector before it and imports metadata without the attachment files. `--sync` saves, then runs one pass of every enabled connector, not only of those named; without it, nothing is imported yet.

A scope the connector cannot honor is refused with its reason: a collection on a connector that has none, a date range on one whose records carry no date, or a start that does not precede its end. Fix the flag rather than working around the refusal.

With no terminal, or under `--json`, `setup` without `--connector` fails with "Name the connectors to import with --connector" instead of prompting. A prompt-driven setup needs a terminal, and Ctrl-C there saves nothing and exits 130; a connector unticked there is turned off and keeps its data.

**4. Import.** `sync`, or `sync --connector mail messages`; with nothing enabled it fails with "No connector is enabled; run: setup", and naming one that is off fails with "mail is not enabled; run: enable mail". This is where a missing macOS grant usually surfaces, because the first pass is the first real read. A connector that fails names its remedy in the error; the grant belongs to the program that reads, which is the terminal app running the CLI. The permission table in the repository README (`../../../README.md#permissions`) says which grant each connector needs.

A pass reads what the apps have written on disk. Slack, Teams and WhatsApp save only what their running app loaded on this Mac, so a pass over a closed one imports nothing new: say that rather than reporting it current.

## Read what a sync printed

Without a terminal, `sync` prints one JSON object per line: how the sync ended for each connector, by its `kind`. The line of a connector that failed comes after the whole sync, the others as each connector's import ends. `endedAt` is when its pass ended, as the sync history has it; for `loaded` it is the last success that `status` shows, else the `endedAt` of the state. When the history has the pass but the read of its end failed, the line has `end: "unknown"` instead; its `kind` is still how the pass ended, and stderr has the error as a warning. A line with neither has no pass of its own that the history recorded so.

- `loaded`: every stream loaded. `rows` counts the records that the warehouse accepted, also those it already held; deletions are not in it.
- `partial`: some of its streams loaded and some failed. `rows` as above; `error` names each failure once, with the streams it took.
- `failed`: nothing of it loaded, or the sync history could not record how its pass ended. `error` carries what the user must do, when the user can do anything. `sameAsBefore` is true when the import before failed with the same error. A connector that is on but could not be loaded fails too, with no `endedAt`.
- `stopped`: `why` is `removed` when the connector was turned off, or given another selection, while the sync ran, which is not a failure; `interrupted` when the sync whose pass it waited for stopped first; or `superseded` when another run of the import, such as a sync with another `--directory`, claimed its checkpoints, and `error` names the copies that stopped.

Two lines have a `status` in place of a `kind`, and neither is a failure:

- `watched`: a sync watch owns this import, so this sync left it alone and gives no outcome.
- `cleared`: a new version changed a stream so that its stored rows cannot stay (for example its primary key, or the type of a column), so the import dropped that copy's rows and loads it again from the start; `stream` names it and `error` says what changed. The outcome follows.

The exit status is 0 when every connector loaded; a `removed` or `watched` one does not change it. A `failed`, `partial`, `interrupted` or `superseded` one makes it 1, and such a sync usually still imported most connectors, so read the lines rather than the status. When the sync itself fails before any outcome, as with no connector on, its one line is `{"error":"…"}`; that line never comes beside an outcome.

`setup --sync` and `sync watch` print another line for each pass: `connector`, `status` (`succeeded`, `partial` or `failed`, and in `setup --sync` also `superseded`), `seconds`, `error`, and `streams` (each with `stream`, `written`, `deleted`, `errors`); `setup --sync` adds `endedAt`, or `end: "unknown"`. A watch prints nothing for a pass that was stopped. They print `removed`, `interrupted` and `watched` as the `status` of a line with only `connector`.

Ctrl-C is safe. What committed stays and the checkpoints resume it on the next sync, so an interrupted import grows complete rather than starting over.

## Keep it current

Two ways, and only one process may own an import at a time:

- **In a terminal:** `sync watch`, or `sync watch --connector mail`. It runs a pass now, then one per change, until Ctrl-C. Use it while the user is watching, or under a supervisor the user already has.
- **In the background:** `sync watch start` installs a launchd job for this store that runs the same command at each login and restarts it if it dies. This is the one to leave behind.

macOS charges the background job's reads to the program the job runs, not to the terminal: connectors that worked in the terminal fail there until that program has Full Disk Access. Started from Context Compiler.app (`npx nx run cli:install-app`, then `context-compiler sync watch start`), the job runs the app, and the user grants the app once; the grant stays after a rebuild or a Node upgrade. Started from a checkout, it runs `node`. `start` prints the program to grant, `sync watch restart` restarts the job once the grant is given, and `sync watch stop` removes it. The job's own errors, and one timed line for each step of each stop (the cause, each connector's watch ending, the helpers and pools closed, the exit; read it when `launchctl list` shows a last exit of -9), go to `sync-watch.log` in the store root; the passes show in `status`.

A watch follows the selections: a connector that `enable` or `setup` turns on starts being watched at once. One that is turned off ends its watch and keeps its data; one that is given another scope loads it from the start.

## Read status

`status --json` returns `{ type: "snapshot", warehouse: "reachable", connectors }`, with one object per connector in `connectors`, those that are on first. The fields that matter:

| Field        | Meaning                                                                          |
| ------------ | -------------------------------------------------------------------------------- |
| `kind`       | `on` when it is imported, or `off`.                                              |
| `group`      | What it reads: `apple`, `macos`, `apps`, `web`, or `own` for one the user added. |
| `excludes`   | What it declares that it leaves out; say so when an answer depends on it.        |
| `narrowable` | What it can be narrowed by, below.                                               |
| `narrowing`  | What is saved, on or off, below; null when it was never set up.                  |
| `state`      | Only when it is on: how its newest pass ended, below.                            |
| `kept`       | Only when it is off: whether the warehouse still holds its rows.                 |

`narrowable` has `lists` (each with its `scope`, its `title` and `none`: whether no choice in it imports `everything` or `nothing`), `datedBy` (what the dates select by; null when its records have no date) and `storesFiles` (whether `--no-attachments` changes anything; `false` also while a connector of the user has not named its streams yet). `narrowing` has `accountIds`, `collectionIds`, `since` and `until`, each null when there is no choice, and `attachments`. Both days are calendar days of this Mac and are imported whole.

`state` of a connector that is on, by its `kind`:

- `waiting`: it did not load completely yet, and nothing failed. `for` is `first-sync`, also after a `delete`, or `new-selection` when a `setup` with another selection removed what it had loaded.
- `synced`: its newest pass loaded.
- `partial`: some of its streams, or one of its sources, did not load.
- `failed`: none of its streams loaded, it could not start, or a permission is missing (`cause.kind` is `no-access`), also when some of its streams loaded.
- `syncing`: a live process runs a pass now. `before` is one of the states above: how the pass before it ended.

`synced`, `partial` and `failed` have `loaded`: `lastSuccessAt`, when the last complete pass ended, and `currency`, the freshness to quote. Its `kind` is `live` (current at the last check), `as-of` (its store is written only at times; current as of `at`) or `closed` (the app named in `app` does not run; current as of `at`, and nothing newer comes until the user opens it). `loaded` is null while no pass loaded everything. `partial` and `failed` have `failingSince`, `endedAt` (when the pass ended; a connector that failed with no pass has none) and `cause`, whose `kind` says why and whose `error`, or the `error` of each stream in `cause.failed` (`state` says whether it `failed` or is `partial`), has the failure and its remedy. A `kind` with no `error` says it all, such as `no-access` with its `permission`.

`kept` is `{ kind: "data" }` when the views of its streams have rows, and `{ kind: "nothing" }` when they have none, because nothing loaded, or a `setup` or a `delete` cleared them.

`status` exits 0 even when a connector failed, so treat `state` as the answer, not the exit status. It exits 1 when it cannot reach the warehouse: `warehouse` is then `unreachable`, `error` says why, and each connector has only its settings (`kind`, `narrowable`, `narrowing`), its `group` and its `excludes`. A stopped pass (a restart, a sleep, Ctrl-C) does not show: `state` is that of the newest pass that was not stopped, and `waiting` when there is none. The pass of a killed sync reads `failed`. A failed connector keeps `loaded`, so its older rows are still usable: quote `loaded.currency`, or `loaded.lastSuccessAt` when its `kind` is `live`.

To wait for a pass, read `status --watch --json` instead of running `status` again and again. It prints one JSON object on each line. The first line whose `type` is `snapshot` is that object; a line of another part or a bookmark can come before it. Then it prints a line for each change: `{ type: "connector", status }` with the whole new status of one connector, `{ type: "warehouse", state: "unreachable", error }`, or a new snapshot that replaces the connectors before it. The lines of another `type` each have the whole state of a part beside the connectors: `background-sync`, `permissions`, `voice-notes`, `google`, `instagram` or `alerts`. A line `{ type: "bookmark", read }` says that the lines before it have all that was read again, also when nothing changed. `read.kind` says what: `settings` with `connectors`, `pass` or `progress` with `connector`, `upstream` with `connector` when what a source says of its app changed, as when the app was opened or closed, `background` after `sync watch start`, `stop` or `restart`, `run` when a run of the background job started or recovered, `setup`, `alerts` or `everything`. A pass gives one at its start and one at its end, for each source of its connector, so read the connector's state to know that it ended. A part that the CLI cannot read prints no line, so say that its state is not known, and never that nothing is wrong. It runs until it is stopped.

## Where everything lives

The imported rows, the copied attachments, the checkpoints and the sync history live in the warehouse, the Postgres database `context_compiler` on devbox: reader views in `marts` (`<connector>_<stream>`, `sync_status`, `stream_status`), elt's own tables in `_warehouse`. Each connection is named `<connector>:<source identity>`. Readers connect as `agent_reader`, which is read-only; only the CLI on this Mac loads it.

The local store defaults to `~/Library/Application Support/Context Compiler/Imports`; `--directory` moves it, and every path below with it, but not the warehouse: a run with another `--directory` still loads the same warehouse under the same connection names.

```text
Imports/
  settings.sqlite                 each connector's selection, on or off, and the other choices of the user
  settings.sqlite.listeners/      a file for each process that waits for a change
  sync-watch.log                  the background job's errors and its stop timeline
  <connector>/<16 hex>/           the locks of one import, folded from its scope
```

The 16 hex digits are the first characters of the SHA-256 of the scope, so the folder changes when the scope does. Nothing outside the CLI writes here or to the warehouse: a write from elsewhere can leave a pass and its checkpoints disagreeing.

## Rules

- Turn a connector on again with `enable`, never with a bare `setup --connector <name>`: no narrowing flag means everything, so it clears a narrowed connector and loads it again. Read `narrowing` in `status --json` before you run `setup`, and give every flag that it should keep.
- To stop an import, use `disable`. It deletes nothing.
- Run `delete <connector> --data` only when the user asked to delete that data. Under `--json` it does not ask, so run it with `--dry-run` first and tell the user the number of rows. It refuses a connector that is on. It deletes the rows, the files and the text read out of them, and leaves the selection, so a later `enable` loads the same selection from the start. Rows that the app no longer has do not come back.
- A `setup` that changes a scope clears that connector's rows, so the next sync starts from nothing. Tell the user before doing it, and expect the next pass to be long: widening a date range is the common case.
- Prefer `sync` for a one-off question, and neither when a watch already keeps the data current: check `loaded.currency` before syncing, since a sync of a `closed` one brings nothing newer.
- Everything here can be rebuilt by syncing again, so a broken import has one fix: sync it, or set it up again. Do not repair its files by hand.
- Reply with what changed for the user, not with the raw lines: which connectors are now imported, how fresh each one is, and what the user must do about any failure.

## Done when

- The selections in `status` are the ones the user asked for, and nothing they wanted is missing from them.
- Every connector the question depends on has a freshness that can be stated, `loaded.currency`, or `loaded.lastSuccessAt` when its `kind` is `live`, or a failure whose remedy was passed on.
- Anything left unsynced, unwatched or narrowed is named as such, in terms the user can act on.
