/**
 * Downloads the server-rendered invoice PDF (GET /api/invoices/[id]/pdf).
 * The browser sends its own session cookies; nothing else is attached.
 */

/** The PDF service failed for a reason the browser print dialog can cover. */
export class InvoicePdfFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoicePdfFallbackError";
  }
}

export function invoicePdfApiPath(invoiceId: string): string {
  return `/api/invoices/${encodeURIComponent(invoiceId)}/pdf`;
}

/** filename from a Content-Disposition header, or null. */
export function filenameFromContentDisposition(
  header: string | null
): string | null {
  const match = header?.match(/filename="([^"\\/]+\.pdf)"/i);
  return match?.[1] ?? null;
}

export async function fetchInvoicePdfFile(
  invoiceId: string,
  fallbackFilename: string
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(invoicePdfApiPath(invoiceId), {
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new InvoicePdfFallbackError("Could not reach the PDF service.");
  }
  const isPdf = res.headers.get("Content-Type")?.includes("application/pdf");
  if (res.status === 401) {
    throw new Error("Your session has expired. Sign in again.");
  }
  if (res.status === 403 || res.status === 404) {
    throw new Error("You do not have access to this invoice PDF.");
  }
  if (!res.ok || !isPdf) {
    let message = "The PDF service is unavailable.";
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // non-JSON body (e.g. a redirected HTML page)
    }
    throw new InvoicePdfFallbackError(message);
  }

  const filename =
    filenameFromContentDisposition(res.headers.get("Content-Disposition")) ??
    fallbackFilename;
  const url = URL.createObjectURL(await res.blob());
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
