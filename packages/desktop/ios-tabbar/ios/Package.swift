// swift-tools-version:5.7

import PackageDescription

let package = Package(
  name: "tauri-plugin-offdesk-ios-tabbar",
  platforms: [
    .iOS(.v15),
  ],
  products: [
    .library(
      name: "tauri-plugin-offdesk-ios-tabbar",
      type: .static,
      targets: ["tauri-plugin-offdesk-ios-tabbar"]
    )
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-offdesk-ios-tabbar",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources"
    )
  ]
)
