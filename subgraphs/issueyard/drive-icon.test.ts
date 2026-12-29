import { afterEach, expect, it, vi } from "vitest";
import { ISSUEYARD_ICON } from "../../document-models/shared/drive-icon.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { WORKSPACE_APP } from "./admin.js";
import { DriveIcons } from "./drive-icon.js";

const custom = "data:image/png;base64,AAAB";
const running: DriveIcons[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((icons) => icons.shutdown()));
});

// Exercise the real ownership and graph checks without starting Switchboard.
function fixture(saved: string | null, preferredEditor = WORKSPACE_APP) {
  const organization = Workspace.utils.createDocument();
  const id = organization.header.id;
  const workspace = organization.state.global;
  workspace.switchboard = {
    appKey: "owner",
    address: "0x1111111111111111111111111111111111111111",
    url: null,
  };
  const root = {
    header: {
      id: "drive",
      documentType: "powerhouse/reactor-drive",
      meta: { preferredEditor },
    },
    state: { global: { icon: saved } },
  };
  const applied: string[] = [];
  type Event = { type: string; documents: (typeof organization)[] };
  let listener: (event: Event) => void;
  const emit = (icon: string | null) => {
    workspace.icon = icon;
    listener({ type: "updated", documents: [organization] });
  };
  const statement = {
    select: () => statement,
    where: () => statement,
    executeTakeFirst: () => ({ drive_id: "drive" }),
  };
  const execute = vi.fn(
    (_drive: string, _branch: string, actions: { icon: string }[]) => {
      const icon = actions[0].icon;
      applied.push(icon);
      root.state.global.icon = icon;
      return {
        readable: Promise.resolve({ job: { result: { allApplied: true } } }),
      };
    },
  );
  const store = {
    owner: () => "owner",
    index: () => ({ selectFrom: () => statement }),
    botRead: {
      subscribe: (_: unknown, callback: typeof listener) => {
        listener = callback;
        return () => {};
      },
      get: (key: string) => (key === id ? organization : root),
      find: () => ({ results: [organization] }),
      getIncomingRelationshipEdges: () => ({
        results: [{ sourceId: "drive", relationshipType: "drive/child" }],
      }),
      getDocumentModelModule: () => ({
        actions: { setDriveIcon: (input: { icon: string }) => input },
      }),
    },
    write: { execute },
  };
  const icons = new DriveIcons(
    store as unknown as ConstructorParameters<typeof DriveIcons>[0],
  );
  running.push(icons);
  const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { icons, id, applied, workspace, emit, settled, execute, store };
}

it("keeps a legacy drive unchanged on upgrade and initializes its logo at first use", async () => {
  const { icons, id, workspace, applied, settled, emit } = fixture(null);
  workspace.icon = custom;
  icons.request(id, workspace.icon);
  await settled();
  expect(applied).toEqual([]);
  icons.opened(id);
  await settled();
  expect(applied).toEqual([custom]);
  icons.opened(id);
  emit(custom);
  await settled();
  expect(applied).toEqual([custom]);
  emit(null);
  await settled();
  expect(applied).toEqual([custom, ISSUEYARD_ICON]);
});

it("projects the newest appearance even if another update arrives during an owner write", async () => {
  const { emit, execute, applied, settled } = fixture(ISSUEYARD_ICON);
  const apply = execute.getMockImplementation()!;
  execute.mockImplementationOnce((...args) => {
    const result = apply(...args);
    emit(null);
    return result;
  });
  emit(custom);
  await settled();
  expect(applied).toEqual([custom, ISSUEYARD_ICON]);
});

it("leaves other editors, replicas and ambiguous drives untouched", async () => {
  const other = fixture(null, "external-editor");
  const replica = fixture(ISSUEYARD_ICON);
  replica.workspace.switchboard.appKey = "another-owner";
  const ambiguous = fixture(ISSUEYARD_ICON);
  const edges = ambiguous.store.botRead.getIncomingRelationshipEdges;
  ambiguous.store.botRead.getIncomingRelationshipEdges = () => ({
    results: [
      ...edges().results,
      { sourceId: "second", relationshipType: "child" },
    ],
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    for (const { icons, id, emit, settled, applied } of [
      other,
      replica,
      ambiguous,
    ]) {
      icons.opened(id);
      emit(custom);
      await settled();
      expect(applied).toEqual([]);
    }
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
