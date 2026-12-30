export type FileNode = {
  id: string;
  name: string;
  kind: string;
  documentType?: string;
  parentFolder?: string | null;
};

/** Sorted by id, so a listing that didn't change compares equal. */
const filesOf = (known: Map<string, string>): FileNode[] =>
  [...known]
    .map(([id, documentType]) => ({ id, name: id, kind: "file", documentType }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * A reactor-drive links each document as `drive/child` with the document
 * type in the edge's metadata; a document-drive links it as `child` with none.
 */
type Edge = {
  sourceId: string;
  targetId: string;
  relationshipType: string;
  metadata?: unknown;
};
type EdgePage = { results: Edge[]; next?: () => Promise<EdgePage> };
type Change = {
  type: string;
  context?: { childId?: string; parentId?: string };
  documents: { header: { documentType: string } }[];
};
type DriveReader = {
  getOutgoingRelationshipEdges(
    id: string,
    type: undefined,
    view: undefined,
    paging: { cursor: string; limit: number },
  ): Promise<EdgePage>;
  getIncomingRelationshipEdges(id: string): Promise<EdgePage>;
  subscribe(
    search: { parentId: string },
    onChange: (event: Change) => void,
  ): () => void;
};

type Listing = {
  client: DriveReader;
  driveId: string;
  /** `refetch` reads again what the cache holds as a failure. */
  getDocuments: (
    ids: string[],
    refetch?: boolean,
  ) => Promise<{ header: { id: string; documentType: string } }[]>;
  incremental: boolean;
  publish: (files: FileNode[]) => void;
};

const child = (edge: Edge) =>
  edge.relationshipType === "child" || edge.relationshipType === "drive/child";

async function collect(page: EdgePage, active: () => boolean) {
  const edges: Edge[] = [];
  while (active()) {
    edges.push(...page.results.filter(child));
    if (!page.next) break;
    page = await page.next();
  }
  return edges;
}

/**
 * An outgoing page in Reactor reads its targets to check access. Reading the
 * full set for every child_added event makes the initial browser sync
 * quadratic in the number of documents. An event is a hint only. Verify
 * each new edge in the incoming direction before admitting a document, and
 * reread all pages after a burst, any removal or a local graph change.
 */
export function watchDriveFiles({
  client,
  driveId,
  getDocuments,
  incremental,
  publish,
}: Listing) {
  let active = true;
  let loading = false;
  let full = true;
  let failures = 0;
  let edges: Edge[] = [];
  const known = new Map<string, string>();
  const additions = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reconcile: ReturnType<typeof setTimeout> | undefined;
  const current = () => active;
  const incoming = async (id: string) =>
    collect(await client.getIncomingRelationshipEdges(id), current);

  const show = (files: FileNode[]) => {
    if (active) publish(files);
  };

  async function read(all: boolean, changes: string[]) {
    if (all) {
      edges = await collect(
        await client.getOutgoingRelationshipEdges(
          driveId,
          undefined,
          undefined,
          { cursor: "", limit: 500 },
        ),
        current,
      );
    } else {
      const added: Edge[] = [];
      for (let i = 0; active && i < changes.length; i += 32) {
        const batch = changes.slice(i, i + 32);
        const parents = await Promise.all(batch.map(incoming));
        parents.forEach((links, index) => {
          added.push(
            ...links.filter(
              (e) => e.sourceId === driveId && e.targetId === batch[index],
            ),
          );
        });
      }
      const changed = new Set(changes);
      edges = edges.filter((e) => !changed.has(e.targetId)).concat(added);
    }
    if (!current()) return;
    const ids = new Set(edges.map((e) => e.targetId));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    const missing = [...ids].filter((id) => !known.has(id));
    // Preload before publishing to the suspending document hooks, keeping
    // an open editor and its unsaved draft mounted during initial sync.
    for (let i = 0; current() && i < missing.length; i += 200) {
      const documents = await getDocuments(
        missing.slice(i, i + 200),
        failures > 0,
      );
      for (const doc of documents)
        if (ids.has(doc.header.id))
          known.set(doc.header.id, doc.header.documentType);
    }
    if (!current()) return;
    if (known.size !== ids.size) {
      // A browser waits: its first sync is still bringing the documents. On a
      // desktop, one unreadable document must not hide the others.
      if (!incremental && failures > 0 && known.size) show(filesOf(known));
      throw new Error("Waiting for drive documents");
    }
    for (const e of edges) {
      const type = (e.metadata as { documentType?: unknown } | undefined)
        ?.documentType;
      if (typeof type === "string" && known.get(e.targetId) !== type)
        return show([]);
    }
    const found = filesOf(known);
    const roots = found.filter((f) => f.documentType === "issueyard/workspace");
    if (roots.length === 1) {
      const parents = new Set(
        (await incoming(roots[0].id)).map((e) => e.sourceId),
      );
      if (!parents.size) throw new Error("Waiting for workspace parent");
      if (parents.size !== 1 || !parents.has(driveId)) return show([]);
    }
    if (!full || !incremental) show(found);
  }

  function schedule(delay: number) {
    if (!active || loading || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      refresh();
    }, delay);
  }
  function refresh() {
    if (!active || loading) return;
    loading = true;
    const all = full;
    const changes = [...additions];
    full = false;
    additions.clear();
    let failed = false;
    void read(all, changes)
      .then(() => {
        failures = 0;
      })
      .catch(() => {
        failed = true;
        failures++;
        full = true;
      })
      .finally(() => {
        loading = false;
        if (full || additions.size)
          schedule(
            failed ? Math.min(30_000, 2000 * failures) : full ? 50 : 500,
          );
      });
  }
  function reload() {
    full = true;
    clearTimeout(reconcile);
    clearTimeout(timer);
    timer = undefined;
    refresh();
  }
  const unsubscribe = client.subscribe({ parentId: driveId }, (event) => {
    if (!incremental) return reload();
    if (
      event.type === "child_added" &&
      event.context?.parentId === driveId &&
      event.context.childId
    ) {
      additions.add(event.context.childId);
      schedule(500);
    } else if (
      event.type === "updated" &&
      event.documents.every((doc) =>
        ["issueyard/issue", "issueyard/project", "issueyard/plan"].includes(
          doc.header.documentType,
        ),
      )
    ) {
      // Live document hooks already refresh content. Recheck membership
      // once after activity settles, including access changes.
    } else {
      return reload();
    }
    clearTimeout(reconcile);
    reconcile = setTimeout(reload, 5000);
  });
  refresh();
  return {
    reload,
    stop: () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(reconcile);
      unsubscribe();
    },
  };
}
