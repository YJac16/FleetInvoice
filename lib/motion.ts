/**
 * Motion tokens. The CSS twins live in app/globals.css (:root --motion-*).
 * Keep them in step. Entering uses ease-out, leaving ease-in; nothing is
 * longer than 400ms except the 600ms key-number count-up.
 */
export const MOTION = {
  fastMs: 150,
  baseMs: 250,
  slowMs: 300,
  chartMs: 400,
  countUpMs: 600,
  staggerMs: 40,
  staggerMax: 8,
  easeOut: "cubic-bezier(0, 0, 0.2, 1)",
  easeIn: "cubic-bezier(0.4, 0, 1, 1)",
} as const;
