import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.spec.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/index.ts",
        "src/interfaces/cli/ui/**",
        "src/interfaces/cli/**/banner.ts"
      ],
      lines: 80,
      functions: 80,
      statements: 80,
      branches: 70
    }
  }
});
