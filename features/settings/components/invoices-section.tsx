"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { TextAreaField, TextField } from "@/components/forms/form-fields";
import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { InvoicePrintPreview } from "@/features/settings/components/invoice-print-preview";
import {
  invoicePrintSavePayload,
  invoicePrintSettingsFromOrganisation,
  maskAccountNumber,
  type InvoicePrintSettingsFormValues,
} from "@/features/settings/lib/invoice-print-settings-form";
import {
  BANK_FIELD_MAX,
  bankFromSettings,
  bankingPayload,
  EMPTY_BANK,
  EMPTY_INVOICE_TEXT,
  FOOTER_MAX,
  footerPatch,
  invoiceTextFromRow,
  TERMS_DAYS_MAX,
  TERMS_TEXT_MAX,
  termsPatch,
  validateBank,
  validateFooter,
  validateTerms,
  type BankValues,
} from "@/features/settings/lib/invoices-section";
import { OWNER_LABELS, OWNER_TAGS, type OwnerTag } from "@/lib/owner-tag";
import { getOrgInvoiceLocksRow, getOrgInvoiceTextRow, patchOrgCompany } from "@/services/org-company.service";
import { removeOrganisationLogo, uploadOrganisationLogo } from "@/services/org-logo.service";
import { updateInvoiceBanking, updateInvoicePrint } from "@/services/organisations.service";
import type { Organisation } from "@/types";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";

const printSchema = z.object({
  supplier_name: z.string(),
  supplier_address: z.string(),
  supplier_phone: z.string(),
  supplier_email: z.string(),
  contact_name: z.string(),
  contact_phone: z.string(),
  contact_email: z.string(),
  vehicle_reg: z.string(),
  driver_label: z.string(),
});
type PrintValues = z.infer<typeof printSchema>;

