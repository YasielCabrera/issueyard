import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/file/$fileId")({
  component: () => <ScreenPlaceholder screen="screen.file" />,
});
