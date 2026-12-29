// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNameGateQuiet, resetAccountSession } from "../../lib/account.js";
import { errorSentence } from "../../lib/errors.js";
import type { AccountInfo } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { AccountStep, nextInWorkspace } from "./account-step.js";
import { slugFromName, slugProblem } from "./slug.js";

afterEach(() => {
  cleanup();
  resetAccountSession();
});

const origin = "http://127.0.0.1:7879";

async function nameYourself(name = "Alice") {
  await userEvent.type(
    await screen.findByLabelText(t("onboarding.name.label"), { exact: false }),
    name,
  );
  await userEvent.click(
    screen.getByRole("button", { name: t("onboarding.name.continue") }),
  );
}

const withWorkspace = (displayName: string | null): AccountInfo => ({
  address: "0xa11ce00000000000000000000000000000000001",
  displayName,
  homeUrl: origin,
  driveId: "home-drive",
  documentId: "doc",
  createdAt: "",
  memberships: [
    {
      id: "m1",
      workspaceId: "w",
      driveId: "drive-acme",
      ownerUrl: origin,
      slug: "acme",
      name: "Acme",
      joinedAt: "",
      leftAt: null,
    },
  ],
});

describe("the first run after sign-in", () => {
  // AC 04-22
  it("creates the account, asks its name, then shows the create-workspace page", async () => {
    const api = new FakeIndexApi();
    const attach = vi.fn(() => Promise.resolve());
    renderInRouter(
      <AccountStep origin={origin} api={api} attach={attach} />,
      "/onboarding",
    );
    expect(
      await screen.findByRole("heading", { name: t("onboarding.name.title") }),
    ).toBeTruthy();
    expect(attach).toHaveBeenCalledWith(origin, "home-drive");
    await nameYourself("  Maya Okafor ");
    expect(
      await screen.findByRole("heading", {
        name: t("onboarding.workspace.title"),
      }),
    ).toBeTruthy();
    expect(api.calls.map((c) => c.method)).toEqual([
      "account",
      "createAccount",
      "setAccountName",
    ]);
    expect(api.calls.at(-1)?.input).toEqual({ displayName: "Maya Okafor" });
  });

  it("keeps Continue off until the name has a letter, and previews the name as it is typed", async () => {
    renderInRouter(
      <AccountStep
        origin={origin}
        api={new FakeIndexApi()}
        attach={() => Promise.resolve()}
      />,
      "/onboarding",
    );
    const field = await screen.findByLabelText(t("onboarding.name.label"), {
      exact: false,
    });
    const next = screen.getByRole("button", {
      name: t("onboarding.name.continue"),
    });
    const preview = screen.getByTestId("name-preview");
    expect(next).toHaveProperty("disabled", true);
    expect(preview.textContent).toContain(t("onboarding.name.preview.empty"));
    expect(preview.textContent).toContain(
      `@${t("onboarding.name.preview.emptyHandle")}`,
    );
    await userEvent.type(field, "   ");
    expect(next).toHaveProperty("disabled", true);
    await userEvent.clear(field);
    await userEvent.type(field, "\u200b");
    expect(next).toHaveProperty("disabled", true);
    await userEvent.clear(field);
    await userEvent.type(field, "Tomás Rivera");
    expect(next).toHaveProperty("disabled", false);
    expect(preview.textContent).toContain("@Tomás Rivera");
    expect(preview.textContent).toContain("@tomas-rivera");
    expect(preview.textContent).not.toContain(
      t("onboarding.name.preview.empty"),
    );
  });

  it("shows the home's refusal under the name and stays on the step", async () => {
    const api = new FakeIndexApi();
    api.failNext("setAccountName", "DISPLAY_NAME_INVALID");
    renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
      />,
      "/onboarding",
    );
    await nameYourself();
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("DISPLAY_NAME_INVALID"),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: t("onboarding.name.label") }),
      ),
    );
    expect(
      screen.getByRole("heading", { name: t("onboarding.name.title") }),
    ).toBeTruthy();
  });

  // AC 04-22
  it("asks an account from before names, sends the name to each owner, and opens its workspace even when an owner fails", async () => {
    const api = new FakeIndexApi();
    api.account_ = withWorkspace(null);
    const owner = new FakeIndexApi();
    owner.failNext("setMemberName", "NETWORK");
    const owners: string[] = [];
    const { router } = renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
        apiFor={(url) => {
          owners.push(url);
          return owner;
        }}
      />,
      "/onboarding",
    );
    expect(
      await screen.findByRole("heading", {
        name: t("onboarding.name.existing.title"),
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("list", { name: t("onboarding.name.steps") }),
    ).toBeNull();
    expect(screen.getByTestId("name-preview").textContent).not.toContain(
      t("onboarding.name.preview.handle"),
    );
    await userEvent.type(
      screen.getByLabelText(t("onboarding.name.label"), { exact: false }),
      "Alice Liddell",
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("onboarding.name.continueTo", { workspace: "Acme" }),
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/acme"));
    expect(owners).toEqual([origin]);
    expect(owner.calls).toEqual([
      {
        method: "setMemberName",
        input: { workspaceId: "w", displayName: "Alice Liddell" },
      },
    ]);
  });

  it("opens the workspace as soon as the home saved the name, without waiting for an owner", async () => {
    const api = new FakeIndexApi();
    api.account_ = withWorkspace(null);
    const owner = new FakeIndexApi();
    owner.setMemberName = () => new Promise<string>(() => undefined);
    const { router } = renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
        apiFor={() => owner}
      />,
      "/onboarding",
    );
    await userEvent.type(
      await screen.findByRole("textbox", { name: t("onboarding.name.label") }),
      "Alice",
    );
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/acme"));
  });

  it("lets the name gate's user go back without a name while the home can't be reached", async () => {
    const api = new FakeIndexApi();
    api.failNext("account", "NETWORK");
    const { router } = renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
      />,
      "/onboarding?next=%2Facme%2Fmy%3Fview%3D1&for=name",
    );
    expect(
      await screen.findByRole("button", { name: t("onboarding.retry") }),
    ).toBeTruthy();
    expect(isNameGateQuiet()).toBe(false);
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.name.skip") }),
    );
    await waitFor(() =>
      expect(router.state.location.href).toBe("/acme/my?view=1"),
    );
    expect(isNameGateQuiet()).toBe(true);
  });

  it("offers no way past the name when the gate didn't send the user", async () => {
    const api = new FakeIndexApi();
    api.failNext("account", "NETWORK");
    renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
      />,
      "/onboarding?next=%2Facme%2Fsettings%2Fabout",
    );
    expect(
      await screen.findByRole("button", { name: t("onboarding.retry") }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("onboarding.name.skip") }),
    ).toBeNull();
  });

  it("creates the workspace, attaches its drive and opens it", async () => {
    const api = new FakeIndexApi();
    const attach = vi.fn(() => Promise.resolve());
    const { router } = renderInRouter(
      <AccountStep origin={origin} api={api} attach={attach} />,
      "/onboarding",
    );
    await nameYourself();
    const name = await screen.findByLabelText(t("onboarding.workspace.name"));
    await userEvent.type(name, "Acme Labs");
    expect(screen.getByDisplayValue("acme-labs").id).toBe("workspace-slug");
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.workspace.create") }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme-labs"),
    );
    expect(api.calls.at(-1)).toEqual({
      method: "createWorkspace",
      input: {
        name: "Acme Labs",
        slug: "acme-labs",
        requestId: expect.any(String) as unknown,
      },
    });
    expect(attach).toHaveBeenLastCalledWith(origin, "drive-acme-labs");
  });

  it("retries opening a created workspace without creating it again", async () => {
    const api = new FakeIndexApi();
    let failOpen = true;
    const attach = vi.fn((_origin: string, driveId: string) => {
      if (driveId === "drive-acme-labs" && failOpen) {
        failOpen = false;
        return Promise.reject(new Error("sync timed out"));
      }
      return Promise.resolve();
    });
    const { router } = renderInRouter(
      <AccountStep origin={origin} api={api} attach={attach} />,
      "/onboarding",
    );
    await nameYourself();
    await userEvent.type(
      await screen.findByLabelText(t("onboarding.workspace.name")),
      "Acme Labs",
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.workspace.create") }),
    );
    const retry = await screen.findByRole("button", {
      name: t("onboarding.retry"),
    });
    expect(screen.getByText(t("error.network"))).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>(t("onboarding.workspace.name"))
        .disabled,
    ).toBe(true);
    await userEvent.click(retry);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme-labs"),
    );
    expect(
      api.calls.filter((c) => c.method === "createWorkspace"),
    ).toHaveLength(1);
  });

  it("shows SLUG_TAKEN under the slug field and keeps the form", async () => {
    const api = new FakeIndexApi();
    renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
      />,
      "/onboarding",
    );
    await nameYourself();
    await userEvent.type(
      await screen.findByLabelText(t("onboarding.workspace.name")),
      "Taken",
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.workspace.create") }),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(
      screen
        .getByLabelText(t("onboarding.workspace.slug"))
        .getAttribute("aria-invalid"),
    ).toBe("true");
  });

  it("opens a named account's workspace instead of the form", async () => {
    const api = new FakeIndexApi();
    api.account_ = withWorkspace("Alice");
    const { router } = renderInRouter(
      <AccountStep
        origin={origin}
        api={api}
        attach={() => Promise.resolve()}
      />,
      "/onboarding",
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/acme"));
    expect(api.calls.map((c) => c.method)).toEqual(["account"]);
    expect(isNameGateQuiet()).toBe(true);
  });
});

