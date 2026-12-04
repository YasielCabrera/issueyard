// Renders the ticket detail over in-memory documents, the way Connect would:
// dispatch applies the reducer, signed by the viewer, and re-renders.
import { Ticket } from "document-models/ticket";
import { useEffect, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";
import type {
  PlanDocument,
  ProjectDocument,
  Role,
  TicketAction,
  TicketDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import type { Operation } from "../ticket/activity.js";
import {
  AttachmentServiceProvider,
  type AttachmentService,
} from "../ticket/attachments.js";
import { GitHubStateAskProvider } from "../ticket/github-state.js";
import { GitHubApiProvider, type GitHubApi } from "../../lib/github-api.js";
import type { TicketScope } from "../ticket/scope.js";
import { TicketDetail, type DetailProps } from "../ticket/ticket-detail.js";
import type { TicketWriter } from "../ticket/writer.js";
import { ALICE, signed } from "./documents.js";
import { renderInRouter } from "./render.js";

export type Harness = {
  ticket: () => TicketDocument;
  tickets: () => TicketDocument[];
  dispatched: { id: string; action: TicketAction }[];
  /** Applies `action` to a ticket as `address`, as a change that synced in. */
  remote: (ticketId: string, action: TicketAction, address: string) => void;
  router: ReturnType<typeof renderInRouter>["router"];
};

/** A writer that applies to the harness's documents. */
function harnessWriter(
  apply: (id: string, actions: TicketAction[]) => void,
): TicketWriter {
  let n = 0;
  return {
    newTicketId: () => Promise.resolve(`new-ticket-${++n}`),
    createTicket: (input) => {
      apply(input.id, input.actions);
      return Promise.resolve();
    },
    execute: (id, actions) => {
      apply(id, actions as TicketAction[]);
      return Promise.resolve();
    },
    moveNode: () => Promise.resolve(),
  };
}

export const noAttachments: AttachmentService = {
  available: true,
  prepare: (file) =>
    Promise.resolve({
      ref: `attachment://v1:${file.name}`,
      sizeBytes: file.size,
      mimeType: file.type || "application/octet-stream",
      name: file.name,
      upload: () => Promise.resolve(),
    }),
};

export function renderTicket(options: {
  ticket: TicketDocument;
  tickets?: TicketDocument[];
  plans?: PlanDocument[];
  projects: ProjectDocument[];
  workspace: WorkspaceDocument;
  role?: Role | null;
  me?: string;
  api?: IndexApi;
  service?: AttachmentService;
  container?: DetailProps["container"];
  wide?: boolean;
  now?: Date;
  /** The Switchboard's GitHub routes; none by default. */
  githubApi?: GitHubApi;
  /** The `confirmGitHubStateChange` preference; asks by default. */
  ask?: { ask: boolean; dontAskAgain: () => void };
}): Harness {
  const me = options.me ?? ALICE;
  const dispatched: Harness["dispatched"] = [];
  let docs = new Map<string, TicketDocument>(
    [options.ticket, ...(options.tickets ?? [])].map((t) => [t.header.id, t]),
  );
  let rerender: () => void = () => undefined;
  const applyAs = (id: string, actions: TicketAction[], address: string) => {
    let doc = docs.get(id) ?? Ticket.utils.createDocument();
    if (!docs.has(id)) doc.header.id = id;
    for (const action of actions) {
      dispatched.push({ id, action });
      doc = Ticket.reducer(doc, signed(action, address));
    }
    docs = new Map(docs).set(id, doc);
    rerender();
    return doc;
  };
  const writer = harnessWriter((id, actions) => applyAs(id, actions, me));
  const ticketId = options.ticket.header.id;

  function Host() {
    const [, setTick] = useState(0);
    useEffect(() => {
      rerender = () => setTick((n) => n + 1);
    }, []);
    const ticket = docs.get(ticketId)!;
    const scope: TicketScope = {
      ticket,
      dispatch: (actions, onErrors, onSuccess) => {
        const list = Array.isArray(actions) ? actions : [actions];
        const before = docs.get(ticketId)!.operations.global.length;
        const after = applyAs(ticketId, list, me);
        const rejected = after.operations.global
          .slice(before)
          .filter((o) => o.error)
          .map((o) =>
            Object.assign(new Error(o.error), { actionId: o.action.id }),
          );
        if (rejected.length) onErrors?.(rejected);
        onSuccess?.(after, { rejected });
      },
      project: options.projects.find(
        (p) => p.header.id === ticket.state.global.projectId,
      ),
      projects: options.projects,
      tickets: [...docs.values()],
      plans: options.plans ?? [],
      workspace: options.workspace,
      slug: "acme",
      driveId: "drive",
      folders: new Map(),
      me,
      role: options.role === undefined ? "owner" : options.role,
      roleFor: () => "member",
      writer,
      api: options.api,
    };
    const body = (
      <GitHubStateAskProvider
        value={options.ask ?? { ask: true, dontAskAgain: () => undefined }}
      >
        <AttachmentServiceProvider service={options.service ?? noAttachments}>
          <TicketDetail
            scope={scope}
            container={options.container ?? "panel"}
            wide={options.wide}
            operations={ticket.operations.global}
            activityOrder="oldest"
            now={options.now}
          />
        </AttachmentServiceProvider>
      </GitHubStateAskProvider>
    );
    return options.githubApi ? (
      <GitHubApiProvider api={options.githubApi}>{body}</GitHubApiProvider>
    ) : (
      body
    );
  }
  const { router } = renderInRouter(<Host />, "/acme");
  return {
    ticket: () => docs.get(ticketId)!,
    tickets: () => [...docs.values()],
    dispatched,
    remote: (id, action, address) => void applyAs(id, [action], address),
    router,
  };
}
