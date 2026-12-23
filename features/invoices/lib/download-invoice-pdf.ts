/**
 * Client-side invoice PDF download. Captures the same print sheet the browser
 * prints (so layout, DRIVER-above-REG NO and the banking block are identical),
 * then writes it into an A4 PDF. Heavy libraries are loaded on demand.
 */

const A4_WIDTH_PX = 794; // 210mm at 96dpi
const A4_HEIGHT_PX = 1123; // 297mm at 96dpi
const SHEET_BG = "#e8edf2";
const SHEET_FG = "#0b1f3b";

/** Pick page-break offsets (px) that fall on element boundaries, never mid-row. */
export function computePageBreaks(
  totalHeight: number,
  pageHeight: number,
  boundaries: number[]
): number[] {
  const sorted = [...new Set(boundaries)].sort((a, b) => a - b);
  const breaks: number[] = [];
  let start = 0;
  while (totalHeight - start > pageHeight) {
    const limit = start + pageHeight;
    let cut = limit;
    for (const b of sorted) {
      if (b > start + pageHeight * 0.4 && b <= limit) cut = b;
    }
    breaks.push(cut);
    start = cut;
  }
  return breaks;
}

export async function downloadInvoicePdf(
  sheet: HTMLElement,
  filename: string
): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas-pro"),
    import("jspdf"),
  ]);

  const boundaries: number[] = [];

  const canvas = await html2canvas(sheet, {
    scale: 2,
    backgroundColor: SHEET_BG,
    // Wide window so md: breakpoints give the desktop table, as in print.
    windowWidth: 1024,
    onclone: (_doc, cloned) => {
      // Mirror print:hidden and the demo chrome (the latter lives outside the
      // sheet, so it is never captured; this is belt and braces).
      cloned
        .querySelectorAll<HTMLElement>(".print\\:hidden, [data-demo-bar]")
        .forEach((el) => el.remove());
      cloned.style.width = `${A4_WIDTH_PX}px`;
      cloned.style.maxWidth = "none";
      cloned.style.border = "0";
      cloned.style.borderRadius = "0";
      cloned.style.padding = "12mm";
      cloned.style.background = SHEET_BG;
      cloned.style.color = SHEET_FG;
      cloned.style.boxSizing = "border-box";
      const table = cloned.querySelector<HTMLElement>("table");
      if (table) table.style.display = "table";
      const origin = cloned.getBoundingClientRect().top;
      cloned.querySelectorAll("tbody tr, header, footer").forEach((el) => {
        boundaries.push(el.getBoundingClientRect().bottom - origin);
      });
    },
  });

  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const scale = canvas.width / A4_WIDTH_PX; // canvas px per css px
  const totalCssHeight = canvas.height / scale;
  const cuts = [
    0,
    ...computePageBreaks(totalCssHeight, A4_HEIGHT_PX, boundaries),
    totalCssHeight,
  ];

  for (let i = 0; i < cuts.length - 1; i++) {
    const topPx = Math.round(cuts[i]! * scale);
    const heightPx = Math.min(
      canvas.height - topPx,
      Math.round((cuts[i + 1]! - cuts[i]!) * scale)
    );
    if (heightPx <= 0) continue;
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = heightPx;
    const ctx = slice.getContext("2d");
    if (!ctx) throw new Error("Could not prepare the PDF page");
    ctx.drawImage(canvas, 0, topPx, canvas.width, heightPx, 0, 0, canvas.width, heightPx);
    if (i > 0) pdf.addPage();
    pdf.setFillColor(SHEET_BG);
    pdf.rect(0, 0, pageW, pageH, "F");
    pdf.addImage(
      slice.toDataURL("image/jpeg", 0.92),
      "JPEG",
      0,
      0,
      pageW,
      (heightPx / canvas.width) * pageW
    );
  }

  pdf.save(filename);
}
