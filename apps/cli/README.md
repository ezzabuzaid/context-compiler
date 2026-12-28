# Context Compiler CLI

The CLI imports the apps on this Mac into the Postgres warehouse on devbox and keeps the imports current. You turn connectors on with `setup` or `enable`. Then `sync` loads them, and an agent reads the result with `psql` as `agent_reader`.

```sh
npx nx run cli:install-app        # builds Context Compiler.app into ~/Applications
context-compiler [--directory <path>] <command>
```

`install-app` first refuses to deploy while this repository's or `../elt`'s sources or manifests have uncommitted or untracked changes (`cli:deploy-check`), since the app bundles both shared checkouts. It then signs the app with the team's Developer ID, links `context-compiler` in `~/.local/bin` and, when the background watch of the default folder runs, restarts it on the new version. From a checkout, `npx nx run cli:start -- <command>` runs the same commands with `node`.

Context Compiler.app holds two programs. Its executable, `Context Compiler`, is the Electron app of `apps/desktop`: a menu bar item and a window with a page for Overview, for Setup and for each connector, which it draws from `context-compiler status --watch --json`. Beside it, `Contents/MacOS/context-compiler` is this CLI, which the link in `~/.local/bin` and the background watch run. `install-app` stops the background watch and quits a running Context Compiler. Then the new version runs `warehouse apply`, whether the watch ran or not, and only after that the app is replaced. At the end the watch starts again when it ran before, and the app opens in the background. When the warehouse cannot be reached or refuses the change, for example because a table that the new version removes still has rows, `install-app` fails with that message, the old app stays, and what ran before runs again.

The installed app writes its errors and the warnings and errors of its page to `~/Library/Application Support/Context Compiler/Desktop/logs/main.log`.

`RELEASE_TAG=v1.2.3 npx nx run cli:app` builds a release: the tag is the version in `Info.plist`, `v` and three integers, above `v0.0.0`. With no `RELEASE_TAG` the build is a local one. `Contents/Resources/version.txt` in the app holds what `--version` prints. `npx nx run cli:app --unsigned` builds everything up to the signing, on a Mac without the certificate. That app does not open until `sh apps/cli/scripts/sign-app.sh` signs it, as every other build does at its end.

`npx nx run cli:verify-app` builds the app and checks a copy of it in a temporary folder outside the repository. It checks the Developer ID signature, the hardened runtime and the entitlements of each Mach-O file, that the CLI has the app's designated requirement, that macOS runs the Approvals helper with its profile, the keys of Info.plist, the version and the commits, the Electron fuses, and that the archive holds only the desktop build, whose main process imports only `electron` and Node.js. Then LaunchServices starts the copy hidden (`open -j`) with a temporary home, so no window shows and the focus stays where it is, and the test checks that the window lists the same connectors as the CLI in the bundle, that no window of the app is on screen, that the app ends by SIGTERM after its drain, and that the end of the status feed and the page's errors are in the app's log. macOS keeps an app's defaults by its bundle identifier in your real home, so the copy writes the keys of AppKit and Chromium to `~/Library/Preferences/com.ezzabuzaid.context-compiler.plist`, as the installed app does. It does not need the warehouse. It needs the team's Developer ID in a keychain of the search list, so it is not part of `test`: its file, `app/app.verify.spec.ts`, does not end in `.test.ts`, which the `test` target selects.

### Release a version

GitHub builds, signs, notarizes and publishes a version, from a tag that names the commits of both repositories:

```sh
npx nx run cli:release-tag -- v1.2.3   # makes the tag; both checkouts are clean, pushed and on one version of @zukhruf
git push origin v1.2.3                 # starts the workflow
```

`.github/workflows/release.yml` has four jobs. Each runs on a machine of its own, because an npm package can change whatever runs after it on its machine:

| Job       | What it does                                                                                              | Right                                         | Runs npm |
| --------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------- |
| `build`   | Refuses a commit that is not on main, and builds the app without a signature.                             | none                                          | yes      |
| `sign`    | Signs, notarizes and packs the app, and never runs it. Only a tag `v*` can use its environment `release`. | the certificate and the App Store Connect key | no       |
| `verify`  | Checks the app out of the download, and runs it with `cli:verify-app`.                                    | none                                          | yes      |
| `publish` | Publishes the download as a GitHub release.                                                               | writes to this repository                     | no       |

The app goes from job to job as an artifact, and each job compares its SHA-256 with the one that the job before it gave. The jobs run these scripts of `scripts/`, which a person can also run from the workspace root:

