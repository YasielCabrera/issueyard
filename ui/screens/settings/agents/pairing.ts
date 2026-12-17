// How Your agents follows a pairing until the agent asks for it (10 "Pairing").
import { errorCodeOf } from "../../../lib/errors.js";
import { t } from "../../../strings/index.js";
import type { AgentsApi } from "./api.js";

const POLL_MS = 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The pairing can't go on: its code ran out, or someone rejected it. */
export class PairingEnded extends Error {
  readonly status: "expired" | "rejected";
  constructor(status: "expired" | "rejected") {
    super(
      t(
        status === "expired"
          ? "settings.agents.expired"
          : "settings.agents.rejected",
      ),
    );
    this.name = "PairingEnded";
    this.status = status;
  }
}

export type PairingRequest = { did: string; fingerprint: string };

/** Polls until an agent requested the pairing. A lost connection only pauses it. */
export async function requestOf(
  api: AgentsApi,
  pairingId: string,
  watch: {
    signal: AbortSignal;
    /** Nobody requested it yet. */
    onWaiting?: () => void;
    onOffline?: (offline: boolean) => void;
  },
): Promise<PairingRequest> {
  let waiting = false;
  for (;;) {
    watch.signal.throwIfAborted();
    try {
      const { status, did, fingerprint } = await api.pairing(pairingId);
      watch.signal.throwIfAborted();
      watch.onOffline?.(false);
      if (status === "requested" && did && fingerprint)
        return { did, fingerprint };
      if (status === "expired" || status === "rejected")
        throw new PairingEnded(status);
    } catch (error) {
      if (errorCodeOf(error as Error) !== "NETWORK") throw error;
      watch.onOffline?.(true);
    }
    if (!waiting) watch.onWaiting?.();
    waiting = true;
    await sleep(POLL_MS);
  }
}

/** One attempt to pair. Stopping it before the approval rejects its pairing. */
export class PairingRun {
  readonly #api: AgentsApi;
  readonly #abort = new AbortController();
  #pairingId: string | undefined;

  constructor(api: AgentsApi) {
    this.#api = api;
  }

  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  /** The pairing this attempt has to clean up. */
  hold(pairingId: string): void {
    this.#pairingId = pairingId;
    if (this.signal.aborted) this.#reject();
  }

  /** The member approved it, so there is nothing left to reject. */
  approved(): void {
    this.#pairingId = undefined;
  }

  stop(): void {
    this.#abort.abort();
    this.#reject();
  }

  #reject(): void {
    const pairingId = this.#pairingId;
    this.#pairingId = undefined;
    if (pairingId) void this.#api.reject(pairingId).catch(() => undefined);
  }
}
