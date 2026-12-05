import { createFileRoute } from "@tanstack/react-router";
import { OpenFileRoute } from "../../../screens/file/open-file.js";

export const Route = createFileRoute("/_app/file/$fileId")({
  component: FileRoute,
});

function FileRoute() {
  const { fileId } = Route.useParams();
  return <OpenFileRoute fileId={fileId} />;
}
