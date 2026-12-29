#!/usr/bin/env bash
set -euo pipefail
proof="${1:?Specify isolated guide proof directory}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
base='https://raw.githubusercontent.com/Broville/skills/68cd1caeba3cdd9c51edd30992db6b52fc69887e/marketplace-suites/design/skills/development-field-guide/scripts'
for f in validate_catalog.py validate_guide.py release_coverage.py; do curl --fail --silent --show-error --max-time 45 "$base/$f" -o "$work/$f"; done
test "$(git hash-object "$work/validate_catalog.py")" = a8c5403ee6cd9f32707c5abc8144c398e4e082b4
test "$(git hash-object "$work/validate_guide.py")" = 55ecfb6b795f9bef2a1030958462d7173ef592f8
test "$(git hash-object "$work/release_coverage.py")" = aff96e7fae20eb62b3b7825534ef0104a188e855
python3 "$work/validate_catalog.py" "$proof/release-1/reference-catalog.json" "$proof/release-1/guide.json"
python3 "$work/validate_catalog.py" "$proof/current-with-preview/reference-catalog.json" "$proof/current-with-preview/guide.json" --previous-catalog "$proof/release-1/reference-catalog.json" --previous-index "$proof/release-1/guide.json"
python3 "$work/validate_catalog.py" "$proof/recovered/reference-catalog.json" "$proof/recovered/guide.json" --previous-catalog "$proof/current-with-preview/reference-catalog.json" --previous-index "$proof/current-with-preview/guide.json"

# The pinned canonical validator deliberately rejects a changed designated-environment
# list in a same-topology comparison. The fixture independently asserts the reviewed
# additive topology transition preserves every prior catalog, release, and capture;
# then validate the complete new multi-environment inventory with the pinned validator.
python3 "$work/validate_catalog.py" "$proof/multi-current/reference-catalog.json" "$proof/multi-current/guide.json"
