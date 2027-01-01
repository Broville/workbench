#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
mkdir -p build/Workbench.app/Contents/MacOS build/Workbench.app/Contents/Resources evidence proofs
typeset -a qualification_flags
qualification_flags=()
if [[ "${WORKBENCH_CAPTURE_QUALIFICATION:-0}" == 1 ]]; then
  [[ "${WORKBENCH_NATIVE_DISTRIBUTION:-0}" != 1 ]] || { print -u2 "Qualification-only capture instrumentation cannot enter distribution"; exit 1; }
  qualification_flags=(-D WORKBENCH_CAPTURE_QUALIFICATION)
fi
swiftc -O -parse-as-library -swift-version 5 "${qualification_flags[@]}" Sources/*.swift -framework AppKit -framework SwiftUI -o build/Workbench.app/Contents/MacOS/Workbench
cp Info.plist build/Workbench.app/Contents/Info.plist
if [[ -f ../web/assets/workbench-icon.png ]]; then
  cp ../web/assets/workbench-icon-accent.png ../web/assets/workbench-icon-neutral.png build/Workbench.app/Contents/Resources/
  mkdir -p build/Workbench.iconset
  for n in 16 32 128 256 512; do
    sips -z "$n" "$n" ../web/assets/workbench-icon.png --out "build/Workbench.iconset/icon_${n}x${n}.png" >/dev/null
    d=$((n*2))
    sips -z "$d" "$d" ../web/assets/workbench-icon.png --out "build/Workbench.iconset/icon_${n}x${n}@2x.png" >/dev/null
  done
  iconutil -c icns build/Workbench.iconset -o build/Workbench.app/Contents/Resources/Workbench.icns
fi
cp ../web/assets/workshop-send.png build/Workbench.app/Contents/Resources/
for n in command-deck projects issues review workshops activity; do
  cp "../web/assets/nav-${n}.png" build/Workbench.app/Contents/Resources/
done
for n in save edit archive restore request-issue delete notes download paperclip; do
  cp "../web/assets/action-${n}.png" build/Workbench.app/Contents/Resources/
done
# Qualification builds remain ad-hoc and intentionally cannot enable native
# distribution. Only an explicitly authorized distribution invocation may
# supply an existing Apple Developer ID and pinned public manifest key.
if [[ "${WORKBENCH_NATIVE_DISTRIBUTION:-0}" == 1 ]]; then
  : "${WORKBENCH_NATIVE_SIGN_IDENTITY:?Existing authorized Developer ID identity required}"
  : "${WORKBENCH_NATIVE_TEAM_ID:?Approved Apple Team ID required}"
  : "${WORKBENCH_NATIVE_PUBLIC_KEY:?Approved base64 Ed25519 public key required}"
  : "${WORKBENCH_NATIVE_VERSION:?Independent native semantic version required}"
  : "${WORKBENCH_NATIVE_BUILD:?Independent monotonically increasing native build required}"
  : "${WORKBENCH_NATIVE_SOURCE:?Exact approved merged main SHA required}"
  team_re='^[A-Z0-9]{10}$'; key_re='^[A-Za-z0-9+/]{43}=$'; version_re='^[0-9]+[.][0-9]+[.][0-9]+$'; build_re='^[1-9][0-9]*$'; source_re='^[0-9a-f]{40}$'
  [[ "$WORKBENCH_NATIVE_TEAM_ID" =~ $team_re ]]
  [[ "$WORKBENCH_NATIVE_PUBLIC_KEY" =~ $key_re ]]
  [[ "$WORKBENCH_NATIVE_VERSION" =~ $version_re ]]
  [[ "$WORKBENCH_NATIVE_BUILD" =~ $build_re ]]
  [[ "$WORKBENCH_NATIVE_SOURCE" =~ $source_re ]]
  [[ "$(git -C .. rev-parse HEAD)" == "$WORKBENCH_NATIVE_SOURCE" ]]
  [[ "$(git -C .. rev-parse refs/remotes/origin/main)" == "$WORKBENCH_NATIVE_SOURCE" ]]
  plist=build/Workbench.app/Contents/Info.plist
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $WORKBENCH_NATIVE_VERSION" "$plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $WORKBENCH_NATIVE_BUILD" "$plist"
  /usr/libexec/PlistBuddy -c "Add :WorkbenchNativeReleaseTeamID string $WORKBENCH_NATIVE_TEAM_ID" "$plist"
  /usr/libexec/PlistBuddy -c "Add :WorkbenchNativeReleasePublicKey string $WORKBENCH_NATIVE_PUBLIC_KEY" "$plist"
  /usr/libexec/PlistBuddy -c "Add :WorkbenchNativeSourceCommit string $WORKBENCH_NATIVE_SOURCE" "$plist"
  codesign --force --options runtime --timestamp --sign "$WORKBENCH_NATIVE_SIGN_IDENTITY" --identifier org.workbench.native build/Workbench.app
  codesign --verify --deep --strict -R "anchor apple generic and identifier \"org.workbench.native\" and certificate leaf[subject.OU] = \"$WORKBENCH_NATIVE_TEAM_ID\"" build/Workbench.app
else
  codesign --force --sign - --identifier org.workbench.native build/Workbench.app
fi
codesign --verify --strict --verbose=2 build/Workbench.app
