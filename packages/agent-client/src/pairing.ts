/**
 * Pairing (10 "Pairing"): the code and fingerprint rules shared by the
 * Switchboard and the bridge, and the bridge's calls that need no bearer
 * token.
 */
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  compareVersions,
} from "./version.js";

/** 32 symbols without 0, 1, I and O, so a code reads back cleanly (14 §5). */
export const PAIRING_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 10 characters, 50 bits: 32 divides 256, so each byte picks a symbol evenly. */
export function pairingCode(): string {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(10)),
    (byte) => PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length],
  ).join("");
}

/** The last 8 characters of the `did:key`, shown by the bridge and by Connect. */
export function fingerprintOf(did: string): string {
  return did.slice(-8);
}

/**
 * The package's API root on a server URL, which must be `https`,
 * `127.0.0.1`, or a Tailscale name under `.ts.net`, whose traffic the
 * tailnet encrypts (14 §5). A bare `100.x` address is not a tailnet name. A
 * bare origin uses `/api/issueyard`; a URL that already names
 * `/api/<package>` keeps it.
 */
export function apiBase(serverUrl: string): string {
  const url = new URL(serverUrl);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "127.0.0.1" &&
    !(url.protocol === "http:" && url.hostname.endsWith(".ts.net"))
  )
    throw new Error(
      `${serverUrl} is neither https, 127.0.0.1 nor a Tailscale name (*.ts.net). Pair only with a server you reach that way.`,
    );
  const path = url.pathname.replace(/\/$/, "");
  return `${url.origin}${path.startsWith("/api/") ? path : "/api/issueyard"}`;
}

export type PairPoll =
  | { status: "pending" | "rejected" | "expired" }
  | {
      status: "approved";
      agentId: string;
      address: string;
      workspaces: {
        id: string;
        name: string;
        slug: string;
        access: "read-only" | "issues";
        projects: { key: string; name: string }[];
      }[];
    };

/** `POST …/agents/pair`: spends the code. */
export async function claimPairing(
  serverUrl: string,
  input: { code: string; did: string; client: string; clientVersion: string },
): Promise<{ pairingId: string } | { error: string; status: number }> {
  const response = await fetch(`${apiBase(serverUrl)}/agents/pair`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => ({}))) as {
    pairingId?: string;
    error?: string;
  };
  if (response.ok && body.pairingId) return { pairingId: body.pairingId };
  return {
    status: response.status,
    error:
      response.status === 429
        ? "Too many wrong codes from this machine. Wait an hour and pair again."
        : (body.error ?? `The server answered ${response.status}.`),
  };
}

export type StartedPairing = {
  pairingId: string;
  code: string;
  expiresAt: string;
  /** The hosted app's URL, where a member claims the code; null on a desktop. */
  connectUrl: string | null;
  /** `device`: the desktop app shows the request itself, so nobody types the code. */
  approval: "device" | "code";
};

/** `POST …/agents/pair/start`: opens a pairing with this key, for a member to claim with the code. */
export async function startPairing(
  serverUrl: string,
  input: { did: string; client: string; clientVersion: string; label?: string },
): Promise<StartedPairing | { error: string; status: number }> {
  const response = await fetch(`${apiBase(serverUrl)}/agents/pair/start`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<
    StartedPairing & { error: string }
  >;
  if (response.ok && body.pairingId && body.code && body.expiresAt)
    return {
      pairingId: body.pairingId,
      code: body.code,
      expiresAt: body.expiresAt,
      connectUrl: body.connectUrl ?? null,
      approval: body.approval === "device" ? "device" : "code",
    };
  return {
    status: response.status,
    error:
      body.error ??
      (response.status === 404
        ? "This server's Issueyard is too old to start a pairing from here. Update it, or open Settings → Your agents → Authorize agent and run the command it shows."
        : `The server answered ${response.status}.`),
  };
}

/** `GET …/agents/pair/<id>`. */
export async function pollPairing(
  serverUrl: string,
  pairingId: string,
): Promise<PairPoll> {
  const response = await fetch(
    `${apiBase(serverUrl)}/agents/pair/${encodeURIComponent(pairingId)}`,
    { headers: { [CLIENT_VERSION_HEADER]: CLIENT_VERSION } },
  );
  if (!response.ok) return { status: "expired" };
  return (await response.json()) as PairPoll;
}

/** Below `minimum`; a minimum that isn't a version counts as above. */
function isBelow(version: string, minimum: string): boolean {
  try {
    return compareVersions(version, minimum) < 0;
  } catch {
    return true;
  }
}

/**
 * "Update required" (15 "Upgrades and version skew"): the line to show when
 * the server's `minimumClientVersion` is above this build's, else undefined.
 * A server that doesn't answer is not a reason to refuse here: the first
 * call reports it.
 */
export async function updateRequired(
  serverUrl: string,
): Promise<string | undefined> {
  try {
    const response = await fetch(
      `${new URL(apiBase(serverUrl)).origin}/graphql/issueyard-public`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: "{ publicServerInfo { minimumClientVersion } }",
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const body = (await response.json()) as {
      data?: { publicServerInfo?: { minimumClientVersion?: string } };
    };
    const minimum = body.data?.publicServerInfo?.minimumClientVersion;
    return minimum && isBelow(CLIENT_VERSION, minimum)
      ? `Update required: ${serverUrl} needs issueyard-mcp ${minimum} or newer and this is ${CLIENT_VERSION}. Update issueyard-mcp and run it again.`
      : undefined;
  } catch {
    return undefined;
  }
}
