/**
 * The revoked agent keys this process refuses (10 "Expiry and revocation").
 * Renown still holds a revoked agent's delegation, so the Switchboard's own
 * token check admits its bearer again after `invalidateCredential`; the
 * `agent-revocation` host plugin refuses it from this set. The set lives on
 * `globalThis` because the plugin and the package load separate module
 * instances in one process.
 */
const KEY = Symbol.for("ticket-landia.revoked-agent-keys");

export function revokedAgentKeys(): Set<string> {
  const holder = globalThis as { [KEY]?: Set<string> };
  holder[KEY] ??= new Set<string>();
  return holder[KEY];
}
