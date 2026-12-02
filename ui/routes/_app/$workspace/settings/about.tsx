import { createFileRoute } from "@tanstack/react-router";
import { AccountAboutRoute } from "../../../../screens/settings/account-about.js";

export const Route = createFileRoute("/_app/$workspace/settings/about")({
  component: AccountAboutRoute,
});
