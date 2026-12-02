import { defineConfig } from "vitest/config";
import path from "path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    environment: "jsdom",
    testTimeout: 30000,
    hookTimeout: 60000,
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.spec.ts"],
    exclude: ["node_modules", ".next", "apps", "_legacy", "supabase"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/app/**/actions.ts", "src/app/**/schemas.ts"],
      exclude: ["src/**/*.test.ts", "src/**/*.spec.ts", "src/types/**"],
    },
  },
  resolve: {
    alias: {
      react: path.resolve(root, "./node_modules/react"),
      "@tanstack/react-query": path.resolve(
        root,
        "./apps/mobile/node_modules/@tanstack/react-query",
      ),
      "server-only": path.resolve(root, "./tests/helpers/server-only.ts"),
      "@": path.resolve(root, "./src"),
    },
  },
});
