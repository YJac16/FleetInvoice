"use client";

import { useEffect, useId, useState } from "react";
import {
  useController,
  type Control,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  formatIsoDateEnZa,
  isoDateToDisplay,
  parseDisplayDateToIso,
} from "@/lib/date-range/calendar-text";
import { cn } from "@/lib/utils";

export function SastDateInput({
  id,
  label,
  text,
  onTextChange,
  invalid = false,
  fieldError = null,
  hideEmptyHint = false,
  className,
}: {
  id: string;
  label: string;
  text: string;
  onTextChange: (text: string) => void;
  /** Parent-validated: non-empty text that does not parse. */
  invalid?: boolean;
  /** Validation message shown under the field (e.g. date order). */
  fieldError?: string | null;
  /** Skip the "DD/MM/YYYY" hint while empty: the placeholder already says it (narrow drawers). */
  hideEmptyHint?: boolean;
  className?: string;
}) {
  const parsed = parseDisplayDateToIso(text);
  const showError = invalid;
  const hint = parsed ? formatIsoDateEnZa(parsed) : null;
  const hintText =
    fieldError ?? (showError ? "Use DD/MM/YYYY" : hint ? hint : hideEmptyHint ? "" : "DD/MM/YYYY");

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="DD/MM/YYYY"
        aria-describedby={`${id}-hint`}
        aria-invalid={showError ? true : undefined}
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        onBlur={() => {
          const iso = parseDisplayDateToIso(text);
          if (iso) onTextChange(isoDateToDisplay(iso));
        }}
        className={cn(
          "w-[10.5rem] max-w-full font-mono tabular-nums",
          showError && "border-destructive"
        )}
      />
      <p
        id={`${id}-hint`}
        className={cn(
          "min-h-[1.125rem] text-[11px] leading-tight",
          fieldError || showError ? "text-destructive" : "text-muted-foreground"
        )}
      >
        {hintText}
      </p>
    </div>
  );
}

/**
 * react-hook-form binding for SastDateInput. The form value stays an ISO
 * `YYYY-MM-DD` string (or "" while empty/invalid); the user types `dd/mm/yyyy`.
 */
export function SastDateField<T extends FieldValues>({
  control,
  name,
  label,
  className,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  className?: string;
}) {
  const { field, fieldState } = useController({ control, name });
  const stored = typeof field.value === "string" ? field.value : "";
  const [text, setText] = useState(() => (stored ? isoDateToDisplay(stored) : ""));
  // Follow external changes (form.reset after load) without fighting the user's typing.
  useEffect(() => {
    setText((prev) => ((parseDisplayDateToIso(prev) ?? "") === stored ? prev : stored ? isoDateToDisplay(stored) : ""));
  }, [stored]);

  return (
    <SastDateInput
      id={`${String(name)}-date`}
      label={label}
      text={text}
      className={className}
      invalid={text.trim() !== "" && parseDisplayDateToIso(text) === null}
      fieldError={fieldState.error?.message ?? null}
      onTextChange={(next) => {
        setText(next);
        field.onChange(parseDisplayDateToIso(next) ?? "");
      }}
    />
  );
}

/**
 * Drop-in for `<Input type="date" value onChange>`: shows DD/MM/YYYY, keeps the
 * value ISO (`YYYY-MM-DD`, or "" while empty or invalid).
 */
export function IsoDateInput({
  id,
  value,
  onChange,
  label = "Date",
  className,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (iso: string) => void;
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const auto = useId();
  const [text, setText] = useState(() => (value ? isoDateToDisplay(value) : ""));
  useEffect(() => {
    setText((prev) => ((parseDisplayDateToIso(prev) ?? "") === value ? prev : value ? isoDateToDisplay(value) : ""));
  }, [value]);
  const inputId = id ?? auto;
  return (
    <div className={cn("space-y-1", className)}>
      <Input
        id={inputId}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="DD/MM/YYYY"
        aria-label={label}
        disabled={disabled}
        aria-invalid={text.trim() !== "" && parseDisplayDateToIso(text) === null ? true : undefined}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseDisplayDateToIso(e.target.value) ?? "");
        }}
        onBlur={() => {
          const iso = parseDisplayDateToIso(text);
          if (iso) setText(isoDateToDisplay(iso));
        }}
        className="font-mono tabular-nums"
      />
    </div>
  );
}
