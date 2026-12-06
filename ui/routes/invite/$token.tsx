import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useRenownAuthAsync,
  useTheme,
} from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { graphqlIndexApi } from "../../lib/index-api.js";
import { useGo } from "../../lib/links.js";
import { switchboardOrigin, useIndexApi } from "../../lib/use-index-api.js";
import { attachRemoteDrive } from "../../screens/onboarding/account-step.js";
import { InvitePage } from "../../screens/invite/invite-page.js";
import { t } from "../../strings/index.js";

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
  const go = useGo();
  const home = useIndexApi();
  const switchboard = switchboardOrigin(useDefaultDrivesUrl());
  const login = useMemo(() => () => void auth.login(), [auth]);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-background p-8 text-foreground">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center text-sm font-semibold">
          {t("app.name")}
        </p>
        <InvitePage
          token={token}
          ownerParam={owner}
          auth={{ state: auth.state, login }}
          switchboard={switchboard}
          apiFor={(origin) =>
            graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
          }
          home={home}
          attach={attachRemoteDrive}
          go={go}
        />
      </div>
    </main>
  );
}
