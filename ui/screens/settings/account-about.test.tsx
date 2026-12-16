// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import {
  AVAILABLE,
  IDLE,
  fakeDesktopUpdates,
} from "../testing/fake-desktop-updates.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { AccountAbout } from "./account-about.js";

afterEach(cleanup);

describe("Check for updates on Account → About", () => {
  const checkButton = () =>
    screen.findByRole("button", { name: t("update.about.check") });

  it("isn't there outside the desktop app, nor in one without a release feed", async () => {
    render(<AccountAbout api={new FakeIndexApi()} />);
    expect(screen.queryByText(t("update.about"))).toBeNull();
    cleanup();
    const { bridge } = fakeDesktopUpdates({ ...IDLE, enabled: false });
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await waitFor(() => expect(bridge.state).toHaveBeenCalled());
    expect(screen.queryByText(t("update.about"))).toBeNull();
  });

  it("says the app is up to date only once a check found nothing newer", async () => {
    const { bridge, push } = fakeDesktopUpdates(IDLE);
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    expect(await screen.findByText(t("update.about.unknown"))).toBeTruthy();
    push({ ...IDLE, latest: true });
    expect(await screen.findByText(t("update.about.current"))).toBeTruthy();
    expect(screen.queryByText(t("update.about.unknown"))).toBeNull();
  });

  it("asks the feed and says the app is up to date", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE);
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await userEvent.click(await checkButton());
    expect(bridge.check).toHaveBeenCalledOnce();
    expect(await screen.findByText(t("update.about.current"))).toBeTruthy();
  });

  it("says when the feed can't be reached, rather than up to date", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE, () =>
      Promise.reject(new Error("error sending request")),
    );
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await userEvent.click(await checkButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("update.about.unreachable"));
    expect(alert.textContent).not.toContain("error sending request");
    await userEvent.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("error sending request")).toBeTruthy();
    expect(screen.queryByText(t("update.about.current"))).toBeNull();
  });

  it("offers what the check found and installs it", async () => {
    const updates = fakeDesktopUpdates(IDLE, () => {
      updates.push(AVAILABLE);
      return Promise.resolve(AVAILABLE);
    });
    render(<AccountAbout api={new FakeIndexApi()} updates={updates.bridge} />);
    await userEvent.click(await checkButton());
    expect(
      await screen.findByText(
        t("update.about.available", { product: "Issueyard", version: "1.0.3" }),
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("update.about.install") }),
    );
    expect(updates.bridge.install).toHaveBeenCalledOnce();
    updates.push({
      ...IDLE,
      state: "downloading",
      version: "1.0.3",
      received: 30,
      total: 40,
    });
    expect(
      screen.getByText(t("update.downloading.percent", { percent: 75 })),
    ).toBeTruthy();
  });
});
