import { beforeEach, describe, expect, it, vi } from "vitest";

const enroll = vi.fn();
const unenroll = vi.fn<(a: { factorId: string }) => Promise<{ error: null }>>(async () => ({ error: null }));
const listFactors = vi.fn();
const challengeAndVerify = vi.fn<(a: unknown) => Promise<{ error: null }>>(async () => ({ error: null }));
const getAal = vi.fn();
const upsert = vi.fn<(row: unknown, opts: unknown) => Promise<{ error: null }>>(async () => ({ error: null }));
const select = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } } }),
      mfa: { enroll, unenroll, listFactors, challengeAndVerify, getAuthenticatorAssuranceLevel: getAal },
    },
    from: (t: string) => {
      expect(t).toBe("user_preferences");
      return {
        select: (cols: string) => {
          select(cols);
          return { eq: () => ({ maybeSingle: async () => ({ data: { theme: "dark", table_density: "compact", default_landing_path: "/trips" }, error: null }) }) };
        },
        upsert,
      };
    },
  }),
}));

import { pendingSignInFactor, startTotpEnrolment, verifyTotpCode } from "@/services/mfa.service";
import { getMyPreferences, saveMyPreferences } from "@/services/user-preferences.service";

beforeEach(() => vi.clearAllMocks());

describe("user preferences service", () => {
  it("reads only the three preference columns for the signed-in user", async () => {
    expect(await getMyPreferences()).toEqual({ theme: "dark", table_density: "compact", default_landing_path: "/trips" });
    expect(select).toHaveBeenCalledWith("theme, table_density, default_landing_path");
  });
  it("upserts the own row", async () => {
    await saveMyPreferences({ table_density: "compact" });
    const [row, opts] = upsert.mock.calls[0] as unknown as [Record<string, unknown>, unknown];
    expect(row).toMatchObject({ user_id: "u1", table_density: "compact" });
    expect(opts).toEqual({ onConflict: "user_id" });
  });
});

describe("mfa service", () => {
  it("enrols a TOTP factor after clearing half-finished ones", async () => {
    listFactors.mockResolvedValue({ data: { all: [{ id: "old", factor_type: "totp", status: "unverified" }, { id: "keep", factor_type: "totp", status: "verified" }] }, error: null });
    enroll.mockResolvedValue({ data: { id: "f1", totp: { qr_code: "qr", secret: "sec" } }, error: null });
    expect(await startTotpEnrolment("GoOps")).toEqual({ factorId: "f1", qrCode: "qr", secret: "sec" });
    expect(unenroll).toHaveBeenCalledTimes(1);
    expect(unenroll).toHaveBeenCalledWith({ factorId: "old" });
    expect(enroll).toHaveBeenCalledWith({ factorType: "totp", friendlyName: "GoOps" });
  });
  it("verifies with challengeAndVerify", async () => {
    await verifyTotpCode("f1", " 123456 ");
    expect(challengeAndVerify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
  });
  it("asks for a code at sign-in only when the user has a verified factor", async () => {
    getAal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null });
    expect(await pendingSignInFactor()).toBeNull();
    getAal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null });
    listFactors.mockResolvedValue({ data: { all: [{ id: "f7", factor_type: "totp", status: "verified" }] }, error: null });
    expect(await pendingSignInFactor()).toBe("f7");
    getAal.mockResolvedValue({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null });
    expect(await pendingSignInFactor()).toBeNull();
  });
});