| Script                  | What it does                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import-certificate.sh` | Puts the certificate into a new keychain. The workflow deletes it after the signing.                                                                          |
| `unpack-app.sh`         | Unpacks the app of the first job, and refuses one with a link that leads out of it or with a version that is not the tag's.                                   |
| `sign-app.sh`           | Signs the built app with the team's Developer ID. `cli:app` runs it too, so a local build and a release have the same signatures.                             |
| `notarize.sh`           | Has Apple notarize the built app, and staples the ticket to it.                                                                                               |
| `package-release.sh`    | Makes the arm64 zip in `out/release`.                                                                                                                         |
| `verify-release.sh`     | Puts the app out of the zip in the place of the built app, and checks that the team signed it, Gatekeeper's verdict and the ticket.                           |
| `publish-release.sh`    | Makes a draft release with the zip, its SHA-256 file and notes that name the version and the commits, and publishes it when GitHub gives back the same files. |

GitHub has too few arm64 Macs: a job that gets none within 15 minutes ends as `cancelled`, with no step. `.github/workflows/rerun-unstarted-jobs.yml` runs such a job again by itself, up to 25 times. A job that failed is not run again. Run it and the jobs after it by hand, within a week, while the artifacts are there:

```sh
gh run rerun <run id> --failed                                # each job that did not succeed
gh run view <run id> --json jobs --jq '.jobs[] | {name, databaseId}'
gh run rerun --job <databaseId>                               # one job
```

`publish` deletes the draft of a run that failed, and refuses a tag that is already published.

Started by hand (`gh workflow run release.yml -f elt=<commit of elt>`), the workflow runs `build` alone and needs no secret.

`app/approvals/Approvals.provisionprofile` lets the Approvals helper use its keychain access group, and `sign-app.sh` puts it into the helper. It is no secret: every copy of the app holds it. It ends on 2044-12-08 and names the team's Developer ID certificates of 2026-12-13, so a newer certificate needs a new profile.

### Install a release

```sh
npx nx run cli:install-release -- v1.2.3   # with no version, the release that GitHub marks as the latest
```

`install-release` needs a `gh` that is signed in. It downloads the zip and its SHA-256 file into `out/release`, compares the two, checks the app with `verify-release.sh` and then replaces the installed app as `install-app` does, with `install-app.sh`. It does not run `cli:deploy-check`, because a release comes from pushed commits, whatever the checkouts hold. It fails before it touches the installed app when there is no such release, the release is a draft, GitHub cannot be reached, the sum does not match, the team did not sign the app, or Gatekeeper refuses it.

An older release installs too, and what only the newer version stored in the warehouse and in `settings.sqlite` can be lost. When the warehouse cannot go back to the older shape, the install fails and the installed app stays. When the older app cannot open the settings after the install, install the newer release again.

### Commands

| Command                               | What it does                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup`                               | Turns connectors on. Flags narrow each one to accounts, collections or dates.                                                                        |
| `enable <connector...>`               | Turns connectors on with the selection each one had, or with everything.                                                                             |
| `disable <connector...>`              | Stops the import of connectors. Their data and their selections stay.                                                                                |
| `options <connector>`                 | Lists the account and collection IDs for the narrowing flags.                                                                                        |
| `delete <connector> --data`           | Deletes what a connector that is off stored. `--dry-run` only counts its rows.                                                                       |
| `sync`                                | Loads each enabled connector one time. Ctrl-C stops it, and the next sync resumes.                                                                   |
| `sync watch`                          | Loads again each time the store of an app changes, until you stop it.                                                                                |
| `sync watch start`, `restart`, `stop` | Runs `sync watch` in the background as a launchd job of your user.                                                                                   |
| `status`                              | Shows each connector, whether it is enabled, its selection, and its last sync.                                                                       |
| `status --watch`                      | The same, and then each connector whose status changes, until you stop it.                                                                           |
| `speech-model <id>`, `off`            | Transcribes audio with a speech model that is on this Mac, or stops that.                                                                            |
| `google sign-in`                      | Signs in to Google in the browser. `--client <file>` signs in with that OAuth client and keeps it.                                                   |
| `warehouse apply`                     | Creates or updates the tables and views of the warehouse, as `install-app` does.                                                                     |
| `notify after <limit>`                | Saves how long a connector fails before you hear of it: `1h`, `6h`, `1d` or `never`. You hear of a missing permission at once, but not with `never`. |
| `notify snooze <kind> <name>`         | Saves that you hear nothing for a day of a `connector` that fails or a `permission` that is missing.                                                 |
| `approve <folder>`                    | In the app only: approves your connector in a folder of `Connectors`, as it is now.                                                                  |

