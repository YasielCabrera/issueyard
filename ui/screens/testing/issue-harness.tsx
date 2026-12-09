// Renders the issue detail over in-memory documents, the way Connect would:
// dispatch applies the reducer, signed by the viewer, and re-renders.
import { Issue } from "document-models/issue";
import { useEffect, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";
import type {
  PlanDocument,
  ProjectDocument,
  Role,
  IssueAction,
  IssueDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import type { Operation } from "../issue/activity.js";
import {
  AttachmentServiceProvider,
  type AttachmentService,
} from "../issue/attachments.js";
import { GitHubStateAskProvider } from "../issue/github-state.js";
import { GitHubApiProvider, type GitHubApi } from "../../lib/github-api.js";
import type { IssueScope } from "../issue/scope.js";
import { IssueDetail, type DetailProps } from "../issue/issue-detail.js";
import type { IssueWriter } from "../issue/writer.js";
import { ALICE, signed } from "./documents.js";
import { renderInRouter } from "./render.js";

export type Harness = {
  issue: () => IssueDocument;
  issues: () => IssueDocument[];
  dispatched: { id: string; action: IssueAction }[];
  /** Applies `action` to an issue as `address`, as a change that synced in. */
  remote: (issueId: string, action: IssueAction, address: string) => void;
  router: ReturnType<typeof renderInRouter>["router"];
};

/** A writer that applies to the harness's documents. */
function harnessWriter(
  apply: (id: string, actions: IssueAction[]) => void,
): IssueWriter {
  let n = 0;
  return {
    newIssueId: () => Promise.resolve(`new-issue-${++n}`),
    createIssue: (input) => {
      apply(input.id, input.actions);
      return Promise.resolve();
    },
    execute: (id, actions) => {
      apply(id, actions as IssueAction[]);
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

export function renderIssue(options: {
  issue: IssueDocument;
  issues?: IssueDocument[];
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
  let docs = new Map<string, IssueDocument>(
    [options.issue, ...(options.issues ?? [])].map((t) => [t.header.id, t]),
  );
  let rerender: () => void = () => undefined;
  const applyAs = (id: string, actions: IssueAction[], address: string) => {
    let doc = docs.get(id) ?? Issue.utils.createDocument();
    if (!docs.has(id)) doc.header.id = id;
    for (const action of actions) {
      dispatched.push({ id, action });
      doc = Issue.reducer(doc, signed(action, address));
    }
    docs = new Map(docs).set(id, doc);
    rerender();
    return doc;
  };
  const writer = harnessWriter((id, actions) => applyAs(id, actions, me));
  const issueId = options.issue.header.id;

  function Host() {
    const [, setTick] = useState(0);
    useEffect(() => {
      rerender = () => setTick((n) => n + 1);
    }, []);
    const issue = docs.get(issueId)!;
    const scope: IssueScope = {
      issue,
      dispatch: (actions, onErrors, onSuccess) => {
        const list = Array.isArray(actions) ? actions : [actions];
        const before = docs.get(issueId)!.operations.global.length;
        const after = applyAs(issueId, list, me);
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
        (p) => p.header.id === issue.state.global.projectId,
      ),
      projects: options.projects,
      issues: [...docs.values()],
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
          <IssueDetail
            scope={scope}
            container={options.container ?? "panel"}
            wide={options.wide}
            operations={issue.operations.global}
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
    issue: () => docs.get(issueId)!,
    issues: () => [...docs.values()],
    dispatched,
    remote: (id, action, address) => void applyAs(id, [action], address),
    router,
  };
}
