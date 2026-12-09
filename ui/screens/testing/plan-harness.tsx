// Renders the plan page over an in-memory plan, the way Connect would:
// dispatch applies the plan reducer signed by the viewer and re-renders.
import { Plan } from "document-models/plan";
import { useEffect, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";
import type {
  PlanDocument,
  ProjectDocument,
  Role,
  IssueDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import type { PlanAction } from "../plan/editor.js";
import { PlanScreen } from "../plan/page.js";
import { AttachmentServiceProvider } from "../issue/attachments.js";
import type { IssueScope } from "../issue/scope.js";
import { ALICE, AT, signed } from "./documents.js";
import { renderInRouter } from "./render.js";
import { noAttachments } from "./issue-harness.js";

/** A plan of `issueId` created by `by`, then `actions` applied in order. */
export function plan(
  issueId: string,
  options: {
    title?: string;
    body?: string;
    number?: number;
    by?: string;
    actions?: PlanAction[];
  } = {},
): PlanDocument {
  let document = Plan.utils.createDocument();
  document.header.id = "plan-a1b2c3";
  document = Plan.reducer(
    document,
    signed(
      Plan.actions.initPlan({
        issueId,
        title: options.title ?? "Ship it",
        body: options.body ?? "",
        revisionId: "rev-1",
        at: AT,
      }),
      options.by ?? ALICE,
    ),
  );
  if (options.number !== undefined)
    document.state.global.number = options.number;
  for (const action of options.actions ?? [])
    document = Plan.reducer(document, signed(action, options.by ?? ALICE));
  return document;
}

export type PlanHarness = {
  plan: () => PlanDocument;
  dispatched: PlanAction[];
  /** Applies an action as `address`, as a change that synced in. */
  remote: (action: PlanAction, address: string) => void;
};

export function renderPlan(options: {
  plan: PlanDocument;
  issue: IssueDocument;
  project: ProjectDocument;
  workspace: WorkspaceDocument;
  role?: Role | null;
  me?: string;
  api?: IndexApi;
  now?: Date;
}): PlanHarness {
  const me = options.me ?? ALICE;
  const dispatched: PlanAction[] = [];
  let document = options.plan;
  let rerender: () => void = () => undefined;
  const apply = (actions: PlanAction[], address: string) => {
    for (const action of actions) {
      dispatched.push(action);
      document = Plan.reducer(document, signed(action, address));
    }
    rerender();
  };

  function Host() {
    const [, setTick] = useState(0);
    useEffect(() => {
      rerender = () => setTick((n) => n + 1);
    }, []);
    const scope: IssueScope = {
      issue: options.issue,
      dispatch: () => undefined,
      project: options.project,
      projects: [options.project],
      issues: [options.issue],
      plans: [document],
      workspace: options.workspace,
      slug: "acme",
      driveId: "drive",
      folders: new Map(),
      me,
      role: options.role === undefined ? "owner" : options.role,
      roleFor: () => "member",
      writer: undefined,
      api: options.api,
    };
    return (
      <AttachmentServiceProvider service={noAttachments}>
        <PlanScreen
          scope={scope}
          plan={document}
          operations={document.operations.global}
          now={options.now}
          dispatch={(actions, onErrors, onSuccess) => {
            const list = Array.isArray(actions) ? actions : [actions];
            const before = document.operations.global.length;
            apply(list, me);
            const rejected = document.operations.global
              .slice(before)
              .filter((o) => o.error)
              .map((o) => new Error(o.error));
            if (rejected.length) onErrors?.(rejected);
            onSuccess?.(document, { rejected });
          }}
        />
      </AttachmentServiceProvider>
    );
  }
  renderInRouter(<Host />, "/acme/issue/IY-42/plans/1");
  return {
    plan: () => document,
    dispatched,
    remote: (action, address) => apply([action], address),
  };
}
