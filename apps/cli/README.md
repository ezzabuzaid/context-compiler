# Context Compiler CLI

The CLI imports the apps on this Mac into the Postgres warehouse on devbox and keeps the imports current. You select the connectors one time with `setup`. Then `sync` loads them, and an agent reads the result with `psql` as `agent_reader`.

```sh
npx nx run cli:install-app        # builds Context Compiler.app into ~/Applications
context-compiler [--directory <path>] <command>
```

`install-app` first refuses to deploy while this repository's or `../elt`'s sources or manifests have uncommitted or untracked changes (`cli:deploy-check`), since the app bundles both shared checkouts. It then signs the app with the team's Developer ID, links `context-compiler` in `~/.local/bin` and, when the background watch of the default folder runs, restarts it on the new version. From a checkout, `npx nx run cli:start -- <command>` runs the same commands with `node`.

| Command                               | What it does                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `setup`                               | Selects the connectors. Flags narrow each one to accounts, collections or dates.    |
| `options <connector>`                 | Lists the account and collection IDs for the narrowing flags.                       |
| `sync`                                | Loads each selected connector one time. Ctrl-C stops it, and the next sync resumes. |
| `sync watch`                          | Loads again each time the store of an app changes, until you stop it.               |
| `sync watch start`, `restart`, `stop` | Runs `sync watch` in the background as a launchd job of your user.                  |
| `status`                              | Shows each connector, whether it is enabled, and its last sync.                     |
| `approve <folder>`                    | In the app only: approves your connector in a folder of `Connectors`, as it is now. |

`--json` prints JSON and never prompts. `--help` gives the flags of each command.

The first Ctrl-C, SIGTERM or SIGHUP stops the work of a command and its cleanup runs; then the process dies by that signal, so `sync && next` does not run `next`. A second one ends the process at once. While `sync` or `sync watch` shows its progress in a terminal, the progress reads the keys itself, so a typed Ctrl-C ends the process at once, also by SIGINT.

## Where the data goes

Every import loads into the one Postgres warehouse on devbox: one view for each stream in `marts`, and `marts.catalog` describes each column. The selection is in `settings.sqlite` in `~/Library/Application Support/Context Compiler/Imports`. `--directory <path>` selects a different folder.

`setup`, `sync`, `sync watch start` and `sync watch restart` create or update the tables and views of the warehouse, so they need to reach it. `sync watch` does not change them. When one connector fails in `sync watch`, `status` shows the error, and the other connectors keep loading.

## Things to know

- `sync` and `sync watch` run at most two passes at a time, and the other passes wait. A pass loads one source of a connector, and one pass of a large source, such as Calendar, can use about 450 MB of memory.
- `sync watch` loads only while the Mac is fully awake. In a dark wake (Power Nap), the Mac sleeps again within seconds, so the watch starts no pass there. When the Mac leaves its full wake or goes to sleep, the watch stops its passes, and `status` shows a pass that it stopped as cancelled. At the next full wake, each connector loads again from where it stopped.
- macOS gives a launchd job's access to the program the job runs, not to the terminal. Started from the app, the job runs Context Compiler.app, so add the app to Full Disk Access; started from a checkout, it runs `node`. `sync watch start` names the program. Then run `sync watch restart`. The app's JavaScript is embedded in its signed executable, so the grant reaches no other program and stays after a rebuild.
- The app loads a connector of your own from `~/Library/Application Support/Context Compiler/Connectors/<folder>` only after `approve <folder>`. macOS asks you to authenticate. Its code runs with the app's Full Disk Access, so the app runs a module only when it matches your approval, and a changed or new module needs a new approval.
- Calendar downloads attachments from Google Drive and Gmail. For that, save a Google OAuth client of the type Desktop app as `~/.config/context-compiler/client_secret.json`. The first Calendar sync opens a browser for consent. Google lets the refresh tokens of a client whose consent screen is in 'Testing' expire after 7 days, so publish the consent screen 'In production' ([OAuth 2.0 token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)).
- `--transcription-model <id>` turns on audio transcription with a speech model that is on this Mac. The id is the store of the model and its id in that store, such as `'Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf:Q8_0'`; an id that is not installed is refused with the ids that are. `off` turns it off. The text of audio goes into the `marts.<connector>_attachment_text` view, such as `whatsapp_attachment_text`.

The [root README](../../README.md#permissions) lists the access that each connector needs.
