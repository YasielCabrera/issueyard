/**
 * Pairing (10 "Pairing", 14 §5): a member opens a pairing in Connect, the
 * bridge claims it with the code and its `did:key`, the member approves it
 * through `approveAgent` after matching the fingerprint and picking the
 * workspaces it may work in, and the bridge polls for the result. Started
 * from the terminal instead, the bridge opens the pairing with its key
 * (`started`, no member yet) and the member claims it with the code.
 */
import type { Kysely } from "kysely";
import {
  fingerprintOf,
  pairingCode,
} from "../../packages/agent-client/src/pairing.js";
import { randomHex } from "./random.js";
import type { DB } from "./schema.js";
import type { TailnetCaller } from "./tailnet.js";

const HOUR_MS = 60 * 60 * 1000;
export const PAIRING_TTL_MS = 10 * 60 * 1000;
const PAIRINGS_PER_HOUR = 20;
export const WRONG_CODES_PER_HOUR = 20;
export const STARTS_PER_HOUR = 20;
export const FINGERPRINT_TRIES = 5;
const LABEL_MAX = 80;

/** What Connect sees while its dialog is open. */
export type MemberView = {
  status: "waiting" | "requested" | "approved" | "rejected" | "expired";
  fingerprint?: string;
  /** The agent's key, which the member delegates to in Renown before approving. */
  did?: string;
  client?: string;
  clientVersion?: string;
};

/** A workspace an agent may work in, as the bridge stores it. */
export type BridgeWorkspace = {
  id: string;
  name: string;
  slug: string;
  access: "read-only" | "issues";
  projects: { key: string; name: string }[];
};

/** What the bridge sees before approval, and the agent after it. */
export type BridgeView =
  | { status: "pending" | "rejected" | "expired" }
  | {
      status: "approved";
      agentId: string;
      address: string;
      workspaces: BridgeWorkspace[];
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
  return new Date(row.expires_at).getTime() <= now.getTime();
}

export type NewPairing = {
  member: string;
  label?: unknown;
  /** Renewal: the agent whose key gets a new delegation. */
  renew?: { agentId: string; appKey: string; label: string };
};

async function pairingsInLastHour(
  db: Kysely<DB>,
  member: string,
  now: Date,
): Promise<number> {
  const recent = await db
    .selectFrom("agent_pairings")
    .select(db.fn.countAll<number>().as("count"))
    .where("member_address", "=", member)
    .where("created_at", ">", new Date(now.getTime() - HOUR_MS))
    .executeTakeFirstOrThrow();
  return Number(recent.count);
}

