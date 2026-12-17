import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { pairArrivalFromSearch } from "../../../../lib/desktop-agents.js";
import { useGo } from "../../../../lib/links.js";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { MyAgentsRoute } from "../../../../screens/settings/agents/route.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

type MyAgentsSearch = { pairAgent?: string; label?: string; server?: string };

// `?pairAgent=<CODE>&label=<text>` opens the Pair agent dialog claiming a
// pairing a terminal or an agent started (10 "Pairing"); a desktop deep link
// adds `server`. The page drops them once the dialog has them.
export const Route = createFileRoute("/_app/$workspace/settings/my-agents")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("my-agents") },
  validateSearch: (search: Record<string, unknown>): MyAgentsSearch => {
    const pair = pairArrivalFromSearch(search);
    return pair
      ? { pairAgent: pair.code, label: pair.label, server: pair.server }
      : {};
  },
  component: SettingsPage,
});

function SettingsPage() {
  const { workspace } = Route.useParams();
  const claim = pairArrivalFromSearch(Route.useSearch());
  const go = useGo();
  const handled = useCallback(
    () =>
      go(`/${encodeURIComponent(workspace)}/settings/my-agents`, {
        replace: true,
      }),
    [go, workspace],
  );
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.myAgents" />;
  return (
    <MyAgentsRoute
      workspaceSlug={workspace}
      claim={claim}
      onClaimHandled={handled}
    />
  );
}
