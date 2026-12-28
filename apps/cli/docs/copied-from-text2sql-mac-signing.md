# Code copied from text2sql: the release workflow

The workflow has two copies. A third app that notarizes in a workflow makes an extraction due (backlog: zukhruf #11682). Until then, a fix in one copy is made in the other copy too, and the commit names both files.

The path on the left is in [JanuaryLabs/text2sql](https://github.com/JanuaryLabs/text2sql) at `main`. The path on the right is in `apps/cli`.

## Copied with changes

**`.github/workflows/desktop-release-macos.yml` → `../../.github/workflows/release.yml`, `../../.github/actions/prepare` and `scripts/import-certificate.sh`, `notarize.sh`, `package-release.sh`, `verify-release.sh` and `publish-release.sh`.**
Both take the Developer ID certificate from a base64 `.p12` into a keychain that ends with the run, notarize with an App Store Connect API key, make a draft release, and publish it only after the checks. The five secrets have the same names and encodings: the `.p12` and the `.p8` are base64.

- Four machines do the work. text2sql installs, builds, signs and makes the draft on one, so each npm package that it installs can read its certificate and its key. Here the machine that holds them runs no npm: `build` hands it the app without a signature, `verify` runs the signed app on a third machine, and only `publish` can write to the repository.
- `scripts/sign-app.sh` signs with macOS's `codesign`, as Zed, Ghostty and Ollama do, and names the code of the app by its place. text2sql signs with `@electron/osx-sign`, which is a package of npm. Its `mac-signing.ts` keeps osx-sign from signing Electron's data files, each of which costs a request to Apple's timestamp service. That has no copy here, since `sign-app.sh` never picks a file by its bytes.
- The certificate comes in through `openssl` and `security -i`, not through `apple-actions/import-codesign-certs`. That action is one more program that reads the certificate, and `security import -P` shows the password to each process of the machine.
- The key id and the issuer id are options of `notarytool`; there is no profile in a keychain, since the run notarizes one time. text2sql's Forge notarizes, so it needs the profile.
- `notarize.sh` reads the status of the submission and prints Apple's log for each submission: it names why Apple refuses an app, and it can hold warnings about one that Apple accepts.
- The download is a zip and no `.dmg`: text2sql's `.dmg` step failed two times when it detached the image. The zip has no extended attributes, because `unzip` leaves them as `._` files, which break the signature.
- The secrets are in the environment `release`, which only a tag `v*` can use. Nobody approves a release by hand: the push of the tag is the whole release. The actions are pinned to commits.
- There is no feed for an update inside the app, so there is no `latest-mac.yml`, no blockmap and no test of an update.
- No step raises the limit of open files: the app has about 400 files, not 46,000.
- The tag names the commit of elt, because the app bundles the packages of a second repository.

Why: the repository is public, and code signed with this certificate and identifier can use the privacy access that the user gave the installed app.

## Two places in this app, kept apart on purpose

**`app/build.ts` `machOFiles()` and `minimumMacOS()` → `app/app.verify.spec.ts` `machOFiles()` and the test of `Info.plist`.**
Both find the Mach-O files with the same `file --no-pad --print0 --files-from -` run and the same `Mach-O ` match. The build reads the highest `minos` of them with `vtool -show-build` and writes it as `LSMinimumSystemVersion`. The verify test reads it again and compares. The build also refuses a file that the team did not sign, and the verify test checks more of each signature: the hardened runtime and the entitlements.

- The test's `machOFiles()` returns the real paths of the Mach-O files, relative to `Contents`; the build's returns their paths as they lie in the bundle.
- The test runs on a copy of the app, after the build.

Why it stays a copy: the test is the oracle of the build. If both used one classifier, a fault in it, such as a change in the output of `file(1)`, would hide the same file from both, and the test would pass. A change in the output of `file(1)` or `vtool` is fixed in both places.
