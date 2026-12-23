import "server-only";

import chromium from "@sparticuz/chromium";
import puppeteer, { type Browser, type CookieParam } from "puppeteer-core";

/**
 * Renders the invoice print page in headless Chromium and returns a real text
 * PDF. The page is the same /invoices/[id]/print screen the browser prints, so
 * layout, DRIVER-above-REG NO and the banking block are identical.
 *
 * Cookies are handed to the headless page (never logged, never in the URL) so
 * it is authorised exactly like the caller.
 */

/**
 * Failures seen by the headless page (page_*, vercel_auth) are render
 * failures, not the caller's refusal: they answer 502 so the client falls back
 * to print. Only the route's own pre-render checks answer 401/403/404.
 */
export type InvoicePdfErrorCode =
  | "page_login"
  | "page_no_access"
  | "page_not_found"
  | "page_issuer_error"
  | "page_load_error"
  | "vercel_auth"
  | "busy"
  | "timeout"
  | "render_failed";

const STATUS: Record<InvoicePdfErrorCode, number> = {
  page_login: 502,
  page_no_access: 502,
  page_not_found: 502,
  page_issuer_error: 502,
  page_load_error: 502,
  vercel_auth: 502,
  render_failed: 502,
  busy: 503,
  timeout: 504,
};

const MESSAGES: Record<InvoicePdfErrorCode, string> = {
  page_login: "The PDF service could not sign in to the invoice page.",
  page_no_access: "The PDF service could not open the invoice page.",
  page_not_found: "The PDF service could not find the invoice page.",
  page_issuer_error: "The invoice issuer details could not be loaded.",
  page_load_error: "The invoice page failed to load its data.",
  vercel_auth:
    "This preview deployment is protected, so the PDF cannot be generated here.",
  busy: "The PDF service is busy. Try again in a moment.",
  timeout: "The PDF took too long to generate.",
  render_failed: "Could not render the invoice PDF.",
};

export class InvoicePdfRenderError extends Error {
  readonly status: number;
  constructor(readonly code: InvoicePdfErrorCode) {
    super(MESSAGES[code] ?? MESSAGES.render_failed);
    this.name = "InvoicePdfRenderError";
    this.status = STATUS[code] ?? 502;
  }
}

/** One overall budget per request, measured from when the request started. */
export const PDF_DEADLINE_MS = 45_000;

const SHEET_SELECTOR = ".invoice-print-sheet";

// One Chromium at a time per function instance (concurrent launches race on
// the /tmp extraction and can exhaust the 2 GB Hobby memory). At most one more
// request may wait; anything beyond that is refused at once so the client
// falls back to print instead of piling up.
let active = false;
let waiter: (() => void) | null = null;

function releaseSlot(): void {
  if (waiter) {
    const next = waiter;
    waiter = null;
    next(); // hand the slot over; stays active
  } else {
    active = false;
  }
}

/** Exported for tests. Resolves with a release function. */
export async function acquireRenderSlot(
  deadlineAt: number
): Promise<() => void> {
  if (!active) {
    active = true;
    return releaseSlot;
  }
  if (waiter) throw new InvoicePdfRenderError("busy");

  let timer: ReturnType<typeof setTimeout> | undefined;
  const granted = await new Promise<boolean>((resolve) => {
    const me = () => resolve(true);
    waiter = me;
    timer = setTimeout(() => {
      if (waiter === me) waiter = null;
      resolve(false);
    }, Math.max(0, deadlineAt - Date.now()));
  });
  clearTimeout(timer);
  if (!granted) throw new InvoicePdfRenderError("busy");
  return releaseSlot;
}

export type RenderInvoicePdfInput = {
  /** Absolute print page URL on a trusted origin. */
  url: string;
  cookies: CookieParam[];
  /** Epoch ms the request started; the whole render must finish within PDF_DEADLINE_MS of it. */
  startedAt: number;
};

export type RenderedInvoicePdf = {
  pdf: Uint8Array;
  /** document.title of the print page: the filename without ".pdf". */
  title: string;
};

