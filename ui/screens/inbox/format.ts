// The words of an inbox item: who did it and the line it reads (11 "Event types").
import { memberLabel } from "../../../document-models/shared/handles.js";
import { inboxLine } from "../../../packages/notify/src/index.js";
import type { InboxItem } from "./api.js";
import { t } from "../../strings/index.js";

export type NameSource = {
  members: readonly {
    address: string;
    handle: string;
    displayName?: string | null;
  }[];
  projects: readonly {
    header: { id: string };
    state: { global: { statuses: readonly { id: string; name: string }[] } };
  }[];
};

const NONE: NameSource = { members: [], projects: [] };

const short = (address: string) =>
  `${address.slice(0, 6)}…${address.slice(-4)}`;

export function memberName(address: string | null, source: NameSource = NONE) {
  if (!address) return t("inbox.actor.unknown");
  const found = source.members.find(
    (member) => member.address.toLowerCase() === address.toLowerCase(),
  );
  return found ? memberLabel(found) : short(address);
}

/** The actor of an item: a member, an agent for its human, GitHub, or the system. */
export function actorName(item: InboxItem, source: NameSource = NONE) {
  const { actor } = item;
  if (actor.kind === "AGENT")
    return {
      actor: actor.label ?? t("inbox.actor.agent"),
      human: memberName(actor.address, source),
    };
  if (actor.kind === "GITHUB")
    return { actor: actor.label ? `@${actor.label}` : "GitHub", human: null };
  if (actor.kind === "BOT")
    return { actor: t("inbox.actor.system"), human: null };
  return { actor: memberName(actor.address, source), human: null };
}

export function planRef(item: InboxItem) {
  return item.planNumber != null
    ? `${item.issueKey ?? ""}/P${item.planNumber}`
    : (item.issueKey ?? "");
}

/** The inbox line of `item`, with the excerpt where its type shows one. */
export function lineOf(item: InboxItem, source: NameSource = NONE): string {
  const statuses =
    source.projects.find((p) => p.header.id === item.projectId)?.state.global
      .statuses ?? [];
  const statusName = (id: unknown) =>
    statuses.find((s) => s.id === id)?.name ??
    (typeof id === "string" ? id : "");
  const { actor, human } = actorName(item, source);
  return inboxLine(item.type.toLowerCase(), item.payload, {
    actor,
    human,
    issue: item.issueKey,
    plan: planRef(item),
    fromStatus: statusName(item.payload.fromStatusId),
    toStatus: statusName(item.payload.toStatusId),
    excerpt: item.excerpt,
  });
}

/** A string field of an item's payload, or "". */
export const field = (payload: Record<string, unknown>, key: string): string =>
  typeof payload[key] === "string" ? payload[key] : "";
