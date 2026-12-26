"use client";

import { ChevronDown } from "lucide-react";
import { useId, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Collapsible section card (stepped form). Content stays mounted so typed values survive collapsing. */
export function FormSection({
  step,
  title,
  open,
  onToggle,
  onNext,
  children,
}: {
  step: number;
  title: string;
  open: boolean;
  onToggle: () => void;
  onNext?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="rounded-xl border bg-card text-card-foreground">
      <h2 className="font-sans text-base">
        <button
          type="button"
          id={`${id}-h`}
          aria-expanded={open}
          aria-controls={`${id}-p`}
          onClick={onToggle}
          className="flex min-h-14 w-full items-center gap-3 px-4 text-left font-semibold"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-xs text-primary-foreground">{step}</span>
          <span className="min-w-0 flex-1">{title}</span>
          <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150", open && "rotate-180")} aria-hidden />
        </button>
      </h2>
      <div id={`${id}-p`} role="region" aria-labelledby={`${id}-h`} hidden={!open} className="space-y-4 border-t px-4 py-4">
        {children}
        {onNext ? (
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={onNext}>
            Next
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ id, label, value, onChange, type = "text", hint, inputMode, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string; inputMode?: "text" | "tel" | "email" | "numeric"; placeholder?: string }) {
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <Input id={id} type={type} inputMode={inputMode} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="min-h-11" />
    </Field>
  );
}

/** Large two-option toggle (Yes / No). */
export function YesNo({ legend, value, onChange, hint, labels = ["Yes", "No"] }: { legend: string; value: boolean; onChange: (v: boolean) => void; hint?: string; labels?: [string, string] }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-2 gap-2">
        {([true, false] as const).map((v, i) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={cn(
              "min-h-12 rounded-lg border text-sm font-semibold motion-safe:transition-colors motion-safe:duration-150",
              value === v ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
            )}
          >
            {labels[i]}
          </button>
        ))}
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </fieldset>
  );
}

export function RepeatCard({ title, onRemove, children }: { title: string; onRemove?: () => void; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-lg border bg-background p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        {onRemove ? (
          <Button type="button" variant="ghost" className="min-h-11" onClick={onRemove} aria-label={`Remove ${title}`}>
            Remove
          </Button>
        ) : null}
      </div>
      {children}
    </div>
  );
}
