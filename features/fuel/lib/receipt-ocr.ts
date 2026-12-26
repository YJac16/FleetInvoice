"use client";

/**
 * Browser-only receipt OCR. 100% client-side: the image never leaves the
 * device (tesseract.js runs in a Web Worker). tesseract.js is imported
 * dynamically inside scanFuelReceipt, so it is not part of any initial bundle
 * and nothing loads until the user clicks "Scan receipt".
 */

import { parseFuelReceipt, type ParsedReceipt } from "@/features/fuel/lib/receipt-parser";

export type ScanSource = File | Blob | string;

export class ReceiptScanError extends Error {
  constructor(
    message: string,
    readonly code: "unsupported" | "fetch_failed" | "unreadable" | "cancelled" | "ocr_failed"
  ) {
    super(message);
    this.name = "ReceiptScanError";
  }
}

export type ScanHandle = { signal?: AbortSignal };

async function toBlob(source: ScanSource, signal?: AbortSignal): Promise<Blob> {
  if (typeof source !== "string") return source;
  try {
    const res = await fetch(source, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.blob();
  } catch {
    if (signal?.aborted) throw new ReceiptScanError("Scan cancelled", "cancelled");
    throw new ReceiptScanError(
      "Could not load the slip image (it may have expired or be blocked). Upload the photo from this device instead.",
      "fetch_failed"
    );
  }
}

/** Grayscale + simple contrast stretch. Falls back to the original on any failure. */
async function preprocess(blob: Blob): Promise<Blob> {
  try {
    if (typeof document === "undefined" || typeof createImageBitmap !== "function") return blob;
    const bmp = await createImageBitmap(blob);
    const maxSide = 2000;
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = d[i + 1] = d[i + 2] = g;
      if (g < lo) lo = g;
      if (g > hi) hi = g;
    }
    const range = Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.min(255, Math.max(0, ((d[i] - lo) * 255) / range));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return out ?? blob;
  } catch {
    return blob;
  }
}

/**
 * OCRs a slip and parses it. Admin/office tool: the result carries prices, so
 * never call this from a driver screen.
 */
export async function scanFuelReceipt(
  source: ScanSource,
  onProgress?: (pct: number) => void,
  options: ScanHandle = {}
): Promise<ParsedReceipt> {
  const { signal } = options;
  if (signal?.aborted) throw new ReceiptScanError("Scan cancelled", "cancelled");
  if (typeof window === "undefined") {
    throw new ReceiptScanError("Receipt scanning only runs in the browser", "unsupported");
  }

  const blob = await toBlob(source, signal);
  if (blob.type && !blob.type.startsWith("image/")) {
    throw new ReceiptScanError("That file is not an image. Choose a photo of the slip.", "unreadable");
  }
  if (blob.type === "image/heic" || blob.type === "image/heif") {
    throw new ReceiptScanError(
      "HEIC photos cannot be read in the browser. Re-take the photo as JPEG or PNG.",
      "unreadable"
    );
  }

  const image = await preprocess(blob);

  // Lazy: only now is the OCR engine downloaded and started.
  const { createWorker } = await import("tesseract.js");
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  const onAbort = () => {
    void worker?.terminate();
  };
  try {
    worker = await createWorker("eng", 1, {
      logger: (m: { status?: string; progress?: number }) => {
        if (m.status === "recognizing text" && typeof m.progress === "number") {
          onProgress?.(Math.min(100, Math.round(m.progress * 100)));
        }
      },
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) throw new ReceiptScanError("Scan cancelled", "cancelled");
    const { data } = await worker.recognize(image);
    if (signal?.aborted) throw new ReceiptScanError("Scan cancelled", "cancelled");
    onProgress?.(100);
    const text = (data?.text ?? "").trim();
    if (!text) {
      throw new ReceiptScanError(
        "No text could be read from that image. Try a clearer, well-lit, flat photo.",
        "unreadable"
      );
    }
    return parseFuelReceipt(text);
  } catch (e) {
    if (e instanceof ReceiptScanError) throw e;
    if (signal?.aborted) throw new ReceiptScanError("Scan cancelled", "cancelled");
    throw new ReceiptScanError("The receipt scanner failed. Enter the values by hand.", "ocr_failed");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      await worker?.terminate();
    } catch {
      /* worker already gone */
    }
  }
}
