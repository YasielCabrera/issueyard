// The tickets this device opened lately, per workspace, in IndexedDB. A
// browser-only Connect offline lists them in place of the lists it can't
// load; they open from the local reactor (06 "Empty and loading states").
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { readLocal, writeLocal } from "./local-store.js";
import { useOptionalWorkspace } from "./workspace-context.js";
import { findTicket, ticketKey } from "./workspace.js";

export type RecentTicket = { id: string; key: string; title: string };

export const MAX_RECENT = 10;

const storageKey = (workspaceId: string) => `recent-tickets:${workspaceId}`;
const listeners = new Set<() => void>();

export const readRecentTickets = async (workspaceId: string) =>
  (await readLocal<RecentTicket[]>(storageKey(workspaceId))) ?? [];

/** Puts `ticket` first, once, and keeps the newest `MAX_RECENT`. */
export async function recordRecentTicket(
  workspaceId: string,
  ticket: RecentTicket,
) {
  const held = await readRecentTickets(workspaceId);
  await writeLocal(
    storageKey(workspaceId),
    [ticket, ...held.filter((t) => t.id !== ticket.id)].slice(0, MAX_RECENT),
  );
  for (const listener of listeners) listener();
}

/** The workspace's recent tickets, newest first; updated as tickets open. */
export function useRecentTickets(workspaceId: string | undefined) {
  const [tickets, setTickets] = useState<RecentTicket[]>([]);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    const load = () =>
      void readRecentTickets(workspaceId).then(
        (held) => live && setTickets(held),
      );
    load();
    listeners.add(load);
    return () => {
      live = false;
      listeners.delete(load);
    };
  }, [workspaceId]);
  return tickets;
}

const pathTicket = /\/ticket\/([^/]+)\/?$/;

const refOf = (location: { pathname: string; search: unknown }) => {
  const panel = (location.search as { ticket?: unknown }).ticket;
  if (typeof panel === "string" && panel) return panel;
  const page = pathTicket.exec(location.pathname)?.[1];
  return page ? decodeURIComponent(page) : undefined;
};

/**
 * Records the ticket the URL opens, as the side panel (`?ticket=`) or the
 * full page, once the workspace holds it. Mount it under a workspace route;
 * outside a router it records nothing.
 */
export function useRecordRecentTicket() {
  const data = useOptionalWorkspace();
  const router = useRouter({ warn: false }) as AnyRouter | undefined;
  const [ref, setRef] = useState<string | undefined>();
  useEffect(() => {
    if (!router) return;
    const read = () => setRef(refOf(router.state.location));
    read();
    return router.subscribe("onResolved", read);
  }, [router]);
  const ticket =
    data && ref ? findTicket(ref, data.tickets, data.projects) : undefined;
  const project = data?.projects.find(
    (p) => p.header.id === ticket?.state.global.projectId,
  );
  const workspaceId = data?.workspace.header.id;
  const id = ticket?.header.id;
  const key = ticket
    ? ticketKey(
        project?.state.global.key,
        ticket.state.global.number,
        ticket.header.id,
      )
    : undefined;
  const title = ticket?.state.global.title;
  useEffect(() => {
    if (workspaceId && id && key && title !== undefined)
      void recordRecentTicket(workspaceId, { id, key, title });
  }, [workspaceId, id, key, title]);
}
