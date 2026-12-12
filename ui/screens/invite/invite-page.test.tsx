// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetPendingOwner,
  pendingOwners,
} from "../../lib/start/memberships.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { InvitePage, type InvitePageProps } from "./invite-page.js";
import { desktopLink, ownerOrigin } from "./owner-url.js";

afterEach(async () => {
  cleanup();
  await forgetPendingOwner("https://home.example.dev");
});

const OWNER = "https://home.example.dev";

/** A hosted owner with one workspace, an account's home, and the calls the page makes to each. */
function setup(overrides: Partial<InvitePageProps> = {}) {
  const owner = new FakeIndexApi();
  const home = new FakeIndexApi();
  home.account_ = {
    address: home.address,
    displayName: "Alice",
    homeUrl: OWNER,
    driveId: "home-drive",
    documentId: "account-doc",
    memberships: [],
    createdAt: "2026-12-01T00:00:00.000Z",
  };
  home.homeFake.addMembership = () => home.account_!;
  const token = owner.invitesFake.seed("ws-1", {
    role: "ADMIN",
    preview: { inviterName: "alice" },
  });
  const origins: string[] = [];
  const attach = vi.fn(() => Promise.resolve());
  const go = vi.fn();
  const props: InvitePageProps = {
    token,
    auth: { state: "authenticated", login: vi.fn() },
    switchboard: OWNER,
    apiFor: (origin) => {
      origins.push(origin);
      return owner;
    },
    home,
    attach,
    go,
    ...overrides,
  };
  return { owner, home, token, origins, attach, go, props };
}

const methods = (api: FakeIndexApi) => api.calls.map((call) => call.method);

