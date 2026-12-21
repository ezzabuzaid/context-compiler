---
name: run-context-compiler
description: Runs the Context Compiler CLI on this Mac, which imports what the Mac's apps keep on disk into the one Postgres warehouse on devbox and keeps it current. Covers installing the checkout when it is missing, choosing connectors, loading them with sync, keeping them current with sync watch, and reading status as JSON. Use when someone asks to set up, import, sync, refresh, schedule or troubleshoot the Context Compiler imports, when a sync failed or seems stuck, when a question about mail, messages, WhatsApp, Slack, Teams, calendar, contacts, notes, reminders, browsers, Books, calls, notifications, Wallet or Mac activity needs a newer import first, or when an agent must know how fresh the imports are. Reading an import to answer a question is the query-imports skill.
---

# Run the Context Compiler CLI

The CLI imports what the Mac's apps keep on disk into one Postgres database on devbox, the warehouse, and keeps it current. Agents read it with psql as `agent_reader`, in the views `marts.<connector>_<stream>`. Its commands are the only way to change what is imported.

Reading those imports to answer something is a different job: the `query-imports` skill in this repository (`../query-imports/SKILL.md`) is the reader's guide, and this skill stops where that one starts.

## Before the first command

This file ships inside the CLI's checkout, three folders above it (`<repo>/.agents/skills/run-context-compiler/SKILL.md`). Copied anywhere else, the checkout is wherever the user cloned it: ask, and never guess a path or go looking for one on the disk.

From the checkout, `npx nx run cli:start -- --json status` is the cheapest readiness check: it builds and prints every connector. That first build takes minutes.

When there is no checkout, or the command fails because the tree was never installed — `node_modules` missing, or the build failing on elt's exports — installing it is the user's call: where the clone lives is theirs to choose. Say these steps and stop, unless they ask you to run them.

