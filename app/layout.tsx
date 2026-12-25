import { Geist, Geist_Mono, Source_Serif_4 } from "next/font/google";
import type { Metadata, Viewport } from "next";

import { SPLASH_CSS, SPLASH_READY_SCRIPT, StartupSplashMarkup, THEME_BOOTSTRAP_SCRIPT } from "@/components/brand/goops-splash";
import { StartupSplash } from "@/components/brand/startup-splash";
import { DemoRoleSwitcher } from "@/components/demo/role-switcher";
import { Providers } from "@/components/shared/providers";
import { APP_NAME } from "@/lib/constants";

import "./globals.css";

const sans = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
});

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const heading = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-heading",
});

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "GoOps — operations platform for transport operators to manage jobs, trips, vehicles, invoices and payments.",
  manifest: "/manifest.webmanifest",
  applicationName: APP_NAME,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16x16.png", type: "image/png", sizes: "16x16" },
      { url: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { url: "/favicon-48x48.png", type: "image/png", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  // Lets env(safe-area-inset-*) report the notch/home-indicator insets (rail, header, dock).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#E8EDF2" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1F3B" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-ZA" suppressHydrationWarning>
      {/* Critical CSS and the theme script are the FIRST things in <head>, ahead of any stylesheet link,
          so WebKit paints the themed background and splash without waiting for the CSS bundle. */}
      <head>
        <style dangerouslySetInnerHTML={{ __html: SPLASH_CSS }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body
        className={`${sans.variable} ${mono.variable} ${heading.variable} font-sans antialiased`}
      >
        <StartupSplashMarkup />
        <Providers>
          <StartupSplash />
          {children}
        </Providers>
        <script dangerouslySetInnerHTML={{ __html: SPLASH_READY_SCRIPT }} />
        <DemoRoleSwitcher />
      </body>
    </html>
  );
}
