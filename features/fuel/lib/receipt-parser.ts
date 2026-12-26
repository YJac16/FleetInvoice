/**
 * Pure parser for South African fuel slips (raw OCR text in, structured out).
 * No I/O, no browser APIs: safe to unit test and to run anywhere.
 *
 * Nothing here is authoritative. Every value is a suggestion for an admin /
 * office reviewer, carrying a confidence flag:
 *   high    read from a labelled line and (where possible) cross-checked
 *   check   uncertain, derived, or failed the litres x price = total check
 *   missing not found
 */

export type ReceiptConfidence = "high" | "check" | "missing";

export type ReceiptField<T> = {
  value: T | null;
  confidence: ReceiptConfidence;
  /** true when computed from the other two numbers rather than read */
  derived?: boolean;
};

export type ParsedReceipt = {
  litres: ReceiptField<number>;
  totalAmount: ReceiptField<number>;
  pricePerLitre: ReceiptField<number>;
  /** YYYY-MM-DD */
  date: ReceiptField<string>;
  /** Informational label only (Engen, Shell, BP, Sasol, Astron / Caltex, TotalEnergies) */
  stationBrand: ReceiptField<string>;
  /** true when anything numeric is missing, derived, uncertain or mismatched */
  needsReview: boolean;
  warnings: string[];
  rawText: string;
};

export type ParseOptions = {
  /** Injectable clock for the "date in the future" check */
  now?: Date;
};

const MISSING = { value: null, confidence: "missing" } as const;

/* ------------------------------------------------------------------ */
/* Number handling                                                     */
/* ------------------------------------------------------------------ */

type NumKind = "money" | "litres" | "price";

/**
 * "1 035,50" -> 1035.5, "45,20" -> 45.2, "1,035.00" -> 1035, "45.200" -> 45.2.
 * A lone comma followed by exactly 3 digits is thousands for money, decimal
 * otherwise (VOL 45,200 is litres to the millilitre).
 */
