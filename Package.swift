// swift-tools-version: 5.9
import Foundation
import PackageDescription

// Purrchase for iOS (StoreKit 2). Add this repository as a Swift package and `import PurrchaseKit` (docs/sdk/publicar-ios.md).
// The Kotlin core (PurrchaseCore) is a binary target: the release asset at `coreURL`, checked against `coreChecksum`, both written
// by `scripts/build-xcframework.sh --release`. In a checkout where scripts/build-xcframework.sh has been run, the local build wins.
let coreURL = "https://github.com/danielhergil/purrchase/releases/download/0.1.0/PurrchaseCore.xcframework.zip"
let coreChecksum = "1646d469da1cd8cb8f73c1d40ee32445797bc67452dfb3d33b0e331e2e1915f1"

let localCore = "sdk/core/build/PurrchaseCore.xcframework"
let core: Target = FileManager.default.fileExists(atPath: Context.packageDirectory + "/" + localCore)
    ? .binaryTarget(name: "PurrchaseCore", path: localCore)
    : .binaryTarget(name: "PurrchaseCore", url: coreURL, checksum: coreChecksum)

let package = Package(
    name: "Purrchase",
    platforms: [.iOS(.v15)],
    products: [.library(name: "PurrchaseKit", targets: ["PurrchaseKit"])],
    targets: [
        .target(name: "PurrchaseKit", dependencies: ["PurrchaseCore"], path: "sdk/ios/Sources/PurrchaseKit",
                resources: [.copy("PrivacyInfo.xcprivacy")]),
        core,
    ]
)