`--json` prints JSON and never prompts. `--help` gives the flags of each command. `context-compiler --version` prints the version, and the commit of this repository and of elt that it is built from, with `(uncommitted changes)` after a commit whose tree had some. A local build, and a checkout, have the version 0.0.0.

A command that fails exits with 1 and writes the reason to stderr. With `--json`, the last line of stdout is then `{"error":"…"}`. Three commands also exit with 1 when they do not fail as a whole, and then print their usual answer: `sync` when a connector did not load completely, `status` when it cannot reach the warehouse, and `setup` when it saved the selection but could not clear what the connector had stored.

`notify` saves what you chose, and looks for no problem itself.

The first Ctrl-C, SIGTERM or SIGHUP stops the work of a command and its cleanup runs; then the process dies by that signal, so `sync && next` does not run `next`. A second one ends the process at once. While `sync` or `sync watch` shows its progress in a terminal, the progress reads the keys itself, so a typed Ctrl-C ends the process at once, also by SIGINT.

## Turn connectors on and off

```sh
context-compiler disable mail                          # stops the import of Mail
context-compiler enable mail                           # Mail resumes
context-compiler setup --connector mail --account <id> # Mail loads only this account
```

Each command changes only the connectors that you name. The other connectors stay as they are.

- `disable` stops the import of a connector, and a pass that runs stops within seconds. The rows in the warehouse, the selection and the checkpoints stay.
- `enable` turns a connector on with the selection that it had: its accounts, collections, dates and attachments choice. The import resumes from its checkpoints. A connector that had no selection loads everything.
- `setup --connector <name>` saves a new selection for the connector and turns it on. When the new selection is different from the saved one, it replaces the import: `setup` clears what the connector stored, and the next sync loads it again from the start. This is also true for a connector that is off. When the selection is the same, the rows stay; the order of the ids makes no difference. When the clear fails, for example because the warehouse is away, the selection is saved, and `setup` says why and exits with 1. With `--json`, `uncleared` names each such connector with its `error`; it is empty when all is well. `status` then shows the connector as `failed` with the reason. The next sync, or background sync by itself, clears it before it loads.
- `setup --connector mail` with no narrowing flag means everything. If Mail was narrowed, this command clears what it stored, and the next sync loads all of Mail. To turn on a narrowed connector again, use `enable`.
- `setup` with no `--connector` asks you in the terminal. A connector that you clear in the list is turned off, and its data stays.

`options <connector> --json` prints one array with one entry for each list that the connector can be narrowed by: `scope` is `accountIds` (the flag `--account`) or `collectionIds` (the flag `--collection`), and `options` has the `id` and the `label` of each choice. A saved id that the app no longer has is in the list too, with the id as its label.

## Delete what a connector stored

```sh
context-compiler disable mail                  # the data stays
context-compiler delete mail --data --dry-run  # counts the rows and deletes nothing
context-compiler delete mail --data            # deletes them
```

`delete <connector> --data` deletes the rows of the connector, the copies of its files, and the text that was read out of them. The selection stays, so `enable` loads the same accounts, collections and dates again from the start. The data in the app does not change, but rows that the app no longer has do not come back.

The connector must be off, else the command fails. In a terminal it says how many rows there are and asks once. With `--json`, or with no terminal, it does not ask. Both forms print `{ "connector": "mail", "rows": 1200 }`: the rows that it counted, or the rows that it deleted. A deletion that was cut short, for example because the warehouse went away, is finished by the next `sync` of all connectors or by background sync, also while the connector is off.

## Read the status

`status --json` prints one object: `type` is `snapshot`, `warehouse` is `reachable`, and `connectors` has each connector. Two fields of a connector, on or off, are about its selection:

- `narrowable` says what the connector can be narrowed by. `lists` has the `scope` and the `title` of each list, and `none`, which says what no choice in it imports: `everything` or `nothing`. `datedBy` says what the dates select by, and is `null` when the records have no date. `storesFiles` says whether `--no-attachments` changes anything. It is `false` for a connector of your own that has not named its streams yet; `status --watch` then gives the connector again when it did.
- `narrowing` is what you saved: `accountIds`, `collectionIds`, `since`, `until` and `attachments`. A field that is `null` has no choice. The two days are days of this Mac's clock, and both are imported whole. `narrowing` is `null` for a connector that was never set up.

