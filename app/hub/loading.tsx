import { GoOpsSplash } from "@/components/brand/goops-splash";

/** Sign-in lands here and /hub is a server redirect: show the branded splash, not a blank page. */
export default function HubLoading() {
  return <GoOpsSplash />;
}
