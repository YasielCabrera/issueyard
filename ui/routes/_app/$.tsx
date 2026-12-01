import { options } from "@powerhousedao/connect/routes/_app/$";
import { createFileRoute } from "@tanstack/react-router";
import { NotFound } from "../../shell/not-found.js";

export const Route = createFileRoute("/_app/$")({
  ...options,
  component: NotFound,
});