describe("workspace slugs", () => {
  it("suggest a slug from the name and check pattern and reserved words", () => {
    expect(slugFromName("Ünïcode Team 2")).toBe("unicode-team-2");
    expect(slugFromName("42 Things")).toBe("things");
    expect(slugProblem("a")).toBe("pattern");
    expect(slugProblem("settings")).toBe("reserved");
    expect(slugProblem("acme")).toBeNull();
  });

  // AC 15-28
  it("opens the page ?next= names only inside the workspace it opens", () => {
    const about = "?next=%2Facme%2Fsettings%2Fabout";
    expect(nextInWorkspace(about, "acme")).toBe("/acme/settings/about");
    expect(nextInWorkspace("?next=%2Facme", "acme")).toBe("/acme");
    expect(nextInWorkspace("?next=%2Facme%3Fview%3D1", "acme")).toBe(
      "/acme?view=1",
    );
    expect(nextInWorkspace("?next=%2F%2Fevil.test%2Facme", "acme")).toBe(
      undefined,
    );
    expect(nextInWorkspace(about, "other")).toBeUndefined();
    expect(nextInWorkspace("?next=%2Facme-labs%2Fx", "acme")).toBeUndefined();
    expect(
      nextInWorkspace("?next=https%3A%2F%2Fevil.test%2Facme", "acme"),
    ).toBeUndefined();
    expect(nextInWorkspace("", "acme")).toBeUndefined();
  });
});
