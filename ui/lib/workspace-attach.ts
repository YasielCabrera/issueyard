// Attaches started from the switcher, keyed by drive id. The `$workspace`
// loader treats a pending entry as still arriving: `arrivals` can settle,
// and `resolveDriveRoute` then gives up after 15s, before this drive's
// document is queryable. A `ready` entry stays until the drive is listed,
// so a second loader call in the same turn still resolves to that drive.
import {
  resolveDriveRoute,
  type DriveArrivals,
  type PHStore,
} from "@powerhousedao/reactor-browser";
import { driveCandidates, drivePath } from "./organization-route.js";
import { notFound } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

type AttachDrive = (origin: string, driveId: string) => Promise<void>;

export type WorkspaceAttach = {
  driveId: string;
  slug: string;
  ownerUrl: string;
  name: string;
  status: "pending" | "ready" | "error";
};

type Entry = WorkspaceAttach & { run: AttachDrive; token: number };

const byDrive = new Map<string, Entry>();
const listeners = new Set<() => void>();
let token = 0;

function emit() {
  for (const listener of [...listeners]) listener();
}

export function subscribeWorkspaceAttaches(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function workspaceAttachForSlug(
  slug: string,
): WorkspaceAttach | undefined {
  if (slug.startsWith("~")) return byDrive.get(slug.slice(1));
  const choices = [...byDrive.values()].filter((e) => e.slug === slug);
  return choices.length === 1 ? choices[0] : undefined;
}

/** Starts `run` and records it until the drive is listed or the attach fails. */
export function beginWorkspaceAttach(
  input: { driveId: string; slug: string; ownerUrl: string; name: string },
  run: AttachDrive,
) {
  const current = byDrive.get(input.driveId);
  if (current?.status === "pending" || current?.status === "ready") return;
  const mine = ++token;
  const entry: Entry = { ...input, status: "pending", run, token: mine };
  byDrive.set(input.driveId, entry);
  emit();
  void run(input.ownerUrl, input.driveId).then(
    () => {
      const held = byDrive.get(input.driveId);
      if (held?.token !== mine) return;
      byDrive.set(input.driveId, { ...held, status: "ready" });
      emit();
    },
    () => {
      const held = byDrive.get(input.driveId);
      if (held?.token !== mine) return;
      byDrive.set(input.driveId, { ...held, status: "error" });
      emit();
    },
  );
}

/** Runs the failed attach again. */
export function retryWorkspaceAttach(driveId: string) {
  const current = byDrive.get(driveId);
  if (current?.status !== "error") return;
  beginWorkspaceAttach(current, current.run);
}

export function resetWorkspaceAttaches() {
  byDrive.clear();
  emit();
}

export function useWorkspaceAttach(slug: string) {
  return useSyncExternalStore(
    subscribeWorkspaceAttaches,
    () => workspaceAttachForSlug(slug),
    () => undefined,
  );
}

export type WorkspaceRouteData =
  | { driveId: string }
  | { ambiguous: true }
  | { attaching: true }
  | { failed: true; name: string };

/**
 * The `$workspace` loader. An attach still in flight resolves as
 * `{ attaching: true }` without asking `resolveDriveRoute`, which would
 * 404 once arrivals settle. A finished attach resolves to its drive id
 * even when that drive is not listed yet.
 */
export async function loadWorkspaceRoute(options: {
  slug: string;
  store: PHStore;
  arrivals?: DriveArrivals;
  signal: AbortSignal;
}): Promise<WorkspaceRouteData> {
  const candidates = () =>
    driveCandidates(options.slug, options.store.drives ?? []);
  const initial = candidates();
  const attach = workspaceAttachForSlug(options.slug);
  if (
    initial.length > 1 ||
    (attach && initial.length && initial[0] !== attach.driveId)
  )
    return { ambiguous: true };
  if (attach?.status === "pending") return { attaching: true };
  if (attach?.status === "error") return { failed: true, name: attach.name };
  if (attach?.status === "ready") {
    if (
      driveCandidates(drivePath(attach.driveId), options.store.drives ?? [])
        .length
    ) {
      byDrive.delete(attach.driveId);
      emit();
    }
    return { driveId: attach.driveId };
  }
  if (initial.length === 1) return { driveId: initial[0] };
  const result = await resolveDriveRoute({
    store: options.store,
    arrivals: options.arrivals,
    driveSlug: options.slug.startsWith("~")
      ? options.slug.slice(1)
      : options.slug,
    signal: options.signal,
  });
  const arrived = candidates();
  if (arrived.length > 1) return { ambiguous: true };
  if (arrived.length === 1) return { driveId: arrived[0] };
  if (
    result.kind === "drive" &&
    (!options.slug.startsWith("~") ||
      drivePath(result.driveId) === options.slug)
  )
    return { driveId: result.driveId };
  const late = workspaceAttachForSlug(options.slug);
  if (late?.status === "pending") return { attaching: true };
  if (late?.status === "error") return { failed: true, name: late.name };
  if (late?.status === "ready") return { driveId: late.driveId };
  throw notFound();
}
