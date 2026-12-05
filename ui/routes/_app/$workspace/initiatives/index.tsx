import { createFileRoute } from "@tanstack/react-router";
import { InitiativesRoute } from "../../../../screens/initiatives/route.js";

export const Route = createFileRoute("/_app/$workspace/initiatives/")({
  validateSearch: (search: Record<string, unknown>): { status?: string } =>
    typeof search.status === "string" ? { status: search.status } : {},
  component: InitiativesRoute,
});
