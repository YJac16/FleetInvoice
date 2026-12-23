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

export class InvoicePdfRenderError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 502 | 504
  ) {
    super(message);
    this.name = "InvoicePdfRenderError";
  }
}

const SHEET_SELECTOR = ".invoice-print-sheet";
const SHEET_TIMEOUT_MS = 30_000;

export type RenderInvoicePdfInput = {
  /** Absolute print page URL on a trusted origin. */
  url: string;
  cookies: CookieParam[];
};

export type RenderedInvoicePdf = {
  pdf: Uint8Array;
  /** document.title of the print page: the filename without ".pdf". */
  title: string;
};

export async function renderInvoicePdf({
  url,
  cookies,
}: RenderInvoicePdfInput): Promise<RenderedInvoicePdf> {
  let browser: Browser | null = null;
  try {
    browser = await puppeteer.launch({
      args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      executablePath: await chromium.executablePath(),
      headless: "shell",
      defaultViewport: { width: 1024, height: 1280 },
    });

    const page = await browser.newPage();
    await page.setCookie(...cookies);
    await page.emulateMediaType("print");
    // Lambda runs in UTC; invoice times are SAST.
    await page.emulateTimezone("Africa/Johannesburg");

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });

    if (new URL(page.url()).pathname.startsWith("/login")) {
      throw new InvoicePdfRenderError("Not signed in", 401);
    }

    try {
      await page.waitForSelector(SHEET_SELECTOR, { timeout: SHEET_TIMEOUT_MS });
    } catch {
      throw new InvoicePdfRenderError(
        "The invoice page did not finish loading",
        504
      );
    }

    // Let the logo and web fonts settle before printing.
    await page
      .waitForNetworkIdle({ idleTime: 500, timeout: 8_000 })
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
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    return { pdf, title };
  } catch (error) {
    if (error instanceof InvoicePdfRenderError) throw error;
    throw new InvoicePdfRenderError("Could not render the invoice PDF", 502);
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
