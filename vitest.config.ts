import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    environment: "node",
    // The Postgres tests share one database, so test files run one at a time.
    fileParallelism: false,
  },
});
