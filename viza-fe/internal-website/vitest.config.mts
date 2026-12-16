import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    exclude: [
      ...configDefaults.exclude,
      // Playwright suites; run with npm run test:e2e / test:a11y / test:mobile.
      "tests/**",
      // node:test suites; run with npx tsx --test lib/passport/__tests__/*.spec.ts.
      "lib/passport/__tests__/*.spec.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "app/actions/companion-sessions.ts",
        "app/client/new-report/category-score-utils.ts",
        "components/client/companion/**/*.tsx",
        "hooks/use-agent-socket.ts",
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
      "server-only": path.resolve(__dirname, "./vitest.server-only.ts"),
    },
  },
});
