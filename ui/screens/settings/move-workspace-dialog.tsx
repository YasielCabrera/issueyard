import { LoaderCircle } from "lucide-react";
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
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import {
  cancelMove,
  handOver,
  startMove,
  type MoveDeps,
  type MoveIdentity,
  type MoveStep,
} from "./move-workspace-steps.js";

type State =
  | { kind: "intro" }
  | { kind: "running"; step: MoveStep }
  | { kind: "confirm"; identity: MoveIdentity }
  | { kind: "failed"; reason: string; identity?: MoveIdentity; final: boolean }
  | { kind: "done" }
  | { kind: "cancelled" };

/**
 * The dialog of Settings → Workspace → Move workspace (04 "Moving a workspace
 * to a cloud home"): what the move doesn't carry, the progress, the last
 * question before the handover, and Cancel until then.
 */
export function MoveWorkspaceDialog(props: {
  open: boolean;
  onOpenChange(open: boolean): void;
  name: string;
  slug: string;
  home: string;
  deps: MoveDeps;
}) {
  const [state, setState] = useState<State>({ kind: "intro" });
  const { name, slug, home } = props;
  const vars = { name, slug, home };
  const failure = (error: unknown, identity?: MoveIdentity): State => {
    const code = errorCodeOf(error as Error);
    return {
      kind: "failed",
      reason: errorSentence(code),
      identity,
      final: code === "MOVE_FINAL",
    };
  };

  const start = async () => {
    setState({ kind: "running", step: "prepare" });
    try {
      const identity = await startMove(props.deps, (step) =>
        setState({ kind: "running", step }),
      );
      setState({ kind: "confirm", identity });
    } catch (error) {
      setState(failure(error));
    }
  };
  const finish = async (identity: MoveIdentity) => {
    setState({ kind: "running", step: "handover" });
    try {
      await handOver(props.deps, identity, (step) =>
        setState({ kind: "running", step }),
      );
      setState({ kind: "done" });
    } catch (error) {
      setState(failure(error, identity));
    }
  };
  const cancel = async () => {
    try {
      await cancelMove(props.deps);
      setState({ kind: "cancelled" });
    } catch (error) {
      setState(failure(error));
    }
  };

  const busy = state.kind === "running";
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !busy && props.onOpenChange(open)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {state.kind === "confirm"
              ? t("move.confirm.title")
              : t("move.dialog.title", vars)}
          </DialogTitle>
          <DialogDescription>
            {state.kind === "intro" && t("move.dialog.carries")}
            {state.kind === "running" && (
              <span className="flex items-center gap-2">
                <LoaderCircle className="size-4 animate-spin" />
                {t(`move.step.${state.step}`, vars)}
              </span>
            )}
            {state.kind === "confirm" && t("move.confirm.body", vars)}
            {state.kind === "failed" &&
              t("move.failed", { reason: state.reason })}
            {state.kind === "done" && t("move.done", vars)}
            {state.kind === "cancelled" && t("move.cancelled", vars)}
          </DialogDescription>
        </DialogHeader>
        {state.kind === "intro" && <p>{t("move.dialog.reconnect")}</p>}
        {state.kind === "done" && <p>{t("move.done.next")}</p>}
        {state.kind === "failed" && (
          <p>{state.final ? t("move.final", vars) : t("move.failed.cancel")}</p>
        )}
        <DialogFooter>
          {state.kind === "intro" && (
            <>
              <Button
                variant="outline"
                onClick={() => props.onOpenChange(false)}
              >
                {t("move.dialog.cancel")}
              </Button>
              <Button onClick={() => void start()}>
                {t("move.dialog.start")}
              </Button>
            </>
          )}
          {state.kind === "confirm" && (
            <>
              <Button variant="outline" onClick={() => void cancel()}>
                {t("move.dialog.cancel")}
              </Button>
              <Button onClick={() => void finish(state.identity)}>
                {t("move.confirm.go")}
              </Button>
            </>
          )}
          {state.kind === "failed" && (
            <>
              {state.identity && (
                <Button onClick={() => void finish(state.identity!)}>
                  {t("move.retry")}
                </Button>
              )}
              {!state.final && (
                <Button variant="outline" onClick={() => void cancel()}>
                  {t("move.dialog.cancel")}
                </Button>
              )}
            </>
          )}
          {(state.kind === "done" || state.kind === "cancelled") && (
            <Button onClick={() => props.onOpenChange(false)}>
              {t("move.dialog.close")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
