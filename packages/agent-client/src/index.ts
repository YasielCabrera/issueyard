export {
  agentCrypto,
  AgentClient,
  attachmentPathError,
  CLIENT_NAME,
  CLIENT_VERSION,
  fingerprint,
  toolError,
  type CallContext,
  type ToolResult,
} from "./client.js";
export {
  apiBase,
  claimPairing,
  fingerprintOf,
  pairingCode,
  pollPairing,
  PAIRING_ALPHABET,
  type PairPoll,
} from "./pairing.js";
export {
  BRIDGE_ONLY,
  inputError,
  isWriteTool,
  listedTools,
  modelTools,
  outputErrors,
  toolNamed,
  tools,
  type Access,
  type ToolSpec,
} from "./schema.js";
export {
  configDir,
  loadConnection,
  pairedWorkspaces,
  saveConnection,
  type Connection,
  type StoreOptions,
} from "./store.js";
