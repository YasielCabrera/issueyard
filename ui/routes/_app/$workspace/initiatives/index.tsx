import { createFileRoute } from "@tanstack/react-router";
import { InitiativesList } from "../../../../screens/initiatives/list.js";

export const Route = createFileRoute("/_app/$workspace/initiatives/")({
  validateSearch: (search: Record<string, unknown>): { status?: string } =>
    typeof search.status === "string" ? { status: search.status } : {},
  component: InitiativesList,
});
