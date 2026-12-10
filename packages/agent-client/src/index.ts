export {
  agentCrypto,
  AgentClient,
  attachmentPathError,
  CLIENT_NAME,
  fingerprint,
  refreshWorkspaces,
  toolError,
  WORKSPACE_HEADER,
  type CallContext,
  type ClientSettings,
  type CommitTiming,
  type ToolResult,
} from "./client.js";
export {
  apiBase,
  claimPairing,
  fingerprintOf,
  pairingCode,
  pollPairing,
  startPairing,
  updateRequired,
  PAIRING_ALPHABET,
  type PairPoll,
  type StartedPairing,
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
  loadConnections,
  loadWorkspace,
  pairedWorkspaces,
  saveConnection,
  type AgentWorkspace,
  type Connection,
  type StoreOptions,
} from "./store.js";
export {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  compareVersions,
} from "./version.js";
