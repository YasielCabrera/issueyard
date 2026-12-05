/** Effective watchers (11 "Watchers and auto-watch"): one pure function for Connect, the notifier and MCP. */
import {
  parseMentions,
  resolveMentions,
  type MentionMember,
} from "./mentions.js";

export type WatchReason =
  | "CREATOR"
  | "ASSIGNEE"
  | "COMMENTED"
  | "MENTIONED"
  | "ADDED";

export type TicketWatchInput = {
  creator: string | null;
  assignees: string[];
  commenters: string[];
  mentioned: string[];
  watchers: { address: string; subscribed: boolean }[];
};

export type WatchAccess = {
  /** `MemberProfile.autoWatch` per address; absent or null means the workspace default. */
  memberAutoWatch: Record<string, boolean | null | undefined>;
  workspaceAutoWatch: boolean;
  isEligible(address: string): boolean;
};

const lower = (address: string) => address.toLowerCase();

export function effectiveWatchers(
  ticket: TicketWatchInput,
  access: WatchAccess,
): { address: string; reason: WatchReason }[] {
  const auto = new Map(
    Object.entries(access.memberAutoWatch).map(([a, v]) => [lower(a), v]),
  );
  const result = new Map<string, WatchReason>();
  const candidates: [string, WatchReason][] = [
    ...(ticket.creator
      ? [[ticket.creator, "CREATOR"] as [string, WatchReason]]
      : []),
    ...ticket.assignees.map((a): [string, WatchReason] => [a, "ASSIGNEE"]),
    ...ticket.commenters.map((a): [string, WatchReason] => [a, "COMMENTED"]),
    ...ticket.mentioned.map((a): [string, WatchReason] => [a, "MENTIONED"]),
  ];
  for (const [address, reason] of candidates) {
    const key = lower(address);
    if (result.has(key)) continue;
    if (auto.get(key) ?? access.workspaceAutoWatch) result.set(key, reason);
  }
  for (const entry of ticket.watchers) {
    const key = lower(entry.address);
    if (!entry.subscribed) result.delete(key);
    else if (!result.has(key)) result.set(key, "ADDED");
  }
  return [...result]
    .filter(([address]) => access.isEligible(address))
    .map(([address, reason]) => ({ address, reason }));
}

type ActorLike = { address?: string | null; appKey?: string | null } | null;

export type TicketLike = {
  description: string;
  createdBy?: ActorLike;
  assignees: { address?: string | null }[];
  comments: {
    author: ActorLike;
    body: string;
    deletedAt?: string | null;
    redactedAt?: string | null;
  }[];
  watchers: { address: string; subscribed: boolean }[];
};

/** An agent's key and the human it acts for (`WorkspaceState.agents`). */
export type AgentKey = { appKey: string; onBehalfOf: string };

/** The person an actor stands for: the human behind an agent key, else the signer's address. */
export function humanOf(
  actor: ActorLike | undefined,
  agents: readonly AgentKey[],
): string | null {
  if (!actor) return null;
  const agent = actor.appKey
    ? agents.find((a) => a.appKey === actor.appKey)
    : undefined;
  const address = agent?.onBehalfOf ?? actor.address ?? null;
  return address ? lower(address) : null;
}

/** The watch inputs of a ticket's state: the agent's human stands in for the agent (rule 1). */
export function watchInputOf(
  ticket: TicketLike,
  context: { members: MentionMember[]; agents: readonly AgentKey[] },
): TicketWatchInput {
  const live = ticket.comments.filter((c) => !c.deletedAt && !c.redactedAt);
  const texts = [ticket.description, ...live.map((c) => c.body)];
  const mentioned = new Set<string>();
  for (const text of texts)
    for (const address of resolveMentions(parseMentions(text), context.members))
      mentioned.add(address);
  const people = (actors: ActorLike[]) => [
    ...new Set(
      actors.flatMap((a) => {
        const human = humanOf(a, context.agents);
        return human ? [human] : [];
      }),
    ),
  ];
  return {
    creator: humanOf(ticket.createdBy, context.agents),
    assignees: people(ticket.assignees.map((a) => ({ address: a.address }))),
    commenters: people(live.map((c) => c.author)),
    mentioned: [...mentioned],
    watchers: ticket.watchers.map((w) => ({
      address: lower(w.address),
      subscribed: w.subscribed,
    })),
  };
}
