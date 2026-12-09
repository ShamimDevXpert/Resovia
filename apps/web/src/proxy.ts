import { routeHost } from "@resovia/core/website";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = [
  /^\/$/,
  /^\/sign-in/,
  /^\/sign-up/,
  /^\/accept-invite/,
  /^\/qr\//,
  /^\/site\//,
  /^\/stay\//,
  /^\/review\//,
  /^\/pricing/,
  /^\/stays(\/|$)/,
  /^\/api\//,
  /^\/llms(-full)?\.txt$/,
  /^\/docs\//,
  /^\/_next\//,
  /^\/favicon/,
];

/** Paths a property website's own host serves as-is (the API, assets, guest links). */
const SITE_PASSTHROUGH = [/^\/api\//, /^\/_next\//, /^\/favicon/, /^\/stay\//, /^\/review\//];

const SITE_HOST_HEADER = "x-resovia-site";

const hostConfig = () => ({
  rootDomain: (process.env.SITE_ROOT_DOMAIN ?? "resovia.app").toLowerCase(),
  appHosts: (process.env.APP_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
});

/**
 * 1. Host routing: <name>.resovia.app and verified custom domains are rewritten
 *    onto /site/<kind>/<name>/…, so one deployment serves every property site.
 * 2. Cheap gate: no session cookie → sign-in. The real check happens in the app layout and API.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const route = routeHost(
    req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
    hostConfig(),
  );
  const forwarded = new Headers(req.headers);
  forwarded.delete(SITE_HOST_HEADER);

  if (route.kind !== "app") {
    if (SITE_PASSTHROUGH.some((re) => re.test(pathname)))
      return NextResponse.next({ request: { headers: forwarded } });
    const name = route.kind === "subdomain" ? route.subdomain : route.domain;
    const url = req.nextUrl.clone();
    url.pathname = `/site/${route.kind}/${name}${pathname === "/" ? "" : pathname}`;
    forwarded.set(SITE_HOST_HEADER, "1");
    return NextResponse.rewrite(url, { request: { headers: forwarded } });
  }

  if (PUBLIC.some((re) => re.test(pathname)))
    return NextResponse.next({ request: { headers: forwarded } });
  const hasSession = req.cookies.getAll().some((c) => c.name.endsWith("better-auth.session_token"));
  if (!hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next({ request: { headers: forwarded } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:svg|png|ico|jpg|webp)$).*)"],
};
