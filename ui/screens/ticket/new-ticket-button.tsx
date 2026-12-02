import { useRouterState } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import { useGo } from "../../lib/links.js";
import {
  RESERVED_WORKSPACE_SLUGS,
  WORKSPACE_SLUG,
} from "../../lib/reserved-names.js";
import { t } from "../../strings/index.js";

/**
 * The header's New ticket (12 §4.2): on a workspace route it adds
 * `?newTicket=1`, which the workspace layout turns into the dialog.
 */
export function NewTicketButton() {
  const location = useRouterState({ select: (s) => s.location });
  const go = useGo();
  const slug = location.pathname.split("/")[1] ?? "";
  const inWorkspace =
    WORKSPACE_SLUG.test(slug) && !RESERVED_WORKSPACE_SLUGS.includes(slug);
  return (
    <Button
      variant="outline"
      size="icon-sm"
      disabled={!inWorkspace}
      aria-label={t("header.newTicket")}
      title={t("header.newTicket")}
      onClick={() => {
        const url = new URL(
          `${location.pathname}${location.searchStr}`,
          "http://x",
        );
        url.searchParams.set("newTicket", "1");
        go(`${url.pathname}${url.search}`);
      }}
    >
      <Plus />
    </Button>
  );
}