describe("the invite page", () => {
  // AC 12-13
  it("shows the workspace, the role and the inviter, and accepts after sign-in", async () => {
    const { owner, home, props, attach, go } = setup();
    render(<InvitePage {...props} />);
    expect(
      await screen.findByText(t("invites.page.title", { workspace: "Acme" })),
    ).toBeTruthy();
    expect(
      screen.getByText(
        t("invites.page.invitedBy", {
          inviter: "alice",
          role: t("role.admin"),
        }),
      ),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: t("invites.page.accept") }),
    );
    await waitFor(() => expect(go).toHaveBeenCalledWith("/acme"));
    expect(methods(owner)).toEqual(["invite", "acceptInvite"]);
    expect(home.calls.find((c) => c.method === "addMembership")?.input).toEqual(
      {
        workspaceId: "ws-1",
        driveId: "drive-ws-1",
        ownerUrl: OWNER,
        slug: "acme",
        name: "Acme",
      },
    );
    expect(attach).toHaveBeenCalledWith(OWNER, "drive-ws-1");
    expect(await pendingOwners()).toEqual([]);
  });

  // AC 04-23
  it("asks an account without a name for one, then joins with it", async () => {
    const { owner, home, props, go } = setup({ renownName: "alice" });
    home.account_ = { ...home.account_!, displayName: null };
    render(<InvitePage {...props} />);
    const field = await screen.findByLabelText<HTMLInputElement>(
      t("onboarding.name.label"),
      { exact: false },
    );
    expect(field.value).toBe("alice");
    expect(screen.getByText(t("onboarding.name.fromRenown"))).toBeTruthy();
    expect(
      screen.getByText(t("invites.page.title", { workspace: "Acme" })),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("invites.page.accept") }),
    ).toBeNull();
    await userEvent.clear(field);
    await userEvent.type(field, "Alice Liddell");
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.name.join") }),
    );
    await waitFor(() => expect(go).toHaveBeenCalledWith("/acme"));
    expect(
      home.calls.find((c) => c.method === "setAccountName")?.input,
    ).toEqual({ displayName: "Alice Liddell" });
    expect(owner.calls.find((c) => c.method === "acceptInvite")?.input).toEqual(
      { token: props.token, displayName: "Alice Liddell" },
    );
  });

  it("offers no Accept until the account has loaded, so an unnamed account can't join without its name", async () => {
    const { owner, home, props } = setup();
    const unnamed = { ...home.account_!, displayName: null };
    let loaded: (account: typeof unnamed) => void = () => undefined;
    home.account = () =>
      new Promise((resolve) => {
        loaded = resolve;
      });
    render(<InvitePage {...props} />);
    await waitFor(() => expect(methods(owner)).toEqual(["invite"]));
    expect(screen.getByRole("status").textContent).toBe(
      t("invites.page.loading"),
    );
    expect(
      screen.queryByRole("button", { name: t("invites.page.accept") }),
    ).toBeNull();
    loaded(unnamed);
    expect(
      await screen.findByRole("button", { name: t("onboarding.name.join") }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("invites.page.accept") }),
    ).toBeNull();
  });

  // AC 12-13
  it("asks a signed-out visitor to sign in instead of accepting", async () => {
    const login = vi.fn();
    const { owner, props } = setup({
      auth: { state: "unauthenticated", login },
    });
    render(<InvitePage {...props} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.page.signIn") }),
    );
    expect(login).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("button", { name: t("invites.page.accept") }),
    ).toBeNull();
    expect(methods(owner)).toEqual(["invite"]);
  });

  // AC 12-13
  it("offers to open the invitation in the desktop app with the owner in the link", async () => {
    const { token, props } = setup();
    render(<InvitePage {...props} />);
    const link = await screen.findByRole("link", {
      name: t("invites.page.desktop"),
    });
    expect(link.getAttribute("href")).toBe(desktopLink(token, OWNER));
    expect(link.getAttribute("href")).toBe(
      `issueyard://invite/${token}?owner=${encodeURIComponent(OWNER)}`,
    );
  });

  // AC 12-13
  it("in the desktop form names the owner and contacts it only after the user confirms", async () => {
    const { owner, origins, token } = setup();
    const { props } = setup({
      token,
      ownerParam: OWNER,
      switchboard: undefined,
    });
    const calls: string[] = [];
    render(
      <InvitePage
        {...props}
        apiFor={(origin) => {
          calls.push(origin);
          return owner;
        }}
      />,
    );
    expect(
      screen.getByText(t("invites.owner.body", { owner: OWNER })),
    ).toBeTruthy();
    expect(calls).toEqual([]);
    expect(methods(owner)).toEqual([]);
    expect(origins).toEqual([]);
    expect(
      screen.queryByRole("link", { name: t("invites.page.desktop") }),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: t("invites.owner.continue") }),
    );
    expect(
      await screen.findByText(t("invites.page.title", { workspace: "Acme" })),
    ).toBeTruthy();
    expect(calls).toEqual([OWNER]);
  });

  // AC 12-13
  it.each([
    "http://home.example.dev",
    "http://localhost:4001",
    "ftp://127.0.0.1",
    "javascript:alert(1)",
    "not a url",
    "",
  ])("never contacts an owner named %j", (named) => {
    const { owner, props } = setup({
      ownerParam: named,
      switchboard: undefined,
    });
    render(<InvitePage {...props} />);
    expect(screen.getByText(t("invites.owner.invalid.title"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("invites.owner.continue") }),
    ).toBeNull();
    expect(methods(owner)).toEqual([]);
  });

  // AC 12-13
  it("accepts https owners and 127.0.0.1 on either scheme", () => {
    expect(ownerOrigin("https://home.example.dev/path?x=1")).toBe(OWNER);
    expect(ownerOrigin("http://127.0.0.1:4001")).toBe("http://127.0.0.1:4001");
    expect(ownerOrigin("https://127.0.0.1:4001")).toBe(
      "https://127.0.0.1:4001",
    );
  });

  // AC 12-13
  it.each([
    ["EXPIRED", "expired"],
    ["SPENT", "spent"],
    ["REVOKED", "revoked"],
  ] as const)(
    "says a %s link is not valid and offers no way to accept",
    async (state, key) => {
      const { owner, props } = setup();
      const token = owner.invitesFake.seed("ws-1", {
        token: `bad-${key}`,
        revokedAt: state === "REVOKED" ? "2026-12-02T00:00:00.000Z" : null,
        expiresAt:
          state === "EXPIRED"
            ? "2026-12-02T00:00:00.000Z"
            : "2099-01-01T00:00:00.000Z",
        uses: state === "SPENT" ? 1 : 0,
      });
      render(<InvitePage {...props} token={token} />);
      expect(
        await screen.findByText(t(`invites.page.state.${key}.title`)),
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: t("invites.page.accept") }),
      ).toBeNull();
    },
  );

  // AC 12-13
  it("keeps the owner pending when the home refuses the membership, and still opens the workspace", async () => {
    const { home, props, go } = setup();
    home.failNext("addMembership", "UNKNOWN");
    render(<InvitePage {...props} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.page.accept") }),
    );
    await waitFor(() => expect(go).toHaveBeenCalledWith("/acme"));
    expect(await pendingOwners()).toEqual([OWNER]);
  });

  // AC 12-13
  it("sends an invitee without an account to the first run before spending the link", async () => {
    const { owner, home, props, go } = setup();
    home.account_ = null;
    render(<InvitePage {...props} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.page.accept") }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("invites.page.noAccount.action"),
      }),
    );
    expect(go).toHaveBeenCalledWith("/onboarding");
    expect(methods(owner)).toEqual(["invite"]);
  });

  // AC 12-13
  it("shows the sentence of the error the owner answers when accepting fails", async () => {
    const { owner, props } = setup();
    owner.failNext("acceptInvite", "INVITE_SPENT");
    render(<InvitePage {...props} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.page.accept") }),
    );
    expect(
      await screen.findByText(
        "This invitation was already used. Ask for a new one.",
      ),
    ).toBeTruthy();
  });
});
