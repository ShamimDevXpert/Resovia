import { inject } from "vitest";

process.env.DATABASE_URL = inject("appUrl");
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.PUSH_PROVIDER ??= "off";
