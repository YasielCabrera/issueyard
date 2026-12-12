// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { quietNameGate, showSavedNameUntilSynced } from "../lib/account.js";
import { WorkspaceProvider } from "../lib/workspace-context.js";
import {
  ALICE,
  workspace,
  workspaceData,
} from "../screens/testing/documents.js";
import { t } from "../strings/index.js";
import { reactor, resetReactor } from "../../tests/views/reactor-mock.js";
import { AccountMenu, useAccount } from "./account-menu.js";
import { NameGate } from "./name-gate.js";

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await (
    await import("../../tests/views/reactor-mock.js")
  ).mockReactorBrowser(original)),
  useRenownAuth: () => ({
    address: "0xA11CE00000000000000000000000000000000001",
    displayName: undefined,
    openProfile: () => undefined,
  }),
}));

/** The account document Connect holds for ALICE, with `displayName` when given. */
function holdAccount(displayName?: string | null) {
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          memberships: [],
          preferences: "{}",
          ...(displayName === undefined ? {} : { displayName }),
        },
      },
    },
  ];
}

function show(ui: ReactNode, path = "/acme/my") {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: () => ui,
  });
  const onboarding = createRoute({
    getParentRoute: () => root,
    path: "onboarding",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, onboarding]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(resetReactor);
afterEach(cleanup);

describe("the name gate", () => {
  // AC 04-22
  it("sends an account document without a name to the name step, coming back to this page", async () => {
    holdAccount();
    const router = show(<NameGate />, "/acme/my?view=1");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/onboarding"),
    );
    expect(
      new URLSearchParams(router.state.location.searchStr).get("next"),
    ).toBe("/acme/my?view=1");
  });

  it("stays quiet for the session once told to", async () => {
    holdAccount();
    quietNameGate();
    const router = show(<NameGate />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.state.location.pathname).toBe("/acme/my");
  });

  it("leaves a named account, and one whose document isn't here, where they are", async () => {
    holdAccount("Alice Liddell");
    const router = show(<NameGate />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.state.location.pathname).toBe("/acme/my");
    cleanup();
    resetReactor();
    const missing = show(<NameGate />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(missing.state.location.pathname).toBe("/acme/my");
  });
});

function Row() {
  const account = useAccount();
  return <span data-testid="row">{account?.name}</span>;
}

describe("the account row and menu", () => {
  const ws = () =>
    workspace({
      members: [
        { address: ALICE, handle: "alice-l", displayName: "Alice in Acme" },
      ],
    });

  it("shows the account's name, and the workspace handle and Profile settings in the menu", async () => {
    holdAccount("Alice Liddell");
    const router = show(
      <WorkspaceProvider data={workspaceData(ws())}>
        <Row />
        <AccountMenu trigger={<button>{t("account.menu")}</button>} />
      </WorkspaceProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("row").textContent).toBe("Alice Liddell"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("account.menu") }),
    );
    expect(await screen.findByText("@alice-l")).toBeTruthy();
    expect(screen.queryByText("0xa11c…0001")).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: t("account.copyAddress") }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("menuitem", { name: t("account.profileSettings") }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/settings/preferences"),
    );
  });

  it("falls back to the workspace profile's name, then to the short address", async () => {
    holdAccount(null);
    show(
      <WorkspaceProvider data={workspaceData(ws())}>
        <Row />
      </WorkspaceProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("row").textContent).toBe("Alice in Acme"),
    );
    cleanup();
    show(<Row />);
    expect((await screen.findByTestId("row")).textContent).toBe("0xa11c…0001");
  });
});

describe("a name saved on the home before the account document syncs", () => {
  const original = reactor.subscribe;
  let changed: () => void = () => undefined;
  beforeEach(() => {
    reactor.subscribe = ((_: unknown, listener: () => void) => {
      changed = listener;
      return () => undefined;
    }) as typeof reactor.subscribe;
  });
  afterEach(() => {
    reactor.subscribe = original;
  });

  async function syncLocal(displayName: string | null) {
    holdAccount(displayName);
    await act(async () => {
      changed();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  it("shows while the local document keeps its old name, and keeps the gate away", async () => {
    holdAccount(null);
    showSavedNameUntilSynced(ALICE, "Alice Liddell");
    const router = show(
      <>
        <Row />
        <NameGate />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("row").textContent).toBe("Alice Liddell"),
    );
    await syncLocal(null);
    expect(screen.getByTestId("row").textContent).toBe("Alice Liddell");
    expect(router.state.location.pathname).toBe("/acme/my");
  });

  it("gives way to any change of the local document, such as a rename on another device", async () => {
    holdAccount("Alice");
    show(<Row />);
    await waitFor(() =>
      expect(screen.getByTestId("row").textContent).toBe("Alice"),
    );
    act(() => showSavedNameUntilSynced(ALICE, "Alice Liddell"));
    expect(screen.getByTestId("row").textContent).toBe("Alice Liddell");
    await syncLocal("Alice from the laptop");
    expect(screen.getByTestId("row").textContent).toBe("Alice from the laptop");
    await syncLocal("Alice");
    expect(screen.getByTestId("row").textContent).toBe("Alice");
  });
});
