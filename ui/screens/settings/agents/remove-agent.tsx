import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Failure } from "../../../components/failure.js";
import { Button } from "../../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.js";
import { explained } from "../../../lib/errors.js";
import { t } from "../../../strings/index.js";
import { namesList } from "./grants.js";

/** What the dialog says: a whole agent, or one of its workspaces. */
function words(label: string, names: string[], workspace: string | undefined) {
  if (workspace === undefined)
    return {
      title: t("settings.myAgents.revokeTitle", { label }),
      text: t("settings.myAgents.revokeText", {
        where:
          names.length > 3
            ? t("settings.myAgents.revokeText.all", { count: names.length })
            : namesList(names),
      }),
      confirm: t("settings.myAgents.revoke"),
    };
  return {
    title: t("settings.myAgents.removeTitle", { workspace }),
    text: t(
      names.length > 1
        ? "settings.myAgents.removeText"
        : "settings.myAgents.removeLastText",
      { label, workspace },
    ),
    confirm: t("settings.myAgents.removeConfirm"),
  };
}

/** Asks before an agent loses access, because neither step can be undone. */
export function RemoveAgentDialog(props: {
  label: string;
  /** The workspaces the agent works in. */
  names: string[];
  /** The one to remove it from; unset revokes the agent in all of them. */
  workspace?: string | undefined;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  // Fixed at the start: the workspaces go away while the dialog works.
  const [{ title, text, confirm }] = useState(() =>
    words(props.label, props.names, props.workspace),
  );
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ReturnType<typeof explained>>();

  async function run() {
    setWorking(true);
    setFailure(undefined);
    try {
      await props.onConfirm();
      props.onClose();
    } catch (error) {
      setFailure(explained(error, t("settings.myAgents.removeFailed.text")));
      setWorking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !working && props.onClose()}>
      <DialogContent
        className="sm:max-w-[420px]"
        onCloseAutoFocus={props.onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle className="pe-6 leading-snug wrap-anywhere">
            {title}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {text}
          </DialogDescription>
        </DialogHeader>
        {failure && (
          <Failure title={t("settings.myAgents.removeFailed")} {...failure} />
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={props.onClose}
            disabled={working}
          >
            {t("settings.agents.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void run()}
            disabled={working}
          >
            {working ? (
              <>
                <LoaderCircle aria-hidden className="animate-spin" />
                {t("settings.myAgents.removing")}
              </>
            ) : (
              confirm
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
