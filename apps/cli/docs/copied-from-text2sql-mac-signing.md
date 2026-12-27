# Code copied from text2sql: Mach-O-only signing

`cli:app` signs only the Mach-O files of Context Compiler.app. text2sql's Electron app does the same, for the same reason, so the rule has two copies. Shared code is extracted when a third app needs the rule. Until then, a fix in one copy is made in the other copy too, and the commit names both files. Backlog: zukhruf #9676 (extract at a third Electron app).

The reason: `@electron/osx-sign` picks the files to sign with an `isbinaryfile` sniff of their bytes (`dist/util.js` of osx-sign 2.7.2). The sniff takes Electron's data files, such as the `.pak` files, for code. Each one gets its own `codesign --timestamp`, and with it one request to Apple's timestamp service. text2sql's release failed when the service throttled at about 830 requests and left the app's executable unsigned. On an Electron 45.8.2 bundle, the sniff picks 244 of 268 files, and 16 of them are Mach-O. The app's signature seals every file that is not code, so the other files need no signature of their own.

The path on the left is in [JanuaryLabs/text2sql](https://github.com/JanuaryLabs/text2sql) at `main`. The path on the right is in `apps/cli`.

## Copied with changes

**`apps/desktop/electron/scripts/mac-signing.ts` `skipPerFileSigning()` → `app/build.ts` `notMachO()` and the `ignore` of `sign()`.**
Both skip symbolic links and every file that macOS `file(1)` does not call `Mach-O `, and both keep folders, so that `.app` and `.framework` bundles get their signatures.

- `machOFiles()` in `build.ts` classifies every file of the bundle with one `file --files-from -` run through `@zukhruf/process`, `notMachO()` returns the files that it does not name, before `sign()` starts, and the `ignore` predicate reads the result. `minimumMacOS()` runs it once more, before the signing. text2sql runs `execFileSync('/usr/bin/file')` once for each file inside the predicate.
- A file that `file(1)` cannot classify is not signed. text2sql signs it, because an unsigned Mach-O fails notarization, which this app does not use yet.
- The `ignore` also skips the Approvals app, whose xcodebuild signature must stay, and the CLI, which `build.ts` signs before `sign()`.

Why: this repository bans `node:child_process` (eslint.config.mjs), and `ignore` is synchronous, so the classification runs before it, through `@zukhruf/process`.

## A third place, kept apart on purpose

**`app/build.ts` `machOFiles()` and `minimumMacOS()` → `app/app.verify.spec.ts` `machOFiles()` and the test of `Info.plist`.**
The verify test classifies the files of the built app with the same `file --no-pad --print0 --files-from -` run and the same `Mach-O ` match, and then checks the signature of each Mach-O file that it finds.

- The test's `machOFiles()` returns the real paths of the Mach-O files, relative to `Contents`; the build's returns their paths as they lie in the bundle.
- The test reads the highest `minos` of these files with `vtool -show-build` again and compares it with `LSMinimumSystemVersion`, which the build wrote from the same reading.
- It runs on a copy of the app, after the build.

Why it stays a copy: the test is the oracle of the build. If both used one classifier, a fault in it, such as a change in the output of `file(1)`, would hide the same file from the build's signing and from the test's check, and the test would pass on an app with an unsigned Mach-O file. So an extraction at the third Electron app (zukhruf #9676) moves the build's classifier, and the verify test keeps its own. A change in the output of `file(1)` is fixed in all three places, and one of `vtool` in both.
