import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { AuthApiError, createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/supabase/config";
import { isPurchaseProduct } from "@/lib/purchase-product";
import { createSupabaseServerTransport } from "@/lib/supabase/server-fetch";

export async function createSupabaseServerClient(product?: "cassava" | "dried_cassava") {
  const cookieStore = await cookies();
  const transport = createSupabaseServerTransport();

  const client = createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          if (transport.hasRefreshConflict()) return;
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot always write cookies. Middleware refreshes them.
          }
        }
      },
      global: { fetch: transport.fetch, ...(product ? { headers: { "X-Lanflow-Product": product } } : {}) },
    }
  );
  // SDK initialization can replace a refresh conflict with "session missing"
  // after clearing its in-memory storage. Preserve the original retryable cause.
  const getClaims = client.auth.getClaims.bind(client.auth);
  client.auth.getClaims = async (...args) => {
    const result = await getClaims(...args);
    if (transport.hasRefreshConflict() && !result.data?.claims?.sub) {
      return { data: null, error: new AuthApiError("Concurrent session refresh; retry shortly", 409, "conflict") };
    }
    return result;
  };
  return client;
}

// undefined means cookie auth; null means an explicitly invalid header.
export function parseBearerToken(request?: Request): string | null | undefined {
  const authorization = request?.headers.get("authorization");
  if (authorization == null) return undefined;
  return /^Bearer[ \t]+([^\s,]+)$/i.exec(authorization.trim())?.[1] ?? null;
}

export async function createSupabaseRequestClient(request?: Request) {
  const requestedProduct = request?.headers.get("X-Lanflow-Product");
  if (requestedProduct !== null && requestedProduct !== undefined && !isPurchaseProduct(requestedProduct)) {
    throw new Error("Invalid purchase product");
  }
  const productHeaders: Record<string, string> = requestedProduct && requestedProduct !== "rubber" ? { "X-Lanflow-Product": requestedProduct } : {};
  const bearerToken = parseBearerToken(request);
  if (bearerToken === null) throw new Error("Invalid authorization header");
  if (bearerToken !== undefined) {
    return createClient(getSupabaseUrl(), getSupabasePublishableKey(), {
      global: { fetch: createSupabaseServerTransport().fetch, headers: { Authorization: `Bearer ${bearerToken}`, ...productHeaders } },
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
  }
  return createSupabaseServerClient(requestedProduct === "cassava" || requestedProduct === "dried_cassava" ? requestedProduct : undefined);
}
