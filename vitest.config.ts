import { join } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

/** The same tests in every runtime, each with the file that its users get. `BROWSERS=chromium,firefox,webkit` picks the browsers. */
const dist = (name: string) => ({ alias: { pdfsheaf: join(import.meta.dirname, "dist", `${name}.js`) } });
const browsers = (process.env["BROWSERS"] ?? "chromium").split(",") as ("chromium" | "firefox" | "webkit")[];

export default defineConfig({
  test: {
    projects: [
      { resolve: dist("node"), test: { name: "node", include: ["test/api/*.test.ts", "test/node/*.test.ts"], testTimeout: 60_000 } },
      {
        resolve: dist("browser"),
        oxc: { target: "es2022" }, // Safari does not know `using` yet.
        test: {
          name: "browser",
          include: ["test/api/*.test.ts"],
          testTimeout: 60_000,
          browser: {
            enabled: true, headless: true, screenshotFailures: false, provider: playwright(),
            instances: browsers.map((browser) => ({ browser })),
          },
        },
      },
      {
        resolve: dist("workerd"),
        plugins: [cloudflareTest({ miniflare: { compatibilityDate: "2026-12-01", modulesRules: [{ type: "CompiledWasm", include: ["**/*.wasm"] }] } })],
        test: { name: "workerd", include: ["test/api/*.test.ts"], testTimeout: 60_000 },
      },
    ],
  },
});
