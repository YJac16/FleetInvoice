/** Plain helpers: no client directive, safe to call from Server Components and client components alike. */
export const zar = (n: number | null | undefined) =>
  `R${Number(n ?? 0).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
