import { useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import { useDriveSession } from "../lib/drive-context.js";
import type { Pending } from "../lib/owner-receipts.js";
import { issueKey } from "../lib/workspace.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { driveText } from "../strings/drive.js";

/** How long an edit may wait before the header says so. Most take a second or two. */
const LATE_MS = 10_000;
/** After this, a person may give up on an answer, as for a deleted issue. */
const STUCK_MS = 10 * 60_000;

const CHANGES = {
  SET_STATUS: "drive.change.SET_STATUS",
  SET_TITLE: "drive.change.SET_TITLE",
  SET_DESCRIPTION: "drive.change.SET_DESCRIPTION",
  ADD_COMMENT: "drive.change.ADD_COMMENT",
} as const;

/** What a person typed in a change, never its IDs. */
function typedText(input: unknown) {
  if (typeof input !== "object" || input === null) return undefined;
  for (const field of ["body", "description", "title"]) {
    const text = (input as Record<string, unknown>)[field];
    if (typeof text === "string" && text) return text;
  }
  return undefined;
}

/** Whether an edit has waited `after` milliseconds, without a render each second. */
function useWaited(since: string | undefined, after: number) {
  const [passed, setPassed] = useState<string>();
  useEffect(() => {
    if (!since) return;
    const left = Date.parse(since) + after - Date.now();
    const timer = setTimeout(() => setPassed(since), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [since, after]);
  return since !== undefined && passed === since;
}

function PendingChange({
  change,
  name,
  checked,
  onDismiss,
}: {
  change: Pending;
  name: string;
  checked: boolean;
  onDismiss: () => void;
}) {
  const stuck = useWaited(change.at, STUCK_MS);
  const text = typedText(change.input);
  return (
    <div className="flex flex-col gap-1">
      <span className="wrap-anywhere">{name}</span>
      {(change.refused || (stuck && checked)) && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {driveText("drive.pending.review")}
          </summary>
          <div className="mt-1 flex flex-col items-start gap-2">
            {text && (
              <>
                <p>{driveText("drive.pending.dismissHint")}</p>
                <textarea
                  readOnly
                  className="w-full rounded-md border bg-transparent p-2"
                  aria-label={driveText("drive.pending.original")}
                  value={text}
                />
              </>
            )}
            <Button size="xs" variant="outline" onClick={onDismiss}>
              {driveText("drive.pending.dismiss")}
            </Button>
          </div>
        </details>
      )}
    </div>
  );
}

export function DriveStatus() {
  const session = useDriveSession();
  const workspace = useOptionalWorkspace();
  const oldest = session?.pending
    .map((p) => p.at)
    .sort()
    .at(0);
  const late = useWaited(oldest, LATE_MS);
  if (!session) return null;
  const { online, unavailable, checked, retry, pending, refused } = session;
  const connection = !online
    ? driveText("drive.offline")
    : unavailable
      ? driveText("drive.owner.apiUnavailable")
      : undefined;
  const count = driveText("drive.pending.count", { count: pending.length });
  const waiting =
    pending.length > 0 && (late || refused || connection !== undefined);
  const name = (p: Pending) => {
    const change = driveText(
      p.label in CHANGES
        ? CHANGES[p.label as keyof typeof CHANGES]
        : "drive.change.other",
    );
    const issue = workspace?.issues.find((i) => i.header.id === p.documentId);
    if (!issue) return change;
    const { projectId, number, title } = issue.state.global;
    const project = workspace?.projects.find((x) => x.header.id === projectId);
    const key = project
      ? issueKey(project.state.global.key, number, issue.header.id)
      : "";
    return driveText("drive.pending.on", {
      change,
      issue: [key, title].filter(Boolean).join(" "),
    });
  };
  return (
    <div className="relative flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
      <span role="status" className="sr-only">
        {[connection, waiting ? count : undefined].filter(Boolean).join(". ")}
      </span>
      {connection && <span aria-hidden>{connection}</span>}
      {online && unavailable && (
        <Button
          size="xs"
          variant="outline"
          title={driveText("drive.owner.hint")}
          onClick={retry}
        >
          {driveText("drive.owner.retry")}
        </Button>
      )}
      {waiting && (
        <details className="relative">
          <summary className="cursor-pointer text-foreground">{count}</summary>
          <div className="absolute end-0 top-full z-40 mt-1 flex max-h-72 w-80 flex-col gap-3 overflow-auto rounded-lg border bg-popover p-4 text-popover-foreground elevation-overlay">
            <p>
              {refused && driveText("drive.pending.refused")}{" "}
              {driveText("drive.pending.keep")}
            </p>
            {pending.map((p) => (
              <PendingChange
                key={p.actionId}
                change={p}
                name={name(p)}
                checked={checked}
                onDismiss={() => {
                  session.receipts.remove(p.actionId);
                  session.readPending();
                }}
              />
            ))}
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={retry}
            >
              {driveText("drive.pending.retry")}
            </Button>
          </div>
        </details>
      )}
    </div>
  );
}
