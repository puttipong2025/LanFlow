import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/supabase/config";
import { createSupabaseServerTransport } from "@/lib/supabase/server-fetch";
import { classifyAuthClaimsFailure } from "@/lib/server/auth-access-failure";

export async function refreshSupabaseSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const transport = createSupabaseServerTransport();

  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      global: { fetch: transport.fetch },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          if (transport.hasRefreshConflict()) return;
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        }
      }
    }
  );

  const { data, error } = await supabase.auth.getClaims();
  const failure = classifyAuthClaimsFailure({
    claimsError: transport.hasRefreshConflict() ? { status: 409, code: "conflict" } : error,
    hasUserId: Boolean(data?.claims?.sub),
  });
  if (failure?.status === 503) {
    const unavailableResponse = NextResponse.json({ error: failure.message }, { status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "3" } });
    response.cookies.getAll().forEach(cookie => unavailableResponse.cookies.set(cookie));
    return {
      response: unavailableResponse,
      claims: null,
      unavailable: true,
    };
  }
  response.headers.set("Cache-Control", "private, no-store");

  return {
    response,
    claims: error ? null : data?.claims ?? null,
    unavailable: false,
  };
}
