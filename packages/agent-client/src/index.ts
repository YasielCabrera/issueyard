export {
  agentCrypto,
  AgentClient,
  CLIENT_NAME,
  refreshWorkspaces,
  toolError,
  WORKSPACE_HEADER,
  type CallContext,
  type CallOrigin,
  type ClientSettings,
  type ToolResult,
} from "./client.js";
export {
  apiBase,
  claimPairing,
  fingerprintOf,
  pollPairing,
  startPairing,
  updateRequired,
  type PairPoll,
} from "./pairing.js";
export { outputErrors, tools } from "./schema.js";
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
export { CLIENT_VERSION, CLIENT_VERSION_HEADER } from "./version.js";
