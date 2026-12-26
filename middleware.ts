import { type NextRequest } from "next/server";

// Relative import required: Vercel Edge middleware does not resolve `@/` aliases.
import { updateSession } from "./lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

// The matcher must stay a string literal (Next analyses it statically). sw.js is excluded so the
// service worker loads without a session; images and .webmanifest are skipped as before.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|webmanifest)$).*)",
  ],
};
