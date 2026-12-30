import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Relative import required for Edge middleware bundling on Vercel.
import { isPublicBearerApiPath } from "../auth/cron-public-paths";
import { env, isSupabaseConfigured } from "../env";

/** getUser() may hang when Supabase Auth is slow: give up after this long. */
export const AUTH_GETUSER_TIMEOUT_MS = 3000;
const NEGATIVE_WL_MAX_AGE_S = 300;

/** Any Supabase auth cookie (sb-<ref>-auth-token, incl. chunked .0/.1 parts). */
export function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}

export async function updateSession(request: NextRequest) {
  // Lets server layouts know the path (e.g. send drivers from /incidents to /driver/incidents).
  request.headers.set("x-goops-path", request.nextUrl.pathname);
  let supabaseResponse = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    const pathname = request.nextUrl.pathname;
    const isPublic =
      pathname === "/" ||
      pathname.startsWith("/login") ||
      pathname.startsWith("/forgot-password") ||
      pathname.startsWith("/auth") ||
      pathname.startsWith("/invite") ||
      pathname.startsWith("/check-in") ||
      pathname.startsWith("/compliance-specimen") ||
      pathname.startsWith("/api/webhooks/") ||
      isPublicBearerApiPath(pathname);
    if (process.env.NODE_ENV === "production" && !isPublic) {
      return new NextResponse("Service unavailable", { status: 503 });
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL!,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Auth outage guard: a slow or failing getUser() must not bounce a signed-in user to /login
  // (or hold the request until Vercel's 25 s limit). Without an auth cookie it is simply signed out.
  let user: Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"] = null;
  let authUnavailable = false;
  try {
    const result = await Promise.race([
      supabase.auth.getUser(),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), AUTH_GETUSER_TIMEOUT_MS)),
    ]);
    if (result === "timeout") {
      authUnavailable = true;
    } else {
      user = result.data.user;
      const status = (result.error as { status?: number; name?: string } | null)?.status ?? 0;
      if (!user && result.error && (status >= 500 || result.error.name === "AuthRetryableFetchError")) {
        authUnavailable = true;
      }
    }
  } catch {
    authUnavailable = true;
  }
  if (authUnavailable && hasSupabaseAuthCookie(request)) {
    // Let the server component / layout do its own check instead of redirecting.
    return supabaseResponse;
  }

  const pathname = request.nextUrl.pathname;
  const isPublicAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/invite") ||
    pathname.startsWith("/check-in") ||
    pathname.startsWith("/compliance-specimen");
  const isPublicApiRoute = isPublicBearerApiPath(pathname);
  // Developer Hub: /platform/login is public; every other /platform path needs a session and
  // sends signed-out visitors to the hub's own login (never to the client /login).
  const isPlatformPath = pathname === "/platform" || pathname.startsWith("/platform/");
  const isPlatformLogin = pathname === "/platform/login" || pathname === "/platform/login/";
  if (!user && isPlatformPath && !isPlatformLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/platform/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (!user && !isPlatformLogin && !isPublicAuthRoute && !isPublicApiRoute && pathname !== "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", pathname);
    return NextResponse.redirect(url);
  }

  if (
    user &&
    (pathname === "/login" || pathname === "/forgot-password") &&
    !pathname.startsWith("/invite")
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/hub";
    return NextResponse.redirect(url);
  }

  // White-label: resolve hostname -> org theme (fail soft if migration not applied).
  // Hosts with no white-label row (or a slow lookup) get workops_wl=none for 5 min so the RPC
  // is not paid on every request. "none" means no theme; the theme reader ignores it.
  const wlSkipped = Boolean(request.cookies.get("workops_wl"));
  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (host && !host.includes("localhost") && !host.endsWith(".vercel.app") && !wlSkipped) {
    let hit = false;
    try {
      // Abort after 1.5 s: never let a slow database hold the request.
      const { data } = await supabase
        .rpc("lookup_white_label", { p_hostname: host })
        .abortSignal(AbortSignal.timeout(1500));
      const row = Array.isArray(data) ? data[0] : data;
      if (row?.organisation_id) {
        hit = true;
        const payload = JSON.stringify({
          organisation_id: row.organisation_id,
          logo_url: row.logo_url,
          primary_color: row.primary_color,
          accent_color: row.accent_color,
        });
        supabaseResponse.cookies.set("workops_wl", payload, {
          path: "/",
          sameSite: "lax",
          maxAge: 60 * 60 * 24,
        });
      }
    } catch {
      // RPC missing before 00014, timed out, or errored: continue without a theme
    }
    if (!hit) {
      supabaseResponse.cookies.set("workops_wl", "none", { path: "/", sameSite: "lax", maxAge: NEGATIVE_WL_MAX_AGE_S });
    }
  }

  return supabaseResponse;
}
