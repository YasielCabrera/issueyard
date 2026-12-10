// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { deviceEnabled } from "./desktop.js";
import { PromptBanner } from "./prompt-banner.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: {},
    set: async () => undefined,
    ready: true,
  }),
}));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the desktop notifications banner", () => {
  it("is not offered in a browser that already denied them", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<PromptBanner />);
    expect(screen.queryByText(t("inbox.prompt.text"))).toBeNull();
  });

  it("is offered in the desktop app, and Turn on turns them on", async () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    vi.stubGlobal("phDesktop", { notify: () => Promise.resolve() });
    render(<PromptBanner />);
    await act(async () =>
      screen.getByRole("button", { name: t("inbox.prompt.turnOn") }).click(),
    );
    expect(deviceEnabled()).toBe(true);
  });
});
