/**
 * Downloads the server-rendered invoice PDF (GET /api/invoices/[id]/pdf).
 * The browser sends its own session cookies; nothing else is attached.
 */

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
  const res = await fetch(invoicePdfApiPath(invoiceId), {
    credentials: "same-origin",
    cache: "no-store",
  });
  const isPdf = res.headers.get("Content-Type")?.includes("application/pdf");
  if (res.ok && !isPdf) {
    // e.g. an expired session redirected to the login page.
    throw new Error("Your session has expired. Sign in again.");
  }
  if (!res.ok) {
    let message = "Could not create the PDF";
    try {
      const body = (await res.json()) as { error?: string };
      if (res.status === 401) message = "Your session has expired. Sign in again.";
      else if (res.status === 403 || res.status === 404)
        message = "You do not have access to this invoice PDF.";
      else if (body.error) message = body.error;
    } catch {
      // non-JSON error body
    }
    throw new Error(message);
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
