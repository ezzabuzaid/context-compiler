---
name: register-connector
description: Registers a built-in connector in context-compiler, so that the CLI loads a source from elt. Use when a new source exists in elt and the CLI must offer it, when you change what a connector can be narrowed by or its presets, or when the request says "make the CLI import X". The source itself is written in elt first, with elt's add-elt-source skill.
---

# Register a connector

Paths are relative to the repository root. The _source_ is the elt package that reads the app (`@eltjs/source-<platform>-<name>`, such as `source-apple-mail` or `source-slack-desktop`). The _connector_ is the CLI's use of it: a package in `packages/connectors/<name>` that the CLI loads.

## What you need to know

- Write the source in elt first. Use elt's add-elt-source skill in `../elt`. Build elt (`npx nx run-many -t build` in `../elt`). A capability the connector needs and elt lacks is an elt gap. Fix it in elt. Commit elt before this repository.
- A connector package is `packages/connectors/<name>`. Its package name is `@workspace/connector-<source>` and its Nx project is `connector-<source>`, where `<source>` is its elt source's name without `source-`: `source-apple-mail` gives `connector-apple-mail`, and `source-slack-desktop` gives `connector-slack-desktop`. The folder `<name>` is the app's short name. When several connectors read one source that a browser or app configures, each is named after that source's platform and its app: the Chromium browsers over `source-chromium-browser` are `connector-chromium-dia`, `connector-chromium-chrome`, `connector-chromium-arc` and `connector-chromium-edge`, over one abstract base package, `connector-chromium`, whose `package.json` has no `contextCompiler` field, so no host loads it as a connector. It is not an island, because `Connector` writes to the import store.
- The entry is `src/<name>-connector.ts`. Its default export is the `Connector` subclass. It imports its source from the source package. It declares what the connector can be narrowed by (`choices`, from `@workspace/connector/choice`) and how it loads (`sources(scope)`: a non-empty list, one source for most apps; a browser adds the sources of what it keeps of its own, beside its Chromium source). `sources(scope)` declares every stream that an import can load, also when `importSources` builds the sources of the import, and it names them with no read of the app: a clear, a count and the status call it with `defaultScope()`, and a stream that is missing there keeps its rows for ever. A choice has `none: 'nothing'` when an import that chooses none of its list loads none of its records, as OpenSooq's categories; without it, that import loads the records of all.
- `package.json` is the manifest. It has `"type": "module"`, `"exports": { ".": "./dist/<name>-connector.js", "./package.json": "./package.json" }` and a `contextCompiler` field with the connector's `name`, `title` and `group`: what the connector reads, `apple` (an Apple app), `macos` (macOS itself), `apps` (another app on this Mac) or `web` (a website). The field also takes `excludes`, `permissions` and `voiceNotes`, each only when it applies. `excludes` lists what the connector leaves out, each in a person's words. `permissions` lists the macOS permissions that the connector cannot read without: `full-disk-access`, `contacts`, `calendars` or `reminders`. `voiceNotes` is `true` when people send each other voice notes in what the connector reads, whose words a speech model gives. The class declares none of the six.
- What the connectors share is in `packages/connectors`: `Connector` in `connector`, and discovery and the host modules in `connector-manifest`. `apps/` holds no libraries.
- A connector package exports only its entry and its manifest: `.` names the entry file, and `./package.json` lets `connector-manifest` import the manifest as JSON by package name. Other packages export each public module as an explicit subpath (`@workspace/connector/connector`), never a barrel.
- `builtInConnectors` in `packages/connectors/manifest/src/built-in-connectors.ts` lists every built-in connector: a function that imports its manifest as JSON, one that imports its entry, both by package name, and its folder. The CLI ships as a Node single executable whose modules are not files, so it imports built-in connectors by name and reads no folder for them. `Connectors` reads folders only for the user's connectors. `built-in-connectors.test.ts` fails when a folder in `packages/connectors` declares `contextCompiler` and the list does not name it.
- A connector's presets are SQL files in `packages/connectors/<name>/presets`. Each `presets/<name>.sql` holds one plain `SELECT` over the connector's `marts` views that a reader inlines as a CTE (`WITH <name> AS (…)`), after `-- <name>: …` and `-- <column>: …` comment lines; agent_reader sessions are read-only, so a preset creates nothing.
- A connector outside the repository goes in `~/Library/Application Support/Context Compiler/Connectors/<name>/`. Its `package.json` names a `.ts` entry and no `group`, since each connector there is in the group `own`. The entry is strip-only TypeScript. It imports only Node built-ins and the host modules in `packages/connectors/manifest/src/host-modules.ts`. The model is `packages/connectors/manifest/src/fixtures/photos`. Context Compiler.app loads such a folder only after the user runs `context-compiler approve <name>` and authenticates. The app then checks every module it loads, and the `package.json`, against the approval: a changed or new module, or an import from outside the folder, stops the connector until the user approves it again (#8029). A file that no module loads, such as a preset, is not checked: it does not run with the app's access. A checkout run with `node` loads it without an approval.
- Each import loads each stream into the Postgres warehouse on devbox, read through the view `marts.<connector>_<snake_stream>` over the table `_warehouse.raw_<connector>_<snake_stream>`. Two connectors cannot give one view, as a stream `attachments` of `notes-inline` and the stream `inlineAttachments` of `notes` would: the connector that is loaded later is refused, with a sentence that names both and the view. A built-in connector is always the first.

## Steps

1. Copy `packages/connectors/notes` to `packages/connectors/<name>`. Keep its `project.json` and `tsconfig.json` shape.
2. Set the names in `package.json` and `project.json`. Set `contextCompiler.name`, `contextCompiler.title` and `contextCompiler.group`. Set `contextCompiler.excludes` when the connector leaves something out, `contextCompiler.permissions` when it cannot read without a macOS permission, and `contextCompiler.voiceNotes` when what it reads has voice notes. Remove each one that does not apply.
3. Replace the dependencies in `package.json` with the source package and the other packages the entry imports.
4. Write `src/<name>-connector.ts`. Start from the connector whose app is most similar.
5. Add the connector to `builtInConnectors` in `packages/connectors/manifest/src/built-in-connectors.ts`: add an entry with `manifest: () => import('@workspace/connector-<source>/package.json', { with: { type: 'json' } })`, `load: () => import('@workspace/connector-<source>')` and its folder. Both imports stay dynamic: Nx refuses a static and a lazy import of one library.
6. Add `@workspace/connector-<source>` to the dependencies of `packages/connectors/manifest/package.json` and of `apps/cli/package.json`. Nx then builds it before the CLI.
7. Run `npm install`. Nx keeps the TypeScript project references current itself (`sync.applyChanges` in `nx.json`).
8. Add the connector's row to the permissions table in `README.md`: the grant it needs, and whether its app must be open or run for the import to be current. Stream details go in the README of the source's package in elt; elt's `docs/reference.md` is being retired, so add nothing to it.
9. Run `npx nx run connector-<source>:typecheck` and `npx nx run cli:typecheck`.
10. Run `npx nx run connector-manifest:test` and `npx nx run cli:test`.

## Gotchas

- **The package is not in `builtInConnectors` or not a dependency of `connector-manifest`.** The CLI does not load it, or Nx does not build it before the CLI and the CLI loads a stale build. Add the list entry and the dependency.
- **The class declares its name, title or group.** The manifest owns all three. Take them out of the class.
- **The `exports` field is a string or names more than the entry and the manifest.** A string exports no `./package.json`, so `built-in-connectors.ts` cannot import the manifest by package name; only a user connector's folder keeps the string. Name only `.` and `./package.json`.
- **The connector works around an elt gap.** The next connector meets the same gap. Fix it in elt and commit there first.
- **The connector repeats source logic** (streams, schemas, store paths, change signals). That belongs to the source or its SDK in elt. The connector holds titles, choices and settings wiring only.
- **A preset answers one question.** A preset is the source's data in a shape readers ask for. Write the question as a query over the preset instead.

## Done when

- `npx nx run cli:start -- setup --connector <name>`, which leaves the other connectors as they are, then `npx nx run cli:start -- sync --connector <name>`, import the real app's data on this Mac. Inspect the import with psql as `agent_reader` (the `query-imports` skill): list its `marts.<name>_*` views and run one query over one of them.
- A second `sync` with no changes in the app behaves as the source's sync strategy promises: a snapshot stream writes nothing.
- Typecheck passes for the connector and `cli`, and tests pass for the connector and `connector-manifest`.
- Each gotcha above is checked against the diff.
- The elt change, if any, is committed in elt before the commit here.
