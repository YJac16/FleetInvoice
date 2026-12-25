import { GoOpsLoaderCentered } from "@/components/brand/goops-loader";

/** Shown straight away when moving between maintenance sections (no blank wait). */
export default function MaintenanceLoading() {
  return <GoOpsLoaderCentered className="min-h-[50vh]" />;
}
