// The issues this device opened lately, per workspace, in IndexedDB. A
// browser-only Connect offline lists them in place of the lists it can't
// load; they open from the local reactor (06 "Empty and loading states").
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { readLocal, writeLocal } from "./local-store.js";
import { useOptionalWorkspace } from "./workspace-context.js";
import { findIssue, issueKey } from "./workspace.js";

export type RecentIssue = { id: string; key: string; title: string };

export const MAX_RECENT = 10;

const storageKey = (workspaceId: string) => `recent-issues:${workspaceId}`;
const listeners = new Set<() => void>();

export const readRecentIssues = async (workspaceId: string) =>
  (await readLocal<RecentIssue[]>(storageKey(workspaceId))) ?? [];

/** Puts `issue` first, once, and keeps the newest `MAX_RECENT`. */
export async function recordRecentIssue(
  workspaceId: string,
  issue: RecentIssue,
) {
  const held = await readRecentIssues(workspaceId);
  await writeLocal(
    storageKey(workspaceId),
    [issue, ...held.filter((t) => t.id !== issue.id)].slice(0, MAX_RECENT),
  );
  for (const listener of listeners) listener();
}

/** The workspace's recent issues, newest first; updated as issues open. */
export function useRecentIssues(workspaceId: string | undefined) {
  const [issues, setIssues] = useState<RecentIssue[]>([]);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    const load = () =>
      void readRecentIssues(workspaceId).then(
        (held) => live && setIssues(held),
      );
    load();
    listeners.add(load);
    return () => {
      live = false;
      listeners.delete(load);
    };
  }, [workspaceId]);
  return issues;
}

const pathIssue = /\/issue\/([^/]+)\/?$/;

const refOf = (location: { pathname: string; search: unknown }) => {
  const panel = (location.search as { issue?: unknown }).issue;
  if (typeof panel === "string" && panel) return panel;
  const page = pathIssue.exec(location.pathname)?.[1];
  return page ? decodeURIComponent(page) : undefined;
};

/**
 * Records the issue the URL opens, as the side panel (`?issue=`) or the
 * full page, once the workspace holds it. Mount it under a workspace route;
 * outside a router it records nothing.
 */
export function useRecordRecentIssue() {
  const data = useOptionalWorkspace();
  const router = useRouter({ warn: false }) as AnyRouter | undefined;
  const [ref, setRef] = useState<string | undefined>();
  useEffect(() => {
    if (!router) return;
    const read = () => setRef(refOf(router.state.location));
    read();
    return router.subscribe("onResolved", read);
  }, [router]);
  const issue =
    data && ref ? findIssue(ref, data.issues, data.projects) : undefined;
  const project = data?.projects.find(
    (p) => p.header.id === issue?.state.global.projectId,
  );
  const workspaceId = data?.workspace.header.id;
  const id = issue?.header.id;
  const key = issue
    ? issueKey(
        project?.state.global.key,
        issue.state.global.number,
        issue.header.id,
      )
    : undefined;
  const title = issue?.state.global.title;
  useEffect(() => {
    if (workspaceId && id && key && title !== undefined)
      void recordRecentIssue(workspaceId, { id, key, title });
  }, [workspaceId, id, key, title]);
}
