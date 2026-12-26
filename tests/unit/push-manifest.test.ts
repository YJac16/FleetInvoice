import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("manifest is installable, scoped, and starts at the role-routing landing", () => {
  const m = JSON.parse(readFileSync(path.resolve(__dirname, "../../public/manifest.webmanifest"), "utf8"));
  expect(m).toMatchObject({ id: "/", scope: "/", start_url: "/hub", display: "standalone", background_color: "#E8EDF2", theme_color: "#0B1F3B" });
});
