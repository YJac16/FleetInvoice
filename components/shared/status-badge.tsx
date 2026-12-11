import { Badge } from "@/components/ui/badge";
import type { EntityStatus, MembershipStatus, TripStatus } from "@/lib/constants";
import { STATUS_LABELS, TRIP_STATUS_LABELS } from "@/lib/constants";

type StatusBadgeProps = {
  status: EntityStatus | MembershipStatus | TripStatus | string;
};

/**
 * Entity and member statuses: Active is green, every other state (Inactive, Suspended,
 * Archived) is red. Trip and other workflow statuses keep their own variants below.
 */
export function statusBadgeVariant(
  status: string,
): "success" | "default" | "destructive" | "outline" | "secondary" {
  if (status === "active") return "success";
  if (status === "inactive" || status === "suspended" || status === "archived" || status === "cancelled") {
    return "destructive";
  }
  if (
    status === "completed" ||
    status === "in_progress" ||
    status === "en_route_pickup" ||
    status === "en_route_company"
  ) {
    return "default";
  }
  if (status === "assigned") return "outline";
  return "secondary";
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const label =
    status in STATUS_LABELS
      ? STATUS_LABELS[status as EntityStatus]
      : status in TRIP_STATUS_LABELS
        ? TRIP_STATUS_LABELS[status as TripStatus]
        : status.charAt(0).toUpperCase() + status.slice(1);

  const variant = statusBadgeVariant(status);

  return <Badge variant={variant}>{label}</Badge>;
}
