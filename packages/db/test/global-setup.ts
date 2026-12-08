import type { TestProject } from "vitest/node";
import { createTestDatabase } from "../src/testing/database";

export default async function setup(project: TestProject) {
  const urls = await createTestDatabase("resovia_test_db");
  project.provide("ownerUrl", urls.ownerUrl);
  project.provide("appUrl", urls.appUrl);
}

declare module "vitest" {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
  }
}
