# Purrchase for iOS

[![Swift versions](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dswift-versions)](https://swiftpackageindex.com/danielhergil/purrchase-ios)
[![Platforms](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dplatforms)](https://swiftpackageindex.com/danielhergil/purrchase-ios)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-15803d)](LICENSE)

The iOS SDK (StoreKit 2) of [Purrchase](https://github.com/danielhergil/purrchase), the open-source alternative to RevenueCat: your own server for in-app subscriptions, with one API for the App Store and Google Play.

## Install

Xcode, File, Add Package Dependencies: `https://github.com/danielhergil/purrchase-ios`, from version `@VERSION@`, product `PurrchaseKit`. Or in `Package.swift`:

```swift
.package(url: "https://github.com/danielhergil/purrchase-ios", from: "@VERSION@")   // product "PurrchaseKit", iOS 15+
```

## Use

```swift
import PurrchaseKit

try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://your-server")!)
let pro = try await Purrchase.shared.customerInfo().isActive("pro")

if case .purchased(let info) = try await Purrchase.shared.purchase(product) { /* info.isActive("pro") */ }
try await Purrchase.shared.restorePurchases()
```

Full guide, including the server side: [Connect an iOS app](https://github.com/danielhergil/purrchase/blob/main/docs/en/connect-ios.md).

## About this repository

It only exists so that Swift Package Manager installs the SDK without cloning the server. It is generated from [`sdk/ios`](https://github.com/danielhergil/purrchase/tree/main/sdk/ios) in the main repository on every release, so **open issues and pull requests there**. `PurrchaseCore` (the shared Kotlin Multiplatform core) comes as a prebuilt XCFramework attached to each release and checked against the checksum in `Package.swift`.

License: [Apache-2.0](LICENSE). The Purrchase server is AGPL-3.0; this SDK is not.
