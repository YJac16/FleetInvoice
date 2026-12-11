import { DemoPlanSwitcher } from "@/components/demo/plan-switcher";
import { SubscriptionsPage } from "@/features/subscriptions/components/subscriptions-page";

export default function Page() {
  return <SubscriptionsPage demoPlanSwitcher={<DemoPlanSwitcher />} />;
}
