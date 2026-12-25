import type { Organisation } from "@/types";

export type InvoicePrintSettingsFormValues = {
  supplier_name: string;
  supplier_address: string;
  supplier_phone: string;
  supplier_email: string;
  bank: string;
  account_name: string;
  account_number: string;
  branch_code: string;
  account_type: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  vehicle_reg: string;
  driver_label: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

export function invoicePrintSettingsFromOrganisation(
  organisation: Pick<Organisation, "name" | "settings">
): InvoicePrintSettingsFormValues {
  const invoicePrintRaw = organisation.settings?.invoice_print;
  const invoiceRaw = organisation.settings?.invoice;
  const printRecord = isRecord(invoicePrintRaw) ? invoicePrintRaw : {};
  const invoiceRecord = isRecord(invoiceRaw) ? invoiceRaw : {};
  const supplierRaw = isRecord(invoiceRecord.supplier) ? invoiceRecord.supplier : {};
  const bankingRaw = isRecord(printRecord.banking) ? printRecord.banking : {};
  const contactRaw = isRecord(printRecord.contact) ? printRecord.contact : {};

  const addressLines = Array.isArray(supplierRaw.address_lines)
    ? supplierRaw.address_lines.filter(
        (line): line is string => typeof line === "string" && line.trim().length > 0
      )
    : [];

  return {
    supplier_name: readString(supplierRaw, "name") || organisation.name,
    supplier_address: addressLines.join("\n"),
    supplier_phone: readString(supplierRaw, "phone"),
    supplier_email: readString(supplierRaw, "email"),
    bank: readString(bankingRaw, "bank"),
    account_name: readString(bankingRaw, "account_name"),
    account_number: readString(bankingRaw, "account_number"),
    branch_code: readString(bankingRaw, "branch_code"),
    account_type: readString(bankingRaw, "account_type"),
    contact_name: readString(contactRaw, "name"),
    contact_phone: readString(contactRaw, "phone"),
    contact_email: readString(contactRaw, "email"),
    vehicle_reg:
      readString(printRecord, "vehicle_reg") ||
      readString(invoiceRecord, "vehicle_reg"),
    driver_label:
      readString(printRecord, "driver_label") ||
      readString(invoiceRecord, "driver_label"),
  };
}

function trimOrUndefined(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function invoicePrintSettingsToOrganisationSettings(
  values: InvoicePrintSettingsFormValues,
  existingSettings: Record<string, unknown> = {}
): Record<string, unknown> {
  const next = { ...existingSettings };
  const addressLines = values.supplier_address
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const supplier = {
    ...(trimOrUndefined(values.supplier_name)
      ? { name: values.supplier_name.trim() }
      : {}),
    ...(addressLines.length > 0 ? { address_lines: addressLines } : {}),
    ...(trimOrUndefined(values.supplier_phone)
      ? { phone: values.supplier_phone.trim() }
      : {}),
    ...(trimOrUndefined(values.supplier_email)
      ? { email: values.supplier_email.trim() }
      : {}),
  };

  const banking = {
    ...(trimOrUndefined(values.bank) ? { bank: values.bank.trim() } : {}),
    ...(trimOrUndefined(values.account_name)
      ? { account_name: values.account_name.trim() }
      : {}),
    ...(trimOrUndefined(values.account_number)
      ? { account_number: values.account_number.trim() }
      : {}),
    ...(trimOrUndefined(values.branch_code)
      ? { branch_code: values.branch_code.trim() }
      : {}),
    ...(trimOrUndefined(values.account_type)
      ? { account_type: values.account_type.trim() }
      : {}),
  };

  const contact = {
    ...(trimOrUndefined(values.contact_name)
      ? { name: values.contact_name.trim() }
      : {}),
    ...(trimOrUndefined(values.contact_phone)
      ? { phone: values.contact_phone.trim() }
      : {}),
    ...(trimOrUndefined(values.contact_email)
      ? { email: values.contact_email.trim() }
      : {}),
  };

  const existingPrint = isRecord(existingSettings.invoice_print)
    ? existingSettings.invoice_print
    : {};
  // Full invoice_print object: keep every existing key (owners and anything else),
  // then replace the ones this form edits. Banking is set aside here and split out
  // by invoicePrintSavePayload (it is saved only through settings_update_invoice_banking).
  const invoicePrint: Record<string, unknown> = { ...existingPrint };
  delete invoicePrint.banking;
  delete invoicePrint.contact;
  delete invoicePrint.vehicle_reg;
  delete invoicePrint.driver_label;
  if (Object.keys(banking).length > 0) invoicePrint.banking = banking;
  if (Object.keys(contact).length > 0) invoicePrint.contact = contact;
  if (trimOrUndefined(values.vehicle_reg)) invoicePrint.vehicle_reg = values.vehicle_reg.trim();
  if (trimOrUndefined(values.driver_label)) invoicePrint.driver_label = values.driver_label.trim();

  if (Object.keys(supplier).length > 0) {
    next.invoice = {
      ...(isRecord(next.invoice) ? next.invoice : {}),
      supplier,
      ...(trimOrUndefined(values.driver_label)
        ? { driver_label: values.driver_label.trim() }
        : {}),
      ...(trimOrUndefined(values.vehicle_reg)
        ? { vehicle_reg: values.vehicle_reg.trim() }
        : {}),
    };
  }

  if (Object.keys(invoicePrint).length > 0) {
    next.invoice_print = invoicePrint;
  } else {
    delete next.invoice_print;
  }

  return next;
}

export type InvoicePrintSavePayload = {
  /** FULL invoice_print object, without any banking (settings_update_invoice_print ignores banking keys). */
  invoicePrint: Record<string, unknown>;
  supplier: Record<string, unknown>;
  /** Org-default banking block; an empty object clears it (settings_update_invoice_banking). */
  banking: Record<string, unknown>;
};

/** Split the form into the three safe-path RPC payloads (00118). */
export function invoicePrintSavePayload(
  values: InvoicePrintSettingsFormValues,
  existingSettings: Record<string, unknown> = {}
): InvoicePrintSavePayload {
  const next = invoicePrintSettingsToOrganisationSettings(values, existingSettings);
  const print = isRecord(next.invoice_print) ? { ...next.invoice_print } : {};
  const banking = isRecord(print.banking) ? { ...print.banking } : {};
  delete print.banking;
  if (isRecord(print.owners)) {
    print.owners = Object.fromEntries(
      Object.entries(print.owners).map(([tag, block]) => {
        if (!isRecord(block)) return [tag, block];
        const rest = { ...block };
        delete rest.banking;
        return [tag, rest];
      })
    );
  }
  const invoice = isRecord(next.invoice) ? next.invoice : {};
  const supplier = isRecord(invoice.supplier) ? { ...invoice.supplier } : {};
  return { invoicePrint: print, supplier, banking };
}

/** "**** 1234": never show more than the last 4 characters. */
export function maskAccountNumber(value: string): string {
  const v = value.trim();
  if (!v) return "";
  return `**** ${v.slice(-4)}`;
}
