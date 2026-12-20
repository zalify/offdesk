#!/usr/bin/env bash
# Sign the macOS Hub, node and CLI binaries with the Developer ID, notarize
# them, and check the result. build.yml runs it on each darwin leg before the
# binaries go into the release:
#
#   scripts/release-binaries/sign-macos.sh offdesk-darwin-arm64 offdesk-node-darwin-arm64 offdesk-hub-darwin-arm64
#
# Each binary is signed with hardened runtime, a secure timestamp and a fixed
# identifier: offdesk-hub-* → dev.offdesk.hub, offdesk-node-* →
# dev.offdesk.node, offdesk-* → dev.offdesk.cli. macOS privacy permissions
# (files and folders, local network, …) are granted to identifier + Team ID,
# so they survive every update; an ad-hoc binary is known by its hash and
# asks again after each one. The binaries carry the same identifier in an
# embedded Info.plist (crates/*/build.rs), which is how the desktop app's
# copies, signed by Tauri, end up with it too: the script checks they agree.
#
# Notarization: one zip of the binaries to notarytool, waiting for the
# verdict; anything but Accepted fails (with Apple's log). A bare binary
# can't be stapled, so Gatekeeper checks the ticket online the first time
# a quarantined copy runs.
#
# Environment (the secrets desktop.yml signs the app with):
#   APPLE_DEVELOPER_ID_CERTIFICATE           Developer ID Application .p12, base64
#   APPLE_DEVELOPER_ID_CERTIFICATE_PASSWORD
#   APPLE_DEVELOPMENT_TEAM                   the Team ID
#   APP_STORE_CONNECT_API_KEY                .p8, base64
#   APP_STORE_CONNECT_KEY_ID / APP_STORE_CONNECT_ISSUER_ID
#   REQUIRE_SIGNING=true                     a missing secret fails instead of
#                                            leaving the binaries unsigned
#
# Nothing secret is printed: not the certificate, its password, the API key
# or the identity's hash.
set -euo pipefail

[ $# -gt 0 ] || { echo "usage: $0 <binary>..." >&2; exit 2; }
[ "$(uname -s)" = Darwin ] || { echo "error: signing macOS binaries needs macOS" >&2; exit 1; }

identifier_for() {
  case "$(basename "$1")" in
    offdesk-hub-*) echo dev.offdesk.hub ;;
    offdesk-node-*) echo dev.offdesk.node ;;
    offdesk-*) echo dev.offdesk.cli ;;
    *) echo "error: $1 is not an offdesk, offdesk-node or offdesk-hub binary" >&2; return 1 ;;
  esac
}
for file in "$@"; do
  [ -f "$file" ] || { echo "error: no such file: $file" >&2; exit 1; }
  identifier_for "$file" > /dev/null
done

