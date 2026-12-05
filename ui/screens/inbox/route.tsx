import { useRouterState, useSearch } from "@tanstack/react-router";
import { useGo } from "../../lib/links.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { ScreenPlaceholder } from "../../shell/screen-placeholder.js";
import { InboxPage } from "./page.js";

/** The route's `validateSearch`: `?item=` is a non-empty string or nothing. */
export const validateInboxSearch = (
  search: Record<string, unknown>,
): { item?: string } => ({
  item:
    typeof search.item === "string" && search.item ? search.item : undefined,
});

/** The route's component: `?item=` selects the item and selecting writes it back. */
export function InboxRoute() {
  const { item } = validateInboxSearch(useSearch({ strict: false }));
  const go = useGo();
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="screen.inbox" />;
  return (
    <InboxPage
      selected={item}
      onSelect={(id) =>
        go(id ? `${path}?item=${encodeURIComponent(id)}` : path, {
          replace: true,
        })
      }
    />
  );
}
