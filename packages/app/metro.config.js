// Learn more https://docs.expo.io/guides/customizing-metro
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Exclude Tauri's Rust build output from Metro's file watcher.
// During `tauri dev`, Rust compilation creates/deletes temporary directories
// inside src-tauri/target/ which crashes Metro's FallbackWatcher.
const tauriTarget = path.resolve(__dirname, "../desktop/src-tauri/target");
config.resolver.blockList = [
  ...(Array.isArray(config.resolver.blockList)
    ? config.resolver.blockList
    : config.resolver.blockList
      ? [config.resolver.blockList]
      : []),
  new RegExp(tauriTarget.replace(/[/\\]/g, "[/\\\\]")),
];

// Resolve Node.js `#*` subpath imports used internally by `@base-ui/react`
// (Metro does not yet resolve `package.json#imports` automatically).
const baseUiRoot = path.dirname(
  require.resolve("@base-ui/react/package.json", { paths: [__dirname] }),
);
const prevResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    moduleName === "#prehydration/tabs/indicator" ||
    moduleName === "#prehydration/slider/thumb"
  ) {
    return {
      type: "sourceFile",
      filePath: path.join(baseUiRoot, "internals/prehydrationScript.stub.mjs"),
    };
  }
  if (moduleName === "#formatErrorMessage") {
    return context.resolveRequest(
      context,
      "@base-ui/utils/formatErrorMessage",
      platform,
    );
  }
  if (prevResolveRequest) {
    return prevResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
