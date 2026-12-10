// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { AccountStep, nextInWorkspace } from "./account-step.js";
import { slugFromName, slugProblem } from "./slug.js";

afterEach(cleanup);

const origin = "http://127.0.0.1:7879";

describe("the first run after sign-in", () => {
  it("creates the account, then shows the create-workspace page", async () => {
    const api = new FakeIndexApi();
    const attach = vi.fn(() => Promise.resolve());
    renderInRouter(
      <AccountStep origin={origin} api={api} attach={attach} />,
      "/onboarding",
    );
    expect(
      await screen.findByRole("heading", {
        name: t("onboarding.workspace.title"),
      }),
    ).toBeTruthy();
    expect(api.calls.map((c) => c.method)).toEqual([
      "account",
      "createAccount",
    ]);
    expect(attach).toHaveBeenCalledWith(origin, "home-drive");
  });

  it("creates the workspace, attaches its drive and opens it", async () => {
    const api = new FakeIndexApi();
    const attach = vi.fn(() => Promise.resolve());
    const { router } = renderInRouter(
      <AccountStep origin={origin} api={api} attach={attach} />,
      "/onboarding",
    );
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
      input: { name: "Acme Labs", slug: "acme-labs" },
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

  it("opens the account's workspace instead of the form", async () => {
    const api = new FakeIndexApi();
    api.account_ = {
      address: "0xa",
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
    };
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
    expect(nextInWorkspace(about, "other")).toBeUndefined();
    expect(nextInWorkspace("?next=%2Facme-labs%2Fx", "acme")).toBeUndefined();
    expect(
      nextInWorkspace("?next=https%3A%2F%2Fevil.test%2Facme", "acme"),
    ).toBeUndefined();
    expect(nextInWorkspace("", "acme")).toBeUndefined();
  });
});
