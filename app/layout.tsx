import { Geist, Geist_Mono } from "next/font/google";
import type { Metadata, Viewport } from "next";

import { SPLASH_CSS, StartupSplashMarkup, THEME_BOOTSTRAP_SCRIPT } from "@/components/brand/goops-splash";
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

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "GoOps — operations platform for transport operators to manage jobs, trips, vehicles, invoices and payments.",
  manifest: "/manifest.webmanifest",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: "GoOps", statusBarStyle: "default" },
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
      <head>
        {/* In <head> so the theme class and splash colours are in place before first paint (no dark-mode flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: SPLASH_CSS }} />
      </head>
      <body className={`${sans.variable} ${mono.variable} font-sans antialiased`}>
        <StartupSplashMarkup />
        <Providers>
          <StartupSplash />
          {children}
        </Providers>
        <DemoRoleSwitcher />
      </body>
    </html>
  );
}
