#!/bin/sh
# Builds the Kotlin core for iOS: sdk/core/build/PurrchaseCore.xcframework (+ .zip and its SwiftPM checksum). Needs a Mac with Xcode and JDK 17.
# sdk/ios/Package.swift (development) uses that build; scripts/release-ios.sh calls this script to publish (docs/sdk/publicar-ios.md).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root/sdk"
./gradlew -q :purrchase-core:linkReleaseFrameworkIosArm64 :purrchase-core:linkReleaseFrameworkIosSimulatorArm64
out=core/build/PurrchaseCore.xcframework
rm -rf "$out" "$out.zip"
xcodebuild -create-xcframework \
  -framework core/build/bin/iosArm64/releaseFramework/PurrchaseCore.framework \
  -framework core/build/bin/iosSimulatorArm64/releaseFramework/PurrchaseCore.framework \
  -output "$out" >/dev/null
(cd core/build && ditto -c -k --norsrc --keepParent PurrchaseCore.xcframework PurrchaseCore.xcframework.zip)
sum=$(swift package compute-checksum "$out.zip")
echo "zip:      sdk/$out.zip"
echo "checksum: $sum"
