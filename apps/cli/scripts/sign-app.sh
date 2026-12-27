#!/bin/sh
# Signs the app that cli:app built with the team's Developer ID, the same way in
# a local build, where build.ts runs it, and in a release. The release workflow
# runs it on the one machine that holds the certificate, so it uses programs of
# macOS alone and starts nothing out of the app. The certificate is in a
# keychain of the search list. Run it from the workspace root.
#
# It names the code of the app by its place, as Zed and Ghostty do. Code that a
# new Electron adds in another place stays without the team's signature: build.ts
# and cli:verify-app name it, and Apple does not notarize the app.
set -eu

team=WM5KTF36L4
identifier=com.ezzabuzaid.context-compiler
app="apps/cli/out/macos/Context Compiler.app"
helpers="$app/Contents/Helpers"
frameworks="$app/Contents/Frameworks"
electron="$frameworks/Electron Framework.framework/Versions/A"
approvals="$helpers/Context Compiler Approvals.app"
entitlements=apps/cli/app/entitlements

# The hash of the certificate: the keychains may hold several of the same name,
# which codesign refuses as ambiguous. macOS ties a grant to the team, not to
# one certificate.
certificate=$(security find-identity -v -p codesigning |
  sed -n "s/^.* \([0-9A-F]\{40\}\) \"Developer ID Application: .*($team)\"\$/\1/p" | head -n 1)
if [ -z "$certificate" ]; then
  printf '%s\n' "No Developer ID Application certificate of team $team in the keychain." >&2
  exit 1
fi

sign() {
  codesign --force --options runtime --timestamp --sign "$certificate" "$@"
}

# Inside out: the signature of a bundle seals the code in it.
sign "$electron"/Libraries/*.dylib "$app"/Contents/Resources/lib/*/*.dylib
sign --entitlements "$entitlements/jit.entitlements" "$electron"/Helpers/* \
  "$frameworks/Squirrel.framework/Versions/A/Resources/ShipIt"
sign "$frameworks"/*.framework

# Chromium's own sets for its helpers.
for helper in "$frameworks"/*.app; do
  case $helper in
    *'(Plugin).app') set=plugin ;;
    *) set=jit ;;
  esac
  sign --entitlements "$entitlements/$set.entitlements" "$helper"
done

for helper in "$helpers"/*; do
  name=${helper##*/}
  case $name in
    "${approvals##*/}") ;;
    eventkit-helper)
      sign --identifier "$identifier.$name" --entitlements "$entitlements/calendars.entitlements" "$helper"
      ;;
    *) sign --identifier "$identifier.$name" "$helper" ;;
  esac
done

# The approvals helper keeps the user's approvals of connectors in a keychain
# access group. macOS lets a program use that entitlement only when a
# provisioning profile in the program allows it for the certificate that signed
# it. The profile is a file of the repository, as Zed's is: it is no secret,
# every copy of the app holds it, and it is valid to 2044-12-08. So neither a
# Mac nor a runner asks Apple for one. It names the certificates of the team
# that existed on 2026-12-13; a newer one needs a new profile.
cp apps/cli/app/approvals/Approvals.provisionprofile "$approvals/Contents/embedded.provisionprofile"
sign --entitlements apps/cli/app/approvals/Approvals/Approvals.entitlements "$approvals"

# V8 compiles JavaScript to machine code at run time, and the CLI's Node.js also
# needs memory that is writable and executable. The user grants the app, and
# launchd runs the CLI, so the CLI takes the app's identifier: with the same
# team, it meets the app's designated requirement. codesign refuses the app
# while the CLI beside its executable is unsigned.
sign --identifier "$identifier" --entitlements "$entitlements/cli.entitlements" "$app/Contents/MacOS/context-compiler"

# The window and the tray use no camera, microphone, location or photos, which
# Electron's usual entitlements also allow.
sign --entitlements "$entitlements/jit.entitlements" "$app"

codesign --verify --deep --strict "$app"
