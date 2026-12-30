#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
mkdir -p build/Workbench.app/Contents/MacOS build/Workbench.app/Contents/Resources evidence proofs
swiftc -O -parse-as-library -swift-version 5 Sources/*.swift -framework AppKit -framework SwiftUI -o build/Workbench.app/Contents/MacOS/Workbench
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
codesign --force --sign - --identifier org.workbench.native build/Workbench.app
codesign --verify --strict --verbose=2 build/Workbench.app
