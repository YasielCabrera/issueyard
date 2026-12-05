// Writes to ticket documents other than the one a screen holds: creating a
// ticket, the relation stored on the other ticket, a move's subtree. Through
// Connect's reactor client, so they are signed and work offline (02 "Write
// path"). Tests put a fake in its place.
import { markLocalDriveWrite } from "@powerhousedao/reactor-browser";
import { getFullReactorClient, useReactorClient } from "../../lib/reactor.js";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { ticketPolicy } from "../../../document-models/ticket/policy.js";
import type { Action } from "document-model";
import type { TicketAction, WorkspaceState } from "../../lib/workspace.js";
import { TICKET_TYPE, notifyDriveChanged } from "../../lib/workspace.js";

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

export interface TicketWriter {
  /** A new ticket document's id, before anything is stored. */
  newTicketId(): Promise<string>;
  /**
   * Stores the ticket `id` in the drive's folder, born with the ticket
   * policy (04 "Building and adopting a policy"), then applies `actions`,
   * INIT_TICKET first.
   */
  createTicket(input: {
    id: string;
    driveId: string;
    folderId: string | undefined;
    name: string;
    workspace: WorkspaceState;
    actions: TicketAction[];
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

function check(receipt: unknown) {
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

/** Pending drafts by id, so the id is known before the document is stored. */
const drafts = new Map<
  string,
  Awaited<ReturnType<Client["read"]["newDocument"]>>
>();

export function reactorWriter(client: Client): TicketWriter {
  return {
    async newTicketId() {
      const document = await client.read.newDocument(TICKET_TYPE);
      drafts.set(document.header.id, document);
      return document.header.id;
    },
    async createTicket(input) {
      const draft =
        drafts.get(input.id) ?? (await client.read.newDocument(TICKET_TYPE));
      drafts.delete(input.id);
      const policy = ticketPolicy(
        input.workspace.rosters,
        input.workspace.switchboard.address ?? "",
      );
      (draft.state as { auth?: unknown }).auth = policy;
      draft.header.name = input.name;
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
      check(await handle.readable);
      notifyDriveChanged(input.driveId);
    },
    async execute(documentId, actions) {
      const handle = await client.write.execute(documentId, "main", actions);
      check(await handle.readable);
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

const WriterContext = createContext<TicketWriter | null>(null);

export function TicketWriterProvider(props: {
  writer: TicketWriter;
  children: ReactNode;
}) {
  return (
    <WriterContext.Provider value={props.writer}>
      {props.children}
    </WriterContext.Provider>
  );
}

/** The writer, or undefined until Connect has a reactor client. */
export function useTicketWriter(): TicketWriter | undefined {
  const provided = useContext(WriterContext);
  const ready = useReactorClient() !== undefined;
  return useMemo(() => {
    if (provided) return provided;
    const client = ready ? getFullReactorClient() : undefined;
    return client ? reactorWriter(client) : undefined;
  }, [provided, ready]);
}
