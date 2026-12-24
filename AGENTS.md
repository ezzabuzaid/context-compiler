# Agent rules

## Before a commit

The pre-commit hook (`.husky/pre-commit.ts`) runs `nx sync`, checks the format of the staged files and runs the npm install checks of `@zukhruf/git-hooks` (pins, `.npmrc`, lockfile, one copy of React and of zod, no link to a package outside the repository except `@eltjs/*`, a decision in `allowScripts` for each install script, Dockerfiles, the `package.json` of each touched project). It does not lint the source or type-check. Run `npx nx run <project>:typecheck` for each project you changed before you commit. That target checks the format, lints and type-checks the project, and writes no file; it also fails on a lint warning, except in the projects that `nx.json` names, and for `desktop` on an unused file, export or dependency (knip). Run `npx nx run <project>:format` to format a project in which no other session has uncommitted files, or `npx prettier --write <file>` by path.

The commit-msg hook refuses a breaking-change marker (`!` before the `:` of the subject, or `BREAKING CHANGE:` in the body) and the trailers `Co-authored-by` and `Claude-Session`. The pre-push hook first merges the remote branch when it has commits that yours lacks, then moves `@zukhruf` to the version of `../elt` and Electron to its newest release, when the desktop app passes its tests on it. A step that commits such a move stops the push once; push again. When the merge names an uncommitted file that another session is changing, ask that session; do not drop its changes. No hook builds the pushed commit.

`cli:install-app` first runs `cli:deploy-check`, which refuses to deploy when this repository's or `../elt`'s sources or manifests have uncommitted or untracked changes: the app bundles both shared checkouts, so a deploy from a dirty one installs other sessions' unreviewed code. Commit the changes, or wait for the session that holds them. The check is install-app's only `dependsOn` and the app build is its first command, because Nx starts sibling `dependsOn` tasks in parallel and would build the app while the check runs.

## The library lives in elt

