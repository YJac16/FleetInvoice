import { describe, expect, it } from "vitest";

import { fixOcrDigits, parseFuelReceipt, parseSaNumber } from "@/features/fuel/lib/receipt-parser";

const NOW = new Date("2026-12-26T10:00:00Z");
const parse = (t: string) => parseFuelReceipt(t, { now: NOW });

describe("parseSaNumber", () => {
  it("normalises SA decimal commas and thousands spaces", () => {
    expect(parseSaNumber("1 035,50")).toBe(1035.5);
    expect(parseSaNumber("45,20", "litres")).toBe(45.2);
    expect(parseSaNumber("1,035.00")).toBe(1035);
    expect(parseSaNumber("1.035,00")).toBe(1035);
    expect(parseSaNumber("1,035")).toBe(1035);
    expect(parseSaNumber("45,200", "litres")).toBe(45.2);
    expect(parseSaNumber("abc")).toBeNull();
  });
});

describe("fixOcrDigits", () => {
  it("repairs O/l in numeric tokens only", () => {
    expect(fixOcrDigits("4O.2O")).toBe("40.20");
    expect(fixOcrDigits("22.9O")).toBe("22.90");
    expect(fixOcrDigits("l5 OCT 2O25")).toBe("15 OCT 2025");
    expect(fixOcrDigits("TOTAL LITRES")).toBe("TOTAL LITRES");
  });
});

describe("realistic SA slips", () => {
  it("Engen", () => {
    const r = parse(`ENGEN
1 BELL STREET SANDTON
TEL: 011 555 0123
VAT NO: 4120101234
DATE: 14/11/2025 08:42
PUMP 03 DIESEL 50
LITRES 45.20
PRICE R 22.90/L
TOTAL R 1,035.08
CARD ****1234`);
    expect(r.stationBrand.value).toBe("Engen");
    expect(r.litres).toMatchObject({ value: 45.2, confidence: "high" });
    expect(r.pricePerLitre).toMatchObject({ value: 22.9, confidence: "high" });
    expect(r.totalAmount).toMatchObject({ value: 1035.08, confidence: "high" });
    expect(r.date).toMatchObject({ value: "2025-11-14", confidence: "high" });
    expect(r.needsReview).toBe(false);
    expect(r.warnings).toEqual([]);
  });

  it("Shell with comma decimals and spaced thousands", () => {
    const r = parse(`SHELL ULTRA CITY
DATUM 03-12-2025
QTY 45,20L @ 22,90
TOTAL DUE R 1 035,08`);
    expect(r.stationBrand.value).toBe("Shell");
    expect(r.litres.value).toBe(45.2);
    expect(r.pricePerLitre.value).toBe(22.9);
    expect(r.totalAmount.value).toBe(1035.08);
    expect(r.date.value).toBe("2025-12-03");
    expect(r.needsReview).toBe(false);
  });

  it("BP with VOL 3 decimals and DD.MM.YYYY", () => {
    const r = parse(`BP EXPRESS N1
05.01.2026
VOL 45.200
UNIT PRICE 22.90
AMOUNT R1035.08`);
    expect(r.stationBrand.value).toBe("BP");
    expect(r.litres.value).toBe(45.2);
    expect(r.pricePerLitre.value).toBe(22.9);
    expect(r.totalAmount.value).toBe(1035.08);
    expect(r.date.value).toBe("2026-01-05");
  });

  it("Sasol with DD Mon YYYY", () => {
    const r = parse(`SASOL
12 Nov 2025
45.20 L
22.90 / L
ZAR 1035.08`);
    expect(r.stationBrand.value).toBe("Sasol");
    expect(r.litres.value).toBe(45.2);
    expect(r.pricePerLitre.value).toBe(22.9);
    expect(r.totalAmount.value).toBe(1035.08);
    expect(r.date.value).toBe("2025-11-12");
  });

  it("Astron Energy / Caltex with 2-digit year", () => {
    const r = parse(`ASTRON ENERGY (CALTEX)
01/02/26
DIESEL 500PPM
LTRS: 60.00
TOTAL: R1 374,00`);
    expect(r.stationBrand.value).toBe("Astron Energy / Caltex");
    expect(r.date.value).toBe("2026-02-01");
    expect(r.litres.value).toBe(60);
    expect(r.totalAmount.value).toBe(1374);
    // price derived from litres + total
    expect(r.pricePerLitre).toMatchObject({ value: 22.9, confidence: "check", derived: true });
    expect(r.needsReview).toBe(true);
  });

  it("TotalEnergies, ISO date, does not confuse brand with TOTAL line", () => {
    const r = parse(`TotalEnergies
2025-10-30
LITRES 40.00 @ R23.10
TOTAL R 924.00`);
    expect(r.stationBrand.value).toBe("TotalEnergies");
    expect(r.date.value).toBe("2025-10-30");
    expect(r.litres.value).toBe(40);
    expect(r.pricePerLitre.value).toBe(23.1);
    expect(r.totalAmount.value).toBe(924);
    expect(r.needsReview).toBe(false);
  });

  it("repairs OCR O/0 confusion", () => {
    const r = parse(`ENGEN
LITRES 4O.OO
R 23.1O/L
TOTAL R 924.OO`);
    expect(r.litres.value).toBe(40);
    expect(r.pricePerLitre.value).toBe(23.1);
    expect(r.totalAmount.value).toBe(924);
  });
});

