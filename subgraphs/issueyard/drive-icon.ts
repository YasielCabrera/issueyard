import type { Action } from "document-model";
import type { IReactorClient } from "@powerhousedao/reactor";
import { driveIcon } from "../../document-models/shared/drive-icon.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { workspaceMoving } from "../../processors/shared/index.js";
import { WORKSPACE_APP, type AdminContext } from "./admin.js";
import { primaryDriveDocument } from "./drive-graph.js";

type Store = Pick<AdminContext, "botRead"> & {
  index: () => AdminContext["index"];
  write: IReactorClient["write"];
  owner: () => string | undefined;
};

// Drive icons are a projection of the workspace. Only the owner can write
// them. Coalesce rapid edits and always re-read after an in-flight write,
// including when Replica delivers an older appearance out of order.
export class DriveIcons {
  private readonly store: Store;
  private readonly queue = new Set<string>();
  private readonly seen = new Map<string, string>();
  private readonly displayed = new Set<string>();
  private running?: Promise<void>;
  private stop?: () => void;
  private closed = false;

  constructor(store: Store) {
    this.store = store;
    this.stop = store.botRead.subscribe(
      { type: "issueyard/workspace" },
      (event) => {
        for (const doc of event.documents) {
          if (!Workspace.utils.isDocumentOfType(doc)) continue;
          const id = doc.header.id;
          if (String(event.type) === "deleted") {
            this.displayed.delete(id);
            this.queue.delete(id);
            this.seen.delete(id);
          } else this.request(id, doc.state.global.icon);
        }
      },
    );
  }

  // Signal the first successful, member-scoped read from a drive editor.
  // A legacy desktop install can start, restart and roll back without
  // adding a single operation to an untouched drive.
  opened(id: string) {
    if (this.closed || this.displayed.has(id)) return;
    this.displayed.add(id);
    this.enqueue(id);
  }

  // The owner's normal startup/repair pass also visits existing drives.
  request(id: string, icon?: string | null) {
    if (this.closed || this.seen.get(id) === driveIcon(icon)) return;
    this.enqueue(id);
  }

  private enqueue(id: string) {
    this.seen.delete(id);
    this.queue.add(id);
    this.running ??= this.drain();
  }

  private async drain() {
    try {
      for (const id of this.queue) {
        this.queue.delete(id);
        try {
          await this.refresh(id);
        } catch (error) {
          this.seen.delete(id);
          console.warn(
            "Issueyard could not refresh the drive icon for " + id,
            error,
          );
        }
      }
    } finally {
      this.running = undefined;
    }
  }

  private async refresh(id: string) {
    const { botRead, write, owner } = this.store;
    const host = owner();
    if (!host || workspaceMoving(id)) return;
    const doc = await botRead.get(id);
    if (
      !Workspace.utils.isDocumentOfType(doc) ||
      doc.header.id !== id ||
      doc.state.global.switchboard.appKey !== host
    )
      return;
    const root = await primaryDriveDocument(
      { botRead, index: this.store.index() },
      id,
    );
    // Never replace another editor's icon or write into ambiguous legacy
    // drives. An account drive and a restricted project have no workspace.
    if (root.header.meta?.preferredEditor !== WORKSPACE_APP) return;
    const icon = driveIcon(doc.state.global.icon);
    const saved = (
      root.state as unknown as { global: { icon?: string | null } }
    ).global.icon;
    // New organizations are initialized with a logo. A blank icon is how
    // pre-drive-app organizations are distinguished until first opened.
    if (saved !== icon && (saved || this.displayed.has(id))) {
      const model = await botRead.getDocumentModelModule(
        root.header.documentType,
      );
      const actions = model.actions as Record<
        string,
        (input: { icon: string }) => Action
      >;
      if (this.closed || owner() !== host || workspaceMoving(id)) return;
      const result = await write.execute(root.header.id, "main", [
        actions.setDriveIcon({ icon }),
      ]);
      const { job } = await result.readable;
      if (job.result?.allApplied === false)
        throw new Error("Drive icon update was refused");
    }
    this.seen.set(id, icon);
  }

  async shutdown() {
    this.closed = true;
    this.stop?.();
    this.queue.clear();
    await this.running;
  }
}
