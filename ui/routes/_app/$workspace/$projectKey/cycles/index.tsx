import { createFileRoute } from "@tanstack/react-router";
import { CyclesRoute } from "../../../../../screens/cycles/list.js";

export const Route = createFileRoute("/_app/$workspace/$projectKey/cycles/")({
  component: CyclesRoute,
});
