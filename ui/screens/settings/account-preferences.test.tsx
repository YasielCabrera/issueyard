// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import { IndexApiError } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { ALICE } from "../testing/documents.js";
import { AccountPreferences } from "./account-preferences.js";

afterEach(cleanup);

function show(rename = vi.fn(() => Promise.resolve())) {
  render(
    <AccountPreferences
      workspaceId="ws-1"
      workspaceName="Acme"
      address={ALICE}
      displayName="Alice Liddell"
      handle="alice"
      preferences={{}}
      preferencesReady
      setPreference={() => Promise.resolve()}
      api={undefined}
      rename={rename}
    />,
  );
  return rename;
}

describe("Account → Profile", () => {
  it("renames on Enter, refuses an empty name, and shows the wallet address under Advanced", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const rename = show();
    const name = screen.getByLabelText(t("settings.account.name"));
    expect(name).toHaveProperty("value", "Alice Liddell");
    await userEvent.clear(name);
    await userEvent.type(name, "{Enter}");
    expect(rename).not.toHaveBeenCalled();
    expect(name).toHaveProperty("value", "Alice Liddell");
    await userEvent.clear(name);
    await userEvent.type(name, "  Alice L. {Enter}");
    expect(rename).toHaveBeenCalledWith("Alice L.");
    expect(await screen.findByText(t("settings.saved"))).toBeTruthy();

    expect(
      screen.getByLabelText(
        t("settings.account.handle", { workspace: "Acme" }),
      ),
    ).toHaveProperty("value", "alice");
    expect(screen.getByText("0xa11c…0001")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.account.wallet.copy") }),
    );
    expect(writeText).toHaveBeenCalledWith(ALICE);
  });

  it("shows a refused rename", async () => {
    show(
      vi.fn(() =>
        Promise.reject(new IndexApiError("DISPLAY_NAME_INVALID", "No")),
      ),
    );
    const name = screen.getByLabelText(t("settings.account.name"));
    await userEvent.type(name, "x{Enter}");
    await waitFor(() =>
      expect(
        screen.getByText(errorSentence("DISPLAY_NAME_INVALID")),
      ).toBeTruthy(),
    );
  });
});
