/**
 * 02 "From a document to its workspace", step 1: a project names its
 * workspace, and the workspace document names its bot. Authoritative
 * processors compare that bot key with their own host key.
 */
import type { IProcessorHostModuleBase } from "@powerhousedao/shared/processors";
import type { BotKeys } from "./operations.js";

export type StoredDocument = {
  header: { id: string; documentType: string };
  state: { global: unknown };
};

export type DocumentReader = (
  id: string,
) => Promise<StoredDocument | undefined>;

type WorkspaceGlobal = {
  switchboard?: { appKey?: string };
  formerSwitchboards?: { appKey: string; replacedAt: string }[];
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

  async botKeysOfProject(projectId: string): Promise<BotKeys | undefined> {
    const workspaceId = await this.workspaceOfProject(projectId);
    return workspaceId ? this.botKeys(workspaceId) : undefined;
  }
}

type DocumentView = { get(id: string): Promise<StoredDocument> };

/** Reads documents through the reactor's `document-view` read model. */
export function documentViewReader(
  module: IProcessorHostModuleBase,
): DocumentReader {
  const view = module.getReadModel<DocumentView>("document-view");
  return async (id) => {
    try {
      return await view.get(id);
    } catch {
      return undefined;
    }
  };
}
