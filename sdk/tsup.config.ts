import { defineConfig } from "tsup";
import { copyFile, mkdir } from "node:fs/promises";
const shared = {
  format: ["esm"] as ["esm"],
  target: "es2022",
  sourcemap: true,
  clean: true,
  dts: true,
  external: [
    "react",
    "vue",
    "@visual-customizer/core",
    "@visual-customizer/react",
    "@visual-customizer/vue",
    "@visual-customizer/widgets-shared",
    "@visual-customizer/client",
    "echarts",
    "ajv",
  ],
  treeshake: true,
};
export default defineConfig([
  ...["core", "client", "presets", "react", "vue", "widgets-shared", "widgets-react", "widgets-vue"].map(
    (name) => ({
      ...shared,
      entry: [
        `packages/${name}/src/index.${["react", "widgets-react"].includes(name) ? "tsx" : "ts"}`,
      ],
      outDir: `packages/${name}/dist`,
      ...(["react", "vue"].includes(name) || name.startsWith("widgets-")
        ? {
            onSuccess: async () => {
              await mkdir(`packages/${name}/dist`, { recursive: true });
              await copyFile(
                name.startsWith("widgets-")
                  ? "packages/widgets-shared/src/styles.css"
                  : "packages/react/src/styles.css",
                `packages/${name}/dist/styles.css`,
              );
              if (name === "react")
                await copyFile(
                  "packages/react/src/assistant.css",
                  "packages/react/dist/assistant.css",
                );
            },
          }
        : {}),
    }),
  ),
]);
