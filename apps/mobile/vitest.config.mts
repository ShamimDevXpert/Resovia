import { defineConfig } from "vitest/config";

// Unit tests cover the pure logic (offline queue, API client, i18n). Screens
// run on a device or simulator; see README.md.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