describe("cross-checks", () => {
  it("flags a math mismatch on all three numbers", () => {
    const r = parse(`LITRES 45.20\nR 22.90/L\nTOTAL R 1,535.00`);
    expect(r.litres.confidence).toBe("check");
    expect(r.pricePerLitre.confidence).toBe("check");
    expect(r.totalAmount.confidence).toBe("check");
    expect(r.needsReview).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/does not match the total/);
  });

  it("accepts rounding within R1.50 / 2%", () => {
    const r = parse(`LITRES 45.20\nR 22.90/L\nTOTAL R 1,036.50`);
    expect(r.needsReview).toBe(false);
  });

  it("derives total from litres + price, marked derived/check", () => {
    const r = parse(`LITRES 40.00\n@ 23.10`);
    expect(r.totalAmount).toMatchObject({ value: 924, confidence: "check", derived: true });
  });

  it("derives litres from price + total", () => {
    const r = parse(`R 23.10/L\nTOTAL R 924.00`);
    expect(r.litres).toMatchObject({ value: 40, confidence: "check", derived: true });
  });
});

describe("partial, unreadable and bogus input", () => {
  it("empty / unreadable text gives all-missing and a warning", () => {
    const r = parse("~~ ## \n lorem");
    for (const f of [r.litres, r.totalAmount, r.pricePerLitre, r.date, r.stationBrand]) {
      expect(f.value).toBeNull();
      expect(f.confidence).toBe("missing");
    }
    expect(r.needsReview).toBe(true);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(r.rawText).toBe("~~ ## \n lorem");
  });

  it("a lone number is flagged, not guessed into other fields", () => {
    const r = parse("TOTAL R 500.00");
    expect(r.totalAmount.value).toBe(500);
    expect(r.litres.confidence).toBe("missing");
    expect(r.needsReview).toBe(true);
  });

  it("ignores phone, VAT, card, odometer and long reference numbers", () => {
    const r = parse(`SHELL
TEL 0115550123
VAT NO 4120101234
ODO 123456 KM
CARD ****4455
REF 20251114123456
AUTH CODE 884211`);
    expect(r.litres.value).toBeNull();
    expect(r.totalAmount.value).toBeNull();
    expect(r.date.value).toBeNull();
  });

  it("rejects implausible values", () => {
    const r = parse(`LITRES 5000\nR 900.00/L\nTOTAL R 0.50`);
    expect(r.litres.value).toBeNull();
    expect(r.pricePerLitre.value).toBeNull();
    expect(r.totalAmount.value).toBeNull();
  });

  it("flags a future date and invalid calendar dates", () => {
    const f = parse("DATE 14/11/2031");
    expect(f.date).toMatchObject({ value: "2031-11-14", confidence: "check" });
    expect(parse("31/02/2025").date.value).toBeNull();
  });

  it("does not read a price per litre as litres", () => {
    const r = parse("R 22.90/L");
    expect(r.litres.value).toBeNull();
    expect(r.pricePerLitre.value).toBe(22.9);
  });
});
