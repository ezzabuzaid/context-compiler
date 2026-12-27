---
name: verify
description: Checks a change to Context Compiler by running the real command-line tool or the real desktop app on throwaway data, and shows what came out. Use before committing code of apps/cli, apps/desktop, packages/imports, packages/settings or packages/connectors, and when asked whether a change works.
---

# Verify a change by running it

Tests and type checks do not count here. Run the part that changed, as its user would.

Do not run `sync`, `setup`, `sync watch`, `delete <connector> --data` or `warehouse apply` from the checkout for this. `apps/cli/src/main.ts` names the one real warehouse, so they change it, also with `--directory`. `delete` refuses only a connector that is on, and in a temporary folder each one is off: it deletes the user's real rows, files and their text. `warehouse apply` changes the real tables and views.

## Command-line tool

While the installed app is older than the checkout, run each command of the checkout's CLI with `--directory`, `HOME` and `XDG_CONFIG_HOME` in temporary folders. A command gives the settings store that it opens the tables of the checkout, and the older app needs its own. `--help`, `--version` and a usage error open no store.

```sh
npx nx run cli:build
store=$(mktemp -d)
HOME="$store/home" XDG_CONFIG_HOME="$store/config" node apps/cli/dist/main.js --directory "$store" status --json
```

`status`, `options`, `enable`, `disable`, `speech-model`, `notify after` and `notify snooze` are safe: they change only the settings in `$store`, where every connector starts off. Never leave `--directory` out: the default is the user's own settings. `speech-model` also joins the worker pools of the computer, whose store is in `$HOME/Library/Application Support/zukhruf-pool`, so give it a temporary `HOME`. `google sign-in` is not safe: `--directory` does not move the Google client and grant, which it keeps in `$XDG_CONFIG_HOME/context-compiler`, or in `~/.config/context-compiler` when that variable is not set. It opens the browser when no stored grant covers the sign-in. Run the command that changed, then run it in a way that must fail, such as with an unknown connector. Read the text and the exit code of both. Delete `$store`.

## Desktop app

Start it with the `run-desktop` skill. Look at each state that the change touches, and at one that must fail, such as `warehouse-down`.

## Connector or load

There is no throwaway warehouse to load into by hand. The tests of the package run real passes into a temporary Postgres, so run those, and report the load itself as not proven. The proof comes after the commit and `cli:install-app`: a pass of that connector in `sync_attempts` that began after the install and succeeded. The `query-imports` skill says how to connect.

## Report

Give the commands you ran and what you saw, the failing one included, and name what you did not run. When the same check still fails after three rounds, stop and ask.
