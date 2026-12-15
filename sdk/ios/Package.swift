// swift-tools-version: 5.9
import PackageDescription

// Development manifest for the iOS SDK (PurrchaseKit). Apps install the published package instead:
// https://github.com/danielhergil/purrchase-ios, generated from this folder by scripts/release-ios.sh (docs/sdk/publicar-ios.md).
// PurrchaseCore is the local build of the Kotlin core: run scripts/build-xcframework.sh first (and after every change in sdk/core).
let package = Package(
    name: "Purrchase",
    platforms: [.iOS(.v15)],
    products: [.library(name: "PurrchaseKit", targets: ["PurrchaseKit"])],
    targets: [
        .target(name: "PurrchaseKit", dependencies: ["PurrchaseCore"], path: "Sources/PurrchaseKit",
                resources: [.copy("PrivacyInfo.xcprivacy")]),
        .binaryTarget(name: "PurrchaseCore", path: "../core/build/PurrchaseCore.xcframework"),
    ]
)
