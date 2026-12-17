import { errorCodeOf } from "../../../lib/errors.js";
import type { RenownWatch } from "../../../lib/host-key.js";
import type { AgentGrant, AgentsApi, KeyDays } from "./api.js";

/**
 * Approves a pairing, and opens Renown only for what the Switchboard says is
 * missing: the approval of its own key, the agent's delegation, or both. A
 * delegation Renown already holds, as after an attempt that failed past it,
 * needs no second one.
 */
export async function approveAgent(
  api: AgentsApi,
  input: {
    pairingId: string;
    did: string;
    days: KeyDays;
    fingerprint: string;
    /** None for a renewal. */
    grants?: AgentGrant[];
  },
  watch?: RenownWatch,
): Promise<void> {
  const { did, days, ...approval } = input;
  const asked = new Set<string>();
  for (;;) {
    watch?.signal?.throwIfAborted();
    try {
      await api.approve(approval);
      return;
    } catch (error) {
      const code = errorCodeOf(error as Error);
      if (asked.has(code)) throw error;
      asked.add(code);
      if (code === "SERVER_SIGNED_OUT") await api.approveServer(watch);
      else if (code === "DELEGATION_MISSING")
        await api.delegate(did, days, watch);
      else throw error;
    }
  }
}
