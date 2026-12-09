import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { IndexApi } from "../../lib/index-api.js";
import { atLeast, type Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsRow } from "./layout.js";

type Exit = "leave" | "delete";

/**
 * Workspace → General: Leave for everyone, Delete for owners after typing the
 * slug (04 "Leaving a workspace", "Deleting a workspace"). `onGone` runs once
 * the owner has answered, to leave the workspace's screens.
 */
export function WorkspaceExit(props: {
  api: IndexApi | undefined;
  workspaceId: string;
  name: string;
  slug: string;
  role: Role | null;
  /** The caller is the only owner, whom the index won't let go (`LAST_OWNER`). */
  lastOwner?: boolean;
  onGone?: () => void;
}) {
  const [open, setOpen] = useState<Exit>();
  if (!props.api || !props.role) return null;
  return (
    <SettingsGroup title={t("workspace.leave.title")}>
      <SettingsRow
        label={t("workspace.leave.title")}
        description={t(
          props.lastOwner
            ? "workspace.leave.lastOwner"
            : "workspace.leave.description",
          { name: props.name },
        )}
      >
        <Button
          variant="outline"
          size="sm"
          disabled={props.lastOwner}
          onClick={() => setOpen("leave")}
        >
          {t("workspace.leave.open")}
        </Button>
      </SettingsRow>
      {atLeast(props.role, "owner") && (
        <SettingsRow
          label={t("workspace.delete.title")}
          description={t("workspace.delete.description", { name: props.name })}
        >
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setOpen("delete")}
          >
            {t("workspace.delete.open")}
          </Button>
        </SettingsRow>
      )}
      {open && (
        <ExitDialog
          kind={open}
          api={props.api}
          workspaceId={props.workspaceId}
          name={props.name}
          slug={props.slug}
          onClose={() => setOpen(undefined)}
          onGone={props.onGone}
        />
      )}
    </SettingsGroup>
  );
}

function ExitDialog(props: {
  kind: Exit;
  api: IndexApi;
  workspaceId: string;
  name: string;
  slug: string;
  onClose: () => void;
  onGone?: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const deleting = props.kind === "delete";
  async function run() {
    setBusy(true);
    setFailed(undefined);
    try {
      if (deleting)
        await props.api.deleteWorkspace({
          workspaceId: props.workspaceId,
          confirmSlug: typed,
        });
      else await props.api.leaveWorkspace({ workspaceId: props.workspaceId });
      await props.api
        .removeMembership({ workspaceId: props.workspaceId })
        .catch(() => undefined);
      props.onClose();
      props.onGone?.();
    } catch (error) {
      setFailed(
        errorCodeOf(
          error as { message?: string; code?: string; kind?: string },
        ),
      );
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t(deleting ? "workspace.delete.title" : "workspace.leave.title")}
          </DialogTitle>
          <DialogDescription>
            {t(
              deleting
                ? "workspace.delete.description"
                : "workspace.leave.description",
              { name: props.name },
            )}
          </DialogDescription>
        </DialogHeader>
        {deleting && (
          <label className="flex flex-col gap-2 text-sm">
            {t("workspace.delete.typeSlug", { slug: props.slug })}
            <Input
              value={typed}
              spellCheck={false}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
        )}
        {failed && (
          <p role="alert" className="text-xs text-destructive-text">
            {errorSentence(failed)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || (deleting && typed !== props.slug)}
            onClick={() => void run()}
          >
            {t(
              busy
                ? deleting
                  ? "workspace.delete.working"
                  : "workspace.leave.working"
                : deleting
                  ? "workspace.delete.confirm"
                  : "workspace.leave.confirm",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
