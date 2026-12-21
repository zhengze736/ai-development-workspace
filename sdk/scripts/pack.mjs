import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
const destination = resolve("artifacts/packages");
mkdirSync(destination, { recursive: true });
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run this script with npm run pack.");
for (const name of [
  "core",
  "client",
  "presets",
  "react",
  "vue",
  "widgets-react",
  "widgets-shared",
  "widgets-vue",
]) {
  const result = spawnSync(
    process.execPath,
    [
      npmCli,
      "pack",
      "--workspace",
      `@visual-customizer/${name}`,
      "--pack-destination",
      destination,
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}