/** `POST …/agents/pairings`: at most 20 per member per hour, with the pairings it claimed. */
export async function createPairing(
  db: Kysely<DB>,
  input: NewPairing,
  now: Date,
): Promise<{ pairingId: string; code: string; expiresAt: string }> {
  if ((await pairingsInLastHour(db, input.member, now)) >= PAIRINGS_PER_HOUR)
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
  const id = randomHex();
  const code = pairingCode();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  await db
    .insertInto("agent_pairings")
    .values({
      id,
      member_address: input.member,
      label: label.trim(),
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

/** Events per key (a source address, a member) in the last hour, up to a limit (14 §5). */
export class PerHour {
  readonly #seen = new Map<string, number[]>();
  readonly #limit: number;

  constructor(limit: number) {
    this.#limit = limit;
  }

  /** Whether `key` is already at the limit. */
  blocked(key: string, now: number): boolean {
    const recent = (this.#seen.get(key) ?? []).filter(
      (at) => now - at < HOUR_MS,
    );
    this.#seen.set(key, recent);
    return recent.length >= this.#limit;
  }

  record(key: string, now: number): void {
    this.#seen.set(key, [...(this.#seen.get(key) ?? []), now]);
  }

  clear(): void {
    this.#seen.clear();
  }
}

const DID_KEY = /^did:key:z[1-9A-HJ-NP-Za-km-z]{20,200}$/;

/** The key and client a bridge sends, or undefined without a valid `did:key`. */
function agentOf(body: Record<string, unknown>) {
  const did = typeof body.did === "string" ? body.did : "";
  if (!DID_KEY.test(did)) return undefined;
  return {
    did,
    fingerprint: fingerprintOf(did),
    client: typeof body.client === "string" ? body.client.slice(0, 80) : null,
    client_version:
      typeof body.clientVersion === "string"
        ? body.clientVersion.slice(0, 40)
        : null,
  };
}

/**
 * `POST …/agents/pair/start`: the bridge opens a pairing with its key, which
 * a member claims with the code. At most 20 per source address per hour. A
 * pairing from one of the install owner's Tailscale devices keeps the
 * device as its `source`, and the desktop app lists it for the owner, so
 * nobody types the code (`approval: "device"`).
 */
export async function startPairing(
  db: Kysely<DB>,
  starts: PerHour,
  input: {
    ip: string;
    body: unknown;
    connectUrl: string | null;
    source?: TailnetCaller | null;
  },
  now: Date,
): Promise<
  | {
      status: 201;
      body: {
        pairingId: string;
        code: string;
        expiresAt: string;
        connectUrl: string | null;
        approval: "device" | "code";
      };
    }
  | { status: 400 | 429; body: { error: string } }
> {
  if (starts.blocked(input.ip, now.getTime()))
    return {
      status: 429,
      body: {
        error: `This machine started ${STARTS_PER_HOUR} pairings in the last hour. Try again in an hour.`,
      },
    };
  const body = (input.body ?? {}) as Record<string, unknown>;
  const agent = agentOf(body);
  if (!agent)
    return { status: 400, body: { error: "Send the agent's did:key." } };
  starts.record(input.ip, now.getTime());
  const label =
    (typeof body.label === "string"
      ? body.label.trim().slice(0, LABEL_MAX)
      : "") || `${agent.client ?? "issueyard-mcp"} agent`.slice(0, LABEL_MAX);
  const id = randomHex();
  const code = pairingCode();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  await db
    .insertInto("agent_pairings")
    .values({
      id,
      // No member until one claims it with the code.
      member_address: null,
      label,
      code,
      expires_at: expiresAt,
      status: "started",
      ...agent,
      agent_id: null,
      failed_fingerprints: 0,
      created_at: now,
      tailnet_device: input.source ? JSON.stringify(input.source) : null,
    })
    .execute();
  return {
    status: 201,
    body: {
      pairingId: id,
      code,
      expiresAt: expiresAt.toISOString(),
      connectUrl: input.connectUrl,
      approval: input.source ? "device" : "code",
    },
  };
}

/** A started pairing from one of the owner's Tailscale devices, as the desktop prompt shows it. */
export type IncomingPairing = {
  pairingId: string;
  code: string;
  label: string;
  fingerprint: string;
  client: string | null;
  device: { name: string; os: string; dnsName: string };
  expiresAt: string;
};

/** `GET …/agents/incoming-pairings`: unclaimed device pairings, newest first, at most 5. */
export async function incomingPairings(
  db: Kysely<DB>,
  now: Date,
): Promise<IncomingPairing[]> {
  const rows = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("status", "=", "started")
    .where("member_address", "is", null)
    .where("tailnet_device", "is not", null)
    .where("expires_at", ">", now)
    .orderBy("created_at", "desc")
    .limit(5)
    .execute();
  return rows.flatMap((row) => {
    const source = (
      typeof row.tailnet_device === "string"
        ? JSON.parse(row.tailnet_device)
        : row.tailnet_device
    ) as Partial<TailnetCaller> | null;
    if (!source?.device || !row.fingerprint) return [];
    return [
      {
        pairingId: row.id,
        code: row.code,
        label: row.label,
        fingerprint: row.fingerprint,
        client: row.client,
        device: {
          name: source.device,
          os: source.os ?? "",
          dnsName: source.dnsName ?? "",
        },
        expiresAt: new Date(row.expires_at).toISOString(),
      },
    ];
  });
}

/**
 * `POST …/agents/pairings/claim`: a member takes a pairing the bridge
 * started, which then waits for their approval as one they opened would.
 * Wrong codes are counted per member, 20 per hour; the 21st is refused
 * before the code is looked at.
 */
export async function claimStarted(
  db: Kysely<DB>,
  wrongClaims: PerHour,
  input: { member: string; body: unknown },
  now: Date,
): Promise<
  | { status: 200; body: { pairingId: string; expiresAt: string } }
  | { status: 400 | 404 | 429; body: { error: string; code?: string } }
> {
  if (wrongClaims.blocked(input.member, now.getTime()))
    return {
      status: 429,
      body: {
        error: "Too many wrong codes. Try again in an hour.",
        code: "RATE_LIMITED",
      },
    };
  const body = (input.body ?? {}) as Record<string, unknown>;
  const label = body.label;
  if (typeof label !== "string" || !label.trim() || label.length > LABEL_MAX)
    return {
      status: 400,
      body: {
        error: "Enter a label of 1 to 80 characters.",
        code: "INVALID_INPUT",
      },
    };
  if ((await pairingsInLastHour(db, input.member, now)) >= PAIRINGS_PER_HOUR)
    return {
      status: 429,
      body: {
        error:
          "You opened 20 pairings in the last hour. Wait before you open another.",
        code: "RATE_LIMITED",
      },
    };
  const code =
    typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const claimed = await db
    .updateTable("agent_pairings")
    .set({
      member_address: input.member,
      label: label.trim(),
      status: "requested",
    })
    .where("code", "=", code)
    .where("status", "=", "started")
    .where("member_address", "is", null)
    .where("expires_at", ">", now)
    .returning(["id", "expires_at"])
    .executeTakeFirst();
  if (!claimed) {
    wrongClaims.record(input.member, now.getTime());
    return {
      status: 404,
      body: {
        error: "This code doesn't name a pairing. Check it and try again.",
      },
    };
  }
  return {
    status: 200,
    body: {
      pairingId: claimed.id,
      expiresAt: new Date(claimed.expires_at).toISOString(),
    },
  };
}

/**
 * `POST …/agents/pair`: the bridge spends the code. A wrong code answers
 * nothing about any pairing; the 21st from one address in an hour is
 * refused before the code is even looked at.
 */
export async function claimCode(
  db: Kysely<DB>,
  wrongCodes: PerHour,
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
  const agent = agentOf(body);
  if (!agent)
    return { status: 400, body: { error: "Send the agent's did:key." } };
  const claimed = await db
    .updateTable("agent_pairings")
    .set({ status: "requested", ...agent })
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
      body: {
        error: "This code doesn't name a pairing. Check it and try again.",
      },
    };
  }
  return { status: 200, body: { pairingId: claimed.id } };
}

/** `GET …/agents/pair/<id>`: nothing about any workspace before approval. */
export async function bridgeView(
  db: Kysely<DB>,
  pairingId: string,
  now: Date,
  approved: (row: {
    agent_id: string;
    did: string;
    member_address: string;
  }) => Promise<Extract<BridgeView, { status: "approved" }>>,
): Promise<BridgeView> {
  const row = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("id", "=", pairingId)
    .executeTakeFirst();
  if (!row) return { status: "expired" };
  if (
    row.status === "approved" &&
    row.agent_id &&
    row.did &&
    row.member_address
  )
    return approved({
      agent_id: row.agent_id,
      did: row.did,
      member_address: row.member_address,
    });
  if (row.status === "rejected" || row.status === "locked")
    return { status: "rejected" };
  if (expired(row, now)) return { status: "expired" };
  return { status: "pending" };
}

/** The pairing `approveAgent` may register, after the fingerprint check. */
export type ApprovablePairing = {
  id: string;
  member: string;
  did: string;
  label: string;
  client: string | null;
  /** Set on a renewal: the agent whose key this pairing names. */
  agentId: string | null;
};

/**
 * `approveAgent`'s checks on the pairing (18 "Administrative mutations"):
 * the caller made it, it was requested, and the fingerprint matches. Five
 * wrong fingerprints lock it.
 */
export async function checkApproval(
  db: Kysely<DB>,
  input: { pairingId: string; fingerprint: string; caller: string },
  now: Date,
): Promise<ApprovablePairing> {
  const row = await db
    .selectFrom("agent_pairings")
    .selectAll()
    .where("id", "=", input.pairingId)
    .executeTakeFirst();
  if (!row || row.member_address !== input.caller)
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
    member: row.member_address,
    did: row.did,
    label: row.label,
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
