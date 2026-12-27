# Code copied from text2sql: Mach-O-only signing and the release workflow

`cli:app` signs only the Mach-O files of Context Compiler.app. text2sql's Electron app does the same, for the same reason, so the rule has two copies. Shared code is extracted when a third app needs the rule. Until then, a fix in one copy is made in the other copy too, and the commit names both files. Backlog: zukhruf #9676 (extract at a third Electron app).

The reason: `@electron/osx-sign` picks the files to sign with an `isbinaryfile` sniff of their bytes (`dist/util.js` of osx-sign 2.7.2). The sniff takes Electron's data files, such as the `.pak` files, for code. Each one gets its own `codesign --timestamp`, and with it one request to Apple's timestamp service. text2sql's release failed when the service throttled at about 830 requests and left the app's executable unsigned. On an Electron 45.8.2 bundle, the sniff picks 244 of 268 files, and 16 of them are Mach-O. The app's signature seals every file that is not code, so the other files need no signature of their own.

The path on the left is in [JanuaryLabs/text2sql](https://github.com/JanuaryLabs/text2sql) at `main`. The path on the right is in `apps/cli`.

## Copied with changes

**`apps/desktop/electron/scripts/mac-signing.ts` `skipPerFileSigning()` → `app/build.ts` `notMachO()` and the `ignore` of `sign()`.**
Both skip symbolic links and every file that macOS `file(1)` does not call `Mach-O `, and both keep folders, so that `.app` and `.framework` bundles get their signatures.

- `machOFiles()` in `build.ts` classifies every file of the bundle with one `file --files-from -` run through `@zukhruf/process`, `notMachO()` returns the files that it does not name, before `sign()` starts, and the `ignore` predicate reads the result. `minimumMacOS()` runs it once more, before the signing. text2sql runs `execFileSync('/usr/bin/file')` once for each file inside the predicate.
- A file that `file(1)` cannot classify is not signed. text2sql signs it, because an unsigned Mach-O fails notarization. Here `app/app.verify.spec.ts` checks each Mach-O file before the notarization.
- The `ignore` also skips the Approvals app and the CLI, which `build.ts` signs before `sign()`.

Why: this repository bans `node:child_process` (eslint.config.mjs), and `ignore` is synchronous, so the classification runs before it, through `@zukhruf/process`.

**`.github/workflows/desktop-release-macos.yml` → `../../.github/workflows/release.yml`, `../../.github/actions/prepare` and `scripts/import-certificate.sh`, `notarize.sh`, `package-release.sh` and `publish-release.sh`.**
Both take the Developer ID certificate from a base64 `.p12` into a keychain that ends with the run, notarize with an App Store Connect API key, make a draft release, and publish it only after the checks. The five secrets have the same names and encodings: the `.p12` and the `.p8` are base64. This is the second copy; a third app that notarizes in a workflow makes an extraction due. Backlog: zukhruf #11682.

- The certificate comes in through `openssl` and `security -i`, not through `apple-actions/import-codesign-certs`. That action is one more program that reads the certificate, and `security import -P` shows the password to each process of the machine.
- The key id and the issuer id are options of `notarytool`; there is no profile in a keychain, since the run notarizes one time. text2sql's Forge notarizes, so it needs the profile.
- `notarize.sh` reads the status of the submission and prints Apple's log when Apple refuses the app.
- The download is a zip and no `.dmg`: text2sql's `.dmg` step failed two times when it detached the image. The zip has no extended attributes, because `unzip` leaves them as `._` files, which break the signature.
- The secrets are in the environment `release`, which only a tag `v*` can use and the owner approves. The actions are pinned to commits. A first job builds without a secret.
- There is no feed for an update inside the app, so there is no `latest-mac.yml`, no blockmap and no test of an update.
- No step raises the limit of open files: only the Mach-O files are signed, and the app has about 400 files, not 46,000.
- The tag names the commit of elt, because the app bundles the packages of a second repository.

Why: the repository is public, and code signed with this certificate and identifier can use the privacy access that the user gave the installed app.

## A third place, kept apart on purpose

**`app/build.ts` `machOFiles()` and `minimumMacOS()` → `app/app.verify.spec.ts` `machOFiles()` and the test of `Info.plist`.**
The verify test classifies the files of the built app with the same `file --no-pad --print0 --files-from -` run and the same `Mach-O ` match, and then checks the signature of each Mach-O file that it finds.

- The test's `machOFiles()` returns the real paths of the Mach-O files, relative to `Contents`; the build's returns their paths as they lie in the bundle.
- The test reads the highest `minos` of these files with `vtool -show-build` again and compares it with `LSMinimumSystemVersion`, which the build wrote from the same reading.
- It runs on a copy of the app, after the build.

Why it stays a copy: the test is the oracle of the build. If both used one classifier, a fault in it, such as a change in the output of `file(1)`, would hide the same file from the build's signing and from the test's check, and the test would pass on an app with an unsigned Mach-O file. So an extraction at the third Electron app (zukhruf #9676) moves the build's classifier, and the verify test keeps its own. A change in the output of `file(1)` is fixed in all three places, and one of `vtool` in both.
