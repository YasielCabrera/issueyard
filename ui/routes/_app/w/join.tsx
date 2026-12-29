import { createFileRoute } from "@tanstack/react-router";
import { Failure } from "../../../components/failure.js";
import { Button } from "../../../components/ui/button.js";
import { t } from "../../../strings/index.js";
import { OrganizationPicker } from "../../../embedded/organization-picker.js";
import { useHostedHome } from "../../../lib/hosted-home.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { drivePath } from "../../../lib/organization-route.js";
import { paths, rememberWorkspace, useGo } from "../../../lib/links.js";
import { attachRemoteDrive } from "../../../screens/onboarding/account-step.js";
import { useDefaultDrivesUrl } from "@powerhousedao/reactor-browser";
import { ContentSkeleton } from "../../../shell/content-skeleton.js";

export const Route = createFileRoute("/_app/w/join")({ component: Join });
function Join() {
  const go = useGo();
  const home = useIndexApi("account");
  const { configured, loading, failed } = useHostedHome(!useDefaultDrivesUrl());
  if (failed && !home)
    return (
      <div className="mx-auto w-full max-w-lg p-8">
        <Failure
          size="page"
          title={t("onboarding.home.unavailable")}
          action={
            <Button variant="outline" onClick={() => window.location.reload()}>
              {t("onboarding.retry")}
            </Button>
          }
        />
      </div>
    );
  if (!home || loading) return <ContentSkeleton />;
  return (
    <OrganizationPicker
      home={home}
      initial={{ origin: configured?.homeUrl, appKey: configured?.appKey }}
      attach={(organization) =>
        attachRemoteDrive(organization.origin, organization.driveId)
      }
      open={({ driveId }) => {
        const route = drivePath(driveId);
        rememberWorkspace(route);
        go(paths.workspace(route));
      }}
    />
  );
}
