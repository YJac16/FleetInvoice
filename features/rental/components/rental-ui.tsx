"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AMOUNT_CLS, inputToIso, inputToIsoDateTime, isoToInput, zar } from "@/features/rental/lib/format";
import { cn } from "@/lib/utils";
import { rentalCall, uploadRentalFile, rentalFileUrl } from "@/app/(dashboard)/rental-fleet/actions";


/** Currency figure that never wraps. */
export function Amt({ v, className }: { v: number | null | undefined; className?: string }) {
  return <span className={cn(AMOUNT_CLS, className)}>{zar(v)}</span>;
}

export function Pill({ tone = "muted", children }: { tone?: "muted" | "ok" | "warn" | "bad"; children: ReactNode }) {
  const t = {
    muted: "bg-muted text-muted-foreground",
    ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    warn: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    bad: "bg-red-500/15 text-red-700 dark:text-red-300",
  }[tone];
  return <span className={cn("inline-flex max-w-full items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", t)}>{children}</span>;
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="min-w-0 space-y-3 text-sm">{children}</CardContent>
    </Card>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

const selectCls = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground";
export function NativeSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(selectCls, props.className)} />;
}

/** Runs an RPC through the server action; toasts the result and refreshes the page data. */
export function useRentalAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = (fn: string, args: Record<string, unknown>, ok = "Saved", after?: (data: unknown) => void) =>
    start(async () => {
      const r = await rentalCall({ fn, args });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(ok);
      after?.(r.data);
      router.refresh();
    });
  return { act, pending };
}

/** Small inline form: fields keyed by RPC parameter name; empty strings become null; numbers via type="number". */
export type FormField = {
  name: string;
  label: string;
  type?: "text" | "number" | "time" | "date" | "datetime-local" | "select" | "checkbox" | "textarea" | "file";
  options?: { value: string; label: string }[];
  required?: boolean;
  defaultValue?: string | number | boolean;
  folder?: string;
};

export function ActionForm({
  fn, fixed, fields, submit, ok, onDone, confirm,
}: {
  fn: string; fixed?: Record<string, unknown>; fields: FormField[]; submit: string; ok?: string; onDone?: (data: unknown) => void; confirm?: string;
}) {
  const { act, pending } = useRentalAct();
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (confirm && !window.confirm(confirm)) return;
    const fd = new FormData(e.currentTarget);
    const args: Record<string, unknown> = { ...fixed };
    setBusy(true);
    try {
      for (const f of fields) {
        if (f.type === "checkbox") args[f.name] = fd.get(f.name) === "on";
        else if (f.type === "file") {
          const file = fd.get(f.name);
          if (file instanceof File && file.size > 0) {
            const up = new FormData();
            up.set("file", file);
            up.set("folder", f.folder ?? "documents");
            const r = await uploadRentalFile(up);
            if (!r.ok) { toast.error(r.error); return; }
            args[f.name] = r.data?.path ?? null;
          } else args[f.name] = null;
        } else {
          const raw = String(fd.get(f.name) ?? "").trim();
          if (raw !== "" && f.type === "date" && !inputToIso(raw)) { toast.error(`${f.label}: use DD/MM/YYYY`); return; }
          if (raw !== "" && f.type === "datetime-local" && !inputToIsoDateTime(raw)) { toast.error(`${f.label}: use DD/MM/YYYY HH:MM`); return; }
          args[f.name] = raw === "" ? null : f.type === "number" ? Number(raw) : f.type === "date" ? inputToIso(raw) : f.type === "datetime-local" ? inputToIsoDateTime(raw) : raw;
        }
      }
    } finally {
      setBusy(false);
    }
    act(fn, args, ok ?? "Saved", onDone);
  }
  return (
    <form onSubmit={onSubmit} className="grid min-w-0 gap-2 sm:grid-cols-2">
      {fields.map((f) => (
        <Field key={f.name} label={f.label + (f.required ? " *" : "")}>
          {f.type === "select" ? (
            <NativeSelect name={f.name} required={f.required} defaultValue={String(f.defaultValue ?? "")}>
              {!f.required && <option value="">—</option>}
              {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </NativeSelect>
          ) : f.type === "checkbox" ? (
            <input type="checkbox" name={f.name} defaultChecked={Boolean(f.defaultValue)} className="size-4" />
          ) : f.type === "textarea" ? (
            <textarea name={f.name} required={f.required} defaultValue={String(f.defaultValue ?? "")} className="min-h-16 w-full rounded-md border border-input bg-background p-2 text-sm text-foreground" />
          ) : f.type === "file" ? (
            <Input name={f.name} type="file" accept="image/*,application/pdf" required={f.required} />
          ) : f.type === "date" || f.type === "datetime-local" ? (
            <Input
              name={f.name}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder={f.type === "date" ? "DD/MM/YYYY" : "DD/MM/YYYY HH:MM"}
              required={f.required}
              defaultValue={typeof f.defaultValue === "string" ? isoToInput(f.defaultValue) : ""}
            />
          ) : (
            <Input name={f.name} type={f.type ?? "text"} step={f.type === "number" ? "0.01" : undefined} required={f.required} defaultValue={String(f.defaultValue ?? "")} />
          )}
        </Field>
      ))}
      <div className="pb-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending || busy}>{pending || busy ? "Working…" : submit}</Button>
      </div>
    </form>
  );
}

export function OpenFile({ path, label = "Open file" }: { path: string | null | undefined; label?: string }) {
  if (!path) return null;
  return (
    <button
      type="button"
      className="text-xs text-primary underline underline-offset-2"
      onClick={async () => {
        const r = await rentalFileUrl(path);
        if (r.ok && r.data) window.open(r.data.url, "_blank", "noopener");
        else toast.error(r.ok ? "Could not open file" : r.error);
      }}
    >
      {label}
    </button>
  );
}
