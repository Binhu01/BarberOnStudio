// https://docs.expo.dev/guides/monorepos/
import metroConfig from "expo/metro-config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const config = metroConfig.getDefaultConfig(projectRoot);
// The web and mobile dashboards share the pure pagination utility.
config.watchFolders = [
  ...new Set([...config.watchFolders, path.resolve(projectRoot, "../../src/lib")]),
];

export default config;
