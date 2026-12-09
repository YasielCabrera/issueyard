// @vitest-environment happy-dom
// The `I` shortcut of 06 "Keyboard shortcuts": it opens New initiative where
// initiatives are on, and not while typing in a field.
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { NewInitiativeHost } from "../../ui/screens/initiatives/new-initiative-host.js";
import { renderInRouter } from "../../ui/screens/testing/render.js";
import { t } from "../../ui/strings/index.js";
import { OPS, IY, workspace, workspaceDataOf } from "./fixture.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

afterEach(() => {
  cleanup();
  resetReactor();
});

function press(
  key: string,
  target: EventTarget = document.body,
  init: KeyboardEventInit = {},
) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

const dialog = () =>
  screen.queryByRole("dialog", { name: t("initiatives.create.title") });

async function mount(
  views = workspace,
  path = "/acme/IY/initiatives",
  extra: React.ReactNode = null,
) {
  renderInRouter(
    <WorkspaceProvider data={workspaceDataOf(views)}>
      <NewInitiativeHost />
      {extra}
    </WorkspaceProvider>,
    path,
  );
  await waitFor(() => expect(document.body.innerHTML).not.toBe(""));
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("the I shortcut", () => {
  // AC 06-39
  it("opens New initiative where a visible project has initiatives on", async () => {
    await mount();
    expect(dialog()).toBeNull();
    press("i");
    expect(
      await screen.findByRole("dialog", {
        name: t("initiatives.create.title"),
      }),
    ).toBeTruthy();
  });

  // AC 06-39
  it("doesn't fire while typing in a field", async () => {
    await mount(
      workspace,
      "/acme/IY/initiatives",
      <input aria-label="Search" />,
    );
    const field = screen.getByLabelText("Search");
    field.focus();
    press("i", field);
    expect(dialog()).toBeNull();
    const area = document.createElement("textarea");
    document.body.append(area);
    press("I", area);
    expect(dialog()).toBeNull();
    area.remove();
  });

  // AC 06-39
  it("does nothing where no project has initiatives on, for a guest, or with a modifier", async () => {
    const off = {
      ...workspace,
      projects: [
        { ...IY, features: { ...IY.features, initiatives: false } },
        { ...OPS, features: { ...OPS.features, initiatives: false } },
      ],
    };
    await mount(off);
    press("i");
    expect(dialog()).toBeNull();
    cleanup();
    await mount({ ...workspace, role: "guest" });
    press("i");
    expect(dialog()).toBeNull();
    cleanup();
    await mount();
    press("i", document.body, { ctrlKey: true });
    press("i", document.body, { metaKey: true });
    expect(dialog()).toBeNull();
  });

  it("defaults the dialog's projects to the project of the route", async () => {
    await mount(workspace, "/acme/OPS/initiatives");
    press("i");
    const operations = await screen.findByRole("checkbox", { name: OPS.name });
    expect(operations.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByRole("checkbox", { name: IY.name })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });
});