/**
 * Runs in the page: which terminal state is it in? Matches exact markers only:
 * the sheet class, our data-invoice-print-state attribute, the /login path and
 * Vercel's own host / sign-in title.
 */
export function detectPageState(sheetSelector: string): string | null {
  if (document.querySelector(sheetSelector)) return "ok";
  const { hostname, pathname } = window.location;
  if (pathname === "/login" || pathname.startsWith("/login/")) return "page_login";
  if (
    hostname === "vercel.com" ||
    hostname.endsWith(".vercel.com") ||
    pathname.startsWith("/.well-known/vercel/") ||
    document.title === "Authentication Required"
  )
    return "vercel_auth";
  const marker = document
    .querySelector("[data-invoice-print-state]")
    ?.getAttribute("data-invoice-print-state");
  if (marker) return `page_${marker}`;
  return null;
}

const PAGE_FAILURE_CODES: ReadonlySet<string> = new Set<InvoicePdfErrorCode>([
  "page_login",
  "page_no_access",
  "page_not_found",
  "page_issuer_error",
  "page_load_error",
  "vercel_auth",
]);

/** Maps a detected page state to an error code; anything unknown is a 502 render failure. */
export function pageFailureCode(state: unknown): InvoicePdfErrorCode {
  return typeof state === "string" && PAGE_FAILURE_CODES.has(state)
    ? (state as InvoicePdfErrorCode)
    : "render_failed";
}

export async function renderInvoicePdf({
  url,
  cookies,
  startedAt,
}: RenderInvoicePdfInput): Promise<RenderedInvoicePdf> {
  const deadlineAt = startedAt + PDF_DEADLINE_MS;
  const remaining = () => {
    const ms = deadlineAt - Date.now();
    if (ms <= 0) throw new InvoicePdfRenderError("timeout");
    return ms;
  };

  const release = await acquireRenderSlot(deadlineAt);
  let browser: Browser | null = null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    browser = await puppeteer.launch({
      args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      executablePath: await chromium.executablePath(),
      headless: "shell",
      defaultViewport: { width: 1024, height: 1280 },
      timeout: remaining(),
    });
    // Hard stop: closing the browser makes every pending call below reject.
    const running = browser;
    timer = setTimeout(() => {
      timedOut = true;
      void running.close().catch(() => undefined);
    }, remaining());

    const page = await browser.newPage();
    // Never let the headless page refresh or rotate the caller's Supabase
    // session: the refresh token is single-use and would sign the user out.
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const u = req.url();
      const settled = u.includes("/auth/v1/token") || u.includes("/auth/v1/logout")
        ? req.abort("blockedbyclient")
        : req.continue();
      // A request may already be gone (page closed, deadline): never let that
      // become an unhandled rejection.
      settled.catch(() => undefined);
    });
    await page.setCookie(...cookies);
    await page.emulateMediaType("print");
    // Lambda runs in UTC; invoice times are SAST.
    await page.emulateTimezone("Africa/Johannesburg");

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: remaining() });

    // Fail fast on login / no-access / Vercel sign-in instead of waiting.
    const handle = await page.waitForFunction(detectPageState, {
      timeout: remaining(),
      polling: 250,
    }, SHEET_SELECTOR);
    const state = (await handle.jsonValue()) as string;
    if (state !== "ok") {
      throw new InvoicePdfRenderError(pageFailureCode(state));
    }

    // Let the logo and web fonts settle before printing.
    await page
      .waitForNetworkIdle({ idleTime: 500, timeout: Math.min(8_000, remaining()) })
      .catch(() => undefined);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete ? undefined : img.decode().catch(() => undefined)
        )
      );
    });

    // The print stylesheet sets `@page { size: auto }`; pin A4 for the PDF.
    await page.addStyleTag({ content: "@page { size: A4; margin: 0; }" });

    const title = await page.title();
    remaining();
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      timeout: remaining(),
    });
    return { pdf, title };
  } catch (error) {
    if (error instanceof InvoicePdfRenderError) throw error;
    throw new InvoicePdfRenderError(timedOut ? "timeout" : "render_failed");
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => undefined);
    release();
  }
}
