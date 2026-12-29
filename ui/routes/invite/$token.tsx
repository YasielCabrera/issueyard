import {
  useRenownAuth,
  useRenownAuthAsync,
  useTheme,
} from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { ownerToken } from "../../lib/owner-authorization.js";
import { graphqlIndexApi } from "../../lib/index-api.js";
import { useGo } from "../../lib/links.js";
import { useServiceOrigin, useIndexApi } from "../../lib/use-index-api.js";
import { attachRemoteDrive } from "../../screens/onboarding/account-step.js";
import { InvitePage } from "../../screens/invite/invite-page.js";
import { SceneryPage } from "../../shell/art.js";
import { BrandMark } from "../../shell/brand.js";

// Accept an invite (12 §5.10), a full page without the shell. The desktop
// app opens it as `/invite/<token>?owner=<owner URL>` (04 "Invitations").
export const Route = createFileRoute("/invite/$token")({
  validateSearch: (search: Record<string, unknown>): { owner?: string } =>
    typeof search.owner === "string" ? { owner: search.owner } : {},
  component: InviteRoute,
});

function InviteRoute() {
  useTheme();
  const { token } = Route.useParams();
  const { owner } = Route.useSearch();
  const auth = useRenownAuthAsync();
  const renownName = useRenownAuth().displayName;
  const go = useGo();
  const home = useIndexApi("account");
  const switchboard = useServiceOrigin("account");
  const login = useMemo(() => () => void auth.login(), [auth]);
  return (
    <SceneryPage>
      <BrandMark />
      <InvitePage
        token={token}
        ownerParam={owner}
        auth={{ state: auth.state, login }}
        switchboard={switchboard}
        apiFor={(origin) =>
          graphqlIndexApi({
            origin,
            token: ownerToken(origin, {
              confirmed: !!owner && origin === new URL(owner).origin,
            }),
          })
        }
        home={home}
        renownName={renownName}
        attach={attachRemoteDrive}
        go={go}
      />
    </SceneryPage>
  );
}