1. Clone [elt](https://github.com/ezzabuzaid/elt) and [context-compiler](https://github.com/ezzabuzaid/context-compiler) side by side, on macOS 27 with Node.js 26. An elt checkout that already exists can stand in for the clone: link it as that sibling, `ln -s <path> ../elt`, instead of keeping a second copy. Do not repoint the `workspaces` globs in `package.json` to reach it: that is a tracked change, and the lockfile follows it.
2. In `elt`: `npm install`, then `npx nx run-many -t build`. The CLI does not build against an unbuilt elt, and the failure names elt's exports rather than the missing build.
3. In `context-compiler`: `npm install`. Nothing is published to npm, so there is no other way in.

The README's Start section (`../../../README.md#start`) is the canonical copy of this; its Permissions section lists the access each connector needs.

## Running it

Run every command as `context-compiler <command>` once `npx nx run cli:install-app` has installed Context Compiler.app, or from the checkout, where the workspace and its linked packages are:

```sh
npx nx run cli:start -- <command>
```

`start` builds first, so the first run is slow. A built copy runs as `node apps/cli/dist/main.js <command>`. The CLI refuses to run anywhere but macOS.

## Three facts that explain the rest

- **One selection.** `setup` writes the whole selection, never a delta. A connector you leave out is no longer imported, and its import is deleted. That is why `setup --connector mail` can silently drop everything else: to add a connector without losing the rest, name all of them.
- **One import per scope.** An import is folded from its connector, its accounts, its collections, its dates and its attachment choice. Narrowing a connector therefore starts a different import and deletes the earlier one rather than migrating it: the data is rebuildable by syncing, so nothing is carried over.
- **One owner per import.** Every process that imports, a sync or a watch, takes a claim on an import. A second sync of the same import waits for the running pass and shows its result; a sync of an import a watch owns skips it and reports `watched`.

## Commands

| Command                         | What it does                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `status`                        | Every connector, enabled or not, with its scope, pass state and freshness.    |
| `options <connector>`           | The account and collection IDs that `setup` can narrow to.                    |
| `setup`                         | Choose the connectors and narrow them; prompts unless `--connector` is given. |
| `sync`                          | Run one pass of each selected connector, or of the `--connector` ones.        |
| `sync watch`                    | The same, again on each change the apps report, until stopped.                |
| `sync watch start/restart/stop` | Run `sync watch` with no terminal, at each login, as a launchd job.           |
| `approve <folder>`              | In Context Compiler.app only: approve your connector folder as it is now.     |

Every command takes `--json`, which prints JSON and never prompts. Two options belong to the program, not to a command, and must come before the command name: `--directory <path>` picks another store, and `--transcription-model <id|off>` sets the speech model used for audio, by its id, such as `Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf:Q8_0`; a missing id is refused with the installed ids. After the command name they fail as unknown options.

## Set up a connector

Do this in order; each step answers what the next one needs.

**1. Learn the names.** `status --json` lists every connector the CLI knows, with `enabled` saying which are imported: `accounts`, `activity`, `arc`, `books`, `calendar`, `call-history`, `chrome`, `clock`, `contacts`, `dia`, `edge`, `instagram`, `mail`, `messages`, `notes`, `notification-center`, `opensooq`, `reminders`, `safari`, `slack`, `teams`, `wallet`, `whatsapp`.

**2. Learn what it can be narrowed to.** `options <connector> --json` returns groups of choices, each with the flag that sets it (`--account` or `--collection`) and the IDs. Listing them opens the app on some connectors, so this is where macOS usually asks for access first.

```sh
npx nx run cli:start -- --json options mail
```

**3. Write the selection.** Repeat `--connector` for each connector. The narrowing flags belong to the `--connector` before them, in the order typed, so a flag typed before any `--connector` is an error and one after `--connector slack` narrows Slack, not Mail. Dates are `YYYY-MM-DD` on this Mac's clock: `--since` includes that day and `--until` includes the whole of it.

```sh
npx nx run cli:start -- setup \
  --connector mail --collection Inbox --since 2026-01-01 \
  --connector slack --connector calendar \
  --sync
```

`--no-attachments` applies to the connector before it and imports metadata without the attachment files. `--sync` saves, then runs one pass of everything selected; without it, nothing is imported yet.

A scope the connector cannot honor is refused with its reason: a collection on a connector that has none, a date range on one whose records carry no date, or a start that does not precede its end. Fix the flag rather than working around the refusal.

With no terminal, or under `--json`, `setup` without `--connector` fails with "Name the connectors to import with --connector" instead of prompting. A prompt-driven setup needs a terminal, and Ctrl-C there saves nothing and exits 130.

**4. Import.** `sync`, or `sync --connector mail messages`; with nothing selected it fails with "No connectors are set up; run: setup". This is where a missing macOS grant usually surfaces, because the first pass is the first real read. A connector that fails names its remedy in the error; the grant belongs to the program that reads, which is the terminal app running the CLI. The permission table in the repository README (`../../../README.md#permissions`) says which grant each connector needs.

A pass reads what the apps have written on disk. Slack, Teams and WhatsApp save only what their running app loaded on this Mac, so a pass over a closed one imports nothing new: say that rather than reporting it current.

## Read what a sync printed

Without a terminal, a sync prints one JSON object per line as each connector's pass ends, plus `removed`, `interrupted` or `watched` lines for imports it did not run, and a `cleared` line (`connector`, `stream`, `status: 'cleared'`, `error`) for each copy whose stream changed since its last load, which the import cleared to load again from the start. A pass line has `connector`, `status`, `seconds`, `error`, and `streams` (each with `stream`, `written`, `deleted`, `errors`).

- `succeeded`: the pass loaded. `written` counts rows written, `deleted` rows removed.
- `partial`: some copies loaded and some failed. `error` names each failure once, with the streams it took.
- `failed`: no copy loaded. `error` carries what the user must do, when the user can do anything.
- `cancelled`: another setup removed the connector mid-pass. Not a failure.
- `watched`: a sync watch owns this import, so this sync left it alone. Not a failure.
- `interrupted`: the pass it waited for stopped first.
- `cleared`: a stream changed its declarations (for example its primary key), so the import dropped that copy's rows and loads it again. Not a failure; `error` says what changed.

The exit status is 0 when every pass it ran succeeded or was cancelled; a `removed` or `watched` import does not change it. A `failed` or `partial` pass, or an import reported `interrupted`, makes it 1, and such a sync usually still imported most connectors, so read the lines rather than the status.

Ctrl-C is safe. What committed stays and the checkpoints resume it on the next sync, so an interrupted import grows complete rather than starting over.

## Keep it current

Two ways, and only one process may own an import at a time:

- **In a terminal:** `sync watch`, or `sync watch --connector mail`. It runs a pass now, then one per change, until Ctrl-C. Use it while the user is watching, or under a supervisor the user already has.
- **In the background:** `sync watch start` installs a launchd job for this store that runs the same command at each login and restarts it if it dies. This is the one to leave behind.

macOS charges the background job's reads to the program the job runs, not to the terminal: connectors that worked in the terminal fail there until that program has Full Disk Access. Started from Context Compiler.app (`npx nx run cli:install-app`, then `context-compiler sync watch start`), the job runs the app, and the user grants the app once; the grant stays after a rebuild or a Node upgrade. Started from a checkout, it runs `node`. `start` prints the program to grant, `sync watch restart` restarts the job once the grant is given, and `sync watch stop` removes it. The job's own errors, and one timed line for each step of each stop (the cause, each connector's watch ending, the helpers and pools closed, the exit; read it when `launchctl list` shows a last exit of -9), go to `sync-watch.log` in the store root; the passes show in `status`.

A watch follows the selection: a connector a later `setup` adds starts being watched within a second, and one removed or narrowed ends its watch.

## Read status

`status --json` returns an array, one object per connector, enabled ones first. The fields that matter:

| Field           | Meaning                                                                   |
| --------------- | ------------------------------------------------------------------------- |
| `enabled`       | Whether `setup` selected it.                                              |
| `selection`     | The saved narrowing, in words.                                            |
| `state`         | `never`, `running`, `succeeded`, `partial`, `failed` or `cancelled`.      |
| `lastSuccessAt` | When its last pass loaded.                                                |
| `currentAsOf`   | When what it loaded last matched the app's store: the freshness to quote. |
| `error`         | The failure and its remedy, or null when the connector is fine.           |
| `streams`       | Each stream's state and freshness, for when only some of them failed.     |

`status` exits 0 even when a connector failed, so treat `error` and `state` as the answer, not the exit status. A `running` state can be a pass a killed sync left behind: compare `lastSuccessAt` before saying it is importing now.

## Where everything lives

The imported rows, the copied attachments, the checkpoints and the sync history live in the warehouse, the Postgres database `context_compiler` on devbox: reader views in `marts` (`<connector>_<stream>`, `sync_status`, `stream_status`), elt's own tables in `_warehouse`. Each connection is named `<connector>:<source identity>`. Readers connect as `agent_reader`, which is read-only; only the CLI on this Mac loads it.

The local store defaults to `~/Library/Application Support/Context Compiler/Imports`; `--directory` moves it, and every path below with it, but not the warehouse: a run with another `--directory` still loads the same warehouse under the same connection names.

```text
Imports/
  settings.sqlite                 the CLI's own selection
  sync-watch.log                  the background job's errors and its stop timeline
  <connector>/<16 hex>/           the locks of one import, folded from its scope
```

The 16 hex digits are the first characters of the SHA-256 of the scope, so the folder changes when the scope does. Nothing outside the CLI writes here or to the warehouse: a write from elsewhere can leave a pass and its checkpoints disagreeing.

## Rules

- Never call `setup` with one `--connector` to add a connector unless the user wants the rest dropped. Read `status --json` first, then name every connector that should stay.
- A `setup` that changes a scope deletes that connector's import, so the next sync starts from nothing. Tell the user before doing it, and expect the next pass to be long: widening a date range is the common case.
- Prefer `sync` for a one-off question, and neither when a watch already keeps the data current: check `currentAsOf` before syncing.
- Everything here can be rebuilt by syncing again, so a broken import has one fix: sync it, or set it up again. Do not repair its files by hand.
- Reply with what changed for the user, not with the raw lines: which connectors are now imported, how fresh each one is, and what the user must do about any failure.

## Done when

- The selection in `status` is the one the user asked for, and nothing they wanted is missing from it.
- Every connector the question depends on has a `currentAsOf` that can be stated, or a failure whose remedy was passed on.
- Anything left unsynced, unwatched or narrowed is named as such, in terms the user can act on.
