// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { PendingUpgrade } from "../../lib/index-api.js";
import type {
  WorkspaceAction,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  BOB,
  documentStore,
  workspace,
  workspaceData,
} from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { WorkspaceGeneral } from "./workspace-general.js";

afterEach(cleanup);

const HOST = "yard.example.com";
const PHONE = {
  switchboardKey: "did:key:phone",
  label: "Bob's phone",
  accountAddress: BOB,
  clientVersion: "1.0.11",
};
const ISSUES: PendingUpgrade = {
  documentType: "issueyard/issue",
  toVersion: 2,
  release: "1.0.12",
  documents: 3,
  failed: 0,
  blockingDevices: [PHONE],
};

function renderGeneral(
  role: "admin" | "member",
  set: (api: FakeIndexApi) => void = () => {},
) {
  const store = documentStore<WorkspaceDocument, WorkspaceAction>(
    Workspace,
    workspace({
      members: [{ address: BOB, handle: "bob", displayName: "Bob Builder" }],
    }),
  );
  const api = new FakeIndexApi();
  api.upgrades = [ISSUES];
  set(api);
  render(
    <WorkspaceProvider data={workspaceData(store.document, role)}>
      <WorkspaceGeneral
        workspace={store.document}
        projects={[]}
        role={role}
        dispatch={store.dispatch}
        api={api}
        owner={{ api, host: HOST }}
      />
    </WorkspaceProvider>,
  );
  return { api, workspaceId: store.document.header.id };
}

const click = (name: string, within_: HTMLElement = document.body) =>
  userEvent.click(within(within_).getByRole("button", { name }));

describe("Workspace → General → documents waiting to upgrade", () => {
  it("names the device an upgrade waits for, and Upgrade anyway forces it", async () => {
    const { api, workspaceId } = renderGeneral("admin");
    const row = (await screen.findByText("Bob's phone")).closest("tr")!;
    expect(within(row).getByText("Bob Builder")).toBeTruthy();
    expect(within(row).getByText("1.0.11")).toBeTruthy();
    expect(screen.getByText("Issues waiting to upgrade")).toBeTruthy();

    await click("Upgrade anyway");
    await click("Upgrade anyway", await screen.findByRole("dialog"));
    await waitFor(() => expect(screen.queryByText("Bob's phone")).toBeNull());
    expect(api.calls.filter((c) => c.method === "forceUpgrade")).toEqual([
      {
        method: "forceUpgrade",
        input: { workspaceId, documentType: "issueyard/issue" },
      },
    ]);
  });

  it("says how many documents a forced upgrade left behind", async () => {
    renderGeneral("admin", (api) => (api.upgradeFailures = 1));
    await screen.findByText("Bob's phone");
    await click("Upgrade anyway");
    await click("Upgrade anyway", await screen.findByRole("dialog"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "2 upgraded, 1 failed.",
    );
    expect(
      await screen.findByText(
        "1 issue didn't upgrade the last time Issueyard tried.",
      ),
    ).toBeTruthy();
  });

  it("shows documents stuck without a blocking device, which Upgrade now upgrades", async () => {
    renderGeneral("admin", (api) => {
      api.upgrades = [{ ...ISSUES, failed: 1, blockingDevices: [] }];
    });
    expect(
      await screen.findByText(
        "1 issue didn't upgrade the last time Issueyard tried.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    await click("Upgrade now");
    await waitFor(() =>
      expect(screen.queryByText("Issues waiting to upgrade")).toBeNull(),
    );
  });

  it("gives each waiting model its own title", async () => {
    renderGeneral("admin", (api) => {
      api.upgrades = [ISSUES, { ...ISSUES, documentType: "issueyard/plan" }];
    });
    expect(await screen.findByText("Issues waiting to upgrade")).toBeTruthy();
    expect(
      screen.getByText("Documents waiting to upgrade (issueyard/plan)"),
    ).toBeTruthy();
  });

  it("says the check needs the owner's host when it can't be reached, and tries again", async () => {
    renderGeneral("admin", (api) => api.failNext("pendingUpgrades", "NETWORK"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      `This needs a connection to ${HOST}.`,
    );
    await click("Try again");
    expect(await screen.findByText("Bob's phone")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disables Upgrade anyway once the owner goes out of reach", async () => {
    const { api } = renderGeneral("admin");
    await screen.findByText("Bob's phone");
    api.failNext("pendingUpgrades", "NETWORK");
    window.dispatchEvent(new Event("online"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      `This needs a connection to ${HOST}.`,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Upgrade anyway" })
        .disabled,
    ).toBe(true);
  });

  it("says so when the owner refuses the check or an upgrade", async () => {
    const { api } = renderGeneral("admin", (fake) =>
      fake.failNext("pendingUpgrades", "QUERY_TIMEOUT"),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Issueyard couldn't check for documents that wait to upgrade.",
    );
    await click("Try again");
    await screen.findByText("Bob's phone");
    api.failNext("forceUpgrade", "WORKSPACE_MOVING");
    await click("Upgrade anyway");
    await click("Upgrade anyway", await screen.findByRole("dialog"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The workspace is moving to another server.",
    );
  });

  it("says it is checking while the owner takes a moment", async () => {
    let answer!: (rows: PendingUpgrade[]) => void;
    renderGeneral("admin", (api) => {
      api.pendingUpgrades = () => new Promise((resolve) => (answer = resolve));
    });
    expect((await screen.findByRole("status")).textContent).toBe(
      "Checking for documents that wait to upgrade…",
    );
    answer([]);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("shows nothing to a member and doesn't ask the owner", async () => {
    const { api } = renderGeneral("member");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Issues waiting to upgrade")).toBeNull();
    expect(api.calls.map((call) => call.method)).not.toContain(
      "pendingUpgrades",
    );
  });
});

describe("the sentences about waiting documents", () => {
  const say = (
    key: Parameters<typeof t>[0],
    count: number,
    type = "issueyard/issue",
  ) =>
    t(key, {
      kind: type === "issueyard/issue" ? "issue" : "other",
      type,
      count,
      release: "1.0.12",
      devices: "Old laptop",
    });

  it("agree in number", () => {
    expect(say("upgrades.description", 1)).toBe(
      "1 issue of this workspace still uses an older format. It upgrades on its own once every device below runs Issueyard 1.0.12 or later.",
    );
    expect(say("upgrades.description", 3)).toBe(
      "3 issues of this workspace still use an older format. They upgrade on their own once every device below runs Issueyard 1.0.12 or later.",
    );
    expect(say("upgrades.force.body", 1)).toBe(
      "This issue won't open on Old laptop until Issueyard 1.0.12 or later runs there. This can't be undone.",
    );
    expect(say("upgrades.force.body", 2, "issueyard/plan")).toBe(
      "These 2 documents won't open on Old laptop until Issueyard 1.0.12 or later runs there. This can't be undone.",
    );
    expect(say("upgrades.force.description", 1)).toBe(
      "The devices above can't open the issue after it upgrades, until they update.",
    );
  });
});
