import { useDriveWrites } from "../../lib/drive-context.js";
import { driveText } from "../../strings/drive.js";
// Writes to issue documents other than the one a screen holds: creating an
// issue, the relation stored on the other issue, a move's subtree. Through
// Connect's reactor client, so they are signed and work offline (02 "Write
// path"). Tests put a fake in its place.
import { CopyButton } from "../../components/copy-button.js";
import { Failure } from "../../components/failure.js";
import { Button } from "../../components/ui/button.js";
import { explained } from "../../lib/errors.js";
import { browserProfile } from "../../lib/browser-profile.js";
import {
  createBrowserIssue,
  creationText,
  discardCreation,
  pendingCreations,
  recoverCreation,
  watchCreations,
} from "../../lib/issue-creation.js";
import { markLocalDriveWrite } from "@powerhousedao/reactor-browser";
import { getFullReactorClient, useReactorClient } from "../../lib/reactor.js";
import {
  createContext,
  useContext,
  useMemo,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { issuePolicy } from "../../../document-models/issue/policy.js";
import type { Action } from "document-model";
import type {
  IssueAction,
  WorkspaceState,
  WorkspaceData,
} from "../../lib/workspace.js";
import { ISSUE_TYPE, notifyDriveChanged } from "../../lib/workspace.js";

/** A write the reducer or the policy refused; `code` names the error. */
export class WriteRejected extends Error {
  constructor(
    message: string,
    readonly kind: "reducer-error" | "denied",
  ) {
    super(message);
    this.name = "WriteRejected";
  }
}

export interface IssueWriter {
  /** A new issue document's id, before anything is stored. */
  newIssueId(): Promise<string>;
  /**
   * Stores the issue `id` in the drive's folder, born with the issue
   * policy (04 "Building and adopting a policy"), then applies `actions`,
   * INIT_ISSUE first.
   */
  createIssue(input: {
    id: string;
    driveId: string;
    folderId: string | undefined;
    name: string;
    workspace: WorkspaceState;
    actions: IssueAction[];
    /** Browser only. The recoverable issue ID and inputs are durable. */
    onPrepared?: () => void;
  }): Promise<void>;
  /** Applies `actions` to the document `documentId`; rejects when one didn't apply. */
  execute(documentId: string, actions: Action[]): Promise<void>;
  /** Moves a file node to another folder of the drive. */
  moveNode(
    driveId: string,
    nodeId: string,
    folderId: string | undefined,
  ): Promise<void>;
}

type Receipt = {
  job?: {
    result?: {
      allApplied: boolean;
      actions: { error?: unknown; denied?: unknown }[];
    };
  };
};
type Client = NonNullable<ReturnType<typeof getFullReactorClient>>;

export function checkIssueWrite(receipt: unknown) {
  const result = (receipt as Receipt | undefined)?.job?.result;
  if (!result || result.allApplied) return;
  const failed = result.actions.find(
    (a) => a.error !== undefined || a.denied !== undefined,
  );
  const message =
    typeof failed?.error === "string"
      ? failed.error
      : ((failed?.error as { message?: string } | undefined)?.message ??
        "rejected");
  throw new WriteRejected(
    message,
    failed?.denied !== undefined ? "denied" : "reducer-error",
  );
}

export function reactorWriter(client: Client): IssueWriter {
  // Draft IDs are bound to this client and writer. A screen for another
  // drive cannot adopt or silently replace an outstanding creation.
  const drafts = new Map<
    string,
    Awaited<ReturnType<Client["read"]["newDocument"]>>
  >();
  return {
    async newIssueId() {
      const document = await client.read.newDocument(ISSUE_TYPE);
      drafts.set(document.header.id, document);
      return document.header.id;
    },
    async createIssue(input) {
      const draft = drafts.get(input.id);
      if (!draft) throw new Error(driveText("drive.creation.otherEditor"));
      drafts.delete(input.id);
      const policy = issuePolicy(
        input.workspace.rosters,
        input.workspace.switchboard.address ?? "",
      );
      (draft.state as { auth?: unknown }).auth = policy;
      draft.header.name = input.name;
      if (browserProfile())
        return createBrowserIssue(
          client,
          input.workspace,
          {
            document: draft,
            driveId: input.driveId,
            folderId: input.folderId,
            actions: input.actions,
          },
          checkIssueWrite,
          input.onPrepared,
        );
      markLocalDriveWrite(input.driveId);
      const added = await client.write.drives.addFile(
        input.driveId,
        draft,
        input.folderId,
      );
      await added.readable;
      const handle = await client.write.execute(
        added.documentId,
        "main",
        input.actions,
      );
      checkIssueWrite(await handle.readable);
      notifyDriveChanged(input.driveId);
    },
    async execute(documentId, actions) {
      const handle = await client.write.execute(documentId, "main", actions);
      checkIssueWrite(await handle.readable);
    },
    async moveNode(driveId, nodeId, folderId) {
      markLocalDriveWrite(driveId);
      const handle = await client.write.drives.moveNode(
        driveId,
        nodeId,
        folderId,
      );
      await handle.readable;
    },
  };
}

const WriterContext = createContext<IssueWriter | null>(null);

export function IssueWriterProvider(props: {
  writer: IssueWriter;
  children: ReactNode;
}) {
  return (
    <WriterContext.Provider value={props.writer}>
      {props.children}
    </WriterContext.Provider>
  );
}

/** The writer, or undefined until Connect has a reactor client. */
export function useIssueWriter(): IssueWriter | undefined {
  const provided = useContext(WriterContext);
  const ready = useReactorClient();
  const drive = useDriveWrites();
  return useMemo(() => {
    if (provided) return provided;
    const client = ready ? getFullReactorClient(drive) : undefined;
    return client ? reactorWriter(client) : undefined;
  }, [provided, ready, drive]);
}

/** Resumption is explicit. A saved record is never submitted by a later
 * account, on login, or after the user has moved to another drive. */
export function RecoverIssues({
  scope,
  disabled,
  onRecovered,
}: {
  scope: Omit<WorkspaceData, "slug">;
  disabled?: boolean;
  onRecovered?: () => void;
}) {
  const drive = useDriveWrites();
  const latest = useRef<typeof scope | undefined>(scope);
  const [failure, setFailure] = useState<
    { key: string } & ReturnType<typeof explained>
  >();
  const [discarding, setDiscarding] = useState("");
  const [running, setRunning] = useState("");
  const [generation, refresh] = useState(0);
  useEffect(() => {
    latest.current = scope;
    if (!browserProfile()) return;
    const stop = watchCreations(() => refresh((n) => n + 1));
    return () => {
      stop();
      latest.current = undefined;
    };
  }, [scope]);
  // Storage events can change the drafts with an unchanged drive snapshot.
  const drafts = useMemo(() => {
    void generation;
    return pendingCreations(scope);
  }, [scope, generation]);
  if (!drafts.length) return null;
  async function resume(key: string) {
    setRunning(key);
    setFailure(undefined);
    try {
      await recoverCreation(key, () => latest.current, checkIssueWrite, drive);
      onRecovered?.();
    } catch (error) {
      setFailure({
        key,
        ...explained(error, driveText("drive.recovery.failed")),
      });
    } finally {
      setRunning("");
      refresh((n) => n + 1);
    }
  }
  return (
    <aside
      aria-label={driveText("drive.recovery.title")}
      className="flex shrink-0 flex-col gap-2 border-b bg-muted px-4 py-2 text-sm"
    >
      <p role="status">{driveText("drive.recovery.body")}</p>
      {drafts.map((d) => (
        <div key={d.key} className="flex flex-wrap items-center gap-2">
          {discarding === d.key ? (
            <>
              <span>
                {driveText("drive.recovery.confirm", { title: d.title })}
              </span>
              <Button
                size="xs"
                variant="destructive"
                onClick={() => {
                  discardCreation(d.key);
                  setDiscarding("");
                  setFailure(undefined);
                }}
              >
                {driveText("drive.recovery.discard")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                autoFocus
                onClick={() => setDiscarding("")}
              >
                {driveText("drive.recovery.keep")}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={!!running || disabled}
                onClick={() => void resume(d.key)}
              >
                {driveText(
                  running === d.key
                    ? "drive.recovery.busy"
                    : "drive.recovery.resume",
                  { title: d.title },
                )}
              </Button>
              {failure?.key === d.key && (
                <>
                  <CopyButton
                    size="xs"
                    variant="outline"
                    value={creationText(d.key)}
                    label={driveText("drive.recovery.copy")}
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!!running}
                    onClick={() => setDiscarding(d.key)}
                  >
                    {driveText("drive.recovery.discard")}
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      ))}
      {failure && (
        <Failure
          size="row"
          title={failure.text}
          details={"details" in failure ? failure.details : undefined}
        />
      )}
    </aside>
  );
}
