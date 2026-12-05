export {
  agentCrypto,
  AgentClient,
  attachmentPathError,
  CLIENT_NAME,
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
  updateRequired,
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
export {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  compareVersions,
} from "./version.js";