Each connector also has `group`, which says what the connector reads: `apple` (an Apple app), `macos` (macOS itself), `apps` (another app on this Mac), `web` (a website), or `own` (a connector that you added, or one that is not loaded). `excludes` lists what the connector declares that it leaves out.

`kind` is `on` or `off`. A connector that is off has `kept`, which says whether the warehouse still holds rows of its streams: `{ "kind": "data" }`, or `{ "kind": "nothing" }` when nothing loaded, or when `setup` or `delete` cleared them.

A connector that is on has `state`, which says how its newest pass ended:

| `state.kind` | Meaning                                                                                                           | Other fields                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `waiting`    | It did not load completely yet, and nothing failed.                                                               | `for`: `first-sync` or `new-selection`            |
| `synced`     | It loaded completely.                                                                                             | `loaded`                                          |
| `partial`    | Some of its streams, or one of its sources, did not load.                                                         | `loaded`, `failingSince`, `endedAt`, `cause`      |
| `failed`     | None of its streams loaded, it could not start, or a permission is missing, also when some of its streams loaded. | `loaded`, `failingSince`, `endedAt`, `cause`      |
| `syncing`    | A pass runs now.                                                                                                  | `before`, one of the states above, and `progress` |

- `for` is `new-selection` when a new selection removed what the connector had loaded, else `first-sync`, also after `delete`.
- `loaded` has `lastSuccessAt`, when its last complete pass ended, and `currency`, which says how current the data is. It is `null` while no pass loaded everything.
- `currency.kind` is `live`, `as-of` or `closed`, from what the source of each loaded stream answered last. `closed` means that the app that writes one of the streams does not run: `app` is its name, `bundle` its bundle identifier, and nothing newer comes until it runs. `as-of` means that an app or macOS writes one of the streams only at times. `live` means neither. `at`, which `live` does not have, is when the oldest of the streams that are `closed`, or `as-of`, last matched its store.
- `endedAt` is the time when the pass that failed ended. A connector that could not start has no `endedAt`.
- In a `cause` of the kind `streams`, `failed` lists each stream that did not load completely. Its `state` is `failed`, or `partial` when a part of the stream loaded.
- `failingSince` is the start of the first pass that failed after the last good one. For a connector that could not start, it is the time of the first such failure. For one that `sync` or `sync watch` could not load, for example because its folder is gone, it is the time when they first missed it. Nothing imports such a connector, so each `status` shows this failure until its next import starts. For one that only this `status` does not load, it is the time when a `status` first missed it. When another installation of the CLI, such as a checkout, loads that connector, this second time starts again. Both times start again when you turn the connector off and on.
- `cause.kind` says why. `streams` has `of`, the number of streams, and `failed`, the name and the error of each stream that failed. `connection` (a source failed with no stream to name), `every-stream` and `not-connected` (it could not start, or its folder is gone) have `error`. A cause that the CLI knows more of has its own `kind`, such as `no-access` with the `permission` that is missing; one that it knows no more of is `every-stream`, or `connection` when none of the streams that it copies now failed.

When `status` cannot reach the warehouse, or the warehouse does not answer within 30 seconds, it exits with 1 and writes the reason to stderr. `warehouse` is then `unreachable`, `error` is the reason, and each connector has only what the settings know: its name, its title, its `group`, its `excludes`, its `narrowable`, its `narrowing` and its `kind`. It has no `state` and no `kept`.

`status --watch --json` prints one JSON object on each line. The first line whose `type` is `snapshot` is the object of `status --json`. Each other line is one of these:

- `{ "type": "connector", "status": … }`: the whole new status of one connector.
- `{ "type": "warehouse", "state": "unreachable", "error": … }`: the warehouse cannot be reached. The last status of each connector can be old.
- A new `snapshot`, which replaces the connectors of every line before it. It comes when the warehouse can be reached again, and when a selection changes while it cannot.
- `background-sync`, `permissions`, `voice-notes`, `google`, `instagram` or `alerts`: the whole new state of that part. A part that the CLI cannot read prints no line, so a missing line means that its state is not known.
- `{ "type": "bookmark", "read": … }`: the lines before it have all that `status --watch` read again. It also comes when nothing changed or when a part could not be read, so you can stop waiting for a change. `read.kind` is `settings` (with `connectors`), `pass` (a pass started or ended) or `progress` (with `connector`), `upstream` (with `connector`: what a source of it says of its app changed, as when the app was opened or closed; it comes with a pass or without one), `background` (a `sync watch start`, `stop` or `restart`), `run` (a run of the background job started or recovered), `setup`, `alerts`, or `everything`: after the first read, and when a change may have been missed.

