import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const offchainRoot = fileURLToPath(new URL("../", import.meta.url));

await build({
  absWorkingDir: offchainRoot,
  entryPoints: ["../frontend/app.js"],
  bundle: true,
  format: "esm",
  minify: true,
  nodePaths: [fileURLToPath(new URL("../node_modules", import.meta.url))],
  outfile: "../frontend/dist/app.js",
  platform: "browser",
  target: "es2022",
});
