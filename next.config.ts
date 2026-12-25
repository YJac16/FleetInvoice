import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Inline the CSS in the HTML (Next 15.5 experimental). The stylesheet <link> is render-blocking and
  // costs a second round trip before first paint (WebKit stays white until it arrives); the inline
  // splash <style> and the app CSS now arrive with the document itself.
  experimental: { inlineCss: true },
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
