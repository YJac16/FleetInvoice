import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Relative import required for Edge middleware bundling on Vercel.
import { isPublicBearerApiPath } from "../auth/cron-public-paths";
import { env, isSupabaseConfigured } from "../env";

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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isPublicAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/invite") ||
    pathname.startsWith("/compliance-specimen");
  const isPublicApiRoute = isPublicBearerApiPath(pathname);

  if (!user && !isPublicAuthRoute && !isPublicApiRoute && pathname !== "/") {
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

  // White-label: resolve hostname → org theme (fail soft if migration not applied)
  try {
    const host = (request.headers.get("host") ?? "")
      .split(":")[0]
      .toLowerCase();
    if (
      host &&
      !host.includes("localhost") &&
      !host.endsWith(".vercel.app") &&
      !request.cookies.get("workops_wl")
    ) {
      // Never let a slow database hold the request: abort after 1.5 s (the catch continues
      // with the normal response and sets no cookie; negative results are not cached).
      const { data } = await supabase
        .rpc("lookup_white_label", { p_hostname: host })
        .abortSignal(AbortSignal.timeout(1500));
      const row = Array.isArray(data) ? data[0] : data;
      if (row?.organisation_id) {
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
    }
  } catch {
    // RPC may be missing before 00014 — ignore
  }

  return supabaseResponse;
}
