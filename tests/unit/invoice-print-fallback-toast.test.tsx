// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const dismiss = vi.fn();
let captured: { action: { onClick: () => void } } | null = null;
vi.mock("sonner", () => ({
  toast: {
    message: vi.fn((_m: string, opts: { action: { onClick: () => void } }) => {
      captured = opts;
      return "toast-1";
    }),
    dismiss: (...a: unknown[]) => dismiss(...a),
  },
}));

import { showPrintFallbackToast } from "@/features/invoices/components/invoice-print-view";

afterEach(() => {
  document.body.innerHTML = "";
  dismiss.mockReset();
  vi.unstubAllGlobals();
});

describe("showPrintFallbackToast", () => {
  it("hides the toaster, dismisses only its own toast, prints synchronously, then restores", () => {
    document.body.innerHTML = '<ol data-sonner-toaster style="display:flex"></ol>';
    const toaster = document.querySelector<HTMLElement>("[data-sonner-toaster]")!;
    const seen: string[] = [];
    const print = vi.fn(() => seen.push(toaster.style.display));
    vi.stubGlobal("print", print);
    vi.stubGlobal("requestAnimationFrame", () => {
      throw new Error("must not defer");
    });

    showPrintFallbackToast();
    captured!.action.onClick();

    expect(dismiss).toHaveBeenCalledWith("toast-1");
    expect(print).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(["none"]); // hidden at the moment of printing
    expect(toaster.style.display).toBe("flex"); // restored afterwards
  });

  it("still prints when there is no toaster element", () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    showPrintFallbackToast();
    captured!.action.onClick();
    expect(print).toHaveBeenCalledTimes(1);
  });
});
