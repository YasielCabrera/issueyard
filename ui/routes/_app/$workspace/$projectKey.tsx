import { createFileRoute, notFound } from "@tanstack/react-router";
import { LayoutOutlet } from "../../../shell/layout-outlet.js";
import { NotFound } from "../../../shell/not-found.js";
import { ScreenPlaceholder } from "../../../shell/screen-placeholder.js";

// Resolves the project key from M1. M0 has no projects.
export const Route = createFileRoute("/_app/$workspace/$projectKey")({
  beforeLoad: () => {
    throw notFound();
  },
  notFoundComponent: NotFound,
  component: () => (
    <LayoutOutlet index={<ScreenPlaceholder screen="screen.project" />} />
  ),
});
