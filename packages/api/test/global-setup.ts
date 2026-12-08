import { createTestDatabase } from "@resovia/db/testing";
import type { TestProject } from "vitest/node";

export default async function setup(project: TestProject) {
  const urls = await createTestDatabase("resovia_test_api");
  project.provide("appUrl", urls.appUrl);
}

declare module "vitest" {
  export interface ProvidedContext {
    appUrl: string;
  }
}
