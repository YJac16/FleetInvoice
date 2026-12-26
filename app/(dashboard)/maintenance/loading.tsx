import { TabsRowsSkeleton } from "@/components/shared/page-skeleton";

/** Shown straight away when moving between maintenance sections (bills, due, vehicles, suppliers). */
export default function MaintenanceLoading() {
  return <TabsRowsSkeleton label="Loading maintenance" />;
}
