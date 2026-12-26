export const MAX_EDGE_PX = 1600;
export const TARGET_BYTES = 500 * 1024;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Scale so the longest edge is at most `max`, never upscaling. */
export function scaledSize(w: number, h: number, max = MAX_EDGE_PX): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * Canvas compression to JPEG: longest edge 1600px, stepping quality down toward
 * 500 KB. PDFs and anything the browser cannot decode (e.g. HEIC) pass through
 * unchanged, and the caller still enforces the 10 MB limit.
 */
export async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file);
    const { width, height } = scaledSize(bmp.width, bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, width, height);
    bmp.close?.();
    let blob: Blob | null = null;
    for (const q of [0.82, 0.7, 0.58, 0.46]) {
      blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", q));
      if (blob && blob.size <= TARGET_BYTES) break;
    }
    if (!blob || (blob.size >= file.size && file.size <= TARGET_BYTES)) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}
