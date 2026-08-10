const { FusesPlugin } = require("@electron-forge/plugin-fuses");
const { FuseV1Options, FuseVersion } = require("@electron/fuses");
const { copyFile } = require("node:fs/promises");
const path = require("node:path");

const appName = "Arduino Blocks Lab";
const projectRoot = path.resolve(__dirname, "../..");
const electronDistRoot = path.join(path.dirname(require.resolve("electron/package.json")), "dist");

function adHocSigningOptions() {
  // Hardened-runtime library validation requires a shared Developer ID team.
  // An ad-hoc bundle has no team, so enabling it would produce a bundle that
  // verifies with codesign but aborts when Electron loads its framework.
  return {
    hardenedRuntime: false,
    timestamp: false
  };
}

function preserveReleaseLicenses(buildPath, _electronVersion, platform, _arch, callback) {
  const resourcesRoot = platform === "darwin"
    ? path.join(buildPath, `${appName}.app`, "Contents", "Resources")
    : path.join(buildPath, "resources");

  (async () => {
    await copyFile(
      path.join(resourcesRoot, "LICENSE"),
      path.join(resourcesRoot, "ARDUINO_BLOCKS_LAB_LICENSE")
    );
    await copyFile(path.join(electronDistRoot, "LICENSE"), path.join(resourcesRoot, "LICENSE"));
    await copyFile(
      path.join(electronDistRoot, "LICENSES.chromium.html"),
      path.join(resourcesRoot, "LICENSES.chromium.html")
    );
  })().then(() => callback(), callback);
}

module.exports = {
  packagerConfig: {
    asar: true,
    appBundleId: "io.github.rupayon123.arduinoblockslab",
    appCategoryType: "public.app-category.education",
    executableName: "Arduino Blocks Lab",
    // Re-sign the complete bundle after Forge flips Electron fuses and the
    // release-license hook updates Resources. This is deliberately ad-hoc:
    // distribution signing and notarization require release credentials.
    osxSign: {
      identity: "-",
      identityValidation: false,
      continueOnError: false,
      optionsForFile: adHocSigningOptions
    },
    extraResource: [
      path.join(projectRoot, "LICENSE"),
      path.join(projectRoot, "THIRD_PARTY_NOTICES.md"),
      path.join(__dirname, "generated", "agent-runtime"),
      path.join(__dirname, "generated", "renderer-licenses"),
      path.join(__dirname, "generated", "arduino-toolchain")
    ],
    afterCopyExtraResources: [preserveReleaseLicenses],
    icon: path.join(__dirname, "assets", "app-icon.icns"),
    ignore: [
      /^\/node_modules(?:\/|$)/,
      /^\/(?:out|scripts|test)(?:\/|$)/,
      /^\/generated(?:\/|$)/,
      /^\/forge\.config\.cjs$/,
      /^\/README\.md$/
    ]
  },
  makers: [
    {
      name: "@electron-forge/maker-zip",
      platforms: ["darwin"]
    }
  ],
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
    })
  ]
};