The first `snapshot` can come after a line of such a part, or after a `bookmark`, since no part waits for another.

A line comes when a command changes the settings, when a pass starts or ends in any process of this Mac, or when `sync watch` learns that the app of a connector was opened or closed, which it asks at most once a minute. The processes tell each other through `settings.sqlite`, so nothing asks the warehouse while nothing changes. A pass whose process was killed shows `syncing` until the next change of its connector. `status --watch` ends by the signal that stops it, and with 0 when the reader of its output is gone. A new one starts with a new snapshot. When you turn on a connector whose folder you added while `status --watch` or `sync watch` runs, each of them loads it then.

`status` ignores a pass that was stopped, for example by a restart, a sleep or Ctrl-C. The connector shows its newest pass that was not stopped, and `waiting` when there is none. When a connector fails to connect, or its folder is gone, its state is `failed`, and `loaded` still shows what loaded before.

## Where the data goes

Every import loads into the one Postgres warehouse on devbox: one view for each stream in `marts`, and `marts.catalog` describes each column. The selections are in `settings.sqlite` in `~/Library/Application Support/Context Compiler/Imports`. `--directory <path>` selects a different folder.

`warehouse apply`, `delete`, `sync`, `sync watch start` and `sync watch restart` create or update the tables and views of the warehouse, so they need to reach it, and so does `setup` when it replaces an import. `warehouse apply` does nothing else. `sync watch` and `status` do not change them. `enable` and `disable` change only `settings.sqlite`. When one connector fails in `sync watch`, `status` shows the error, and the other connectors keep loading.

## Things to know

- `sync` and `sync watch` run at most two passes at a time, and the other passes wait. A pass loads one source of a connector, and one pass of a large source, such as Calendar, can use about 450 MB of memory.
- A sync clears one stream of a connector and loads it again from the start when a new version changed the stream so that its stored rows cannot stay: its key changed, or a column got a type or a shape that the stored rows do not fit. `sync watch` does this within seconds and does not wait for a change of the app. Rows that the app no longer has are then lost. The other streams keep their rows.
- `sync watch` loads only while the Mac is fully awake. In a dark wake (Power Nap), the Mac sleeps again within seconds, so the watch starts no pass there. When the Mac leaves its full wake or goes to sleep, the watch stops its passes. At the next full wake, each connector loads again from where it stopped.
- macOS gives a launchd job's access to the program the job runs, not to the terminal. Started from the app, the job runs Context Compiler.app, so add the app to Full Disk Access; started from a checkout, it runs `node`. `sync watch start` names the program. Then run `sync watch restart`. The app holds two programs: its executable, the Electron app, and the CLI at `Contents/MacOS/context-compiler`, which the job runs. The CLI's JavaScript is embedded in its signed single executable, and the CLI is signed with the app's identifier and team, so the one grant covers both programs, reaches no other program and stays after a rebuild.
- The app loads a connector of your own from `~/Library/Application Support/Context Compiler/Connectors/<folder>` only after `approve <folder>`. macOS asks you to authenticate. Its code runs with the app's Full Disk Access, so the app runs a module only when it matches your approval, and a changed or new module needs a new approval.
- Calendar downloads attachments from Google Drive and Gmail. For that, download a Google OAuth client of the type Desktop app and run `google sign-in --client <file>`, which opens a browser for consent and then saves the client as `~/.config/context-compiler/client_secret.json`. Without a sign-in, the first Calendar sync in a terminal opens the browser. Google lets the refresh tokens of a client whose consent screen is in 'Testing' expire after 7 days, so publish the consent screen 'In production' ([OAuth 2.0 token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)).
- `speech-model <id>` turns on audio transcription with a speech model that is on this Mac. The id is the store of the model and its id in that store, such as `'Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf@11a54d6:Q8_0'`; an id that is not installed is refused with the ids that are. `speech-model off` turns it off. The text of audio goes into the `marts.<connector>_attachment_text` view, such as `whatsapp_attachment_text`.

The [root README](../../README.md#permissions) lists the access that each connector needs.
