// @vitest-environment happy-dom
import { useEffect, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type {
  ProjectDocument,
  Role,
  TicketAction,
  WorkspaceData,
} from "../../lib/workspace.js";
import { CreateProjectHost } from "../project/create-project-host.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOT,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import type { AttachmentService } from "./attachments.js";
import { NewTicketDialog } from "./new-ticket-dialog.js";
import { CreatedToast } from "./new-ticket-host.js";
import type { TicketWriter } from "./writer.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const AT = "2026-12-01T10:00:00.000Z";

function setup() {
  const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
  const tl = project({ key: "TL" });
  const others = [
    ticket({ projectId: tl.header.id, sortKey: "a0" }),
    ticket({ projectId: tl.header.id, sortKey: "Zz" }),
  ];
  const log: string[] = [];
  const created: TicketAction[][] = [];
  const writer: TicketWriter = {
    newTicketId: () => Promise.resolve("new-1"),
    createTicket: (input) => {
      log.push("create");
      created.push(input.actions);
      return Promise.resolve();
    },
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  const service: AttachmentService = {
    available: true,
    prepare: (file) => {
      log.push(`hash ${file.name}`);
      return Promise.resolve({
        ref: `attachment://v1:${file.name}`,
        sizeBytes: file.size,
        mimeType: file.type,
        name: file.name,
        upload: () => {
          log.push(`upload ${file.name}`);
          return Promise.resolve();
        },
      });
    },
  };
  const onCreated = vi.fn();
  const view = (
    <NewTicketDialog
      open
      onOpenChange={() => undefined}
      prefill={{ projectId: tl.header.id }}
      workspace={ws}
      projects={[tl]}
      tickets={others}
      driveId="drive"
      folders={new Map()}
      me={ALICE}
      role="owner"
      writer={writer}
      service={service}
      onCreated={onCreated}
    />
  );
  const result = render(<TooltipProvider>{view}</TooltipProvider>);
  return { log, created, onCreated, result };
}

const drop = (file: File) =>
  fireEvent.drop(screen.getByRole("dialog"), {
    dataTransfer: { files: [file], types: ["Files"] },
  });

describe("the new-ticket dialog", () => {
  // AC 05-1
  it("creates from a title and Enter, in the default unstarted status with no priority, above every key of that status", async () => {
    const { created, onCreated } = setup();
    await userEvent.type(
      screen.getByLabelText(t("ticket.title")),
      "Fix login redirect{Enter}",
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const init = created[0][0];
    expect(init.type).toBe("INIT_TICKET");
    const input = init.input as {
      statusId: string;
      priority: string;
      sortKey: string;
      title: string;
    };
    expect(input).toMatchObject({
      statusId: "tl-todo",
      priority: "NONE",
      title: "Fix login redirect",
    });
    expect(input.sortKey < "Zz" && input.sortKey < "a0").toBe(true);
  });

  // AC 05-28
  it("uploads nothing for a file dropped and then discarded, and creates INIT_TICKET, then ADD_ATTACHMENT, then uploads", async () => {
    const first = setup();
    drop(new File(["x"], "draft.png", { type: "image/png" }));
    await screen.findByText("draft.png");
    await userEvent.click(
      screen.getByRole("button", { name: t("ticket.new.discard") }),
    );
    expect(first.log.filter((l) => l.startsWith("upload"))).toEqual([]);
    first.result.unmount();

    const second = setup();
    drop(new File(["y"], "screen.png", { type: "image/png" }));
    await screen.findByText("screen.png");
    await userEvent.type(
      screen.getByLabelText(t("ticket.title")),
      "With a file{Enter}",
    );
    await waitFor(() => expect(second.log).toContain("upload screen.png"));
    expect(second.created[0].map((a) => a.type)).toEqual([
      "INIT_TICKET",
      "ADD_ATTACHMENT",
    ]);
    expect(second.log).toEqual([
      "hash screen.png",
      "create",
      "upload screen.png",
    ]);
  });
});

describe("the provisional key", () => {
  // AC 05-3
  it("shows TL-·xxxx until ASSIGN_NUMBER arrives, then TL-n in the panel and the open toast, without a reload", async () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    const tl = project({ key: "TL" });
    const fresh = ticket({ projectId: tl.header.id, number: null });
    const h = renderTicket({ ticket: fresh, projects: [tl], workspace: ws });
    await screen.findByRole("region", { name: t("ticket.activity.title") });
    const data = (): WorkspaceData => ({
      driveId: "drive",
      slug: "acme",
      workspace: ws,
      projects: [tl],
      tickets: h.tickets(),
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "owner",
      folders: new Map(),
    });
    const toast = render(
      <TooltipProvider>
        <WorkspaceProvider data={data()}>
          <CreatedToast id={fresh.header.id} onOpen={() => undefined} />
        </WorkspaceProvider>
      </TooltipProvider>,
    );
    const provisional = `TL-·${fresh.header.id.slice(0, 4)}`;
    expect(
      document.querySelectorAll(
        `[data-ticket-key="${provisional}"][data-provisional]`,
      ),
    ).toHaveLength(2);
    act(() =>
      h.remote(
        fresh.header.id,
        Ticket.actions.assignNumber({
          projectId: tl.header.id,
          number: 5,
          at: AT,
        }),
        BOT,
      ),
    );
    toast.rerender(
      <TooltipProvider>
        <WorkspaceProvider data={data()}>
          <CreatedToast id={fresh.header.id} onOpen={() => undefined} />
        </WorkspaceProvider>
      </TooltipProvider>,
    );
    expect(document.querySelectorAll('[data-ticket-key="TL-5"]')).toHaveLength(
      2,
    );
    expect(
      document.querySelectorAll(`[data-ticket-key="${provisional}"]`),
    ).toHaveLength(0);
  });
});

describe("a new ticket with no open project", () => {
  const writer: TicketWriter = {
    newTicketId: () => Promise.resolve("new-1"),
    createTicket: () => Promise.resolve(),
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  const service: AttachmentService = {
    available: true,
    prepare: () => Promise.reject(new Error("no files")),
  };

  function dialog(
    ws: ReturnType<typeof workspace>,
    projects: ProjectDocument[],
    role: Role,
  ) {
    return (
      <NewTicketDialog
        open
        onOpenChange={() => undefined}
        prefill={{}}
        workspace={ws}
        projects={projects}
        tickets={[]}
        driveId="drive"
        folders={new Map()}
        me={ALICE}
        role={role}
        writer={writer}
        service={service}
        onCreated={() => undefined}
      />
    );
  }

  // AC 05-35
  it("returns to the draft with the new project and the typed title after Create project", async () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    const seed = project({ key: "OLD", name: "Old" });
    const typed = render(
      <TooltipProvider>{dialog(ws, [seed], "owner")}</TooltipProvider>,
    );
    await userEvent.type(screen.getByLabelText(t("ticket.title")), "Keep this");
    typed.unmount();

    const arrived = project({ key: "TL", name: "Tracker" });
    const box = {
      projects: [] as ProjectDocument[],
      redraw: () => {},
    };
    const api = new FakeIndexApi();
    function Page() {
      const [, bump] = useState(0);
      useEffect(() => {
        box.redraw = () => bump((n) => n + 1);
      });
      return (
        <IndexApiProvider api={api}>
          <CreateProjectHost>
            <TooltipProvider>
              {dialog(ws, box.projects, "owner")}
            </TooltipProvider>
          </CreateProjectHost>
        </IndexApiProvider>
      );
    }
    const root = createRootRoute();
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({
          getParentRoute: () => root,
          path: "/",
          component: Page,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(<RouterProvider router={router} />);

    expect(
      await screen.findByRole("dialog", { name: t("project.first.title") }),
    ).toBeTruthy();
    expect(screen.getByText(t("ticket.new.needsProject"))).toBeTruthy();
    expect(screen.queryByLabelText(t("ticket.title"))).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: t("project.first.action") }),
    );
    const creating = await screen.findByRole("dialog", {
      name: t("project.create.title"),
    });
    await userEvent.type(
      within(creating).getByLabelText(t("project.create.name")),
      "Tracker",
    );
    const key = within(creating).getByLabelText(t("project.create.key"));
    await userEvent.clear(key);
    await userEvent.type(key, "TL");
    await userEvent.click(
      within(creating).getByRole("button", {
        name: t("project.create.submit"),
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: t("project.create.title") }),
      ).toBeNull(),
    );

    box.projects = [arrived];
    act(() => box.redraw());
    expect(await screen.findByLabelText(t("ticket.title"))).toHaveProperty(
      "value",
      "Keep this",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: t("ticket.new.project") })
          .textContent,
      ).toContain("TL"),
    );
    expect(
      screen.getByRole("button", { name: t("ticket.property.status") })
        .textContent,
    ).toContain("Todo");
  });

  // AC 05-35
  it("tells a member to ask an admin and offers no button", () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    render(<TooltipProvider>{dialog(ws, [], "member")}</TooltipProvider>);
    expect(
      screen.getByRole("dialog", { name: t("project.first.title") }),
    ).toBeTruthy();
    expect(screen.getByText(t("ticket.new.needsProject"))).toBeTruthy();
    expect(screen.getByText(t("ticket.new.askAdmin"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("project.first.action") }),
    ).toBeNull();
  });
});
