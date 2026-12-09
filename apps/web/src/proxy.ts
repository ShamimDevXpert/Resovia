import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = [
  /^\/$/,
  /^\/sign-in/,
  /^\/sign-up/,
  /^\/accept-invite/,
  /^\/qr\//,
  /^\/pricing/,
  /^\/api\//,
  /^\/llms(-full)?\.txt$/,
  /^\/docs\//,
  /^\/_next\//,
  /^\/favicon/,
];

/** Cheap gate: no session cookie → sign-in. The real check happens in the app layout and API. */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  const hasSession = req.cookies.getAll().some((c) => c.name.endsWith("better-auth.session_token"));
  if (!hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:svg|png|ico|jpg|webp)$).*)"],
};
