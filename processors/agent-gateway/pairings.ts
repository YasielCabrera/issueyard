/**
 * Pairing (10 "Pairing", 14 §5): a member opens a pairing in Connect, the
 * bridge claims it with the code and its `did:key`, the member approves it
 * through `approveAgent` after matching the fingerprint, and the bridge
 * polls for the result.
 */
import { randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import {
  fingerprintOf,
  pairingCode,
} from "../../packages/agent-client/src/pairing.js";
import type { DB } from "./schema.js";

const HOUR_MS = 60 * 60 * 1000;
export const PAIRING_TTL_MS = 10 * 60 * 1000;
const PAIRINGS_PER_HOUR = 20;
const WRONG_CODES_PER_HOUR = 20;
export const FINGERPRINT_TRIES = 5;
const LABEL_MAX = 80;

type Access = "READ_ONLY" | "TICKETS";

/** What Connect sees while its dialog is open. */
export type MemberView = {
  status: "waiting" | "requested" | "approved" | "rejected" | "expired";
  fingerprint?: string;
  /** The agent's key, which the member delegates to in Renown before approving. */
  did?: string;
  client?: string;
  clientVersion?: string;
};

/** What the bridge sees before approval, and the agent after it. */
export type BridgeView =
  | { status: "pending" | "rejected" | "expired" }
  | {
      status: "approved";
      agentId: string;
      access: "read-only" | "tickets";
      address: string;
      workspace: { id: string; name: string; slug: string };
      projects: { key: string; name: string }[];
    };

type PairingCode =
  | "PAIRING_NOT_FOUND"
  | "PAIRING_EXPIRED"
  | "FINGERPRINT_MISMATCH"
  | "RATE_LIMITED"
  | "INVALID_INPUT";

export class PairingError extends Error {
  readonly code: PairingCode;
  constructor(code: PairingCode, message: string) {
    super(message);
    this.code = code;
  }
}

function expired(row: { expires_at: Date | string }, now: Date): boolean {
  return new Date(row.expires_at as never).getTime() <= now.getTime();
}

function accessOf(value: unknown): Access | undefined {
  if (value === "read-only" || value === "READ_ONLY") return "READ_ONLY";
  if (value === "tickets" || value === "TICKETS") return "TICKETS";
  return undefined;
}

export type NewPairing = {
  workspaceId: string;
  member: string;
  label?: unknown;
  access?: unknown;
  mayPostToGitHub?: unknown;
  defaultProjectId?: unknown;
  /** Renewal: the agent whose key gets a new delegation. */
  renew?: {
    agentId: string;
    appKey: string;
    label: string;
    access: Access;
    mayPostToGitHub: boolean;
    defaultProjectId: string | null;
  };
};

/** `POST …/agents/pairings`: at most 20 per member per hour. */
export async function createPairing(
  db: Kysely<DB>,
  input: NewPairing,
  now: Date,
): Promise<{ pairingId: string; code: string; expiresAt: string }> {
  const recent = await db
    .selectFrom("agent_pairings")
    .select(db.fn.countAll<number>().as("count"))
    .where("member_address", "=", input.member)
    .where("created_at", ">", new Date(now.getTime() - HOUR_MS))
    .executeTakeFirstOrThrow();
  if (Number(recent.count) >= PAIRINGS_PER_HOUR)
    throw new PairingError(
      "RATE_LIMITED",
      "You opened 20 pairings in the last hour. Wait before you open another.",
    );
  const renew = input.renew;
  const label = renew?.label ?? input.label;
  if (typeof label !== "string" || !label.trim() || label.length > LABEL_MAX)
    throw new PairingError(
      "INVALID_INPUT",
      "Enter a label of 1 to 80 characters.",
    );
  const access = renew?.access ?? accessOf(input.access ?? "tickets");
  if (!access)
    throw new PairingError("INVALID_INPUT", "Pick read-only or tickets.");
  const defaultProjectId =
    renew?.defaultProjectId ??
    (typeof input.defaultProjectId === "string" && input.defaultProjectId
      ? input.defaultProjectId
      : null);
  const id = randomBytes(16).toString("hex");
  const code = pairingCode();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  await db
    .insertInto("agent_pairings")
    .values({
      id,
      workspace_id: input.workspaceId,
      member_address: input.member,
      label: label.trim(),
      access,
      may_post_to_github: renew?.mayPostToGitHub ?? input.mayPostToGitHub === true,
      default_project_id: defaultProjectId,
      code,
      expires_at: expiresAt,
      // A renewal names its key already, so it waits for approval only.
      status: renew ? "requested" : "waiting",
      did: renew?.appKey ?? null,
      fingerprint: renew ? fingerprintOf(renew.appKey) : null,
      client: null,
      client_version: null,
      agent_id: renew?.agentId ?? null,
      failed_fingerprints: 0,
      created_at: now,
    })
    .execute();
  return { pairingId: id, code, expiresAt: expiresAt.toISOString() };
}

/** `GET …/agents/pairings/<id>`: only the member who made it reads it. */
export async function memberView(
  db: Kysely<DB>,
  pairingId: string,
  member: string,
  now: Date,
): Promise<MemberView | undefined> {
  const row = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("id", "=", pairingId)
    .executeTakeFirst();
  if (!row || row.member_address !== member) return undefined;
  const status: MemberView["status"] =
    row.status === "approved"
      ? "approved"
      : row.status === "rejected" || row.status === "locked"
        ? "rejected"
        : expired(row, now)
          ? "expired"
          : row.status === "requested"
            ? "requested"
            : "waiting";
  return {
    status,
    ...(row.fingerprint ? { fingerprint: row.fingerprint } : {}),
    ...(row.did ? { did: row.did } : {}),
    ...(row.client ? { client: row.client } : {}),
    ...(row.client_version ? { clientVersion: row.client_version } : {}),
  };
}

/** `POST …/agents/pairings/<id>/reject`. */
export async function rejectPairing(
  db: Kysely<DB>,
  pairingId: string,
  member: string,
): Promise<boolean> {
  const result = await db
    .updateTable("agent_pairings")
    .set({ status: "rejected" })
    .where("id", "=", pairingId)
    .where("member_address", "=", member)
    .where("status", "in", ["waiting", "requested"])
    .returning("id")
    .executeTakeFirst();
  return result !== undefined;
}

/** Wrong codes per source address in the last hour (14 §5). */
export class WrongCodes {
  readonly #seen = new Map<string, number[]>();

  /** Whether `ip` is already over the limit. */
  blocked(ip: string, now: number): boolean {
    const recent = (this.#seen.get(ip) ?? []).filter(
      (at) => now - at < HOUR_MS,
    );
    this.#seen.set(ip, recent);
    return recent.length >= WRONG_CODES_PER_HOUR;
  }

  record(ip: string, now: number): void {
    this.#seen.set(ip, [...(this.#seen.get(ip) ?? []), now]);
  }

  clear(): void {
    this.#seen.clear();
  }
}

const DID_KEY = /^did:key:z[1-9A-HJ-NP-Za-km-z]{20,200}$/;

/**
 * `POST …/agents/pair`: the bridge spends the code. A wrong code answers
 * nothing about any pairing; the 21st from one address in an hour is
 * refused before the code is even looked at.
 */
export async function claimCode(
  db: Kysely<DB>,
  wrongCodes: WrongCodes,
  input: { ip: string; body: unknown },
  now: Date,
): Promise<
  | { status: 200; body: { pairingId: string } }
  | { status: 400 | 404 | 429; body: { error: string } }
> {
  if (wrongCodes.blocked(input.ip, now.getTime()))
    return {
      status: 429,
      body: { error: "Too many wrong codes. Try again in an hour." },
    };
  const body = (input.body ?? {}) as Record<string, unknown>;
  const code =
    typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const did = typeof body.did === "string" ? body.did : "";
  if (!DID_KEY.test(did))
    return { status: 400, body: { error: "Send the agent's did:key." } };
  const claimed = await db
    .updateTable("agent_pairings")
    .set({
      status: "requested",
      did,
      fingerprint: fingerprintOf(did),
      client:
        typeof body.client === "string" ? body.client.slice(0, 80) : null,
      client_version:
        typeof body.clientVersion === "string"
          ? body.clientVersion.slice(0, 40)
          : null,
    })
    .where("code", "=", code)
    .where("status", "=", "waiting")
    .where("did", "is", null)
    .where("expires_at", ">", now)
    .returning("id")
    .executeTakeFirst();
  if (!claimed) {
    wrongCodes.record(input.ip, now.getTime());
    return {
      status: 404,
      body: { error: "This code doesn't name a pairing. Check it and try again." },
    };
  }
  return { status: 200, body: { pairingId: claimed.id } };
}

/** `GET …/agents/pair/<id>`: nothing about the workspace before approval. */
export async function bridgeView(
  db: Kysely<DB>,
  pairingId: string,
  now: Date,
  approved: (row: {
    workspace_id: string;
    agent_id: string | null;
    access: string;
    member_address: string;
  }) => Promise<Extract<BridgeView, { status: "approved" }>>,
): Promise<BridgeView> {
  const row = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("id", "=", pairingId)
    .executeTakeFirst();
  if (!row) return { status: "expired" };
  if (row.status === "approved" && row.agent_id) return approved(row);
  if (row.status === "rejected" || row.status === "locked")
    return { status: "rejected" };
  if (expired(row, now)) return { status: "expired" };
  return { status: "pending" };
}

/** The pairing `approveAgent` may register, after the fingerprint check. */
export type ApprovablePairing = {
  id: string;
  workspaceId: string;
  member: string;
  did: string;
  label: string;
  access: Access;
  mayPostToGitHub: boolean;
  defaultProjectId: string | null;
  client: string | null;
  agentId: string | null;
};

/**
 * `approveAgent`'s checks on the pairing (18 "Administrative mutations"):
 * the caller made it, it was requested, and the fingerprint matches. Five
 * wrong fingerprints lock it.
 */
export async function checkApproval(
  db: Kysely<DB>,
  input: {
    workspaceId: string;
    pairingId: string;
    fingerprint: string;
    caller: string;
  },
  now: Date,
): Promise<ApprovablePairing> {
  const row = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("id", "=", input.pairingId)
    .executeTakeFirst();
  if (
    !row ||
    row.workspace_id !== input.workspaceId ||
    row.member_address !== input.caller
  )
    throw new PairingError(
      "PAIRING_NOT_FOUND",
      "This pairing doesn't exist. Start the pairing again.",
    );
  if (row.status === "locked")
    throw new PairingError(
      "FINGERPRINT_MISMATCH",
      "Five wrong fingerprints locked this pairing. Start the pairing again.",
    );
  if (row.status !== "requested" || !row.did) {
    if (expired(row, now))
      throw new PairingError(
        "PAIRING_EXPIRED",
        "This pairing code has expired. Start the pairing again.",
      );
    throw new PairingError(
      "PAIRING_NOT_FOUND",
      "No agent has claimed this pairing yet. Run the pair command first.",
    );
  }
  if (expired(row, now))
    throw new PairingError(
      "PAIRING_EXPIRED",
      "This pairing code has expired. Start the pairing again.",
    );
  if (row.fingerprint !== input.fingerprint.trim()) {
    const tries = row.failed_fingerprints + 1;
    await db
      .updateTable("agent_pairings")
      .set({
        failed_fingerprints: tries,
        ...(tries >= FINGERPRINT_TRIES ? { status: "locked" } : {}),
      })
      .where("id", "=", row.id)
      .execute();
    throw new PairingError(
      "FINGERPRINT_MISMATCH",
      "The agent's key doesn't match the fingerprint you entered.",
    );
  }
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    member: row.member_address,
    did: row.did,
    label: row.label,
    access: row.access === "READ_ONLY" ? "READ_ONLY" : "TICKETS",
    mayPostToGitHub: row.may_post_to_github,
    defaultProjectId: row.default_project_id,
    client: row.client,
    agentId: row.agent_id,
  };
}

/** Marks the pairing used, so its code and id name nothing new. */
export async function markApproved(
  db: Kysely<DB>,
  pairingId: string,
  agentId: string,
): Promise<void> {
  await db
    .updateTable("agent_pairings")
    .set({ status: "approved", agent_id: agentId })
    .where("id", "=", pairingId)
    .execute();
}
