import { NextResponse, type NextRequest } from "next/server";
import { refreshSupabaseSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === "/login") {
    return NextResponse.next();
  }

  // Header-authenticated APIs validate the header at the route boundary. A
  // stale cookie from another session must not refresh or block that identity.
  const { response, claims, unavailable } = pathname.startsWith("/api/") && request.headers.has("authorization")
    ? { response: NextResponse.next({ request }), claims: null, unavailable: false }
    : await refreshSupabaseSession(request);
  if (unavailable) return response;

  if (
    !claims &&
    !pathname.startsWith("/api/")
  ) {
    const redirect = NextResponse.redirect(new URL("/login", request.url));
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie));
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }

  const purchaseRoute = /^\/api\/lanflow\/(cassava|dried-cassava)-(bills|exports)(\/|$)/.exec(pathname);
  if (purchaseRoute) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.replace(`/${purchaseRoute[1]}-${purchaseRoute[2]}`, `/rubber-${purchaseRoute[2]}`);
    const headers = new Headers(request.headers);
    headers.set("X-Lanflow-Product", purchaseRoute[1] === "dried-cassava" ? "dried_cassava" : "cassava");
    const rewrite = NextResponse.rewrite(url, { request: { headers } });
    response.cookies.getAll().forEach(cookie => rewrite.cookies.set(cookie));
    rewrite.headers.set("Cache-Control", "private, no-store");
    return rewrite;
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico$|icon\\.svg$|icons/icon\\.svg$|fonts/NotoSansThai-(?:Regular|Bold)\\.ttf$|fonts/NotoSansThai-OFL\\.txt$|fonts/NotoSansLao\\.ttf$|fonts/NotoSansLao-OFL\\.txt$|manifest\\.json$|offline-assets\\.json$|sw\\.js$|swe-worker-[0-9a-f]{16}\\.js$|workbox-[0-9a-f]{8}\\.js$|offline\\.html$).*)"
  ]
};
