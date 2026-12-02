import { createFileRoute } from "@tanstack/react-router";
import { AccountPreferencesRoute } from "../../../../screens/settings/account-preferences.js";

export const Route = createFileRoute("/_app/$workspace/settings/preferences")({
  component: AccountPreferencesRoute,
});
