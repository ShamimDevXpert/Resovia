import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: [
    "@resovia/ui",
    "@resovia/core",
    "@resovia/api",
    "@resovia/db",
    "@resovia/api-client",
  ],
  serverExternalPackages: ["pg"],
  typedRoutes: false,
};

export default config;