function Sub({ title, description, children, testId }: { title: string; description?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-4" data-testid={testId} aria-label={title}>
      <div className="space-y-1">
        <h3 className="font-sans text-sm font-semibold">{title}</h3>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

function LogoControl({ organisationId, logoUrl, canEdit }: { organisationId: string; logoUrl: string | null | undefined; canEdit: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const done = async (msg: string) => {
    await qc.invalidateQueries({ queryKey: queryKeys.organisation(organisationId) });
    toast.success(msg);
  };
  const up = useMutation({
    mutationFn: (file: File) => uploadOrganisationLogo(organisationId, file),
    onSuccess: () => done("Company logo updated"),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const rm = useMutation({
    mutationFn: () => removeOrganisationLogo(organisationId),
    onSuccess: () => done("Company logo removed"),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <div className="flex flex-wrap items-start gap-4">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt="Company logo" className="h-14 w-auto max-w-[200px] rounded border object-contain p-2" />
      ) : (
        <div className="flex h-14 min-w-[120px] items-center justify-center rounded border border-dashed px-4 text-sm text-muted-foreground">No logo</div>
      )}
      <div className="space-y-2">
        <input
          id="org-logo-upload"
          ref={input}
          type="file"
          aria-label="Upload logo"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) up.mutate(f);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap gap-2">
          <BusyButton type="button" variant="outline" className="min-h-11" disabled={!canEdit} pending={up.isPending} pendingLabel="Uploading…" onClick={() => input.current?.click()}>
            {logoUrl ? "Replace logo" : "Upload logo"}
          </BusyButton>
          {logoUrl ? (
            <BusyButton type="button" variant="ghost" className="min-h-11" disabled={!canEdit} pending={rm.isPending} pendingLabel="Removing…" onClick={() => rm.mutate()}>
              Remove
            </BusyButton>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">PNG or JPG, max 2 MB. Shown on invoice print; without a logo invoices use a text-only supplier header.</p>
      </div>
    </div>
  );
}

/**
 * Owners with their own bank block. 'mansur' (00125) has none: the DB banking
 * RPC / org_invoice_banking accept only yaseen and fadia, and Mansur's drivers
 * print the org default or their per-driver override.
 */
const BANKING_OWNER_TAGS = OWNER_TAGS.filter((tag) => tag !== "mansur");

/** One bank block (org default or one owner). Account number stays masked until Change. */
function BankBlock({
  title,
  ownerTag,
  organisationId,
  saved,
  canEdit,
  onDraft,
}: {
  title: string;
  ownerTag: OwnerTag | null;
  organisationId: string;
  saved: BankValues;
  canEdit: boolean;
  onDraft?: (values: BankValues, numberRevealed: boolean) => void;
}) {
  const qc = useQueryClient();
  const idp = `bank-${ownerTag ?? "default"}`;
  const [v, setV] = useState<BankValues>(saved);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    setV(saved);
    setChanging(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  const showNumberInput = changing || !v.account_number.trim();
  useEffect(() => {
    onDraft?.(v, showNumberInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, showNumberInput]);

  const save = useMutation({
    mutationFn: async () => {
      const problem = validateBank(v);
      if (problem) throw new Error(problem);
      await updateInvoiceBanking(organisationId, bankingPayload(v), ownerTag);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.organisation(organisationId) });
      setChanging(false);
      setError(null);
      toast.success(`${title} saved`);
    },
    onError: (e) => {
      setError(getErrorMessage(e));
      toast.error(getErrorMessage(e));
    },
  });
  const set = (k: keyof BankValues) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const field = (k: keyof BankValues, label: string, extra?: ReactNode) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${idp}-${k}`} className="text-sm">{label}</Label>
      {extra ?? <Input id={`${idp}-${k}`} className="min-h-11" maxLength={BANK_FIELD_MAX} autoComplete="off" value={v[k]} onChange={set(k)} disabled={!canEdit} />}
    </div>
  );
  const numberControl = showNumberInput ? (
    <Input id={`${idp}-account_number`} className="min-h-11" inputMode="numeric" maxLength={BANK_FIELD_MAX} autoComplete="off" value={v.account_number} onChange={set("account_number")} disabled={!canEdit} />
  ) : (
    <div className="flex items-center gap-2">
      <output id={`${idp}-account_number`} data-testid={`${idp}-masked`} className="flex min-h-11 min-w-0 flex-1 items-center rounded-lg border bg-muted/40 px-3 font-mono text-sm">
        {maskAccountNumber(v.account_number)}
      </output>
      <Button type="button" variant="outline" className="min-h-11" disabled={!canEdit} onClick={() => setChanging(true)}>
        Change
      </Button>
    </div>
  );
  return (
    <form
      className="space-y-4 rounded-xl border p-4"
      data-testid={`${idp}-block`}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <h4 className="font-sans text-sm font-semibold">{title}</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("bank", "Bank")}
        {field("account_type", "Account type")}
        {field("account_name", "Account name")}
        {field("account_number", "Account number", numberControl)}
        {field("branch_code", "Branch code")}
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <p className="text-xs text-muted-foreground">Account name and number go together. Clear every field and save to remove this block.</p>
      <BusyButton type="submit" className="min-h-11" disabled={!canEdit} pending={save.isPending} pendingLabel="Saving…">
        Save {title}
      </BusyButton>
    </form>
  );
}

/** settings_patch_org_settings save for footer text / payment terms (store only). */
function usePatch(organisationId: string, label: string, validate: () => string | null, patch: () => Record<string, unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const problem = validate();
      if (problem) throw new Error(problem);
      await patchOrgCompany(organisationId, patch());
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["org-invoice-text", organisationId] });
      toast.success(`${label} saved`);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
}

function FooterAndTerms({ organisationId, canEdit }: { organisationId: string; canEdit: boolean }) {
  const q = useQuery({ queryKey: ["org-invoice-text", organisationId], queryFn: () => getOrgInvoiceTextRow(organisationId) });
  const [v, setV] = useState(EMPTY_INVOICE_TEXT);
  useEffect(() => {
    if (q.isSuccess) setV(invoiceTextFromRow(q.data));
  }, [q.isSuccess, q.data]);
  const saveFooter = usePatch(organisationId, "Invoice footer text", () => validateFooter(v.footer), () => footerPatch(v.footer));
  const saveTerms = usePatch(organisationId, "Payment terms", () => validateTerms(v.termsDays, v.termsText), () => termsPatch(v.termsDays, v.termsText));
  const footerLen = v.footer.trim().length;
  return (
    <>
      <Sub
        testId="invoice-footer"
        title="Invoice footer text"
        description="Optional. Stored only for now: it prints from the next invoice release, and only on invoices issued after it is set."
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveFooter.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="inv-footer" className="text-sm">Footer text</Label>
            <Textarea id="inv-footer" rows={3} disabled={!canEdit} value={v.footer} onChange={(e) => setV((x) => ({ ...x, footer: e.target.value }))} aria-describedby="inv-footer-count" />
            <p id="inv-footer-count" className={footerLen > FOOTER_MAX ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{footerLen} / {FOOTER_MAX}</p>
          </div>
          <BusyButton type="submit" className="min-h-11" disabled={!canEdit || q.isLoading} pending={saveFooter.isPending} pendingLabel="Saving…">Save footer text</BusyButton>
        </form>
      </Sub>
      <Sub testId="invoice-terms" title="Payment terms" description="Stored only for now. Not shown on invoices yet.">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveTerms.mutate();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor="inv-terms-days" className="text-sm">Days to pay</Label>
              <Input id="inv-terms-days" className="min-h-11" inputMode="numeric" placeholder="e.g. 30" disabled={!canEdit} value={v.termsDays} onChange={(e) => setV((x) => ({ ...x, termsDays: e.target.value }))} aria-describedby="inv-terms-days-help" />
              <p id="inv-terms-days-help" className="text-xs text-muted-foreground">0 to {TERMS_DAYS_MAX}. Blank for none.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-terms-text" className="text-sm">Terms text</Label>
              <Input id="inv-terms-text" className="min-h-11" maxLength={TERMS_TEXT_MAX} placeholder="e.g. Payment due within 30 days" disabled={!canEdit} value={v.termsText} onChange={(e) => setV((x) => ({ ...x, termsText: e.target.value }))} />
              <p className="text-xs text-muted-foreground">At most {TERMS_TEXT_MAX} characters.</p>
            </div>
          </div>
          <BusyButton type="submit" className="min-h-11" disabled={!canEdit || q.isLoading} pending={saveTerms.isPending} pendingLabel="Saving…">Save payment terms</BusyButton>
        </form>
      </Sub>
    </>
  );
}

const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Display-only locked control: a disabled switch and the reason. Never wired to a save. */
function LockedRow({ label, value, on }: { label: string; value: string; on?: boolean }) {
  const id = `locked-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-3" data-testid={id}>
      <div className="min-w-0">
        <dt id={`${id}-label`} className="text-sm font-medium">{label}</dt>
        <dd className="text-sm text-muted-foreground">{value}</dd>
      </div>
      <div className="flex items-center gap-3">
        {on === undefined ? null : <Switch checked={on} disabled aria-labelledby={`${id}-label`} />}
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
          <Lock className="size-3" aria-hidden />
          Locked until signed off
        </span>
      </div>
    </div>
  );
}

/** Numbering, VAT and week start. Shown as stored, locked, not editable here. Only the platform owner can change them in the database. */
function LockedControls({ organisationId }: { organisationId: string }) {
  const q = useQuery({ queryKey: ["org-invoice-locks", organisationId], queryFn: () => getOrgInvoiceLocksRow(organisationId), retry: false });
  const r = q.data ?? {};
  const numbering = r.invoice_numbering_enabled === true;
  const vat = r.invoice_vat_enabled === true;
  const rate = typeof r.invoice_vat_rate === "number" ? r.invoice_vat_rate : 15;
  const week = typeof r.week_starts_on === "number" ? r.week_starts_on : 1;
  const cutoff = typeof r.pay_run_cutoff_dow === "number" ? DAYS[r.pay_run_cutoff_dow] : "Not set";
  return (
    <Sub
      testId="invoice-locked"
      title="Numbering, VAT and week start"
      description="Prepared but not active. They stay as they are until signed off. New invoices only: issued, paid and void invoices are never changed."
    >
      <dl className="grid gap-3 sm:grid-cols-2">
        <LockedRow label="Invoice numbering" value={numbering ? "On" : "Off"} on={numbering} />
        <LockedRow label="VAT" value={`${vat ? "On" : "Off"} (${Number(rate)}%, VAT-inclusive)`} on={vat} />
        <LockedRow label="Week starts on" value={DAYS[week] ?? "Monday"} />
        <LockedRow label="Pay run cut-off day" value={cutoff} />
      </dl>
      <p className="text-xs text-muted-foreground">Week start and pay run cut-off are not used for invoice or payroll periods yet.</p>
    </Sub>
  );
}

/**
 * Settings > Organisation > Invoices (S5). Logo, bank details, invoice print
 * (supplier, contact), footer text, payment terms, and the locked numbering and
 * VAT. Rendered for settings:manage only (the Organisation tab). Bank details
 * come only from the safe path (organisation passed in comes from
 * getOrganisationWithBanking) and are saved only through settings_update_invoice_banking.
 */
export function InvoicesSection({ organisation, organisationId, canEdit }: { organisation: Organisation; organisationId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const settings = useMemo(() => (organisation.settings ?? {}) as Record<string, unknown>, [organisation.settings]);
  const printFromOrg = useMemo(() => invoicePrintSettingsFromOrganisation(organisation), [organisation]);
  const form = useForm<PrintValues>({ resolver: zodResolver(printSchema), defaultValues: printFromOrg });
  useEffect(() => {
    form.reset(printFromOrg);
  }, [printFromOrg, form]);
  const printValues = form.watch();

  const defaultSaved = useMemo(() => bankFromSettings(settings, null), [settings]);
  const [defaultDraft, setDefaultDraft] = useState<{ v: BankValues; revealed: boolean }>({ v: defaultSaved, revealed: false });

  const savePrint = useMutation({
    mutationFn: async (values: PrintValues) => {
      // Banking is not part of this save (it has its own RPC); the payload drops it anyway.
      const payload = invoicePrintSavePayload({ ...printFromOrg, ...values, ...EMPTY_BANK }, settings);
      await updateInvoicePrint(organisationId, payload.invoicePrint, payload.supplier);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.organisation(organisationId) });
      toast.success("Invoice print settings saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const previewValues: InvoicePrintSettingsFormValues = {
    ...printFromOrg,
    ...printValues,
    ...defaultDraft.v,
    // The preview never shows more of the account number than the field does.
    account_number: defaultDraft.revealed ? defaultDraft.v.account_number : maskAccountNumber(defaultDraft.v.account_number),
  };

  return (
    <CollapsibleCard id="invoices" wide defaultOpen title="Invoices" summary="Logo, bank details, invoice print, footer text and payment terms.">
      {!canEdit ? <p className="text-sm text-muted-foreground">Only an organisation admin can change these settings.</p> : null}

      <Sub testId="invoice-logo" title="Company logo" description="Shown on invoice print when uploaded.">
        <LogoControl organisationId={organisationId} logoUrl={organisation.logo_url} canEdit={canEdit} />
      </Sub>

      <div className="grid gap-6 border-t pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="min-w-0 space-y-6">
          <Sub
            testId="invoice-bank"
            title="Bank details"
            description="Printed in the invoice footer. Account number shows as **** and the last 4 digits until you press Change. The default block applies unless an owner block is filled in."
          >
            <div className="space-y-4">
              <BankBlock
                title="Default bank details"
                ownerTag={null}
                organisationId={organisationId}
                saved={defaultSaved}
                canEdit={canEdit}
                onDraft={(v, revealed) => setDefaultDraft({ v, revealed })}
              />
              {BANKING_OWNER_TAGS.map((tag) => (
                <BankBlock
                  key={tag}
                  title={`${OWNER_LABELS[tag]} bank details`}
                  ownerTag={tag}
                  organisationId={organisationId}
                  saved={bankFromSettings(settings, tag)}
                  canEdit={canEdit}
                />
              ))}
            </div>
          </Sub>

          <Sub
            testId="invoice-print"
            title="Invoice print"
            description={
              <>
                Supplier header, contact footer and default REG NO / DRIVER labels for printed invoices.{" "}
                <Link href="/invoices" className="underline">View invoices</Link>
              </>
            }
          >
            <form className="space-y-6" onSubmit={form.handleSubmit((values) => savePrint.mutate(values))}>
              <div className="space-y-4">
                <p className="text-sm font-medium">Supplier</p>
                <TextField control={form.control} name="supplier_name" label="Supplier name" />
                <TextAreaField control={form.control} name="supplier_address" label="Address" placeholder="One line per row" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField control={form.control} name="supplier_phone" label="Phone" type="tel" />
                  <TextField control={form.control} name="supplier_email" label="Email" type="email" />
                </div>
              </div>
              <div className="space-y-4">
                <p className="text-sm font-medium">Contact (footer)</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField control={form.control} name="contact_name" label="Contact name" />
                  <TextField control={form.control} name="contact_phone" label="Contact phone" type="tel" />
                  <TextField control={form.control} name="contact_email" label="Contact email" type="email" />
                </div>
              </div>
              <div className="space-y-4">
                <p className="text-sm font-medium">Print defaults</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField control={form.control} name="vehicle_reg" label="REG NO default" placeholder="e.g. GR 11 WP" />
                  <TextField control={form.control} name="driver_label" label="DRIVER default" placeholder="e.g. YASEEN" />
                </div>
                <p className="text-xs text-muted-foreground">Trip invoices override these from assignments when not set.</p>
              </div>
              <BusyButton type="submit" className="min-h-11" disabled={!canEdit} pending={savePrint.isPending} pendingLabel="Saving…">
                Save invoice print settings
              </BusyButton>
            </form>
          </Sub>
        </div>
        <InvoicePrintPreview values={previewValues} logoUrl={organisation.logo_url} organisationName={organisation.name} />
      </div>

      <div className="space-y-6 border-t pt-4">
        <FooterAndTerms organisationId={organisationId} canEdit={canEdit} />
        <LockedControls organisationId={organisationId} />
      </div>
    </CollapsibleCard>
  );
}
