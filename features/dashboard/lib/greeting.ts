import { PORTAL_CLOCK_TIME_ZONE } from "@/lib/time/portal-clock";

/** Hour 0-23 in the given zone (default Africa/Johannesburg), never the server's UTC hour. */
export function hourInZone(now: Date, timeZone: string = PORTAL_CLOCK_TIME_ZONE): number {
  const h = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now);
  return Number(h) % 24;
}

/** Morning 05:00-11:59, Afternoon 12:00-17:59, Evening otherwise. */
export function greetingWord(now: Date = new Date(), timeZone: string = PORTAL_CLOCK_TIME_ZONE): "Morning" | "Afternoon" | "Evening" {
  const h = hourInZone(now, timeZone);
  return h >= 5 && h < 12 ? "Morning" : h >= 12 && h < 18 ? "Afternoon" : "Evening";
}
