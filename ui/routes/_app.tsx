import { ContentOutlet } from "@powerhousedao/connect/layout";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app")({
  component: Shell,
});

function Shell() {
  return (
    <div data-shell="ticket-landia" className="flex h-full flex-col">
      <ContentOutlet />
    </div>
  );
}
