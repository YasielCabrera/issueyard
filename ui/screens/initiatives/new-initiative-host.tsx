import { useDriveWrites } from "../../lib/drive-context.js";
import { useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { paths, useGo } from "../../lib/links.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { atLeast } from "../../lib/workspace.js";
import { isSingleKeyTarget, onShortcut } from "../../shell/shortcuts.js";
import { t } from "../../strings/index.js";
import {
  membersOf,
  projectInfo,
  type ProjectInfo,
} from "../views/model/workspace.js";
import { CreateInitiativeDialog } from "./create-dialog.js";
import { createInitiative, type NewInitiative } from "./documents.js";

type Opener = (prefill?: { projectId?: string }) => void;
let opener: Opener | undefined;

/** Opens the New initiative dialog from a control, such as the list's button. */
export function openNewInitiative(prefill?: { projectId?: string }) {
  opener?.(prefill);
}

/** The New initiative dialog and its global `I` shortcut (09 "Initiatives list"). */
export function NewInitiativeHost() {
  const writes = useDriveWrites();
  const data = useOptionalWorkspace();
  const go = useGo();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [opened, setOpened] = useState<{
    projectId?: string;
    nonce: number;
  } | null>(null);
  const projects = useMemo<ProjectInfo[]>(
    () =>
      (data?.projects ?? [])
        .filter((p) => p.state.global.key && p.state.global.archivedAt == null)
        .map((p) => projectInfo(p.header.id, p.state.global))
        .filter((p) => p.features.initiatives),
    [data],
  );
  const canCreate = !!data && atLeast(data.role, "member");
  const routeProject = useMemo(() => {
    const segment = decodeURIComponent(pathname.split("/")[2] ?? "");
    return projects.find((p) => p.key.toLowerCase() === segment.toLowerCase());
  }, [pathname, projects]);
  const enabled = canCreate && projects.length > 0;
  const open = useCallback<Opener>(
    (prefill) => {
      if (!enabled) return;
      setOpened({
        projectId: prefill?.projectId ?? routeProject?.id,
        nonce: Date.now(),
      });
    },
    [enabled, routeProject],
  );
  useEffect(() => {
    opener = open;
    return () => {
      if (opener === open) opener = undefined;
    };
  }, [open]);
  useEffect(
    () =>
      onShortcut((event) => {
        if (event.key !== "i" && event.key !== "I") return false;
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          !isSingleKeyTarget(event.target)
        )
          return false;
        if (!enabled) return false;
        open();
        return true;
      }),
    [enabled, open],
  );
  if (!data || !opened) return null;
  const members = membersOf(data.workspace.state.global);
  return (
    <CreateInitiativeDialog
      key={opened.nonce}
      open
      onOpenChange={(next) => !next && setOpened(null)}
      members={members}
      projects={projects}
      defaultProjectIds={opened.projectId ? [opened.projectId] : []}
      onCreate={async (initiative: NewInitiative) => {
        const id = await createInitiative({
          writes,
          driveId: data.driveId,
          workspace: data.workspace.state.global,
          initiative,
        });
        setOpened(null);
        const href = `${paths.workspace(data.slug)}/initiatives/${id}`;
        toast(t("initiatives.create.created"), {
          action: {
            label: t("initiatives.create.open"),
            onClick: () => go(href),
          },
        });
        go(href);
      }}
    />
  );
}
