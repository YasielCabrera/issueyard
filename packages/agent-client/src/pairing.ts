/**
 * Pairing (10 "Pairing"): the code and fingerprint rules shared by the
 * Switchboard and the bridge, and the bridge's two calls that need no
 * bearer token.
 */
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
 * The package's API root on a server URL, which must be `https` or
 * `127.0.0.1` (14 §5). A bare origin uses `/api/ticket-landia`; a URL that
 * already names `/api/<package>` keeps it.
 */
export function apiBase(serverUrl: string): string {
  const url = new URL(serverUrl);
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1")
    throw new Error(
      `${serverUrl} is neither https nor 127.0.0.1. Pair only with a server you reach that way.`,
    );
  const path = url.pathname.replace(/\/$/, "");
  return `${url.origin}${path.startsWith("/api/") ? path : "/api/ticket-landia"}`;
}

export type PairPoll =
  | { status: "pending" | "rejected" | "expired" }
  | {
      status: "approved";
      agentId: string;
      access: "read-only" | "tickets";
      address: string;
      workspace: { id: string; name: string; slug: string };
      projects: { key: string; name: string }[];
    };

/** `POST …/agents/pair`: spends the code. */
export async function claimPairing(
  serverUrl: string,
  input: { code: string; did: string; client: string; clientVersion: string },
): Promise<{ pairingId: string } | { error: string; status: number }> {
  const response = await fetch(`${apiBase(serverUrl)}/agents/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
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

/** `GET …/agents/pair/<id>`. */
export async function pollPairing(
  serverUrl: string,
  pairingId: string,
): Promise<PairPoll> {
  const response = await fetch(
    `${apiBase(serverUrl)}/agents/pair/${encodeURIComponent(pairingId)}`,
  );
  if (!response.ok) return { status: "expired" };
  return (await response.json()) as PairPoll;
}
