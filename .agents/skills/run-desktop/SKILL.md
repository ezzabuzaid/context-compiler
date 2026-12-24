---
name: run-desktop
description: Starts the real desktop app of Context Compiler with no window on screen, shows each state of its page and takes screenshots, on a stand-in for the CLI. Use while you change apps/desktop, to see the app or a state of its page, and when desktop:e2e fails on a baseline.
---

# Run the desktop app and look at it

A test reads text; it does not see a page that is white on white.

1. Run `npx nx run desktop:start:hidden` in the background. It starts the real app with no window on screen, and stopping it ends the app. It runs beside a `desktop:start` that the user has open, and shares its dev server. Its CLI is the stand-in `apps/desktop/states/cli.ts`, so it never reads or changes the user's connectors.
2. Attach with `agent-browser --session <name> connect 5738`, then look with `snapshot` and `screenshot <path>`. The page reloads when you save a file of `src/renderer`. After a change in `src/main`, `src/preload` or `src/status.ts`, start the command again.
3. Show a state with `npx nx run desktop:state --output-style=static --name=<state>`, and look at each state that your change touches. Without a name the command fails and lists the states. They are in `apps/desktop/states/states.ts`, each as what the CLI does; give a new look of the page a state there.
4. Read `apps/desktop/dev.log`: the page's errors with their file and line, Vite's errors and the main process's stderr. It starts empty with each dev server. `The status feed ended: … (exit code 0)` is no error: `desktop:state` ends the stand-in to show the next state.
5. Then run `npx nx run-many -t test e2e typecheck -p desktop --output-style=static`, and `npx nx run cli:verify-app` after a change to the packaging.

Port 5738 is taken when another session looks at its own change: wait for it, and do not stop it.

## Baselines

`desktop:e2e` opens each state and fails on an accessibility finding of axe and on any pixel that differs from the state's baseline in `apps/desktop/e2e/baselines/darwin`. The failure names the new screenshot and an image that marks the difference. Look at the screenshot. When the page should look so, approve it with `npx nx run desktop:approve --name=<state>`, or `--name='*'` for every state that failed, and commit the baseline with the change. An update of Electron or macOS can change every baseline. The baselines have the light theme only, because the app does not set the `.dark` class yet.
