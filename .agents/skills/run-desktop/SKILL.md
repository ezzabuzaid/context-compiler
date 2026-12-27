---
name: run-desktop
description: Starts the real desktop app of Context Compiler with no window on screen, shows each state of its page and takes screenshots, on a stand-in for the CLI. Use while you change apps/desktop, to see the app or a state of its page, and when desktop:e2e fails on a baseline.
---

# Run the desktop app and look at it

A test reads text; it does not see a page that is white on white.

1. Start your own app: `npx nx run desktop:hidden --name=<your-name>`, in the background. It is the real app with no window on screen, no menu bar item and no notifications, so nobody at the Mac can reach it, and stopping it ends the app. `desktop:e2e` tests what it leaves out. It runs beside a `desktop:start` that the user has open and beside the apps of other sessions. Its CLI is the stand-in `apps/desktop/states/cli.ts`, so it never reads or changes the user's connectors. All of them share one dev server: when several sessions work, `npx nx run desktop:dev` runs already, so do not stop it. It is a copy of the last build, so run `npx nx run desktop:build` first when there is none.
2. Attach with `agent-browser --session <your-name> connect $(head -1 /tmp/context-compiler-hidden/<your-name>/profile/DevToolsActivePort)`, then look with `snapshot` and `screenshot <path>`. The page reloads when you save a file of `src/renderer`.
3. Show a state with `npx nx run desktop:state --output-style=static --app=<your-name> --name=<state>`, and look at each state that your change touches. Without a state the command fails and lists them. They are in `apps/desktop/states/<area>.ts`, each as what the CLI does and how to get there; give a new look of the page a state there.
4. Read `/tmp/context-compiler-hidden/<your-name>/profile/logs/main.log`: the errors of your page with their file and line. `app.log` in the same folder has the main process's stderr. Vite's errors are in `apps/desktop/dev.log`, which every session shares, so read only the lines about your files; it starts empty with each dev server. `The status feed ended: … (exit code 0)` is no error: `desktop:state` ends the stand-in to show the next state.
5. After a change in `src/main`, `src/preload` or `src/contract`, run `npx nx run desktop:build`, then start your app again. Only one session may build at a time.
6. While other sessions change the app, check your files alone: `npx nx run desktop:own --output-style=static --files='<path or glob> <path or glob>'`. It runs prettier, eslint, tsc and knip, writes no file and fails only for a finding in those files.
7. When no other session changes the app, run `npx nx run-many -t test e2e typecheck -p desktop --output-style=static`, and `npx nx run cli:verify-app` after a change to the packaging.

## Baselines

`desktop:e2e` opens each state and fails on an accessibility finding of axe and on any pixel that differs visibly, by more than pixelmatch's default color tolerance, from the state's baseline in `apps/desktop/e2e/baselines/darwin`. The failure names the new screenshot and an image that marks the difference. Look at the screenshot. When the page should look so, approve it with `npx nx run desktop:approve --name=<state>`, or `--name='*'` for every state that failed, and commit the baseline with the change. An update of Electron or macOS can change every baseline. Each state has two: `<state>.png` in the light theme and `<state>-dark.png` in the dark one, and `--name='<state>*'` approves both.
