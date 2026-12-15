#!/bin/sh
# Builds the Kotlin core for iOS: sdk/core/build/PurrchaseCore.xcframework (+ .zip and its SwiftPM checksum). Needs a Mac with Xcode and JDK 17.
#   scripts/build-xcframework.sh                      local build: Package.swift uses it while it exists (development)
#   scripts/build-xcframework.sh --release 0.1.0 https://github.com/<owner>/<repo>
#                                                     also writes coreURL (release 0.1.0's asset) and coreChecksum into Package.swift
#                                                     and removes the local build, so the manifest resolves like an app's would
# Publishes nothing: commit, tag, push and the GitHub release with the .zip are separate steps (docs/sdk/publicar-ios.md).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
if [ "${1:-}" = "--release" ]; then
  [ $# -eq 3 ] && echo "$2" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { sed -n '2,7p' "$0"; exit 2; }
  version=$2; repo=${3%/}
fi
cd "$root/sdk"
./gradlew -q :purrchase-core:linkReleaseFrameworkIosArm64 :purrchase-core:linkReleaseFrameworkIosSimulatorArm64
out=core/build/PurrchaseCore.xcframework
rm -rf "$out" "$out.zip"
xcodebuild -create-xcframework \
  -framework core/build/bin/iosArm64/releaseFramework/PurrchaseCore.framework \
  -framework core/build/bin/iosSimulatorArm64/releaseFramework/PurrchaseCore.framework \
  -output "$out" >/dev/null
(cd core/build && ditto -c -k --sequesterRsrc --keepParent PurrchaseCore.xcframework PurrchaseCore.xcframework.zip)
sum=$(swift package compute-checksum "$out.zip")
echo "zip:      sdk/$out.zip"
echo "checksum: $sum"
[ -n "${version:-}" ] || exit 0

url="$repo/releases/download/$version/PurrchaseCore.xcframework.zip"
sed -i '' -e "s|^let coreURL = .*|let coreURL = \"$url\"|" -e "s|^let coreChecksum = .*|let coreChecksum = \"$sum\"|" "$root/Package.swift"
grep -q "$sum" "$root/Package.swift"
rm -rf "$out"
echo "Package.swift -> $url"
echo "next: commit Package.swift, tag $version, push, and create release $version with sdk/$out.zip as its asset"
