// A workspace built inside Connect's own reactor, signed as the signed-in
// user: a drive with the rosters, the workspace document and two projects,
// in the shape createWorkspace and createProject leave them. It gives the
// ticket screens a workspace without a Switchboard round trip. Nothing is
// synced to the Switchboard; the ticket screens read and write the local
// copy, as 02 "Write path" has them do.
import type { Page } from "@playwright/test";

export type Seeded = {
  driveId: string;
  workspaceId: string;
  projects: Record<string, string>;
  tickets: Record<"login" | "docs" | "sync", string>;
};

type SeedStatus = {
  name: string;
  category: string;
  color: string;
  isDefault: boolean;
};
const STATUSES: SeedStatus[] = [
  { name: "Backlog", category: "BACKLOG", color: "#71717a", isDefault: true },
  { name: "Todo", category: "UNSTARTED", color: "#6b7280", isDefault: true },
  {
    name: "In Progress",
    category: "STARTED",
    color: "#eab308",
    isDefault: true,
  },
  {
    name: "In Review",
    category: "STARTED",
    color: "#8b5cf6",
    isDefault: false,
  },
  { name: "Done", category: "COMPLETED", color: "#22c55e", isDefault: true },
  { name: "Canceled", category: "CANCELED", color: "#ef4444", isDefault: true },
];

export function seedWorkspace(page: Page, owner: string): Promise<Seeded> {
  return page.evaluate(
    async ({ owner, statuses }) => {
      type Client = {
        read: {
          newDocument(
            type: string,
            options?: object,
          ): Promise<{ header: { id: string; name: string } }>;
        };
        write: {
          drives: {
            create(
              input: object,
            ): Promise<{ documentId: string; readable: Promise<unknown> }>;
            addFile(
              driveId: string,
              document: object,
            ): Promise<{ documentId: string; readable: Promise<unknown> }>;
          };
          execute(
            id: string,
            branch: string,
            actions: object[],
          ): Promise<{ readable: Promise<unknown> }>;
        };
      };
      const client = (window as unknown as { ph: { reactorClient: Client } }).ph
        .reactorClient;
      const at = () => new Date().toISOString();
      const action = (type: string, input: object) => ({
        id: crypto.randomUUID(),
        type,
        input,
        scope: "global",
        timestampUtcMs: at(),
      });
      const drive = await client.write.drives.create({
        global: { name: "Acme" },
      });
      await drive.readable;
      const add = async (type: string, name: string, actions: object[]) => {
        const document = await client.read.newDocument(type, { name });
        const added = await client.write.drives.addFile(
          drive.documentId,
          document,
        );
        await added.readable;
        if (actions.length)
          await (
            await client.write.execute(added.documentId, "main", actions)
          ).readable;
        return added.documentId;
      };
      // The rosters are group documents, as createWorkspace makes them,
      // and the UI reads every role from them (04 "Role rules").
      const roster = (members: string[]) =>
        add(
          "powerhouse/reactor-group",
          "roster",
          members.map((address) => action("ADD_MEMBER", { address })),
        );
      const rosters = {
        owners: await roster([owner]),
        admins: await roster([]),
        members: await roster([]),
        guests: await roster([]),
        bots: await roster([]),
      };
      const workspaceId = await add("ticket-landia/workspace", "Acme", [
        action("INIT_WORKSPACE", {
          name: "Acme",
          slug: "acme",
          switchboard: { appKey: "did:key:seeded", address: owner, url: null },
          rosters,
          settings: { defaultProjectId: null, autoWatch: false },
          at: at(),
        }),
        action("UPSERT_MEMBER_PROFILE", {
          profile: {
            id: crypto.randomUUID(),
            address: owner,
            handle: "owner",
            displayName: "Owner",
            joinedAt: at(),
          },
          at: at(),
        }),
      ]);
      const projects: Record<string, string> = {};
      for (const [key, name] of [
        ["TL", "Tracker"],
        ["OPS", "Operations"],
      ]) {
        const ids = statuses.map(
          (status) =>
            `${key.toLowerCase()}-${status.name.toLowerCase().replace(" ", "-")}`,
        );
        projects[key] = await add("ticket-landia/project", name, [
          action("INIT_PROJECT", {
            workspaceId,
            key,
            name,
            restricted: false,
            rosterId: null,
            statuses: statuses.map((status, i) => ({
              id: ids[i],
              ...status,
              closeReason:
                status.category === "CANCELED" ? "NOT_PLANNED" : null,
              collapsedByDefault: status.category === "CANCELED",
            })),
            features: {
              cycles: false,
              initiatives: true,
              estimates: true,
              subTickets: true,
            },
            automation: {
              agentStartedStatusId: ids[2],
              prOpenedStatusId: ids[3],
              prMergedStatusId: ids[4],
              autoArchive: { completedDays: 28, canceledDays: 7 },
              completeParentWhenChildrenDone: false,
              closeChildrenWhenParentCloses: false,
            },
            at: at(),
          }),
          action("CREATE_LABEL", {
            id: `${key.toLowerCase()}-bug`,
            name: "bug",
            color: "#ef4444",
            at: at(),
          }),
        ]);
      }
      // Tickets as the new-ticket dialog makes them, numbered as the
      // allocator would, but without the policy template: its roster
      // grants can't resolve in a Connect without the reactor-group model.
      const ticket = (title: string, number: number, statusId: string) =>
        add("ticket-landia/ticket", title, [
          action("INIT_TICKET", {
            projectId: projects.TL,
            title,
            description: "",
            revisionId: crypto.randomUUID(),
            statusId,
            sortKey: `a${number}`,
            priority: "NONE",
            source: "NATIVE",
            at: at(),
          }),
          action("ASSIGN_NUMBER", { projectId: projects.TL, number, at: at() }),
        ]);
      const tickets = {
        login: await ticket("Fix login redirect", 1, "tl-todo"),
        docs: await ticket("Write the docs", 2, "tl-todo"),
        sync: await ticket(
          "Fix label sync when the repository is archived",
          3,
          "tl-in-progress",
        ),
      };
      return { driveId: drive.documentId, workspaceId, projects, tickets };
    },
    { owner, statuses: STATUSES },
  );
}
