// Prints what Connect's history sees of one document: every field of each
// operation that useDocumentOperations returns, and Connect's own
// RevisionHistory view of the same operations. Plain JS without JSX, because
// the route tree imports routes by their `.js` name.
import { RevisionHistory } from "@powerhousedao/design-system/connect";
import { useDocumentOperations } from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { createElement as h } from "react";

export const Route = createFileRoute("/q18/$documentId")({
  component: Q18History,
});

function Q18History() {
  const { documentId } = Route.useParams();
  const { operations, isLoading, hasNextPage, fetchNextPage, error } =
    useDocumentOperations(documentId, "global", { limit: 500 });
  return h(
    "main",
    { style: { padding: 16 } },
    h(
      "pre",
      {
        id: "q18-operations",
        "data-count": operations.length,
        "data-loading": String(isLoading),
      },
      JSON.stringify(operations, null, 2),
    ),
    error ? h("p", { id: "q18-error" }, error.message) : null,
    h(
      "section",
      { id: "q18-revision-history" },
      h(RevisionHistory, {
        documentTitle: "q18",
        documentId,
        operations,
        isLoading,
        hasNextPage,
        onLoadNextPage: fetchNextPage,
        error,
        scopes: ["global"],
        scope: "global",
        onScopeChange: () => {},
        onClose: () => {},
      }),
    ),
  );
}
