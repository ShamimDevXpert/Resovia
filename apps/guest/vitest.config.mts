import { defineConfig } from "vitest/config";

// Unit tests cover the pure logic (API client, search and booking helpers,
// i18n). Screens run on a device or simulator; see README.md.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
