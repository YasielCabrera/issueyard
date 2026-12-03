import { useRouter } from "@tanstack/react-router";
import { RotateCw, ShieldAlert } from "lucide-react";
import { useEffect } from "react";
import { Button } from "../components/ui/button.js";
import {
  retryWorkspaceAttach,
  useWorkspaceAttach,
  type WorkspaceRouteData,
} from "../lib/workspace-attach.js";
import { WorkspaceGate } from "../lib/workspace-shell.js";
import { NewTicketHost } from "../screens/ticket/new-ticket-host.js";
import { TicketPanelHost } from "../screens/ticket/ticket-panel.js";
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
      fallback={
        <LayoutOutlet index={<ScreenPlaceholder screen="screen.workspace" />} />
      }
    >
      <NewTicketHost>
        <LayoutOutlet index={<WorkspaceHome />} />
        <TicketPanelHost />
      </NewTicketHost>
    </WorkspaceGate>
  );
}

function WorkspaceAttachError(props: { name: string; driveId?: string }) {
  const router = useRouter();
  const driveId = props.driveId;
  return (
    <EmptyState
      icon={ShieldAlert}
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
