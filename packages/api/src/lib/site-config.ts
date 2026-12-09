import type { HostConfig } from "@resovia/core/website";
import type { MessageLinks } from "@resovia/db";

/**
 * Where property websites and guest links live.
 *
 *   SITE_ROOT_DOMAIN  resovia.app by default: sites are <name>.resovia.app.
 *   APP_HOSTS         comma-separated hosts that serve the app itself
 *                     (default app.<root>; localhost always counts).
 *   SITE_CNAME_TARGET what a custom domain's CNAME points at (default sites.<root>).
 *   APP_URL           public base URL of the app; guest stay and review links use it.
 */
export const rootDomain = () => (process.env.SITE_ROOT_DOMAIN ?? "resovia.app").toLowerCase();

export const hostConfig = (): HostConfig => ({
  rootDomain: rootDomain(),
  appHosts: (process.env.APP_HOSTS ?? `app.${rootDomain()}`)
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
});

export const cnameTarget = () => process.env.SITE_CNAME_TARGET ?? `sites.${rootDomain()}`;

export const appUrl = () =>
  (process.env.APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(
    /\/$/,
    "",
  );

export const messageLinks = (): MessageLinks => ({ appUrl: appUrl(), rootDomain: rootDomain() });
