/**
 * 02 "From a document to its workspace", step 1: a project names its
 * workspace, and the workspace document names its bot. Authoritative
 * processors compare that bot key with their own host key.
 */
import type { IProcessorHostModuleBase } from "@powerhousedao/shared/processors";
import type { RosterIds } from "../../document-models/shared/policy.js";
import type { BotKeys } from "./operations.js";

export type StoredDocument = {
  header: { id: string; documentType: string };
  state: { global: unknown };
};

export type DocumentReader = (
  id: string,
) => Promise<StoredDocument | undefined>;

type WorkspaceGlobal = {
  switchboard?: { appKey?: string; address?: string | null };
  formerSwitchboards?: {
    appKey: string;
    replacedAt: string;
    address?: string | null;
  }[];
  rosters?: RosterIds;
  agents?: { appKey: string }[];
};

/** What adoption needs of a workspace: its bot and its rosters; automation, its agents' keys. */
export type WorkspaceInfo = {
  bot: BotKeys;
  botAddresses: string[];
  rosters: RosterIds;
  /** Every registered agent key, revoked ones too (08 "Agents and GitHub", D29). */
  agentKeys: string[];
};

/** Bot keys change only with SET_SWITCHBOARD, so a short cache is enough. */
const KEY_TTL_MS = 2_000;

export class WorkspaceDirectory {
  private readonly workspaceOf = new Map<string, string>();
  private readonly keys = new Map<string, { keys: BotKeys; at: number }>();

  private readonly read: DocumentReader;
  private readonly now: () => number;

  constructor(read: DocumentReader, now: () => number = Date.now) {
    this.read = read;
    this.now = now;
  }

  invalidate(workspaceId?: string) {
    if (workspaceId) this.keys.delete(workspaceId);
    else this.keys.clear();
  }

  async workspaceOfProject(projectId: string): Promise<string | undefined> {
    const known = this.workspaceOf.get(projectId);
    if (known) return known;
    const project = await this.read(projectId);
    const workspaceId = (
      project?.state.global as { workspaceId?: string } | undefined
    )?.workspaceId;
    if (workspaceId) this.workspaceOf.set(projectId, workspaceId);
    return workspaceId || undefined;
  }

  async botKeys(workspaceId: string): Promise<BotKeys | undefined> {
    const cached = this.keys.get(workspaceId);
    if (cached && this.now() - cached.at < KEY_TTL_MS) return cached.keys;
    const workspace = await this.read(workspaceId);
    const state = workspace?.state.global as WorkspaceGlobal | undefined;
    if (!state?.switchboard?.appKey) return undefined;
    const keys: BotKeys = {
      current: state.switchboard.appKey,
      former: state.formerSwitchboards ?? [],
    };
    this.keys.set(workspaceId, { keys, at: this.now() });
    return keys;
  }

  async info(workspaceId: string): Promise<WorkspaceInfo | undefined> {
    const workspace = await this.read(workspaceId);
    const state = workspace?.state.global as WorkspaceGlobal | undefined;
    if (!state?.switchboard?.appKey || !state.rosters) return undefined;
    const former = state.formerSwitchboards ?? [];
    return {
      bot: { current: state.switchboard.appKey, former },
      botAddresses: [
        state.switchboard.address,
        ...former.map((f) => f.address),
      ].filter((address): address is string => !!address),
      rosters: state.rosters,
      agentKeys: (state.agents ?? []).map((agent) => agent.appKey),
    };
  }

  async botKeysOfProject(projectId: string): Promise<BotKeys | undefined> {
    const workspaceId = await this.workspaceOfProject(projectId);
    return workspaceId ? this.botKeys(workspaceId) : undefined;
  }
}

type DocumentView = { get(id: string): Promise<StoredDocument> };

/** The errors the view gives for a document it doesn't hold. */
const ABSENT = new Set([
  "DocumentNotFoundError",
  "DocumentPurgedError",
  "DocumentDeletedError",
]);

const isAbsent = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  ABSENT.has((error as { name?: unknown }).name as string);

/**
 * With `documentDecisions` on, the view answers a deleted document with its
 * state at deletion, marked `state.document.isDeleted`.
 */
const isDeleted = (document: StoredDocument) =>
  (document.state as { document?: { isDeleted?: boolean } }).document
    ?.isDeleted === true;

/**
 * Reads documents through the reactor's `document-view` read model.
 * Undefined only for a document the view doesn't hold or holds as deleted:
 * any other failed read throws.
 */
export function strictDocumentViewReader(
  module: IProcessorHostModuleBase,
): DocumentReader {
  const view = module.getReadModel<DocumentView>("document-view");
  return async (id) => {
    let document: StoredDocument;
    try {
      document = await view.get(id);
    } catch (error) {
      if (isAbsent(error)) return undefined;
      throw error;
    }
    return isDeleted(document) ? undefined : document;
  };
}

/** Reads documents through the reactor's `document-view` read model; a failed read is undefined. */
export function documentViewReader(
  module: IProcessorHostModuleBase,
): DocumentReader {
  const read = strictDocumentViewReader(module);
  return (id) => read(id).catch(() => undefined);
}