missing=()
for name in APPLE_DEVELOPER_ID_CERTIFICATE APPLE_DEVELOPER_ID_CERTIFICATE_PASSWORD APPLE_DEVELOPMENT_TEAM \
  APP_STORE_CONNECT_API_KEY APP_STORE_CONNECT_KEY_ID APP_STORE_CONNECT_ISSUER_ID; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ ${#missing[@]} -gt 0 ]; then
  if [ "${REQUIRE_SIGNING:-}" = true ]; then
    echo "::error::A release's macOS binaries must be signed and notarized; missing secrets: ${missing[*]}"
    exit 1
  fi
  echo "::warning::Not signing the macOS binaries (missing secrets: ${missing[*]}); they stay ad-hoc signed."
  exit 0
fi
team="$APPLE_DEVELOPMENT_TEAM"

work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/offdesk-sign.XXXXXX")
keychain="$work/signing.keychain-db"
keychain_password=$(openssl rand -hex 24)
original_keychains=()
while IFS= read -r line; do
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%\"}"
  line="${line#\"}"
  [ -n "$line" ] && original_keychains+=("$line")
done < <(security list-keychains -d user)
cleanup() {
  security list-keychains -d user -s "${original_keychains[@]}" > /dev/null 2>&1 || true
  security delete-keychain "$keychain" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# ── the certificate, in a keychain of its own ───────────────────────────
p12="$work/developer-id.p12"
printf '%s' "$APPLE_DEVELOPER_ID_CERTIFICATE" | base64 --decode > "$p12"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$p12" -k "$keychain" -P "$APPLE_DEVELOPER_ID_CERTIFICATE_PASSWORD" -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" "${original_keychains[@]}"
rm -f "$p12"

# The Developer ID Application identity of this team, by its hash (names
# can repeat across a renewed certificate). Not only "valid" ones, as Tauri
# does for the app: the trust check wants Apple's intermediate in a
# keychain, and codesign and notarization catch a broken chain anyway.
identity=$(security find-identity -p codesigning "$keychain" \
  | awk -v team="($team)" '/"Developer ID Application: / && index($0, team) { print $2; exit }')
if [ -z "$identity" ]; then
  echo "::error::The certificate holds no \"Developer ID Application\" identity for team $team"
  security find-identity -p codesigning "$keychain" | sed -E 's/[0-9A-F]{40}/<hash>/g' >&2
  exit 1
fi

# ── sign ────────────────────────────────────────────────────────────────
# No entitlements: hardened runtime's defaults suit them (no JIT, no
# unsigned libraries, no DYLD_ variables), as for the app's sidecars.
for file in "$@"; do
  id=$(identifier_for "$file")
  codesign --force --options runtime --timestamp --identifier "$id" \
    --sign "$identity" --keychain "$keychain" "$file"
done

# ── check what was signed ───────────────────────────────────────────────
check() {
  local file="$1" id="$2" info requirement embedded
  codesign --verify --strict --verbose=2 "$file"
  info=$(codesign -dv --verbose=4 "$file" 2>&1)
  grep -Fqx "Identifier=$id" <<<"$info" || { echo "::error::$file: identifier is not $id"; return 1; }
  grep -Fqx "TeamIdentifier=$team" <<<"$info" || { echo "::error::$file: team is not $team"; return 1; }
  grep -Eq '^CodeDirectory .*flags=0x[0-9a-f]+\([^)]*runtime' <<<"$info" || { echo "::error::$file: no hardened runtime"; return 1; }
  grep -q '^Timestamp=' <<<"$info" || { echo "::error::$file: no secure timestamp"; return 1; }
  grep -q '^Authority=Developer ID Application: ' <<<"$info" || { echo "::error::$file: not signed by a Developer ID Application certificate"; return 1; }
  # The designated requirement is what macOS matches the next version
  # against: it must name the identifier and the team, not a hash.
  requirement=$(codesign -d -r - "$file" 2>&1)
  grep -Fq "identifier \"$id\"" <<<"$requirement" || { echo "::error::$file: designated requirement lacks identifier \"$id\": $requirement"; return 1; }
  grep -Eq "certificate leaf\[subject\.OU\] = \"?$team\"?" <<<"$requirement" || { echo "::error::$file: designated requirement lacks team $team: $requirement"; return 1; }
  # The embedded Info.plist (crates/*/build.rs) gives Tauri's signature of
  # the app's copy the same identifier.
  grep -q '^Info.plist entries=' <<<"$info" || { echo "::error::$file: no embedded Info.plist bound to the signature"; return 1; }
  rm -f "$work/Info.plist"
  segedit "$file" -extract __TEXT __info_plist "$work/Info.plist"
  embedded=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$work/Info.plist")
  [ "$embedded" = "$id" ] || { echo "::error::$file: embedded Info.plist says $embedded, not $id"; return 1; }
  echo "$file: $id, team $team, hardened runtime, timestamped"
}
for file in "$@"; do check "$file" "$(identifier_for "$file")"; done

# ── notarize ────────────────────────────────────────────────────────────
api_key="$work/AuthKey_$APP_STORE_CONNECT_KEY_ID.p8"
printf '%s' "$APP_STORE_CONNECT_API_KEY" | base64 --decode > "$api_key"
auth=(--key "$api_key" --key-id "$APP_STORE_CONNECT_KEY_ID" --issuer "$APP_STORE_CONNECT_ISSUER_ID")
mkdir "$work/notarize"
cp "$@" "$work/notarize/"
archive="$work/offdesk-binaries.zip"
ditto -c -k "$work/notarize" "$archive"
# The verdict decides, not the exit status (which differs across versions
# for an Invalid submission).
result=$(xcrun notarytool submit "$archive" "${auth[@]}" --wait --timeout 45m --output-format json) || true
status=$(plutil -extract status raw -o - - <<<"$result" 2>/dev/null || echo "no verdict")
submission=$(plutil -extract id raw -o - - <<<"$result" 2>/dev/null || echo "")
echo "Notarization ${submission:-(not submitted)}: $status"
if [ "$status" != Accepted ]; then
  echo "$result"
  if [ -n "$submission" ]; then xcrun notarytool log "$submission" "${auth[@]}" || true; fi
  echo "::error::Apple did not notarize the macOS binaries ($status)"
  exit 1
fi

# There is no stapling a bare binary; Gatekeeper looks the ticket up
# online. Apple's CDN can take a moment to serve it, so this only reports.
for file in "$@"; do
  spctl --assess --type install --verbose=2 "$file" 2>&1 || true
done