export function parseSaNumber(raw: string, kind: NumKind = "money"): number | null {
  let s = raw.trim().replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const dec = lastComma > lastDot ? "," : ".";
    const thou = dec === "," ? "." : ",";
    s = s.split(thou).join("").replace(dec, ".");
  } else if (lastComma >= 0) {
    const commas = s.split(",").length - 1;
    if (commas > 1 || (kind === "money" && /^\d{1,3},\d{3}$/.test(s))) s = s.split(",").join("");
    else s = s.replace(",", ".");
  } else if (lastDot >= 0 && s.split(".").length - 1 > 1) {
    s = s.split(".").slice(0, -1).join("") + "." + s.split(".").pop();
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Fix classic OCR confusions inside numeric tokens only: O/o -> 0 next to a
 * digit, l/I -> 1 between digits or before one. Words (TOTAL, LITRES, OCT) are
 * left alone.
 */
export function fixOcrDigits(text: string): string {
  let prev = "";
  let out = text;
  for (let i = 0; i < 4 && out !== prev; i++) {
    prev = out;
    out = out
      .replace(/(?<=\d[.,]?)[Oo](?![A-Za-z])/g, "0")
      .replace(/(?<![A-Za-z])[Oo](?=[.,]?\d)/g, "0")
      .replace(/(?<=\d)[lI](?=\d)/g, "1")
      .replace(/(?<![A-Za-z])[lI](?=\d)/g, "1");
  }
  return out;
}

/** Lines whose numbers are never litres / money / dates for our purposes. */
const BOGUS_LINE =
  /\b(?:TEL|TELEPHONE|PHONE|CELL|FAX|VAT\s*(?:NO|NUM|NUMBER|REG)|REG(?:ISTRATION)?\s*NO|ODO|ODOMETER|MILEAGE|AUTH(?:ORI[SZ]ATION)?|RRN|STAN|TERMINAL|MERCHANT|TID|MID|ACCOUNT\s*NO|ACC\s*NO|INV(?:OICE)?\s*NO|REF(?:ERENCE)?|PAN)\b|\bKM\b|[X*]{2,}\s?\d{4}|\b\d{8,}\b/i;

/* ------------------------------------------------------------------ */
/* Regex building blocks                                               */
/* ------------------------------------------------------------------ */

const MONEY =
  "(\\d{1,3}(?:[ ,]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d{1,2})?(?!\\d))";
const DEC = "(\\d{1,4}(?:[.,]\\d{1,3})?)(?!\\d)";
const PRICE = "(\\d{1,3}(?:[.,]\\d{2,3}))(?!\\d)";
const UNIT_L = "(?:LITRES?|LITERS?|LTRS?|LTR|LT|L)";

type Candidate = { value: number; strong: boolean };

function collect(
  lines: string[],
  patterns: Array<{ re: RegExp; strong: boolean; kind: NumKind; decimalOnly?: boolean }>,
  valid: (n: number) => boolean
): Candidate[] {
  const out: Candidate[] = [];
  for (const line of lines) {
    for (const { re, strong, kind, decimalOnly } of patterns) {
      const g = new RegExp(re.source, "gi");
      let m: RegExpExecArray | null;
      while ((m = g.exec(line))) {
        if (decimalOnly && !/[.,]/.test(m[1])) continue;
        const n = parseSaNumber(m[1], kind);
        if (n != null && valid(n)) out.push({ value: n, strong });
      }
    }
  }
  return out;
}

function pick(
  cands: Candidate[],
  label: string,
  warnings: string[]
): ReceiptField<number> {
  if (cands.length === 0) return { ...MISSING };
  const distinct = new Map<number, Candidate>();
  for (const c of cands) {
    const k = round2(c.value);
    const prev = distinct.get(k);
    if (!prev || (c.strong && !prev.strong)) distinct.set(k, { ...c, value: k });
  }
  const list = [...distinct.values()];
  const strong = list.filter((c) => c.strong);
  if (list.length === 1) {
    return { value: list[0].value, confidence: list[0].strong ? "high" : "check" };
  }
  warnings.push(`Several different ${label} values were read; check the one chosen.`);
  const chosen = strong[0] ?? list[0];
  return { value: chosen.value, confidence: "check" };
}

/* ------------------------------------------------------------------ */
/* Field extractors                                                    */
/* ------------------------------------------------------------------ */

function extractLitres(lines: string[], warnings: string[]): ReceiptField<number> {
  const cands = collect(
    lines,
    [
      {
        re: new RegExp(`(?:LITRES?|LITERS?|LTRS?|VOL(?:UME)?|QTY|QUANTITY)\\s*[:=.]?\\s*${DEC}(?!\\s*/)`),
        strong: true,
        kind: "litres",
      },
      {
        re: new RegExp(`(?<![/\\d.,])${DEC}\\s*${UNIT_L}\\b(?!\\s*/)`),
        strong: true,
        kind: "litres",
      },
    ],
    (n) => n >= 2 && n <= 1000
  );
  // QTY / VOL need a decimal so "QTY 1" shop lines are not read as litres.
  const filtered = cands.filter((c) => c.value >= 2);
  return pick(filtered, "litres", warnings);
}

function extractTotal(lines: string[], warnings: string[]): ReceiptField<number> {
  const labelled = collect(
    lines,
    [
      {
        re: new RegExp(
          `(?<!SUB\\s?)(?:TOTAL(?:\\s+(?:DUE|AMOUNT|SALE|INCL(?:\\s+VAT)?))?|AMOUNT(?:\\s+(?:DUE|PAID))?|AMT|SALE\\s+AMOUNT|ZAR)\\s*[:=]?\\s*(?:R|ZAR)?\\s*${MONEY}`
        ),
        strong: true,
        kind: "money",
      },
    ],
    (n) => n >= 1 && n <= 100000
  );
  if (labelled.length) return pick(labelled, "total", warnings);
  // Unlabelled "R 1 035,00": only a hint.
  const loose = collect(
    lines,
    [{ re: new RegExp(`(?<![@/\\w])R\\s*${MONEY}(?![\\d.,]*\\s*/)`), strong: false, kind: "money" }],
    (n) => n >= 10 && n <= 100000
  );
  return pick(loose, "total", warnings);
}

function extractPrice(lines: string[], warnings: string[]): ReceiptField<number> {
  const cands = collect(
    lines,
    [
      { re: new RegExp(`R?\\s*${PRICE}\\s*(?:/|PER)\\s*${UNIT_L}\\b`), strong: true, kind: "price" },
      { re: new RegExp(`@\\s*R?\\s*${PRICE}`), strong: true, kind: "price" },
      {
        re: new RegExp(
          `(?:UNIT\\s*PRICE|PRICE\\s*(?:PER|/)\\s*L(?:ITRE)?|PRICE|PPL|R/L|RAND/L)\\s*[:=]?\\s*R?\\s*${PRICE}`
        ),
        strong: true,
        kind: "price",
      },
    ],
    (n) => n >= 5 && n <= 80
  );
  return pick(cands, "price per litre", warnings);
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function toIso(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

function extractDate(
  lines: string[],
  now: Date,
  warnings: string[]
): ReceiptField<string> {
  const found: string[] = [];
  const reYmd = /(?<![\d/.\-])(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?![\d])/g;
  const reDmy = /(?<![\d/.\-])(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})(?![\d/])/g;
  const reMon = new RegExp(
    `(?<!\\d)(\\d{1,2})[ \\-]?(${MONTHS.join("|")})[A-Z]*[ ,\\-]*(\\d{4}|\\d{2})(?!\\d)`,
    "gi"
  );
  for (const line of lines) {
    for (const m of line.matchAll(reYmd)) {
      const iso = toIso(Number(m[1]), Number(m[2]), Number(m[3]));
      if (iso) found.push(iso);
    }
    for (const m of line.matchAll(reDmy)) {
      const iso = toIso(fullYear(m[3]), Number(m[2]), Number(m[1]));
      if (iso) found.push(iso);
    }
    for (const m of line.matchAll(reMon)) {
      const mon = MONTHS.indexOf(m[2].toUpperCase()) + 1;
      const iso = toIso(fullYear(m[3]), mon, Number(m[1]));
      if (iso) found.push(iso);
    }
  }
  const distinct = [...new Set(found)];
  if (distinct.length === 0) return { ...MISSING };
  const limit = new Date(now.getTime() + 36 * 3600 * 1000).toISOString().slice(0, 10);
  const plausible = distinct.filter((d) => d <= limit);
  if (plausible.length === 0) {
    warnings.push("The date read from the slip is in the future; check it.");
    return { value: distinct[0], confidence: "check" };
  }
  if (plausible.length > 1) {
    warnings.push("More than one date was read; check the slip date.");
    return { value: plausible[0], confidence: "check" };
  }
  return { value: plausible[0], confidence: "high" };
}

const BRANDS: Array<[RegExp, string]> = [
  [/\bENGEN\b/i, "Engen"],
  [/\bSHELL\b/i, "Shell"],
  [/\bB\.?P\.?\b(?!\s*(?:NO|\d))/i, "BP"],
  [/\bSASOL\b/i, "Sasol"],
  [/\bASTRON\b|\bCALTEX\b/i, "Astron Energy / Caltex"],
  [/\bTOTAL\s?ENERGIES\b/i, "TotalEnergies"],
];

function extractBrand(text: string): ReceiptField<string> {
  const hits = BRANDS.filter(([re]) => re.test(text));
  if (hits.length === 0) return { ...MISSING };
  return { value: hits[0][1], confidence: hits.length === 1 ? "high" : "check" };
}

/* ------------------------------------------------------------------ */
/* Main entry                                                          */
/* ------------------------------------------------------------------ */

/** Max of 2% of the total or R1.50 */
function mathTolerance(total: number): number {
  return Math.max(1.5, total * 0.02);
}

export function parseFuelReceipt(rawText: string, options: ParseOptions = {}): ParsedReceipt {
  const now = options.now ?? new Date();
  const warnings: string[] = [];
  const cleaned = fixOcrDigits(rawText.replace(/\r/g, ""));
  const allLines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);
  // Phone / VAT / card / odometer lines never feed a field.
  const lines = allLines.filter((l) => !BOGUS_LINE.test(l));

  let litres = extractLitres(lines, warnings);
  let totalAmount = extractTotal(lines, warnings);
  let pricePerLitre = extractPrice(lines, warnings);
  const date = extractDate(lines, now, warnings);
  const stationBrand = extractBrand(cleaned);

  const have = [litres, totalAmount, pricePerLitre].filter((f) => f.value != null).length;
  const L = litres.value;
  const T = totalAmount.value;
  const P = pricePerLitre.value;

  if (have === 3) {
    const diff = Math.abs(L! * P! - T!);
    if (diff <= mathTolerance(T!)) {
      // consistent: promote reads that were only hints, they now agree
      const up = (f: ReceiptField<number>): ReceiptField<number> =>
        f.confidence === "check" && f.value != null && !f.derived ? { ...f, confidence: "high" } : f;
      // only promote when none had a multi-value conflict
      if (!warnings.some((w) => /Several different/.test(w))) {
        litres = up(litres);
        totalAmount = up(totalAmount);
        pricePerLitre = up(pricePerLitre);
      }
    } else {
      warnings.push(
        `Litres x price (${round2(L! * P!).toFixed(2)}) does not match the total (${T!.toFixed(2)}); check all three.`
      );
      litres = { ...litres, confidence: "check" };
      totalAmount = { ...totalAmount, confidence: "check" };
      pricePerLitre = { ...pricePerLitre, confidence: "check" };
    }
  } else if (have === 2) {
    if (L != null && T != null) {
      const p = round2(T / L);
      if (p >= 5 && p <= 80) pricePerLitre = { value: p, confidence: "check", derived: true };
      else warnings.push("Litres and total do not give a plausible price per litre; check them.");
    } else if (L != null && P != null) {
      const t = round2(L * P);
      totalAmount = { value: t, confidence: "check", derived: true };
    } else if (T != null && P != null) {
      const l = round2(T / P);
      if (l >= 2 && l <= 1000) litres = { value: l, confidence: "check", derived: true };
    }
    if (pricePerLitre.derived || totalAmount.derived || litres.derived) {
      warnings.push("One value was worked out from the other two; check it against the slip.");
    }
  } else if (have === 1) {
    warnings.push("Only one of litres / price / total was read; enter the rest from the slip.");
  } else {
    warnings.push("Could not read litres, price or total. Try a clearer, flatter photo.");
  }

  const numeric = [litres, totalAmount, pricePerLitre];
  const needsReview = numeric.some((f) => f.confidence !== "high");
  if (date.confidence === "missing" && have > 0) warnings.push("No date found on the slip.");

  return { litres, totalAmount, pricePerLitre, date, stationBrand, needsReview, warnings, rawText };
}
