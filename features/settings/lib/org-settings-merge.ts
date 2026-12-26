type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Roles the database lets read invoice banking (00118 settings_get_org_settings). */
export function canReadInvoiceBanking(role: string | null | undefined, isPlatformOwner: boolean): boolean {
  return isPlatformOwner || role === "organisation_admin" || role === "manager";
}

/** Remove every banking block from a settings object (defence: never use org-row banking). */
export function stripBanking(settings: unknown): Rec {
  const s: Rec = isRec(settings) ? { ...settings } : {};
  if (isRec(s.invoice)) {
    const { banking: _b, ...rest } = s.invoice;
    void _b;
    s.invoice = rest;
  }
  if (isRec(s.invoice_print)) {
    const { banking: _b, ...rest } = s.invoice_print;
    void _b;
    const out: Rec = { ...rest };
    if (isRec(rest.owners)) {
      out.owners = Object.fromEntries(
        Object.entries(rest.owners).map(([tag, block]) => {
          if (!isRec(block)) return [tag, block];
          const { banking: _o, ...r } = block;
          void _o;
          return [tag, r];
        })
      );
    }
    s.invoice_print = out;
  }
  return s;
}

/**
 * Settings to feed the print helpers: the organisation row's settings with any
 * banking removed, then the RPC result (which carries banking in the old shape)
 * merged over it. RPC null or error means no bank details, never a fallback.
 */
export function mergeOrgSettings(rowSettings: unknown, rpcSettings: unknown): Rec {
  const base = stripBanking(rowSettings);
  return isRec(rpcSettings) ? { ...base, ...rpcSettings } : base;
}
