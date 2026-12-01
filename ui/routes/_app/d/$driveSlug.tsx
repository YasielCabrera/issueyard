import { options } from "@powerhousedao/connect/routes/_app/d/$driveSlug";
import { createFileRoute } from "@tanstack/react-router";
import { NotFound } from "../../../shell/not-found.js";

// A workspace drive will lead to its workspace and a ticket or plan node to
// its page (M1). M0 has neither, so every drive is not found here.
export const Route = createFileRoute("/_app/d/$driveSlug")({
  ...options,
  component: NotFound,
  notFoundComponent: NotFound,
});
