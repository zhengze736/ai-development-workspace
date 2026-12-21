import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: {
    alias: Object.fromEntries(
      ["core", "client", "presets", "widgets-shared", "vue", "widgets-vue", "react", "widgets-react"].map((name) => [
        `@visual-customizer/${name}`,
        fileURLToPath(
          new URL(`./packages/${name}/src/index.${["react", "widgets-react"].includes(name) ? "tsx" : "ts"}`, import.meta.url),
        ),
      ]),
    ),
  },
  test: {
    include: ["tests/**/*.test.ts", "packages/**/*.test.ts"],
    exclude: ["tests/e2e/**"],
    testTimeout: 15000,
    hookTimeout: 15000,
    maxWorkers: 2,
  },
});
