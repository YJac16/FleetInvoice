import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  // Headless Chromium for the server-rendered invoice PDF. Keep both out of the
  // bundler and ship Chromium's compressed binaries (read from disk at runtime,
  // so file tracing cannot see them) with that one function only.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: {
    "/api/invoices/[id]/pdf": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