Sources, SDKs, codecs, destinations and elt itself live in [ezzabuzaid/elt](https://github.com/ezzabuzaid/elt). Check it out at `../elt`. This repository uses its packages through the npm workspaces in the root `package.json`.

- Connectors exist to find elt gaps. When a connector needs a capability that elt does not have, fix the gap in elt. Do not work around it in the connector or the host.
- A change that spans both repositories is two commits. Commit elt first, then this repository.
- The npm workspaces of this repository include `../elt/packages/*`, so `package-lock.json` records the manifests of elt's packages. After a change to the dependencies of an elt `package.json`, run `npm install` here again and commit the lockfile. Install here only after the elt manifest change is committed, or the lockfile records an elt state that elt does not have. An elt release moves only the versions of its published packages, so it needs no commit here: this repository asks for them with `"*"`, its links hold, and the next install rewrites those entries.
- Both repositories share one checkout each, and other sessions build from them. An uncommitted change to an elt API breaks this repository's build at once, before any commit. Make the change in this repository right after the elt change, and keep the time between them short.
- Build elt again after you change it (`npx nx run-many -t build` in `../elt`).
- Connector packages in `packages/connectors` are not islands. They describe and import the user's Mac apps, and `Connector` writes to the import store.
- In this repository, "app" means only the real macOS application. The things that users set up, select and import through are connectors. Tool arguments, CLI flags and stored names say connector.

## Stored data is disposable

Every import and checkpoint can be rebuilt by rerunning the pipeline from scratch. Treat that data as cheap.

- Never design around data that is already stored: no backward-compatible schemas, no keeping checkpoint bindings stable, no migration paths, no compatibility shims or defaults left `undefined` for old state.
- Change schemas, identities, bindings, and defaults whenever the design improves; the fix for old output is a fresh run.
- A value that code derives and stores, such as an import folder path in `settings.sqlite`, is old output too when the derivation changes. Do not rewrite stored values into the new form, not even as a consistency check that runs on every open: that is a migration. `Settings.#follow` went this way.
- Do not document migrations between connector versions. Document the current behavior only.

## Separate the concept from the mechanism

When asked why a notion exists, name the requirement it serves, not the code that currently needs it. A line such as `DELETE FROM` shows how a writer overreaches today; it does not make the mode, flag, or field that triggers it a necessary concept. Before relocating or keeping a notion, check whether it is an input to a smaller notion that is the real one.

Before defending a package mechanism, list each consumer with its file and line and say whether it decides something or only displays it. Display text in a host does not justify a lock or a liveness check in a package; a consumer that decides does, until a probe shows another owner can decide it. `SQLitePasses`, once in elt's SQLite destination, went this way: its pass lock fed three status strings in these hosts and one folder guard, and only the guard, moved onto the import's flight, was a requirement.

Before you move, extract or wrap a guard such as a lock, name the failure it prevents as a concrete case with the hosts' real configuration, and say who else prevents it. If no host can cause the case, delete the guard; do not find it a new home.

Before proposing a change to a package's rule, state why the rule exists and what each part is responsible for, from the package's README, its ADRs and the commit that introduced the rule. A rule that blocks your case is not yet a gap. The startup-credits crawl went this way: `LinkReader`'s starting-origin rule, `ListingReader`'s starting-page-only sitemaps and `PaginationReader`'s nav and footer removal were first called three gaps; they are one designed scope ("pages from remote feeds are emitted, but cannot expand an unseeded origin") and one correct job (a list's items exclude site chrome). The ipay gap analysis went this way too: computed datasets over the Context Compiler imports were filed as an elt gap (#3667, removed), but elt's ADR 0001 defines derived data as data whose input the pipeline wrote. An input that another program writes is an upstream, and a source reads it. The SQL Server address went this way too: a lint rule refused elt's import of `mssql`, and that was first called a missing API of `@zukhruf/sql` (#9416). The question to ask first was why elt parses a connection string at all: its one host passes the parts of a login, so the string form went (elt #9891), no package needed an API, and an address with no database no longer compiles.

## Exhaust live verification before calling something unverified

When a live probe finds no instance of a feature, widen it before concluding: scan the full history, not a sample window, and use any earlier evidence that the data exists. Mark behavior unverified only when the environment genuinely cannot produce it, and say what blocked it.

Drive the app yourself before listing manual steps: open URLs, click menus and rows through System Events, and post real mouse events (Quartz `CGEventPost`) where accessibility clicks do not land, as in SwiftUI lists. Hand the user only what macOS reserves for them, such as a privacy prompt, and then as one step.

While the user is at the machine, act without taking it over. Accessibility actions, row selection and row custom actions reach a background app without focus or the pointer. Only a context menu needs the app frontmost; bring it forward for a second or two after the input has been idle, then give focus back to the app the user was in. Never post a real click unless the target app is frontmost.

## Remove before you add

When the user says a mechanism should not exist, remove it before you build any feature that touches it. Do not extend it to carry the new feature, not even by one parameter. Before you add anything, ask whether it should exist at all: name the requirement it serves and who already serves it. The Context Compiler page's Sync button went this way: it was first built as a second caller of `importPending`, after the user had said that function should not exist.

## Remove a mechanism through its problem class

When the user asks how to get rid of a mechanism, name the problem class it answers and how software engineering solves that class, with a precedent you read in a textbook or a vendor's source. Then show where the codebase already does it. Do not move the mechanism or compute it in a new way: a derived copy of the same mechanism is not a removal. `storeLayout` went this way: a hash of the DDL in place of the hand-bumped number kept a version stamp, but data that a rerun rebuilds needs no version. The fix compares the stored shape with the declared shape through a `SqliteDeclaration` (`@zukhruf/schema-drift/sqlite`).

## Restate the user's example before designing

When the user names a capability, take its simplest literal reading and restate it as "when X, then Y" with the user's own example before you propose a mechanism. elt's eca actions went this way: a design of rungs, typed proposals and host allowlists answered a question nobody asked. The user meant that an action is an instruction to an agent: when "I ordered food", run `codex "log my calorie intake from the food I ordered"`.

## Build the API shape the plan names

Build the command, tool or API the approved plan names, in that shape. Avoiding a copy is no reason to change it: the Rule of Three accepts a second copy, recorded in a ledger. When a different shape seems better, ask before building it. The CLI's `people` command went this way: the plan named a standalone `people` command, it was first folded into `query people` to avoid copying `query`'s 25-line statement runner, and the user moved it back beside `query`.

## Name the standard term

When you tell the user about a problem or a design, name the standard software-engineering term for it, define it once in one line with a well-known example, and then use it. Do this in every message, status notes included, not only in proposals: the user reads to learn as well as to decide. The parse-concurrency research went this way: "one slow parse holds up the rows behind it" is head-of-line blocking, "the file is valid until the next pull" is a lending iterator, "read ahead" is prefetching, and "a file handle elt closes" is ownership transfer of a disposable resource.

Define a term in the message before a question uses it; an option label never carries a term that the message has not defined. A choice that a standard practice settles is not a question: make it, and teach why. The relevance research's round-16 gate went this way: the options "Non-inferior, δ 0.05" and "Superiority again" came before any definition, and the user answered "I do not understand those terms. teach me. also man please pick the realistic option and what top performers do".

## Place each job with whoever can know it

Before proposing where a fix lives, split the requirement into its jobs and name, for each, who can actually know it: the source, the elt engine, the destination, the connector, the host, or the agent. A job belongs to that owner. A slow Mail answer, for example, split into three jobs: whether a message changed (only the Mail source in elt knows), turning changes into upserts and deletions (a shared elt helper the source calls), and when to refresh (the source's change signals, which the pipeline reads in the host, not a skill telling the agent to sync).

## Follow the vendor's own current source, not only its docs

When asked for a platform's latest format or practice, read what the vendor's newest code actually ships (for Codex plugins, `openai/plugins` at `main` and the plugins cached under `~/.codex/plugins/cache`) before recommending anything. When the docs and the source disagree, show both, cite commits, and follow the source.

## Decide framework design by top performers, not by asking

elt is a framework for web crawling and pipelines, not a product. For a design choice inside it, read how the established tools do it in their current source (Nutch, Heritrix, StormCrawler, Crawlee, Scrapy for crawling; Spark, Flink, Airbyte for pipelines), choose their standard, build it, and report the choice in one or two lines with the precedent. Do not ask the user which option he prefers: he has no preference on these choices. Ask only for what only he can give, such as a credential or a product fact outside the framework. The startup-credits budget work (elt #3486) went this way: the question "should a resumed run read its due starting URLs again?" was rejected; Nutch's Generator and StormCrawler's spout answer it (every run reads what is due).

## Let packages own plumbing; let classes own behavior

Before writing argv routing, help text, usage errors, prompts or terminal rendering, search the installed package and its authors' siblings for it. In `apps/cli`, commander routes and validates, and clack prompts and renders. When a package takes over a job, adapt to how it behaves rather than working around it. One exception holds: clack's spinner reads Ctrl-C itself and exits with 0, so `sync` and `watch` keep a small exit hook that makes the process die by SIGINT, because the entry-point rule below outranks it (Ezz, 2026-12-19).

Before proposing a package or an API, list the installed package's whole export surface, renamed exports such as `decide as experimental_decide` included, and read its vendor's current source for providers. A grep for the names you expect is not that list. The decision-model API went this way: a `@zukhruf/decisions` package was proposed while AI SDK 7 already shipped `experimental_decide`, and its official `@ai-sdk/typesafe-ai` provider already spoke llama.cpp's `/v1/systemone`.

Before you call anything a gap or plan new code, list our own packages in every repository, with each package's name and description: zukhruf (`~/Desktop/experiments/zukhruf`, `@zukhruf/*`), deepagents (`~/Desktop/January/deepagents`, `@deepagents/*`), elt (`../elt`), this repository, and sdk-it (`~/Desktop/January/sdk-it`). Then build on what they already do. The ipay gap analysis went this way: SQLite's limit of 10 attached databases was called a gap of reading across imports, while `@zukhruf/sqlite-federation`, which the CLI's `query` used until 615cfeb, already gave one read-only handle over every import.

Before you extract shared code into zukhruf, search npm for a maintained package that meets the requirements, and read each candidate's source against them. Extraction is the last resort, and the new package's README says why each candidate failed. A claim that Node.js does a package's job natively gets a side-by-side probe of both on the same cases first. `@zukhruf/shutdown` went this way: 13 candidates were read and none died by the signal after the cleanup, and the probe showed that Node.js does not replace terminus's draining of a busy keep-alive connection.

Model a set of things that share an algorithm as a template class: an abstract base owns the fixed steps, and each variant is its own small class in its own file (`apps/cli/src/commands/`, the connectors in `packages/connectors/` over `Connector`). Do not use a definitions table imported everywhere and indexed by name. Callers ask an object; they do not reach into a registry.

## Entry points run without Nx

Judge an app's signals, exit status, environment and working directory as if a shell or a container starts it with plain `node`. Production does that, and so does Ezz in dev. An Nx target is one launcher only: it detaches its child, sends it one SIGTERM and sets the exit code itself, so it hides what the process does on its own. The stop of the entry points went this way: five copies of a SIGINT/SIGTERM `AbortController` exited with 0 after Ctrl-C, which no Nx run showed, but `node app && next` ran `next`, and a container reported a stop as a completed run.

## Fake only what cannot run for real

Test against the real dependency: a real `Pipeline`, real SQLite, a synthetic app database on disk. A test that needs data in a live store writes it there and deletes it, as the EventKit tests do with a temporary calendar. Fake a boundary only when the real one cannot produce the case, say why beside the fake, and make the fake a real stand-in outside the code under test, never a mock of a module: `StubEventKitHelper` (from elt's `@eltjs/sdk-apple-eventkit/testing`) is an executable the EventKit stores run instead of the compiled helper, because EventKit cannot create attendees and a test cannot deny access or remove the ICS export. A package that owns such a boundary exports its fake as a class under a `./testing` subpath. Every other test helper lives in the test file that uses it; packages export no shared testing modules.

## Look at the desktop app while you change it

A test reads text; it does not see a page that is white on white. While you change `apps/desktop`:

1. Run `npx nx run desktop:start:hidden` in the background. It starts the real app with no window on screen, and stopping it ends the app. It runs beside a `desktop:start` that the user has open, and shares its dev server. Its CLI is the stand-in `apps/desktop/states/cli.ts`, so it never reads or changes the user's connectors.
2. Attach with `agent-browser --session <name> connect 5738`, then look with `snapshot` and `screenshot <path>`. The page reloads when you save a file of `src/renderer`. After a change in `src/main` or `src/preload`, start the command again.
3. Show a state with `npx nx run desktop:state --output-style=static --name=<state>`, and look at each state that your change touches. Without a name the command fails and lists the states. They are in `apps/desktop/states/states.ts`, each as what the CLI does; give a new look of the page a state there.
4. Read `apps/desktop/dev.log`: the page's errors with their file and line, Vite's errors and the main process's stderr. It starts empty with each dev server.
5. Then run `npx nx run-many -t test e2e typecheck -p desktop --output-style=static`, and `npx nx run cli:verify-app` after a change to the packaging.

`desktop:e2e` opens each state and fails on an accessibility finding of axe and on any pixel that differs from the state's baseline in `apps/desktop/e2e/baselines/darwin`. The failure names the new screenshot and an image that marks the difference. Look at the screenshot. When the page should look so, approve it with `npx nx run desktop:approve --name=<state>`, or `--name='*'` for every state that failed, and commit the baseline with the change. An update of Electron or macOS can change every baseline. The baselines have the light theme only, because the app does not set the `.dark` class yet.

## Read every changed file before reporting done

Before calling a change finished, read each file it touched in full, not from memory, and remove what has no single concept or real consumer: forwarding wrappers, conversions of values whose types are known, defaults nobody overrides, exports nobody imports, and files left over from a split. Probe any claim that something cannot work before relying on it. Do this unprompted; the user should not have to audit file by file.
