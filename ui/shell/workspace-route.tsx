import { useRouter } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "../components/ui/button.js";
import {
  retryWorkspaceAttach,
  useWorkspaceAttach,
  type WorkspaceRouteData,
} from "../lib/workspace-attach.js";
import { OrganizationChoices } from "./organization-choices.js";
import { browserProfile } from "../lib/browser-profile.js";
import { OwnerPreview } from "../lib/owner-preview.js";
import { WorkspaceGate } from "../lib/workspace-shell.js";
import { NewIssueHost } from "../screens/issue/new-issue-host.js";
import { IssuePanelHost } from "../screens/issue/issue-panel.js";
import { WorkspaceHome } from "../screens/views/screens.js";
import { t } from "../strings/index.js";
import { ContentSkeleton } from "./content-skeleton.js";
import { EmptyState } from "./empty-state.js";
import { LayoutOutlet } from "./layout-outlet.js";
import { ScreenPlaceholder } from "./screen-placeholder.js";

function isAttaching(data: WorkspaceRouteData): data is { attaching: true } {
  return "attaching" in data;
}

function isFailed(
  data: WorkspaceRouteData,
): data is { failed: true; name: string } {
  return "failed" in data;
}

/** The `$workspace` layout once its loader has run. */
export function WorkspaceRouteBody(props: {
  slug: string;
  data: WorkspaceRouteData;
}) {
  const router = useRouter();
  const attach = useWorkspaceAttach(props.slug);
  const { data } = props;
  useEffect(() => {
    if (attach?.status === "pending") return;
    if (isFailed(data) && attach?.status === "error") return;
    if (isAttaching(data) || (isFailed(data) && attach?.status !== "error"))
      void router.invalidate();
  }, [attach, data, router]);

  if ("ambiguous" in data) return <OrganizationChoices slug={props.slug} />;
  if (
    attach?.status === "pending" ||
    (isAttaching(data) && attach?.status !== "error")
  )
    return <LayoutOutlet index={<ContentSkeleton />} />;
  if (attach?.status === "error" || isFailed(data))
    return (
      <LayoutOutlet
        index={
          <WorkspaceAttachError
            name={attach?.name ?? (isFailed(data) ? data.name : props.slug)}
            driveId={attach?.driveId}
          />
        }
      />
    );
  return (
    <WorkspaceGate
      loading={
        browserProfile() && "driveId" in data ? (
          <OwnerPreview driveId={data.driveId}>
            <ContentSkeleton />
          </OwnerPreview>
        ) : undefined
      }
      fallback={
        <LayoutOutlet index={<ScreenPlaceholder screen="screen.workspace" />} />
      }
    >
      <NewIssueHost>
        <LayoutOutlet index={<WorkspaceHome />} />
        <IssuePanelHost />
      </NewIssueHost>
    </WorkspaceGate>
  );
}

function WorkspaceAttachError(props: { name: string; driveId?: string }) {
  const router = useRouter();
  const driveId = props.driveId;
  return (
    <EmptyState
      art="error"
      title={t("switcher.openFailed.title", { workspace: props.name })}
      description={t("switcher.openFailed.body")}
      action={
        driveId && (
          <Button
            onClick={() => {
              retryWorkspaceAttach(driveId);
              void router.invalidate();
            }}
          >
            <RotateCw aria-hidden />
            {t("switcher.retry")}
          </Button>
        )
      }
    />
  );
}
